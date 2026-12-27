import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  BOWLING_STRATEGIES, DEFAULT_MENTAL, DEFAULT_WEATHER, FIELDS, FRESH, PITCH_PRESETS, SAMPLE_BATTERS, SAMPLE_BOWLERS, ballAfterOvers, chooseBall, createPitch, fieldWarnings, isSpin, bowlerStyle,
  lineToField, simulateOver, strategiesFor, withTargetArea, type AiContext, type FielderSpot, type InningsState,
} from '../src/engine/index.ts';

const PACE = 'Tie up an end', SPIN = 'Spin: tie up an end';
const quick = SAMPLE_BOWLERS[1], spinner = SAMPLE_BOWLERS[6];
const at = (az: number, d = 26): FielderSpot => ({ name: `man at ${az}`, az, d });
const K = { name: 'the keeper', az: 179, d: 17 }, B = { name: 'the bowler', az: -4, d: 19 };
const offSide = [K, B, at(115), at(95), at(75), at(55), at(35), at(14), at(-14), at(-55), at(-150, 58)];
const legSide = [K, B, at(75), at(14), at(-14), at(-35), at(-55), at(-75), at(-95), at(-100, 62), at(-150, 58)];
const ctx = (field?: FielderSpot[], mental = {}): AiContext => ({ ballInOver: 1, history: [], batterHand: 'right', ballOvers: 30, field, mental: { ...DEFAULT_MENTAL, ...mental } });
const N = 400;
const picks = (name: string, field?: FielderSpot[], mental = {}, strategy = BOWLING_STRATEGIES[name]) =>
  Array.from({ length: N }, (_, i) => chooseBall(strategy, name === SPIN ? spinner : quick, ctx(field, mental), i));
const line = (c: ReturnType<typeof picks>) => { const on = c.filter((x) => !x.offPlan); return on.reduce((a, x) => a + x.lineOffM, 0) / on.length; };

describe('Tie up an end', () => {
  it('pace and spin each have one, with a legal field of their own', () => {
    for (const b of SAMPLE_BOWLERS) assert.ok(strategiesFor(b).some((s) => s.name === (isSpin(bowlerStyle(b)) ? SPIN : PACE)), b.name);
    for (const n of [PACE, SPIN]) {
      assert.deepEqual(fieldWarnings(FIELDS[BOWLING_STRATEGIES[n].field]), []);
      assert.equal(lineToField(FIELDS[BOWLING_STRATEGIES[n].field]), 0, 'its own field needs no shift');
    }
  });

  it('bowls to the field: wider when the off side is packed, straighter when the leg side is', () => {
    for (const n of [PACE, SPIN]) {
      const [off, none, leg] = [line(picks(n, offSide)), line(picks(n)), line(picks(n, legSide))];
      assert.ok(off > none + 0.08 && leg < none - 0.08, `${n}: ${leg} ${none} ${off}`);
    }
    assert.ok(Math.abs(line(picks('Dry up runs', offSide)) - line(picks('Dry up runs', legSide))) < 1e-9, 'other plans ignore it');
  });

  it('a line the manager asks for wins over the field', () => {
    const s = withTargetArea(BOWLING_STRATEGIES[PACE], { line: 'straight' });
    assert.equal(line(picks(PACE, offSide, {}, s)), line(picks(PACE, legSide, {}, s)));
  });

  it('sticks to the job: a maverick wanders far less than on another plan', () => {
    const wild = { teamwork: 3, leadership: 3, aggression: 18 };
    const off = (n: string) => picks(n, undefined, wild).filter((c) => c.offPlan || c.ball.type === 'bouncer').length;
    assert.ok(off(PACE) < 0.5 * off('Dry up runs'), `${off(PACE)} v ${off('Dry up runs')}`);
  });

  it('goes for fewer runs than the attacking plans', { timeout: 120000 }, () => {
    const conditions = { pitch: createPitch(PITCH_PRESETS['Balanced (day 1)']), weather: DEFAULT_WEATHER, ball: ballAfterOvers(30) };
    const bat = SAMPLE_BATTERS[1];
    const cost = (strategy: string, bowler: typeof quick) => {
      let runs = 0;
      for (let seed = 1; seed <= 120; seed++) runs += simulateOver({
        bowler, bowlerCondition: { ...FRESH, confidence: 0.5 }, strategy, atCrease: [bat, { ...bat, name: 'Other' }], toCome: Array(12).fill(bat), intent: 'balanced', runs: 100, wickets: 2, overs: 30, brand: 'Kookaburra',
        captain: { leadership: 14, decisions: 18, tactical: 18 },
      } as InningsState, seed, { conditions }).runs;
      return runs;
    };
    assert.ok(cost(PACE, quick) < 0.9 * cost('Attack the stumps', quick));
    assert.ok(cost(SPIN, spinner) < 0.9 * cost('Spin: flight it, attack the stumps', spinner));
  });
});
