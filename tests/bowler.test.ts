import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  BATTER_STUMPS_X, DEFAULT_WEATHER, LENGTH_PLANS, chooseTarget, simulateDelivery, PITCH_PRESETS, SAMPLE_BOWLERS, ballAfterOvers, bowl, createPitch,
  FRESH, bowlerTopSpeedKph, drainForDelivery, planDelivery, recover, topSpeedKph, type Bowler, type DeliveryRequest, type PaceDeliveryType,
} from '../src/engine/index.ts';

const cond = { pitch: createPitch(PITCH_PRESETS['Balanced (day 1)']), weather: DEFAULT_WEATHER, ball: ballAfterOvers(2) };
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const sd = (xs: number[]) => { const m = mean(xs); return Math.sqrt(mean(xs.map((x) => (x - m) ** 2))); };
const swing = SAMPLE_BOWLERS[1];
const req = (type: PaceDeliveryType, batter: 'right' | 'left' = 'right'): DeliveryRequest => ({ type, batter, wicket: 'over' });
// Movement measured toward the batter's off side.
const offSign = (batter: 'right' | 'left') => (batter === 'right' ? 1 : -1);
const many = (b: Bowler, r: DeliveryRequest, n = 60) => Array.from({ length: n }, (_, i) => bowl(b, r, cond, i + 1));

const iqr = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(0.75 * (s.length - 1))] - s[Math.floor(0.25 * (s.length - 1))]; };

describe('attributes', () => {
  it('Pace maps to the agreed speeds', () => {
    assert.equal(Math.round(topSpeedKph(20)), 160);
    assert.equal(Math.round(topSpeedKph(17)), 150);
    assert.ok(topSpeedKph(14) >= 138 && topSpeedKph(14) < 145);
    assert.equal(Math.round(topSpeedKph(11)), 130);
    assert.ok(topSpeedKph(3) < 95);
  });

  it('higher Control gives a tighter spread of lengths and lines', () => {
    const base = SAMPLE_BOWLERS[3];
    const good = { ...base, technical: { ...base.technical, control: 19 } };
    const poor = { ...base, technical: { ...base.technical, control: 5 } };
    const spread = (b: Bowler) => Array.from({ length: 200 }, (_, i) => planDelivery(b, req('stock'), i).executed);
    // Interquartile range: the typical spread, not the odd loose ball.
    assert.ok(iqr(spread(good).map((e) => e.lengthM)) < iqr(spread(poor).map((e) => e.lengthM)) * 0.6);
    assert.ok(iqr(spread(good).map((e) => e.lineOffM)) < iqr(spread(poor).map((e) => e.lineOffM)) * 0.6);
  });

  it('higher Seam means fewer seam misfires', () => {
    const b = SAMPLE_BOWLERS[3];
    const count = (seam: number) => Array.from({ length: 400 }, (_, i) => planDelivery({ ...b, technical: { ...b.technical, seam } }, req('outswinger'), i)).filter((p) => p.seamMisfired).length;
    assert.ok(count(18) < count(5) / 2);
  });

  it('a better swing bowler swings it more', () => {
    const weak = { ...swing, technical: { ...swing.technical, outswing: 5, seam: 6 } };
    const s = (b: Bowler) => mean(many(b, req('outswinger')).map((x) => x.result.air.swingM));
    assert.ok(s(swing) > s(weak) * 1.3, `${s(swing)} vs ${s(weak)}`);
  });

  it('left-arm over releases from the bowler\'s right; right-arm over from the left', () => {
    assert.ok(planDelivery(SAMPLE_BOWLERS[2], req('stock'), 1).input.release.y < 0);
    assert.ok(planDelivery(SAMPLE_BOWLERS[0], req('stock'), 1).input.release.y > 0);
  });
});

describe('delivery types work for both batters', () => {
  for (const batter of ['right', 'left'] as const) {
    const o = offSign(batter);
    it(`${batter}-hander: outswing moves away to off, inswing into the pads`, () => {
      assert.ok(mean(many(swing, req('outswinger', batter)).map((x) => o * x.result.air.swingM)) > 0.15);
      assert.ok(mean(many(swing, req('inswinger', batter)).map((x) => o * x.result.air.swingM)) < -0.15);
    });
    it(`${batter}-hander: leg cutter moves to off off the pitch, off cutter to leg`, () => {
      const dev = (t: PaceDeliveryType) => mean(many(SAMPLE_BOWLERS[3], req(t, batter)).map((x) => o * x.result.bounces[0].deviationDeg));
      assert.ok(dev('legCutter') > 0.8, `leg cutter ${dev('legCutter')}`);
      assert.ok(dev('offCutter') < -0.8, `off cutter ${dev('offCutter')}`);
    });
  }

  it('a skilled yorker mostly lands within 2 m of the stumps', () => {
    const rs = many(SAMPLE_BOWLERS[0], req('yorker'), 100);
    const ok = rs.filter((x) => { const l = BATTER_STUMPS_X - (x.result.bounces[0]?.position.x ?? BATTER_STUMPS_X + 1); return l < 2; }).length;
    assert.ok(ok >= 70, `${ok}`);
  });

  it('a bouncer arrives above chest height (pitched ~13.5 m from the stumps), a slower ball is much slower', () => {
    const b = many(SAMPLE_BOWLERS[0], req('bouncer'), 40);
    assert.ok(mean(b.map((x) => x.result.atPoppingCrease?.z ?? 0)) > 1.2);
    const slow = planDelivery(SAMPLE_BOWLERS[1], req('slowerBall'), 1).input.speedKph;
    const stock = planDelivery(SAMPLE_BOWLERS[1], req('stock'), 1).input.speedKph;
    assert.ok(slow < stock - 18);
  });
});

