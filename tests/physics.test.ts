import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  BATTER_STUMPS_X, DEFAULT_WEATHER, DELIVERY_PRESETS, PITCH_PRESETS, ballAfterOvers, createPitch, DEFAULT_WEAR,
  simulateDelivery, type DeliveryInput, type MatchConditions,
} from '../src/engine/index.ts';

const balanced = createPitch(PITCH_PRESETS['Balanced (day 1)']);
const cond = (over: Partial<MatchConditions> = {}): MatchConditions => ({
  pitch: balanced, weather: DEFAULT_WEATHER, ball: ballAfterOvers(0), ...over,
});
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const sd = (xs: number[]) => { const m = mean(xs); return Math.sqrt(mean(xs.map((x) => (x - m) ** 2))); };
const runMany = (input: DeliveryInput, c: MatchConditions, n = 200) => {
  const r0 = simulateDelivery(input, c, 0, { deterministic: true, sampleEvery: 0 });
  const fixed = { ...input, target: undefined, elevationDeg: r0.release.elevationDeg, azimuthDeg: r0.release.azimuthDeg };
  return Array.from({ length: n }, (_, i) => simulateDelivery(fixed, c, i + 1, { sampleEvery: 0 }));
};
const P = DELIVERY_PRESETS;

describe('calibration targets from the research report', () => {
  const seamers = runMany(P['Upright seam, good length'], cond());

  it('pace ratio off the pitch averages 0.85-0.93', () => {
    const m = mean(seamers.map((r) => r.bounces[0].paceRatio));
    assert.ok(m >= 0.85 && m <= 0.93, `pace ratio ${m}`);
  });

  it('bounce angle ratio averages 0.57-0.76', () => {
    const m = mean(seamers.map((r) => r.bounces[0].bounceAngleRatio));
    assert.ok(m >= 0.57 && m <= 0.76, `bounce ratio ${m}`);
  });

  it('fast balls slide through the bounce', () => {
    assert.ok(seamers.every((r) => !r.bounces[0].gripped));
  });

  it('seam movement averages 0.4-1.1° on a balanced pitch and more on a green seamer', () => {
    const m = mean(seamers.map((r) => Math.abs(r.bounces[0].seamDeflectionDeg)));
    assert.ok(m >= 0.4 && m <= 1.1, `seam ${m}`);
    const green = runMany(P['Upright seam, good length'], cond({ pitch: createPitch(PITCH_PRESETS['Green seamer']) }));
    const mg = mean(green.map((r) => Math.abs(r.bounces[0].seamDeflectionDeg)));
    assert.ok(mg > m * 1.3 && mg < 2, `green seam ${mg}`);
  });

  it('a 150 km/h full toss loses about 10% of its speed in the air by the batter', () => {
    const input: DeliveryInput = { ...P['Yorker'], speedKph: 150, target: undefined, elevationDeg: -1.5, azimuthDeg: -0.8 };
    const r = simulateDelivery(input, cond(), 1);
    assert.ok(r.atPoppingCrease, 'reaches the crease');
    const loss = 1 - r.atPoppingCrease!.speedKph / 150;
    assert.ok(loss > 0.08 && loss < 0.12, `loss ${loss}`);
  });

  it('at 140 km/h a good-length ball pitches after ~0.4 s and reaches the batter in ~0.5 s', () => {
    const r = simulateDelivery({ ...P['Upright seam, good length'], speedKph: 140 }, cond(), 1);
    assert.ok(r.bounces[0].t > 0.36 && r.bounces[0].t < 0.45, `pitch t ${r.bounces[0].t}`);
    const t = r.atPoppingCrease!.t;
    assert.ok(t > 0.48 && t < 0.6, `crease t ${t}`);
  });

  it('a new-ball swing bowler moves it 0.2-0.5 m by the stumps', () => {
    const rs = runMany(P['Outswinger (new ball)'], cond(), 60);
    const m = mean(rs.map((r) => r.air.swingM));
    assert.ok(m > 0.2 && m < 0.5, `swing ${m}`);
  });

  it('a stock off-break turns 2-5° on a balanced pitch, more on a dusty turner', () => {
    const rs = runMany(P['Off-break'], cond(), 100);
    const m = -mean(rs.map((r) => r.bounces[0].deviationDeg));
    assert.ok(m >= 2 && m <= 5, `turn ${m}`);
    const dusty = runMany(P['Off-break'], cond({ pitch: createPitch(PITCH_PRESETS['Dusty turner (day 4)']) }), 100);
    const md = -mean(dusty.map((r) => r.bounces[0].deviationDeg));
    assert.ok(md > m * 1.3, `dusty turn ${md} vs ${m}`);
  });
});

