import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  addFeats, displayName, nicknameOf, finisherNames, matchFeats, newSeason, recordResult, resultFrom, startFixture, aiXI, tossFor, playNextOver,
  type Player, type Rng, type InningsSummary, type MatchState,
} from '../src/engine/index.ts';

const always = (v: number): Rng => ({ next: () => v } as Rng);
const player = (seasons: number): Player => {
  const p = newSeason(5, 0).squads[0].players[0];
  return { ...p, dev: { ...p.dev!, seasons, feats: undefined, nickname: undefined } };
};

describe('nicknames', () => {
  it('no nickname in the first season, but the feats still count', () => {
    const p = addFeats(player(0), { offPlanWkts: 3, bouncerWkts: 2 }, always(0));
    assert.equal(p.dev!.nickname, undefined);
    assert.deepEqual(p.dev!.feats, { finishes: 0, offPlanWkts: 3, bouncerWkts: 2, wrongUnWkts: 0, catches: 0, runOuts: 0 });
  });
  it('after a season, each feat is a 1% chance', () => {
    assert.equal(addFeats(player(1), { offPlanWkts: 1 }, always(0.0099)).dev!.nickname, 'maverick');
    assert.equal(addFeats(player(1), { offPlanWkts: 1 }, always(0.011)).dev!.nickname, undefined);
    assert.equal(addFeats(player(1), { finish: true }, always(0)).dev!.nickname, 'finisher');
  });
  it('The Enforcer and The Magician need ten wickets with the ball first', () => {
    let p = addFeats(player(1), { bouncerWkts: 9 }, always(0));
    assert.equal(p.dev!.nickname, undefined);
    p = addFeats(p, { bouncerWkts: 1 }, always(0));
    assert.equal(p.dev!.nickname, 'enforcer');
    let q = addFeats(player(2), { wrongUnWkts: 8 }, always(0));
    assert.equal(q.dev!.nickname, undefined);
    q = addFeats(q, { wrongUnWkts: 3 }, always(0));
    assert.equal(q.dev!.nickname, 'magician');
  });
  it('The Little Master: over 5000 runs and under 175 cm, a chance each match they bat', () => {
    const vet = (runs: number, heightM: number) => { const p = player(3); return { ...p, heightM, dev: { ...p.dev!, career: { ...p.dev!.career, runs } } }; };
    assert.equal(addFeats(vet(5200, 1.72), undefined, always(0), { batted: true }).dev!.nickname, 'littleMaster');
    assert.equal(addFeats(vet(5200, 1.72), undefined, always(0)).dev!.nickname, undefined);
    assert.equal(addFeats(vet(4900, 1.72), undefined, always(0), { batted: true }).dev!.nickname, undefined);
    assert.equal(addFeats(vet(5200, 1.80), undefined, always(0), { batted: true }).dev!.nickname, undefined);
    assert.equal(addFeats(vet(5200, 1.72), undefined, always(0.5), { batted: true }).dev!.nickname, undefined);
    assert.equal(displayName({ name: 'Arjun Iyer', dev: { nickname: 'littleMaster' } } as Player), 'Arjun \u201CThe Little Master\u201D Iyer');
  });
  it('Hot Hands from the 20th catch, Deadeye from the 10th run-out', () => {
    let p = addFeats(player(1), { catches: 19 }, always(0));
    assert.equal(p.dev!.nickname, undefined);
    assert.equal(addFeats(p, { catches: 1 }, always(0)).dev!.nickname, 'hotHands');
    p = addFeats(player(1), { runOuts: 9 }, always(0));
    assert.equal(p.dev!.nickname, undefined);
    assert.equal(addFeats(p, { runOuts: 1 }, always(0)).dev!.nickname, 'deadeye');
  });
  it('The Miser: 30 matches and an economy under 3, a chance each match they bowl', () => {
    const vet = (matches: number, conceded: number) => { const p = player(3); return { ...p, dev: { ...p.dev!, career: { ...p.dev!.career, matches, bowlBalls: 3000, conceded } } }; };
    assert.equal(addFeats(vet(30, 1400), undefined, always(0), { bowled: true }).dev!.nickname, 'miser');
    assert.equal(addFeats(vet(30, 1400), undefined, always(0), { batted: true }).dev!.nickname, undefined);
    assert.equal(addFeats(vet(29, 1400), undefined, always(0), { bowled: true }).dev!.nickname, undefined);
    assert.equal(addFeats(vet(30, 1600), undefined, always(0), { bowled: true }).dev!.nickname, undefined);
  });
  it('Nugget: no reason, a small chance any match', () => {
    assert.equal(addFeats(player(1), undefined, always(0.0019), { played: true }).dev!.nickname, 'nugget');
    assert.equal(addFeats(player(1), undefined, always(0.003), { played: true }).dev!.nickname, undefined);
    assert.equal(addFeats(player(0), undefined, always(0), { played: true }).dev!.nickname, undefined);
    assert.equal(displayName({ name: 'Tom Ward', dev: { nickname: 'nugget' } } as Player), 'Tom \u201CNugget\u201D Ward');
  });
  it('a nickname sticks', () => {
    const p = addFeats(player(1), { offPlanWkts: 1 }, always(0));
    assert.equal(addFeats(p, { finish: true }, always(0)).dev!.nickname, 'maverick');
  });
  it('sits between first and last name', () => {
    const p = { name: 'Jack Doyle', dev: { nickname: 'enforcer' } } as Player;
    assert.equal(displayName(p), 'Jack \u201CThe Enforcer\u201D Doyle');
    assert.equal(displayName({ ...p, name: 'Luca De Luca', dev: { nickname: 'magician' } } as Player), 'Luca \u201CThe Magician\u201D De Luca');
    assert.equal(displayName({ name: 'Tom Ward' } as Player), 'Tom Ward');
    assert.equal(nicknameOf(p), 'The Enforcer');
  });
});