describe('plans and natural variation', () => {
  it('a Test plan mostly aims at a good length but mixes in fuller and back-of-length balls', () => {
    const picks = Array.from({ length: 1000 }, (_, i) => chooseTarget(LENGTH_PLANS['Test match: good length'], i).option.label);
    const share = (l: string) => picks.filter((p) => p === l).length / picks.length;
    assert.ok(share('good length') > 0.5 && share('good length') < 0.75);
    assert.ok(share('fuller') > 0.1 && share('back of a length') > 0.1);
  });

  it('two identical releases landing on the same spot still differ off the pitch', () => {
    const p = planDelivery(SAMPLE_BOWLERS[3], req('stock'), 5);
    const r0 = simulateDelivery(p.input, cond, 0, { deterministic: true, sampleEvery: 0 });
    const fixed = { ...p.input, target: undefined, elevationDeg: r0.release.elevationDeg, azimuthDeg: r0.release.azimuthDeg, seam: { ...p.input.seam, stability: 1 } };
    const rs = Array.from({ length: 40 }, (_, i) => simulateDelivery(fixed, cond, i + 1, { sampleEvery: 0 }));
    const spots = rs.map((r) => r.bounces[0].position);
    assert.ok(sd(spots.map((s) => s.x)) < 0.01 && sd(spots.map((s) => s.y)) < 0.01, 'same landing spot');
    const dev = rs.map((r) => r.bounces[0].deviationDeg);
    const h = rs.map((r) => r.atPoppingCrease!.z);
    assert.ok(sd(dev) > 0.2 && sd(dev) < 1.5, `deviation sd ${sd(dev)}`);
    assert.ok(sd(h) > 0.01 && sd(h) < 0.1, `height sd ${sd(h)}`);
  });
});

describe('physical attributes and stamina', () => {
  const base = SAMPLE_BOWLERS[2];
  const withPhys = (p: Partial<Bowler['physical']>): Bowler => ({ ...base, physical: { ...base.physical, ...p } });

  it('Running speed and Strength nudge pace by only a few km/h', () => {
    const lo = bowlerTopSpeedKph(withPhys({ runningSpeed: 1, strength: 1 }));
    const hi = bowlerTopSpeedKph(withPhys({ runningSpeed: 20, strength: 20 }));
    assert.ok(hi - lo > 5 && hi - lo < 15, `${hi - lo}`);
  });

  /** Bowl an 8-over spell, resting at fine leg between overs; returns per-over stats. */
  const spell = (b: Bowler) => {
    let c = FRESH;
    const overs: { speed: number; energy: number; lengthErr: number[] }[] = [];
    for (let o = 0; o < 8; o++) {
      const balls = Array.from({ length: 6 }, (_, i) => {
        const p = planDelivery(b, req('stock'), o * 6 + i + 1, c);
        c = drainForDelivery(c, b.physical, p.executed.speedKph, 'stock');
        return p;
      });
      overs.push({ speed: mean(balls.map((p) => p.executed.speedKph)), energy: c.energy, lengthErr: balls.map((p) => p.executed.lengthM - p.intended.lengthM) });
      c = recover(c, b.physical, 'betweenOvers');
    }
    return overs;
  };

  it('a Stamina-10 quick tires over an 8-over spell; a Stamina-18 one much less', () => {
    const avg = spell(withPhys({ stamina: 10 }));
    const fit = spell(withPhys({ stamina: 18 }));
    const endAvg = avg[7].energy;
    const endFit = fit[7].energy;
    assert.ok(endAvg > 0.35 && endAvg < 0.75, `stamina 10 ends at ${endAvg}`);
    assert.ok(endFit > endAvg + 0.12, `stamina 18 ends at ${endFit}`);
    assert.ok(avg[7].speed < avg[0].speed - 1, 'pace drops');
  });

  it('tiredness widens the length spread and slows the ball', () => {
    const lengths = (energy: number) => Array.from({ length: 300 }, (_, i) => planDelivery(base, req('stock'), i, { energy }).executed);
    assert.ok(iqr(lengths(0.2).map((e) => e.lengthM)) > iqr(lengths(1).map((e) => e.lengthM)) * 1.3);
    assert.ok(mean(lengths(0.2).map((e) => e.speedKph)) < mean(lengths(1).map((e) => e.speedKph)) - 4);
  });

  it('rest brings energy back, overnight almost fully', () => {
    const tired = { energy: 0.3 };
    assert.ok(recover(tired, base.physical, 'overnight').energy > 0.95);
    assert.ok(recover(tired, base.physical, 'lunch').energy > recover(tired, base.physical, 'drinksBreak').energy);
  });
});