describe('direction conventions (+y = bowler\'s left = right-hander\'s off side)', () => {
  it('to a right-hander the outswinger moves to +y (off), the inswinger to -y (leg)', () => {
    const out = simulateDelivery(P['Outswinger (new ball)'], cond(), 1, { deterministic: true });
    const inn = simulateDelivery(P['Inswinger (new ball)'], cond(), 1, { deterministic: true });
    assert.ok(out.air.swingM > 0.15);
    assert.ok(inn.air.swingM < -0.15);
  });

  it('only a very old ball on a dry, abrasive pitch reverses', () => {
    const fast = (overs: number, pitchAbrasion: number) => simulateDelivery(P['Reverse swing (old ball)'], cond({ ball: ballAfterOvers(overs, { ...DEFAULT_WEAR, pitchAbrasion }) }), 1, { deterministic: true });
    assert.ok(fast(55, 0.4).air.regimeAtRelease >= 0, 'not on a normal pitch');
    assert.ok(fast(25, 0.9).air.regimeAtRelease >= 0, 'not with a 25-over ball');
    assert.ok(fast(65, 0.9).air.regimeAtRelease < 0, 'yes: old ball, dry pitch');
  });

  it('an old ball reverses toward the shiny side at 143 km/h but swings conventionally at 120', () => {
    const old = cond({ ball: ballAfterOvers(65, { ...DEFAULT_WEAR, pitchAbrasion: 0.9 }) });
    const fast = simulateDelivery(P['Reverse swing (old ball)'], old, 1, { deterministic: true });
    assert.ok(fast.air.regimeAtRelease < 0, 'reverse regime');
    assert.ok(fast.air.swingM < -0.1, `toward shiny (-y): ${fast.air.swingM}`);
    const slow = simulateDelivery({ ...P['Reverse swing (old ball)'], speedKph: 115 }, old, 1, { deterministic: true });
    assert.ok(slow.air.swingM > 0.05, `toward rough (+y): ${slow.air.swingM}`);
  });

  it('a new ball does not reverse at 135 km/h', () => {
    const r = simulateDelivery({ ...P['Inswinger (new ball)'], speedKph: 135 }, cond(), 1, { deterministic: true });
    assert.ok(r.air.regimeAtRelease > 0.5);
  });

  it('to a right-hander the off-break turns to -y (leg) and leg-break to +y; drift is the opposite way', () => {
    const off = simulateDelivery(P['Off-break'], cond(), 1, { deterministic: true });
    const leg = simulateDelivery(P['Leg-break'], cond(), 1, { deterministic: true });
    assert.ok(off.bounces[0].deviationDeg < -1 && off.air.driftM > 0);
    assert.ok(leg.bounces[0].deviationDeg > 1 && leg.air.driftM < 0);
  });

  it('topspin dips: same launch lands shorter than backspin', () => {
    const base = { ...P['Topspinner'], target: undefined, elevationDeg: 4, azimuthDeg: -1 };
    const top = simulateDelivery(base, cond(), 1, { deterministic: true });
    const back = simulateDelivery({ ...base, spin: { backRps: 22, turnRps: 0, sideRps: 0 } }, cond(), 1, { deterministic: true });
    assert.ok(top.bounces[0].position.x < back.bounces[0].position.x - 0.5);
  });
});

