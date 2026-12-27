import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_MENTAL, DEFAULT_WEATHER, PITCH_PRESETS, SAMPLE_BATTERS, SAMPLE_BOWLERS, addDeliveryWear, ballAfterOvers, bowl, chooseShot, createPitch,
  createRng, effectiveMental, newWear, playShot, type MatchConditions, type MockBatter, type Perceived,
} from '../src/engine/index.ts';

const base = PITCH_PRESETS['Balanced (day 1)'];
const worn = (balls: number) => {
  let w = newWear();
  for (let i = 0; i < balls; i++) w = addDeliveryWear(w, 0, 'right', 'over', 140);
  return w;
};
const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
const rng = (i: number) => createRng((i + 1) * 2654435761 >>> 0);

describe('pitch wear', () => {
  it('right-arm quicks over the wicket rough up outside a left-hander\u2019s off stump', () => {
    const w = worn(300);
    assert.ok(w.ends[0].minusY > 100 && w.ends[0].plusY === 0 && w.ends[1].length === 0);
    const fresh = createPitch(base, { end: newWear().ends[0], overs: 0 });
    const used = createPitch(base, { end: w.ends[0], overs: 100 });
    const at = (p: typeof fresh) => p.surfaceAt(22.56 - 2.6, -0.65);
    assert.ok(at(used).footmark > at(fresh).footmark + 0.4, `${at(used).footmark} vs ${at(fresh).footmark}`);
    assert.ok(at(used).friction > at(fresh).friction * 1.3);
    assert.ok(used.conditions.day > base.day + 1);
  });

  it('a spinner turns it more out of the rough', () => {
    const offie = SAMPLE_BOWLERS.find((b) => b.name === 'Off spinner')!;
    const cond = (p: ReturnType<typeof createPitch>): MatchConditions => ({ pitch: p, weather: DEFAULT_WEATHER, ball: ballAfterOvers(60) });
    const fresh = cond(createPitch(base, { end: newWear().ends[0], overs: 200 }));
    const rough = cond(createPitch(base, { end: worn(500).ends[0], overs: 200 }));
    // An off break to a left-hander, pitched outside their off stump where the footmarks are.
    const dev = (c: MatchConditions) => mean(Array.from({ length: 16 }, (_, i) => {
      const r = bowl(offie, { type: 'stockSpin', batter: 'left', wicket: 'over', lengthM: 2.8, lineOffM: 0.45 }, c, 300 + i).result;
      return Math.abs(r.bounces[0].deviationDeg);
    }));
    assert.ok(dev(rough) > dev(fresh) * 1.1, `${dev(rough)} vs ${dev(fresh)}`);
  });
});

describe('batter model', () => {
  const p = (o: Partial<Perceived>): Perceived => ({ lengthM: 4.9, fullToss: false, lineOffCrease: -0.1, zCrease: 0.5, lineOffStumps: -0.1, zStumps: 0.5, speedKph: 88, ...o });
  const plain = (o: Partial<MockBatter> = {}): MockBatter => ({ name: 'x', hand: 'right', heightM: 1.8, skill: 14, power: 12, mental: { ...DEFAULT_MENTAL, flair: 1 }, ...o });

  it('poor footwork gets caught between front and back foot more often', () => {
    // Right on the front/back boundary for this pace: the minority choice is the wrong foot.
    const wrongFoot = (fw: number) => {
      const shots = Array.from({ length: 400 }, (_, i) => chooseShot(p({}), plain({ footwork: fw }), 'survive', rng(i)));
      const back = shots.filter((s) => s === 'backDefence' || s === 'backPush').length;
      const front = shots.filter((s) => s === 'forwardDefence' || s === 'push').length;
      return Math.min(back, front);
    };
    assert.ok(wrongFoot(2) > wrongFoot(19) + 25, `${wrongFoot(2)} vs ${wrongFoot(19)}`);
  });

  it('Flair brings out reverse sweeps and switch hits; none without it', () => {
    const odd = (flair: number) => Array.from({ length: 600 }, (_, i) => chooseShot(p({ lineOffCrease: 0.05, lineOffStumps: 0.05 }), plain({ mental: { ...DEFAULT_MENTAL, flair } }), 'attack', rng(i)))
      .filter((s) => ['reverseSweep', 'switchHit', 'ramp', 'slog'].includes(s)).length;
    assert.ok(odd(20) > 25, String(odd(20)));
    assert.ok(odd(1) === 0);
  });

  const spinBall = () => {
    const leggie = SAMPLE_BOWLERS.find((b) => b.name === 'Leg spinner')!;
    const c: MatchConditions = { pitch: createPitch(base), weather: DEFAULT_WEATHER, ball: ballAfterOvers(30) };
    return { c, d: (i: number) => bowl(leggie, { type: 'stockSpin', batter: 'right', wicket: 'over', lengthM: 4.6, lineOffM: 0.15 }, c, 40 + i).result };
  };

  it('aggressive, flamboyant batters charge spinners; steady ones rarely do', () => {
    const { c, d } = spinBall();
    const count = (b: MockBatter) => Array.from({ length: 60 }, (_, i) => playShot(d(i), b, c, 900 + i, { intent: 'balanced' })).filter((s) => s.charged).length;
    const dasher = SAMPLE_BATTERS.find((b) => b.name === 'Maverick dasher')!;
    const opener = SAMPLE_BATTERS.find((b) => b.name === 'Gritty opener')!;
    assert.ok(count(dasher) > count(opener) + 3, `${count(dasher)} vs ${count(opener)}`);
  });

  it('low Teamwork goes off the manager\u2019s plan', () => {
    const { c, d } = spinBall();
    const off = (tw: number) => Array.from({ length: 60 }, (_, i) => playShot(d(i), plain({ mental: { ...DEFAULT_MENTAL, teamwork: tw } }), c, 700 + i, { intent: 'survive' })).filter((s) => s.ownPlan).length;
    assert.ok(off(2) > 8 && off(20) === 0, `${off(2)} ${off(20)}`);
  });

  it('batting with the captain gives a bigger lift than batting with anyone else', () => {
    const solo = effectiveMental(DEFAULT_MENTAL, { captainLeadership: 18 });
    const withCap = effectiveMental(DEFAULT_MENTAL, { captainLeadership: 18, withCaptain: true });
    assert.ok(withCap.composure > solo.composure && solo.composure > DEFAULT_MENTAL.composure);
  });
});
