import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  BOWLING_STRATEGIES, DEFAULT_MENTAL, DEFAULT_WEATHER, FRESH, PITCH_PRESETS, SAMPLE_BATTERS, SAMPLE_BOWLERS, ballAfterOvers, brokenSetUpKnock, chooseBall,
  createPitch, dotPressure, setupTrapIndex, simulateOver,
  type InningsState, type MatchConditions,
} from '../src/engine/index.ts';

const conditions: MatchConditions = { pitch: createPitch(PITCH_PRESETS['Balanced (day 1)']), weather: DEFAULT_WEATHER, ball: ballAfterOvers(3) };
const bat = SAMPLE_BATTERS[1];
const swing = 'Swing set-up (away, away, in)';
const state = (strategy: string): InningsState => ({
  bowler: SAMPLE_BOWLERS[1], bowlerCondition: { ...FRESH, confidence: 0.5 }, strategy, atCrease: [bat, { ...bat, name: 'Other' }], toCome: Array(30).fill(bat),
  intent: 'balanced', runs: 0, wickets: 0, overs: 3, brand: 'Dukes',
});

describe('dot-ball pressure', () => {
  it('builds at both ends: the team squeeze and maidens in a row add to a batter\'s own dots', () => {
    assert.equal(dotPressure(6), 6 / 18);
    assert.ok(dotPressure(2, 14) > dotPressure(2), 'balls without a run at the other end still squeeze');
    assert.equal(dotPressure(6, 6), dotPressure(6), 'their own dots are not counted twice');
    assert.ok(dotPressure(4, 16, 3) > dotPressure(4, 16, 1), 'each maiden in a row after the first adds more');
    assert.equal(dotPressure(40, 60, 8), 1);
  });

  it('simulateOver carries the squeeze between overs: scoreless balls and maidens in a row', { timeout: 60000 }, () => {
    for (let seed = 1; seed < 60; seed++) {
      const r = simulateOver(state('Dry up runs'), seed, { conditions });
      const last = [...r.balls].reverse().findIndex((b) => b.outcome.runs + b.outcome.extras > 0);
      assert.equal(r.after.scoreless, last < 0 ? r.balls.length : last, `seed ${seed}`);
      assert.equal(r.after.maidensInRow, r.maiden ? 1 : 0);
    }
  });
});

describe('a single interrupting a set-up', () => {
  it('the trap ball is the inswinger after the outswingers', () => {
    assert.equal(setupTrapIndex(BOWLING_STRATEGIES[swing]), 3);
    assert.equal(setupTrapIndex(BOWLING_STRATEGIES['Dry up runs']), -1);
  });

  it('each batter has their own place in the set-up', () => {
    const s = BOWLING_STRATEGIES[swing];
    const c = chooseBall(s, SAMPLE_BOWLERS[1], { ballInOver: 4, setupStep: 1, history: [], batterHand: 'right', ballOvers: 3, mental: { ...DEFAULT_MENTAL, teamwork: 20, leadership: 20 } }, 3);
    assert.equal(c.ball, s.sequence![1]);
    assert.equal(c.setupStep, 1);
  });

  it('a single mid set-up pauses it: the new batter starts from ball one, and the bowler\'s confidence takes a knock', { timeout: 120000 }, () => {
    let breaks = 0;
    for (let seed = 1; seed < 80; seed++) {
      const r = simulateOver(state(swing), seed, { conditions });
      const i = r.balls.findIndex((b) => b.brokeSetUp);
      if (i < 0) continue;
      breaks++;
      const next = r.balls[i + 1];
      // The new batter gets ball one of their own set-up (unless the bowler went off-plan or a boundary restarted it, which is ball one too).
      const fresh = next && !r.balls.slice(0, i + 1).some((b) => b.striker === next.striker);
      if (fresh && next.striker !== r.balls[i].striker && !next.choice.offPlan && !next.choice.reason.includes('frustrated')) assert.equal(next.choice.setupStep, 0, `seed ${seed}`);
      assert.ok(r.after.bowlerCondition.brokenSetUps! > 0);
      assert.ok(r.balls[i].commentary.includes('breaks up the set-up'));
    }
    assert.ok(breaks >= 5, `only ${breaks} broken set-ups in 80 overs`);
  });

  it('broken set-ups sting more as they pile up; Composure softens it', () => {
    const calm = { ...DEFAULT_MENTAL, composure: 20 }, edgy = { ...DEFAULT_MENTAL, composure: 1 };
    assert.ok(brokenSetUpKnock(edgy, 3) > brokenSetUpKnock(edgy, 0));
    assert.ok(brokenSetUpKnock(calm, 2) < brokenSetUpKnock(edgy, 2));
  });

  it('a frustrated bowler with poor Decisions sometimes skips straight to the trap ball', () => {
    const s = BOWLING_STRATEGIES[swing];
    const m = { ...DEFAULT_MENTAL, decisions: 1, teamwork: 20, leadership: 20 };
    const trap = (broken: number) => Array.from({ length: 400 }, (_, i) =>
      chooseBall(s, SAMPLE_BOWLERS[1], { ballInOver: 0, setupStep: 0, brokenSetUps: broken, history: [], batterHand: 'right', ballOvers: 3, mental: m }, i)).filter((c) => c.setupStep === 3).length;
    assert.equal(trap(0), 0);
    assert.ok(trap(4) > 40, `${trap(4)}`);
  });
});
