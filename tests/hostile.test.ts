import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_WEATHER, FRESH, PITCH_PRESETS, SAMPLE_BATTERS, SAMPLE_BOWLERS, ballAfterOvers, createPitch, simulateOver,
  type InningsState, type MatchConditions,
} from '../src/engine/index.ts';

const conditions: MatchConditions = { pitch: createPitch(PITCH_PRESETS['Balanced (day 1)']), weather: DEFAULT_WEATHER, ball: ballAfterOvers(10) };
const bat = SAMPLE_BATTERS[1];
const state = (strategy: string): InningsState => ({
  bowler: SAMPLE_BOWLERS[0], bowlerCondition: FRESH, strategy, atCrease: [bat, { ...bat, name: 'Other' }], toCome: Array(30).fill(bat), intent: 'balanced',
  runs: 0, wickets: 0, overs: 10, brand: 'Dukes',
});

describe('hostile bowling', () => {
  it('a short-ball barrage rattles batters more than a normal plan', { timeout: 120000 }, () => {
    const heat = (strategy: string) => {
      let t = 0;
      for (let o = 0; o < 20; o++) { const r = simulateOver(state(strategy), 300 + o, { conditions }); t += Object.values(r.after.hostility ?? {}).reduce((a, b) => a + b, 0); }
      return t;
    };
    const barrage = heat('Short-ball barrage'), plain = heat('Standard Test plan');
    assert.ok(barrage > plain * 1.5, `barrage ${barrage.toFixed(2)} vs plain ${plain.toFixed(2)}`);
  });
});
