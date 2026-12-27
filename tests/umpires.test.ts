import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DOMESTIC_UMPIRES, NATIONS, REVIEWS, TEST_UMPIRES, type MatchState, type TightCall, type Umpire, aiXI, createRng, decide, describeUmpiring, newSeason, pickUmpires, playNextOver, resultFrom, startFixture, tossFor, umpireDecision, wantsReview,
} from '../src/engine/index.ts';

const nick: TightCall = { kind: 'caught behind', out: true, tight: true, marginal: false, look: 0.5, batterKnows: true, why: 'there was a thin edge' };
const miss: TightCall = { kind: 'lbw', out: false, tight: true, marginal: false, look: -0.4, batterKnows: false, why: 'it was missing the stumps' };
const ump = (rating: 1 | 2 | 3): Umpire => ({ name: 'U', rating });

describe('umpires', () => {
  it('more good ones than bad ones, and they rotate', () => {
    for (const panel of [DOMESTIC_UMPIRES, TEST_UMPIRES]) {
      const n = (r: number) => panel.filter((x) => x.rating === r).length;
      assert.ok(n(3) > n(1) && n(2) > n(1) && n(1) > 0);
      assert.equal(new Set(panel.map((x) => x.name)).size, panel.length);
    }
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) { const [a, b] = pickUmpires(i); assert.notEqual(a.name, b.name); seen.add(a.name); }
    assert.equal(seen.size, DOMESTIC_UMPIRES.length);
  });
  it('are neutral in Tests', () => {
    for (const u of TEST_UMPIRES) assert.ok(NATIONS.some((n) => n.id === u.nation), u.name);
    for (let i = 0; i < 100; i++) assert.ok(pickUmpires(i, true, ['aus', 'eng']).every((u) => u.nation !== 'aus' && u.nation !== 'eng'));
  });
  it('get tight calls wrong by their rating, and never the clear ones', () => {
    const wrong = (r: 1 | 2 | 3, a = nick) => { const rng = createRng(3); let n = 0; for (let i = 0; i < 6000; i++) if (umpireDecision(a, ump(r), rng) !== a.out) n++; return n / 6000; };
    assert.ok(Math.abs(wrong(1) - 0.15) < 0.02);
    assert.ok(wrong(1) > wrong(2) && wrong(2) > wrong(3) && wrong(3) > 0);
    assert.equal(wrong(1, { ...nick, tight: false }), 0);
  });
});

describe('DRS', () => {
  const rate = (a: TightCall, side: 'batting' | 'fielding', t: number, left = 3) => { const rng = createRng(9); let n = 0; for (let i = 0; i < 4000; i++) if (wantsReview(a, side, t, left, 0, rng)) n++; return n / 4000; };
  it('awareness spots the mistakes and wastes fewer reviews', () => {
    assert.ok(rate(nick, 'fielding', 19) > rate(nick, 'fielding', 3) + 0.15);
    assert.ok(rate(miss, 'fielding', 19) < 0.03 && rate(miss, 'fielding', 3) > 0.15);
  });
  it('nobody reviews with none left', () => assert.equal(rate(nick, 'fielding', 20, 0), 0));
  it('a wrong decision is overturned and the review kept; a right one costs it; umpire\u2019s call costs nothing', () => {
    const seen: Record<string, number> = {};
    for (const a of [nick, miss, { ...miss, tight: false, marginal: true, look: 0 }]) for (let i = 0; i < 3000; i++) {
      const reviews = { batting: 3, fielding: 3 };
      const d = decide(a, ump(1), i, { reviews, batter: { name: 'B', tactical: 8, stakes: 0 }, captain: { name: 'C', tactical: 8, stakes: 0 } });
      if (!d.review) { assert.equal(d.out, d.given); continue; }
      seen[d.review.result] = (seen[d.review.result] ?? 0) + 1;
      assert.equal(d.review.side, d.given ? 'batting' : 'fielding');
      assert.equal(d.review.left, d.review.result === 'upheld' ? 2 : 3);
      assert.equal(d.out, d.review.result === 'overturned' ? !d.given : d.given);
      if (d.review.result === 'overturned') assert.equal(d.out, a.out);
      assert.ok(describeUmpiring(d).includes(d.review.by));
    }
    for (const k of ['overturned', 'upheld', 'umpires call']) assert.ok(seen[k] > 0, k);
  });
});

describe('umpires in a match', () => {
  const s = newSeason(3, 0, { mode: 'full' });
  const play = (f: (typeof s.fixtures)[number], overs: number, umpires?: [Umpire, Umpire]) => {
    let m: MatchState = startFixture(s, f, [aiXI(s, f, f.home), aiXI(s, f, f.away)], tossFor(s, f));
    if (umpires) { m.umpires = umpires; m.innings.umpires = umpires; }
    for (let i = 0; i < overs && !m.result; i++) {
      m = playNextOver(m);
      for (const b of m.lastOver!.balls) {
        const d = b.outcome.umpiring;
        if (!d) continue;
        assert.equal(!!b.outcome.wicket, d.out);
        if (d.out) assert.equal(b.outcome.runs + b.outcome.extras, 0);
      }
      const r = m.innings.reviews;
      if (r) assert.ok(Math.min(r.batting, r.fielding) >= 0 && Math.max(r.batting, r.fielding) <= REVIEWS);
    }
    return m;
  };
  it('no reviews in the Shield, but mistakes stand', () => {
    const ms = [0, 1].map((i) => play(s.fixtures[i], 200, [ump(1), ump(1)]));
    for (const m of ms) {
      assert.equal(m.innings.reviews, undefined);
      assert.equal(resultFrom(m).umpires!.length, 2);
    }
    const all = ms.flatMap((m) => m.decisions ?? []);
    assert.ok(all.length > 0);
    assert.ok(all.every((d) => d.mistake && !d.review));
  });
  it('reviews in Tests, kept in the match\u2019s record and the log', () => {
    const m = play(s.intl!.tests[0], 330, [ump(1), ump(1)]);
    assert.ok(m.drs);
    const reviews = m.decisions!.filter((d) => d.review);
    assert.ok(reviews.length > 0);
    assert.equal(m.log.filter((l) => l.review).length, reviews.length);
  });
});