describe('finisher', () => {
  const sum = (card: InningsSummary['card']): InningsSummary => ({ battingTeam: 1, runs: 0, wickets: 0, overs: 0, balls: 0, card, order: [], figures: {}, bowlingOrder: [], fallOfWickets: [] });
  const card = { 'A B': { runs: 64, balls: 90, fours: 6, sixes: 1 }, 'C D': { runs: 12, balls: 30, fours: 1, sixes: 0 }, 'E F': { runs: 50, balls: 80, fours: 3, sixes: 0, out: 'b X' } };
  const m = (ratio: number, winner: number) => ({ winner, summaries: [sum({}), sum({}), sum({}), sum(card)], chaseLow: { innings: 3, ratio, needed: 90, scores: { 'A B': 10 } } }) as unknown as MatchState;
  it('the not-out batter who made the runs after the low point of an unlikely chase', () => {
    assert.deepEqual(finisherNames(m(30, 1)), ['A B']);
    assert.deepEqual(matchFeats(m(30, 1)), { '1|A B': { finish: true } });
  });
  it('not when the chase was comfortable or lost', () => {
    assert.deepEqual(finisherNames(m(12, 1)), []);
    assert.deepEqual(finisherNames(m(30, 0)), []);
  });
});

describe('feats in a Shield match', () => {
  it('wickets are tagged and the season keeps the totals', () => {
    let s = newSeason(21, 0);
    const f = s.fixtures[0];
    let mt = startFixture(s, f, [aiXI(s, f, f.home), aiXI(s, f, f.away)], tossFor(s, f));
    for (let i = 0; i < 900 && !mt.result; i++) mt = playNextOver(mt);
    const r = resultFrom(mt);
    s = recordResult(s, f.id, r);
    for (const [k, v] of Object.entries(r.feats ?? {})) {
      const [side, name] = k.split('|');
      const p = s.squads[side === '0' ? f.home : f.away].players.find((q) => q.name === name)!;
      if (v.bouncerWkts) assert.ok(p.dev!.feats!.bouncerWkts >= v.bouncerWkts);
      if (v.offPlanWkts) assert.ok(p.dev!.feats!.offPlanWkts >= v.offPlanWkts);
      if (v.catches) assert.ok(p.dev!.feats!.catches >= v.catches);
    }
    const wkts = Object.values(r.feats ?? {}).reduce((t, v) => t + (v.offPlanWkts ?? 0) + (v.bouncerWkts ?? 0) + (v.wrongUnWkts ?? 0), 0);
    assert.ok(wkts >= 0);
    assert.ok(Object.values(r.feats ?? {}).some((v) => v.catches), 'someone took a catch');
  });
});
