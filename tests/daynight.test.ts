import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  AUS_TEAM, DEFAULT_PARAMS, DEFAULT_WEATHER, FIVE_DAY, GROUNDS, PITCH_PRESETS, aiShouldDeclare, aiXI, ausTests, ballAfterOvers, breakNames, clockAt, clockText, dayNightAt, ensureInternational,
  generateFiveAside, lightAt, newMatch, newSeason, oversToTwilight, playNextOver, preparePitch, setupFor, startFixture, swingClimateFactor, tossFor, weatherPlan, PINK_TEST_GRASS, PINK_ROUND, ensurePinkRound, type FixtureResult, type MatchState,
} from '../src/engine/index.ts';

const MCG = { start: 14, sunset: 19.55 };
const night = (over = 0): MatchState => ({
  ...newMatch(generateFiveAside(1), PITCH_PRESETS['Balanced (day 1)'], DEFAULT_WEATHER, 5, { brand: 'Kookaburra', format: FIVE_DAY, dayNight: MCG }), matchOvers: over,
});

describe('which Tests are day-night', () => {
  it('is the 150th Anniversary Test in 2026-27, then one home Test a summer at Adelaide or the Gabba', () => {
    const of = (y: number) => ausTests(y).filter((f) => f.dayNight);
    assert.deepEqual(of(2026).map((f) => [f.ground, f.start]), [['mcg', '2027-03-11']]);
    for (let y = 2027; y < 2050; y++) {
      const fs = of(y);
      assert.equal(fs.length, 1, String(y));
      assert.equal(fs[0].home, AUS_TEAM);
      assert.ok(['adelaide', 'gabba'].includes(fs[0].ground), fs[0].ground);
    }
    assert.equal(new Set(Array.from({ length: 6 }, (_, i) => of(2027 + i)[0].ground)).size, 2);
  });

  it('reaches a save from before, unless the series has begun', () => {
    const s = newSeason(5, AUS_TEAM, { mode: 'full' });
    const old = { ...s, intl: { ...s.intl!, tours: 2, tests: s.intl!.tests.map(({ dayNight: _d, ...f }) => f) } };
    assert.equal(ensureInternational(old).intl!.tests.filter((f) => f.dayNight).length, 1);
    const live = old.intl.tests.find((f) => f.test!.of === 1)!.id;
    assert.equal(ensureInternational(old, live).intl!.tests.filter((f) => f.dayNight).length, 0);
  });
});

describe('the Shield\u2019s pink-ball round', () => {
  const s = newSeason(8, 1, { mode: 'full' });
  it('is round seven of a full season, with Victoria at the MCG', () => {
    for (let seed = 1; seed < 7; seed++) for (const f of newSeason(seed, 1, { mode: 'full' }).fixtures) {
      assert.equal(!!f.dayNight, f.round === PINK_ROUND);
      if (f.dayNight) { assert.notEqual(f.ground, 'junction'); assert.ok(setupFor(s, f).dayNight, f.ground); }
    }
    assert.ok(newSeason(8, 1).fixtures.every((f) => !f.dayNight));
  });
  it('reaches an older save, unless the round has started', () => {
    const old = { ...s, fixtures: s.fixtures.map(({ dayNight: _d, ...f }) => f) };
    const first = old.fixtures.find((f) => f.round === PINK_ROUND)!;
    const count = (x: typeof s) => x.fixtures.filter((f) => f.dayNight).length;
    assert.equal(count(ensurePinkRound(old)), 3);
    assert.equal(count(ensurePinkRound(old, first.id)), 0);
    const done = { ...old, fixtures: old.fixtures.map((f) => (f === first ? { ...f, result: { text: 'x', winner: 0, innings: [], bonus: [{ bat: 0, bowl: 0 }, { bat: 0, bowl: 0 }], teams: [[], []] } as FixtureResult } : f)) };
    assert.equal(count(ensurePinkRound(done)), 0);
  });
});

