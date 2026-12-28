import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { newSeason, aiXI, startFixture, tossFor, playNextOver, standsIn, trackedTo, type BallRecord, type MatchState, type TrackedBall } from '../src/engine/index.ts';
import { graphicContext, graphicFor, graphicHtml, pitchPoint, type GraphicContext } from '../visualiser/tvgraphics.ts';

const teams = { batting: { short: 'NSW', colour: '#59a5e8' }, bowling: { short: 'SA', colour: '#d33' } };

describe('the ball track behind the replay graphics', () => {
  const s = newSeason(4, 0);
  const f = s.fixtures[0];
  const start = () => startFixture(s, f, [aiXI(s, f, f.home), aiXI(s, f, f.away)], tossFor(s, f), { keepReplays: true });
  let m: MatchState = start();
  const seen: { innings: number; ball: BallRecord }[] = [];
  while (m.inningsNo < 2 && !m.result) {
    const innings = m.inningsNo;
    m = playNextOver(m, {});
    seen.push(...m.lastOver!.balls.map((ball) => ({ innings, ball })));
  }

  it('has every ball, and adds up to the scorecard', () => {
    assert.equal(m.track!.balls.length, seen.length);
    for (const innings of [0, 1]) {
      const lastBall = seen.filter((x) => x.innings === innings).at(-1)!.ball;
      const balls = trackedTo(m.track, innings, lastBall)!;
      const sum = m.summaries[innings];
      assert.equal(balls.reduce((n, b) => n + b.runs + b.extras, 0), sum.runs);
      assert.equal(balls.filter((b) => b.out).length, sum.wickets);
      for (const [name, c] of Object.entries(sum.card)) assert.equal(balls.filter((b) => b.striker === name).reduce((n, b) => n + b.runs, 0), c.runs, name);
      for (const [name, g] of Object.entries(sum.figures)) {
        const mine = balls.filter((b) => b.bowler === name);
        assert.equal(mine.reduce((n, b) => n + b.conceded, 0), g.runs, name);
        assert.equal(mine.filter((b) => b.bowlersWicket).length, g.wickets, name);
      }
    }
  });
  it('finds each ball, wides and all, and stops there', () => {
    for (const innings of [0, 1]) seen.filter((x) => x.innings === innings).forEach(({ ball }, i) => {
      const got = trackedTo(m.track, innings, ball)!;
      assert.ok(got, ball.label);
      assert.equal(got.length, i + 1, ball.label);
    });
  });
  it('splits the innings into partnerships that add up to the total', () => {
    const lastBall = seen.filter((x) => x.innings === 0).at(-1)!.ball;
    const stands = standsIn(trackedTo(m.track, 0, lastBall)!);
    assert.equal(stands.reduce((n, x) => n + x.runs, 0), m.summaries[0].runs);
    assert.equal(stands.filter((x) => x.out).length, m.summaries[0].wickets);
    for (const x of stands) assert.equal(x.batters.reduce((n, b) => n + b.runs, 0) + x.extras, x.runs);
  });
  it('stays small enough for the save, and comes back from it the same', () => {
    assert.ok(JSON.stringify(m.track).length / m.track!.balls.length < 70);
    const back = JSON.parse(JSON.stringify(m)) as MatchState;
    const { innings, ball } = seen.at(-1)!;
    assert.deepEqual(trackedTo(back.track, innings, ball), trackedTo(m.track, innings, ball));
  });
  it('changes nothing about the match, and is left out of matches nobody watches', () => {
    let a = start(), b: MatchState = { ...start(), keepReplays: false };
    for (let i = 0; i < 12; i++) { a = playNextOver(a, {}); b = playNextOver(b, {}); }
    assert.deepEqual(a.summaries, b.summaries);
    assert.equal(b.track, undefined);
  });
  it('draws all three graphics through the match, before and after the ball counts', () => {
    for (const { innings, ball } of seen.filter((_, i) => i % 7 === 0 || i < 20)) for (const current of [true, false]) {
      const c = graphicContext(m.track, innings, ball, current, { teams })!;
      for (const k of ['wheel', 'pitch', 'stands'] as const) assert.doesNotMatch(graphicHtml(k, c), /NaN|undefined|Infinity/);
    }
  });
  it('has nothing for a match saved before balls were tracked', () => {
    assert.equal(graphicContext(undefined, 0, seen[0].ball, true, { teams }), null);
  });
});

describe('choosing the graphic', () => {
  const ball = (o: Partial<TrackedBall>): TrackedBall => ({ innings: 0, label: '0.1', bowler: 'B Bowler', striker: 'A One', nonStriker: 'A Two', hand: 'right', runs: 0, extras: 0, conceded: 0, legal: true, boundary: 0, bowlersWicket: false, ...o });
  const pick = (balls: TrackedBall[]) => graphicFor({ balls, ball: balls.at(-1)!, current: true, teams } as GraphicContext);
  const four = ball({ runs: 4, boundary: 4 });
  it('shows the wagon wheel for runs and the pitch map for a wicket', () => {
    assert.equal(pick([four]), 'wheel');
    assert.equal(pick([four, ball({ out: 'A One', bowlersWicket: true })]), 'pitch');
  });
  it('shows partnerships when a big stand is broken, or for a run-out', () => {
    assert.equal(pick([...Array(8).fill(four), ball({ out: 'A One', bowlersWicket: true })]), 'stands');
    assert.equal(pick([ball({ out: 'A Two' })]), 'stands');
  });
  it('starts a new stand when somebody retires hurt', () => {
    const st = standsIn([four, ball({ nonStriker: 'A Three', runs: 1 })]);
    assert.deepEqual(st.map((x) => [x.runs, x.out, x.batters.map((b) => b.name)]), [[4, undefined, ['A One', 'A Two']], [1, undefined, ['A One', 'A Three']]]);
  });
  it('puts a right-hander\u2019s off side on the left of the pitch map, and shorter balls nearer', () => {
    assert.ok(pitchPoint(6, 0.4)[0] < 100);
    assert.ok(pitchPoint(10, 0)[1] > pitchPoint(5, 0)[1]);
  });
});
