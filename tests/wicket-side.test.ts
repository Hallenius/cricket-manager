import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { newSeason, aiXI, startFixture, playNextOver, captainsBowler, type BallRecord, type BowlingOrders, type MatchState } from '../src/engine/index.ts';

const season = newSeason(31, 0), f = season.fixtures[0];
/** The managed side bowls first. */
const m = startFixture(season, f, [aiXI(season, f, f.home), aiXI(season, f, f.away)], { winner: 0, choice: 'bat' }, { managedIndex: 1 });
const bowler = captainsBowler(m);
const balls = (s: MatchState, bowling?: BowlingOrders) => playNextOver(s, { bowling }).lastOver!.balls;
const sides = (list: BallRecord[]) => new Set(list.map((b) => b.choice.wicket));

describe('over or around the wicket', () => {
  it('the manager\u2019s choice for a bowler is what gets bowled, from the other side of the stumps', () => {
    const over = balls(m, { sideById: { [bowler.id]: 'over' } }), around = balls(m, { sideById: { [bowler.id]: 'around' } });
    assert.deepEqual([...sides(over)], ['over']);
    assert.deepEqual([...sides(around)], ['around']);
    assert.ok(over[0].delivery.release.position.y * around[0].delivery.release.position.y < 0);
  });

  it('beats a plan that has its own side, and left alone the plan decides', () => {
    const plan = { strategyById: { [bowler.id]: 'Short-ball barrage' } };
    for (const b of balls(m, plan)) {
      const hand = m.innings.atCrease.find((x) => x.name === b.striker)?.hand;
      if (hand) assert.equal(b.choice.wicket, hand === bowler.bowlArm ? 'over' : 'around');
    }
    for (const side of ['over', 'around'] as const) assert.deepEqual([...sides(balls(m, { ...plan, sideById: { [bowler.id]: side } }))], [side]);
  });

  it('a choice for one batter beats the bowler\u2019s, for one bowler or every bowler', () => {
    const [a, b] = m.innings.atCrease.map((x) => x.name);
    for (const key of [`${bowler.id}|${a}`, `*|${a}`]) {
      let seen = 0;
      let s = m;
      for (let i = 0; i < 6; i++) {
        const id = captainsBowler(s).id;
        s = playNextOver(s, { bowling: { sideById: { [id]: 'over' }, sideByPair: { [key]: 'around' } } });
        for (const x of s.lastOver!.balls) {
          if (x.striker === a && (key.startsWith('*') || id === bowler.id)) { seen++; assert.equal(x.choice.wicket, 'around'); }
          if (x.striker === b) assert.equal(x.choice.wicket, 'over');
        }
      }
      assert.ok(seen > 0);
    }
  });

  it('changed between balls, it applies from the next ball', () => {
    const to = (side: 'over' | 'around') => ({ bowling: { sideById: { [bowler.id]: side } } });
    const list = playNextOver(m, to('over'), [{ fromBall: 3, opts: to('around') }]).lastOver!.balls;
    assert.deepEqual(list.map((x) => x.choice.wicket), list.map((_, i) => (i < 3 ? 'over' : 'around')));
  });
});