describe('the day', () => {
  it('goes from daylight to twilight to dark, with tea and dinner as the breaks', () => {
    assert.deepEqual([0, 30, 60].map((o) => clockText(clockAt(MCG, o))), ['2 pm', '4.40 pm', '7 pm']);
    assert.deepEqual([0, 45, 61, 89, 90].map((o) => lightAt(MCG, o)), ['day', 'day', 'twilight', 'night', 'day']);
    assert.deepEqual(breakNames(night()), ['tea', 'dinner', 'stumps']);
    assert.equal(oversToTwilight(night(50)), 10);
    assert.equal(oversToTwilight(night(75)), 0);
    // Brisbane loses the light before dinner, Adelaide well after it.
    assert.equal(lightAt(dayNightAt(GROUNDS.gabba, 12)!, 55), 'twilight');
    assert.equal(lightAt(dayNightAt(GROUNDS.adelaide, 12)!, 59), 'day');
  });

  it('cools down at night, on a grassier pitch', () => {
    const w = weatherPlan(GROUNDS.adelaide, 12, 5, 3, true);
    for (let d = 0; d < 5; d++) assert.ok(w[d * 3 + 2].temperatureC < w[d * 3].temperatureC - 5);
    assert.ok(preparePitch(GROUNDS.mcg, 3, 9, PINK_TEST_GRASS).grassCover > preparePitch(GROUNDS.mcg, 3, 9).grassCover + 0.1);
  });
});

describe('the pink ball', () => {
  it('stays shiny longer, hardly reverses, softens sooner and grips less', () => {
    const ctx = { brand: 'Kookaburra' as const, pitchAbrasion: 0.75, outfieldAbrasion: 0.4, polishing: 0.7 };
    const red = ballAfterOvers(50, ctx), pink = ballAfterOvers(50, { ...ctx, pink: true });
    assert.ok(pink.lacquer > red.lacquer);
    assert.ok(pink.reverseReady! < red.reverseReady!);
    assert.ok(pink.hardness < red.hardness);
    assert.ok(pink.grip! < 1 && red.grip === undefined);
  });

  it('swings more under lights, and only a day-night match has any', () => {
    const f = (light?: 'twilight' | 'night') => swingClimateFactor({ ...DEFAULT_WEATHER, light }, DEFAULT_PARAMS);
    assert.ok(f('night') > f('twilight') && f('twilight') > f());
    const m = playNextOver(night(70));
    assert.ok(m.lastOver!.balls.every((b) => b.light === 'twilight' || b.light === 'night'));
    const { dayNight: _d, ...day } = night(70);
    assert.ok(playNextOver(newMatch(day.teams, day.pitch, day.weather, 5)).lastOver!.balls.every((b) => b.light === undefined));
  });
});

describe('a day-night Test in a season', () => {
  const s = newSeason(5, AUS_TEAM, { mode: 'full' });
  const f = s.intl!.tests.find((x) => x.dayNight)!;
  it('starts with the times, and keeps them through a save', () => {
    let m = startFixture(s, f, [aiXI(s, f, f.home), aiXI(s, f, f.away)], tossFor(s, f));
    assert.deepEqual(m.dayNight, setupFor(s, f).dayNight);
    for (let i = 0; i < 3; i++) m = playNextOver(m);
    assert.equal(lightAt((JSON.parse(JSON.stringify(m)) as MatchState).dayNight!, 80), 'night');
  });

  it('has captains who declare for a go under lights', () => {
    const base = startFixture(s, f, [aiXI(s, f, f.home), aiXI(s, f, f.away)], { winner: 0, choice: 'bat' });
    const sharp = { ...base, teams: base.teams.map((t) => ({ ...t, players: t.players.map((p) => ({ ...p, mental: { ...p.mental, tactical: 20, leadership: 20, decisions: 20 } })) })) as MatchState['teams'] };
    const at = (matchOvers: number) => Array.from({ length: 20 }, (_, seed) => aiShouldDeclare({ ...sharp, seed, matchOvers, innings: { ...sharp.innings, runs: 350, wickets: 8, overs: 110 } })).filter(Boolean).length;
    assert.equal(at(100), 0, 'not in the afternoon');
    assert.ok(at(154) > 10, 'once the lights are on');
    assert.equal(at(178), 0, 'not with two overs left tonight');
  });
});
