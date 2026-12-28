import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { newSeason, aiXI, startFixture, tossFor, playNextOver, OVERS_PER_DAY, SESSION_OVERS, type MatchState } from '../src/engine/index.ts';
import { type Highlight, highlightAt, highlightTag, isHighlight, pickReel } from '../visualiser/highlights.ts';

describe('highlights reel', () => {
  const s = newSeason(4, 0);
  const f = s.fixtures[0];
  let m: MatchState = startFixture(s, f, [aiXI(s, f, f.home), aiXI(s, f, f.away)], tossFor(s, f));
  const reel: Highlight[] = [];
  let runBalls = 0, bigBalls = 0;
  while (m.matchOvers < OVERS_PER_DAY + 10 && !m.result) {
    const prev = m;
    m = playNextOver(m, {});
    const balls = m.lastOver!.balls;
    balls.forEach((b, i) => {
      if (isHighlight(b, 'runs')) runBalls++;
      if (isHighlight(b, 'big')) { bigBalls++; reel.push(highlightAt(prev, balls, i)); }
    });
  }
  it('has every boundary and wicket in the match log, and no other ball', () => {
    const logged = m.log.filter((l) => l.wicket || l.boundary);
    assert.deepEqual(reel.map((h) => `${h.innings}:${h.ball.label}`), logged.map((l) => `${l.innings}:${l.label}`));
    assert.ok(runBalls > bigBalls);
  });
  it('gives the score before and after each ball', () => {
    for (const h of reel) {
      const o = h.ball.outcome;
      assert.equal(h.after.runs - h.before.runs, o.runs + o.extras);
      assert.equal(h.after.wkts - h.before.wkts, o.wicket ? 1 : 0);
      // A wide or no-ball shares its label with the ball bowled again, so look for the highlight itself.
      const upTo = m.log.slice(0, m.log.findIndex((l) => l.innings === h.innings && l.label === h.ball.label && (l.wicket || !!l.boundary)) + 1).filter((l) => l.innings === h.innings);
      assert.equal(h.after.runs, upTo.reduce((a, l) => a + l.runs + l.extras, 0));
      assert.ok(['Wicket', 'Four', 'Six'].includes(highlightTag(h.ball)));
    }
  });
  it('splits by session and day', () => {
    const upTo = (from: number, to: number) => reel.filter((h) => h.over >= from && h.over < to).length;
    assert.equal(pickReel(reel, 'session', SESSION_OVERS - 1).length, upTo(0, SESSION_OVERS));
    assert.equal(pickReel(reel, 'session', OVERS_PER_DAY - 1).length, upTo(2 * SESSION_OVERS, OVERS_PER_DAY));
    assert.equal(pickReel(reel, 'day', OVERS_PER_DAY - 1).length, upTo(0, OVERS_PER_DAY));
    assert.equal(pickReel(reel, 'day', OVERS_PER_DAY).length, upTo(OVERS_PER_DAY, OVERS_PER_DAY + 10));
    assert.equal(pickReel(reel, 'match', 0).length, reel.length);
    console.log('reel', reel.length, 'json KB', Math.round(JSON.stringify(reel).length / 1024));
  });
  it('names the ordinary balls too, for watching a whole over', () => {
    const tag = (o: object) => highlightTag({ outcome: { runs: 0, extras: 0, boundary: 0, wicket: null, ...o } } as unknown as Highlight['ball']);
    assert.equal(tag({}), 'Dot ball');
    assert.equal(tag({ runs: 1 }), '1 run');
    assert.equal(tag({ wide: true, extras: 1 }), 'Wide');
    assert.equal(tag({ noBall: true, extras: 1 }), 'No ball');
    assert.equal(tag({ byes: 2, byeKind: 'leg bye', extras: 2 }), '2 leg byes');
  });
});
