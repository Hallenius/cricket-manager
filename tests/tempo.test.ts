import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_MENTAL, DEFAULT_WEATHER, FRESH, PITCH_PRESETS, SAMPLE_BATTERS, SAMPLE_BOWLERS, createPitch, handEye, simulateOver, tempoLevel,
  type InningsState, type MockBatter,
} from '../src/engine/index.ts';

const bat = (o: Partial<MockBatter> = {}, m: Partial<typeof DEFAULT_MENTAL> = {}): MockBatter => ({ name: 'x', hand: 'right', heightM: 1.8, skill: 12, power: 12, mental: { ...DEFAULT_MENTAL, ...m }, ...o });
const conditions = { pitch: createPitch(PITCH_PRESETS['Balanced (day 1)']), weather: DEFAULT_WEATHER };

describe('batting tempo', () => {
  it('the approaches run from survive to reckless', () => {
    const b = bat();
    const lv = (['survive', 'defensive', 'natural', 'attacking', 'reckless'] as const).map((a) => tempoLevel({ approach: a }, b, false));
    for (let i = 1; i < lv.length; i++) assert.ok(lv[i] > lv[i - 1], lv.join(','));
  });
  it('natural game follows the batter\u2019s Aggression', () => {
    assert.ok(tempoLevel({ approach: 'natural' }, bat({}, { aggression: 19 }), false) > tempoLevel({ approach: 'natural' }, bat({}, { aggression: 3 }), false) + 0.4);
  });
  it('a target run rate pushes on when behind it (more for aggressive batters) and eases off when ahead', () => {
    const t = { targetRunRate: 4 };
    const calm = bat({}, { aggression: 4 });
    const fiery = bat({}, { aggression: 19 });
    assert.ok(tempoLevel(t, calm, false, 2) > tempoLevel(t, calm, false, 4));
    assert.ok(tempoLevel(t, calm, false, 6) < tempoLevel(t, calm, false, 4));
    assert.ok(tempoLevel(t, fiery, false, 2) > tempoLevel(t, calm, false, 2));
  });
});

describe('Technique and Anticipation', () => {
  it('either one at 20 carries a batter; both is best', () => {
    const t20 = handEye(bat({ technique: 20 }, { anticipation: 3 }));
    const a20 = handEye(bat({ technique: 3 }, { anticipation: 20 }));
    const both = handEye(bat({ technique: 20 }, { anticipation: 20 }));
    const neither = handEye(bat({ technique: 3 }, { anticipation: 3 }));
    assert.ok(Math.abs(t20 - a20) < 1e-9 && t20 > 0.75 && both > t20 && neither < 0.15);
  });
});

describe('the innings', () => {
  const base = (o: Partial<InningsState> = {}): InningsState => ({
    bowler: SAMPLE_BOWLERS[1], bowlerCondition: FRESH, strategy: 'Standard Test plan', atCrease: [SAMPLE_BATTERS[0], SAMPLE_BATTERS[2]], toCome: [...SAMPLE_BATTERS.slice(3)],
    intent: 'balanced', runs: 0, wickets: 0, overs: 0, brand: 'Dukes', ...o,
  });
  it('each batter can have their own approach against a bowler', () => {
    const a = SAMPLE_BATTERS[0].name; const b = SAMPLE_BATTERS[2].name; const bw = SAMPLE_BOWLERS[1].name;
    const r = simulateOver(base({ tempo: { approach: 'natural' }, tempoByPair: { [`${a}|${bw}`]: { approach: 'reckless' }, [`${b}|${bw}`]: { approach: 'survive' } } }), 3, { conditions });
    for (const ball of r.balls) {
      if (ball.striker === a) assert.equal(ball.shot.intent, 'attack');
      if (ball.striker === b) assert.equal(ball.shot.intent, 'survive');
    }
  });
  it('bowlers change ends every over', () => {
    const r = simulateOver(base({ otherEnd: { bowler: SAMPLE_BOWLERS[6], bowlerCondition: FRESH, strategy: 'Spin: dry, flat and quick' } }), 3, { conditions });
    assert.equal(r.balls[0].bowler, SAMPLE_BOWLERS[1].name);
    assert.equal(r.after.bowler.name, SAMPLE_BOWLERS[6].name);
    assert.equal(r.after.otherEnd?.bowler.name, SAMPLE_BOWLERS[1].name);
  });
  it('takes the new ball after 80 overs', () => {
    const r = simulateOver(base({ overs: 81 }), 3, { conditions });
    assert.equal(r.after.newBallAt, 81);
  });
  it('keeps a scorecard', () => {
    const r = simulateOver(base(), 5, { conditions });
    const card = r.after.card!;
    const faced = Object.values(card).reduce((s, c) => s + c.balls, 0);
    const runs = Object.values(card).reduce((s, c) => s + c.runs, 0);
    assert.ok(faced >= 6);
    assert.equal(runs, r.balls.reduce((s, b) => s + b.outcome.runs, 0));
  });
});
