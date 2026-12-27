import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  generatePlayer, battingRating, bowlingRating, currentAbility, refitToPosition, newSeason, ensureSeasonDev, battingSkill, withDevelopment, developBlock, createRng, type Archetype,
} from '../src/engine/index.ts';

const ARCH: Archetype[] = ['fastMedium', 'offSpin', 'strokeMaker', 'medium', 'anchor', 'legSpin', 'fast'];
const allRounders = (ca: number, n = 70) => Array.from({ length: n }, (_, i) => generatePlayer(ARCH[i % ARCH.length], 300 + i, { ca, allRounder: true, age: 27 }));
const WORLD_CLASS = 16.8;

describe('CA is one budget across bat and ball', () => {
  it('a CA 156 all-rounder is good at both but never world class at both', () => {
    const ps = allRounders(156);
    const both = ps.filter((p) => Math.min(battingRating(p), bowlingRating(p)) >= WORLD_CLASS).length;
    const other = ps.reduce((s, p) => s + Math.min(battingRating(p), bowlingRating(p)), 0) / ps.length;
    assert.equal(both, 0);
    assert.ok(other >= 12.5, `other ${other}`);
  });
  it('around CA 180 a rare few are world class at both, and most are better at one', () => {
    const ps = allRounders(180);
    const both = ps.filter((p) => Math.min(battingRating(p), bowlingRating(p)) >= WORLD_CLASS).length / ps.length;
    const tilted = ps.filter((p) => Math.abs(battingRating(p) - bowlingRating(p)) >= 1).length / ps.length;
    assert.ok(both >= 0.01 && both <= 0.25, `both ${both}`);
    assert.ok(tilted >= 0.5, `tilted ${tilted}`);
  });
  it('the same attributes cost more CA as an all-rounder than as a specialist', () => {
    const p = generatePlayer('fastMedium', 5, { ca: 140, allRounder: true });
    const batOnly = { ...p, bowling: Object.fromEntries(Object.entries(p.bowling).map(([k, v]) => [k, Math.min(v, 5)])) as unknown as typeof p.bowling };
    assert.ok(currentAbility(p) > currentAbility(batOnly) + 10);
  });
  it('pure bowlers range from hopeless with the bat to able to hold one', () => {
    const tech = Array.from({ length: 120 }, (_, i) => generatePlayer(ARCH[[0, 1, 3, 5, 6][i % 5]], 900 + i, { ca: 120 }).batting.technique);
    assert.ok(tech.filter((t) => t <= 3).length >= 15, `rabbits ${tech}`);
    assert.ok(tech.filter((t) => t >= 9).length >= 12, `handy ${tech}`);
  });
  it('players in older saves keep their CA, refitted to their position', () => {
    const s = newSeason(4, 0);
    const old = JSON.parse(JSON.stringify(s));
    delete old.caPosition;
    // The old-style best player in the game: a keeper with 20s everywhere who bowls well.
    const k = old.squads[0].players.find((p: { fielding: { keeping: number } }) => p.fielding.keeping >= 13);
    const at = old.squads[0].players.indexOf(k);
    k.batting.technique = k.batting.footwork = k.fielding.keeping = 20;
    for (const side of Object.values(k.batting.shots) as Record<string, number>[]) for (const key of Object.keys(side)) side[key] = 20;
    for (const key of Object.keys(k.bowling)) k.bowling[key] = 14;
    for (const key of Object.keys(k.mental)) k.mental[key] = 18;
    k.ca = 185; k.dev.pa = 188;
    const up = ensureSeasonDev(old);
    const q = up.squads[0].players[at];
    assert.ok(up.caPosition);
    assert.ok(Math.abs(q.ca - 185) <= 2 && currentAbility(q) === q.ca, `${q.ca}`);
    assert.ok(bowlingRating(q) < 10.5, `bowls ${bowlingRating(q)}`);
    assert.ok(battingSkill(q) >= 16 && battingSkill(q) < 19.5, `bats ${battingSkill(q)}`);
    assert.equal(q.dev!.pa, 188);
    // Everybody keeps their CA, the original is untouched, and it only runs once.
    old.squads.forEach((sq: { players: { ca: number }[] }, t: number) => sq.players.forEach((p, i) => assert.ok(Math.abs(up.squads[t].players[i].ca - p.ca) <= 3)));
    assert.equal(k.bowling.control, 14);
    assert.equal(ensureSeasonDev(up), up);
  });
  it('refits every pool of players in a full save', () => {
    const s = newSeason(8, 0, { mode: 'full' });
    const old = JSON.parse(JSON.stringify(s));
    delete old.caPosition;
    const up = ensureSeasonDev(old);
    for (const [now, was] of [[up.intl!.squads, old.intl.squads], [up.second!.sides, old.second.sides]])
      now.forEach((sq: { players: unknown[] }, t: number) => assert.deepEqual(sq.players, was[t].players.map(refitToPosition)));
  });
});

describe('CA is weighted to the position', () => {
  const at = (a: Archetype, ca: number, n = 80) => Array.from({ length: n }, (_, i) => generatePlayer(a, 700 + i, { ca, age: 27 }));
  const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
  const batting = (p: ReturnType<typeof generatePlayer>) => [p.batting.technique, p.batting.footwork, ...Object.values(p.batting.shots.frontFoot), ...Object.values(p.batting.shots.backFoot)];
  it('the best specialists cannot do the other job', () => {
    for (const a of ['topOrder', 'keeper'] as Archetype[]) assert.ok(mean(at(a, 185).map(bowlingRating)) < 8.5, a);
    for (const a of ['fast', 'legSpin'] as Archetype[]) assert.ok(mean(at(a, 185).map(battingRating)) < 12.5, a);
  });
  it('the best batters have some 20s, not all 20s', () => {
    const n = mean(at('topOrder', 185).map((p) => batting(p).filter((x) => x === 20).length));
    assert.ok(n >= 2 && n <= 5, `${n} of 12`);
  });
  it('lands on the target CA, for every kind of player at every level', () => {
    for (const a of ['topOrder', 'keeper', 'hitter', 'fast', 'medium', 'offSpin', 'legSpin'] as Archetype[])
      for (const ca of [60, 90, 120, 150, 185, 196]) for (const p of at(a, ca, 12)) assert.ok(Math.abs(p.ca - ca) <= 1, `${a} ${ca} ${p.ca}`);
  });
  it('a batter growing to a high potential does not turn into a bowler', () => {
    const grown = at('keeper', 120, 12).map((p0, i) => {
      let p = withDevelopment({ ...p0, age: 19 });
      p.dev!.pa = 185;
      const rng = createRng(i + 1), was = bowlingRating(p);
      for (let y = 0; y < 8; y++) { for (let b = 0; b < 10; b++) p = developBlock(p, { played: 0.9, season: y }, rng); p = { ...p, age: p.age + 1 }; }
      assert.ok(p.ca >= 150, `${p.ca}`);
      return bowlingRating(p) - was;
    });
    assert.ok(mean(grown) < 2, `${mean(grown)}`);
  });
});
