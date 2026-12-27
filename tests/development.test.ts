import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  newSeason, nextSeason, developBlock, ageOneYear, retires, recordMatch, teachTrait, createRng, paRange, asBatter, asBowler,
} from '../src/engine/index.ts';

const season = newSeason(11, 0);
const all = season.squads.flatMap((s) => s.players);

describe('player development', () => {
  it('gives every player potential, personality and a career record', () => {
    for (const p of all) {
      assert.ok(p.dev, p.name);
      assert.ok(p.dev!.pa >= p.ca);
      const [lo, hi] = paRange(p);
      assert.ok(lo <= hi && lo >= p.ca);
    }
  });

  it('young players with room grow; established ones barely move; nobody passes their potential by much', () => {
    const young = all.filter((p) => p.age <= 21 && p.dev!.pa - p.ca >= 15);
    // Several leagues' worth: one has only a dozen or so, and an odd late bloomer among them swings the average.
    const peak = Array.from({ length: 12 }, (_, i) => newSeason(i + 1, 0)).flatMap((x) => x.squads.flatMap((q) => q.players)).filter((p) => p.age >= 28 && p.age <= 30);
    const grow = (p: typeof all[number]) => { let q = p; const r = createRng(1); for (let b = 0; b < 10; b++) q = developBlock(q, { played: 1, season: 1 }, r); return q; };
    const yg = young.map((p) => grow(p).ca - p.ca);
    const pg = peak.map((p) => grow(p).ca - p.ca);
    assert.ok(yg.length > 2);
    assert.ok(yg.reduce((a, b) => a + b, 0) / yg.length >= 5, `young ${yg}`);
    assert.ok(pg.reduce((a, b) => a + b, 0) / pg.length <= 2, `peak ${pg}`);
    const g0 = grow(young[0]);
    assert.ok(Object.values(g0.dev!.changes ?? {}).reduce((a, b) => a + b, 0) > 0, 'changes are tallied');
    for (const p of [...young, ...peak]) { const q = grow(p); assert.ok(q.ca <= q.dev!.pa + 3, `${q.ca} > ${q.dev!.pa}`); }
  });

  it('veterans decline and everyone has gone by 40', () => {
    const p = { ...all[0], age: 34 };
    let q = p;
    const r = createRng(2);
    for (let y = 0; y < 4; y++) q = ageOneYear(q, r);
    assert.ok(q.ca < p.ca - 3, `${p.ca} -> ${q.ca}`);
    assert.equal(retires({ ...p, age: 40 }, r), true);
    assert.equal(retires({ ...p, age: 30 }, r), false);
  });

  it('records the last five matches and sets form', () => {
    let p = all.find((x) => x.role.kind === 'batter')!;
    for (let i = 0; i < 6; i++) p = recordMatch(p, { bat: [{ runs: 120, out: true }], bowl: null });
    assert.equal(p.dev!.recent.length, 5);
    assert.equal(p.dev!.career.hundreds, 6);
    assert.ok(p.form >= 14, `form ${p.form}`);
    for (let i = 0; i < 5; i++) p = recordMatch(p, { bat: [{ runs: 2, out: true }, { runs: 0, out: true }], bowl: null });
    assert.ok(p.form <= 6, `form ${p.form}`);
  });

  it('teaches one trait a season, which the engine then uses', () => {
    const p0 = { ...all.find((x) => x.role.kind === 'batter' && !x.dev!.traits.length)!, age: 20 };
    const p1 = teachTrait(p0, 'sweepsSpin', 1);
    assert.equal(p1.dev!.learning?.trait, 'sweepsSpin');
    assert.equal(teachTrait(p1, 'usesFeet', 1), p1, 'only one a season');
    let q = p1;
    const r = createRng(4);
    for (let b = 0; b < 4; b++) q = developBlock(q, { played: 1, season: 1 }, r);
    assert.equal(q.dev!.learning, undefined);
    assert.equal(q.dev!.lastLesson?.trait, 'sweepsSpin');
    const withTrait = { ...q, dev: { ...q.dev!, traits: ['sweepsSpin' as const, 'heavyBall' as const] } };
    assert.deepEqual(asBatter(withTrait).traits, ['sweepsSpin']);
    assert.ok(asBowler(withTrait).technical.bounce >= withTrait.bowling.bounce);
  });

  it('rolls over to a new season: a year older, full squads, a review', () => {
    const n = nextSeason(season);
    assert.equal(n.year, 2);
    assert.ok(n.review);
    // AI clubs fill up from their second XIs; the manager's squad is their own business.
    n.squads.forEach((sq, t) => { if (t !== n.managed) assert.ok(sq.players.length >= 19 && sq.players.length <= 25, `${sq.players.length}`); });
    const before = new Map(all.map((p) => [p.id, p.age]));
    const stayed = n.squads.flatMap((s) => s.players).filter((p) => before.has(p.id));
    assert.ok(stayed.every((p) => p.age === before.get(p.id)! + 1));
    assert.equal(n.fixtures.filter((f) => f.result).length, 0);
  });
});

describe('growth towards potential', () => {
  const grow = (p0: typeof all[number], played: number) => {
    let q = p0; const r = createRng(5); const ages: number[] = [];
    while (q.age < 31) { for (let b = 0; b < 10; b++) q = developBlock(q, { played, season: 1 }, r); ages.push(q.ca); q = ageOneYear(q, r); }
    return { q, ages };
  };
  const prospects: typeof all = all.filter((p) => p.age <= 20 && p.ca <= 125).slice(0, 8).map((p) => ({ ...p, dev: { ...p.dev!, pa: p.ca + 50 } }));

  it('a big gap (CA 117 going on 170) is mostly closed, in the mid-to-late twenties', () => {
    assert.ok(prospects.length >= 4);
    for (const p of prospects) {
      const { q, ages } = grow(p, 0.7);
      assert.ok(q.ca >= q.dev!.pa - 6, `${p.name} ${p.ca} -> ${q.ca} of ${q.dev!.pa}`);
      const hitAge = p.age + ages.findIndex((c) => c >= q.dev!.pa - 3);
      assert.ok(hitAge >= 23, `${p.name} hit PA at ${hitAge}`);
    }
  });

  it('keeps potential through the season roll-over while still growing', () => {
    const p = prospects[0];
    assert.equal(ageOneYear(p, createRng(1)).dev!.pa, p.dev!.pa);
  });

  it('playing grows a player much faster than training alone', () => {
    // Over all of them: one player's CA moves in whole points, too coarse for a ratio.
    const season = (played: number) => prospects.reduce((sum, p) => { let q = p; const r = createRng(9); for (let b = 0; b < 10; b++) q = developBlock(q, { played, season: 1 }, r); return sum + q.ca - p.ca; }, 0);
    const ratio = season(1) / Math.max(1, season(0));
    assert.ok(ratio >= 1.6 && ratio <= 5, `ratio ${ratio}`);
  });
});