describe('engine behaviour', () => {
  it('is deterministic for a given seed', () => {
    const a = simulateDelivery(P['Wobble seam'], cond(), 42);
    const b = simulateDelivery(P['Wobble seam'], cond(), 42);
    assert.deepEqual(a.final, b.final);
  });

  it('aims to within 1 cm of the target when nothing random happens', () => {
    for (const [name, input] of Object.entries(P)) {
      const r = simulateDelivery(input, cond(), 1, { deterministic: true });
      const b = r.bounces[0];
      assert.ok(Math.abs(BATTER_STUMPS_X - b.position.x - input.target!.lengthM) < 0.01, `${name} length`);
      assert.ok(Math.abs(b.position.y - input.target!.lineM) < 0.01, `${name} line`);
    }
  });

  it('thin hot air (altitude 1500 m, 35 °C) loses less speed', () => {
    const hot = { ...DEFAULT_WEATHER, temperatureC: 35, pressureHpa: 850 };
    const a = simulateDelivery(P['Yorker'], cond(), 1, { deterministic: true });
    const b = simulateDelivery(P['Yorker'], cond({ weather: hot }), 1, { deterministic: true });
    assert.ok(b.air.speedLossPct < a.air.speedLossPct - 1);
  });

  it('a crosswind pushes the ball sideways', () => {
    const wind = { ...DEFAULT_WEATHER, windSpeedMs: 6, windToDeg: 90 };
    const r = simulateDelivery({ ...P['Upright seam, good length'], target: undefined, elevationDeg: -7, azimuthDeg: -1.7 }, cond({ weather: wind }), 1, { deterministic: true });
    assert.ok(r.air.windM > 0.05, `wind ${r.air.windM}`);
  });

  it('an old ball swings less conventionally than a new one', () => {
    const n = simulateDelivery(P['Outswinger (new ball)'], cond(), 1, { deterministic: true });
    const o = simulateDelivery({ ...P['Outswinger (new ball)'], seam: { ...P['Outswinger (new ball)'].seam, shinySide: 'left' } }, cond({ ball: ballAfterOvers(40, { brand: 'Kookaburra', pitchAbrasion: 0.4, outfieldAbrasion: 0.4, polishing: 0 }) }), 1, { deterministic: true });
    assert.ok(Math.abs(o.air.swingM) < Math.abs(n.air.swingM));
  });

  it('conventional swing dies away as the ball gets old, however scuffed one side is', () => {
    // 108 km/h is below the speed where a worn ball stops swinging, with the rough side on the off to help the ball away.
    const at = (overs: number, pitchAbrasion: number) => {
      const p = P['Outswinger (new ball)'];
      const r = simulateDelivery({ ...p, speedKph: 108, seam: { ...p.seam, shinySide: 'right' } }, cond({ ball: ballAfterOvers(overs, { ...DEFAULT_WEAR, pitchAbrasion }) }), 1, { deterministic: true });
      assert.ok(r.air.regimeAtRelease >= 0);
      return Math.abs(r.air.swingM);
    };
    for (const ab of [0.3, 0.5]) {
      const [fresh, mid, old] = [0, 25, 66].map((o) => at(o, ab));
      assert.ok(fresh > mid && mid > old, `${fresh} ${mid} ${old}`);
      assert.ok(old < 0.4 * fresh && old < 0.15, `old ${old}, new ${fresh}`);
    }
  });

  it('a day-5 pitch bounces less consistently than day 1', () => {
    const input = P['Upright seam, good length'];
    const d1 = runMany(input, cond(), 150).map((r) => r.atPoppingCrease?.z ?? 0);
    const d5 = runMany(input, cond({ pitch: createPitch(PITCH_PRESETS['Worn day 5']) }), 150).map((r) => r.atPoppingCrease?.z ?? 0);
    assert.ok(sd(d5) > sd(d1) * 1.5, `${sd(d5)} vs ${sd(d1)}`);
  });

  it('simulates a full Test worth of deliveries quickly', () => {
    const t0 = performance.now();
    for (let i = 0; i < 2700; i++) simulateDelivery({ ...P['Upright seam, good length'], target: undefined, elevationDeg: -7, azimuthDeg: -1.7 }, cond({ params: { dt: 0.001 } }), i, { sampleEvery: 0 });
    const ms = performance.now() - t0;
    assert.ok(ms < 8000, `${ms} ms`);
    console.log(`  2,700 deliveries in ${ms.toFixed(0)} ms`);
  });
});
