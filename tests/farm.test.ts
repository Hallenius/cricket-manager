import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_WEATHER, FRESH, PITCH_PRESETS, SAMPLE_BATTERS, SAMPLE_BOWLERS, ballAfterOvers, createPitch, farmer, simulateOver,
  type InningsState, type MatchConditions,
} from '../src/engine/index.ts';

const conditions: MatchConditions = { pitch: createPitch(PITCH_PRESETS['Balanced (day 1)']), weather: DEFAULT_WEATHER, ball: ballAfterOvers(2) };
const elite = SAMPLE_BATTERS[0];
const tail = { ...SAMPLE_BATTERS[0], name: 'Tail', skill: 3 };
const state = (extra: Partial<InningsState>): InningsState => ({
  bowler: SAMPLE_BOWLERS[1], bowlerCondition: FRESH, strategy: 'Standard Test plan', atCrease: [elite, tail], toCome: Array(30).fill(tail), intent: 'balanced',
  runs: 0, wickets: 0, overs: 10, brand: 'Dukes', ...extra,
});

describe('farming the strike', () => {
  it('knows who shields whom', () => {
    assert.equal(farmer(elite, tail), 1);
    assert.equal(farmer(tail, elite), -1);
    assert.equal(farmer(elite, elite), 0);
  });
  it('the set batter faces more of the bowling when farming', { timeout: 120000 }, () => {
    const share = (farmStrike: boolean) => {
      let mine = 0, all = 0;
      for (let o = 0; o < 60; o++) {
        const r = simulateOver(state({ farmStrike }), 900 + o, { conditions });
        for (const b of r.balls) { all++; if (b.striker === elite.name) mine++; }
      }
      return mine / all;
    };
    const off = share(false), on = share(true);
    assert.ok(on > off, `farming ${on.toFixed(2)} vs not ${off.toFixed(2)}`);
  });
});

describe('a bowling plan for each batter', () => {
  it('uses the plan set for the batter on strike', () => {
    const plain = simulateOver(state({ atCrease: [elite, elite] }), 77, { conditions });
    const vs = simulateOver(state({ atCrease: [elite, elite], strategyByPair: { [`${SAMPLE_BOWLERS[1].name}|${elite.name}`]: 'Short-ball barrage' } }), 77, { conditions });
    const short = (r: typeof plain) => r.balls.filter((b) => b.choice.ball.type === 'bouncer' || b.choice.lengthM > 9).length;
    assert.ok(short(vs) > short(plain), `${short(vs)} vs ${short(plain)}`);
  });
});

describe('one plan for a batter against every bowler', () => {
  it('applies a "*|batter" plan to whichever bowler is on, ahead of that bowler\'s own', async () => {
    const { pairPlans } = await import('../src/engine/match/match.ts');
    const plans = { 'p1|Smith': 'Dry up runs', '*|Jones': 'Short-ball barrage', 'p2|Jones': 'Dry up runs' };
    assert.deepEqual(pairPlans(plans, 'p1', 'Ann'), { 'Ann|Smith': 'Dry up runs', 'Ann|Jones': 'Short-ball barrage' });
    assert.deepEqual(pairPlans(plans, 'p2', 'Bea'), { 'Bea|Jones': 'Short-ball barrage' });
  });
});
