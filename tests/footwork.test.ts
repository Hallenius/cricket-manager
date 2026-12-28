import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_WEATHER, PITCH_PRESETS, SAMPLE_BATTERS, SAMPLE_BOWLERS, ballAfterOvers, bowl, createPitch, playShot, stuckChance, triggerOf,
  type BallRecord, type MatchConditions, type MockBatter, type ShotType,
} from '../src/engine/index.ts';
import { Swing } from '../visualiser/batswing.ts';
import { V } from '../visualiser/scene3d.ts';

const c: MatchConditions = { pitch: createPitch(PITCH_PRESETS['Balanced (day 1)']), weather: DEFAULT_WEATHER, ball: ballAfterOvers(20) };
const bat = (footwork: number, o: Partial<MockBatter> = {}): MockBatter => ({ ...SAMPLE_BATTERS[0], skill: 13, technique: 13, footwork, stance: 'balanced', confidence: 0.6, traits: [], ...o });

describe('footwork', () => {
  it('good movers nearly always have a trigger movement, poor ones seldom', () => {
    const share = (fw: number) => Array.from({ length: 400 }, (_, i) => triggerOf({ name: `Player ${i}`, footwork: fw }, false)).filter((t) => t !== 'still').length / 400;
    assert.ok(share(18) > 0.8, `${share(18)}`);
    assert.ok(share(3) < 0.4, `${share(3)}`);
  });

  it('a trigger is a habit, and suits where they like to bat', () => {
    const b = bat(20);
    assert.equal(triggerOf(b, false), triggerOf(b, false));
    const names = Array.from({ length: 50 }, (_, i) => `P${i}`);
    assert.ok(names.every((name) => triggerOf(bat(20, { name, traits: ['deepCrease'] }), false) !== 'press'));
    assert.ok(names.every((name) => triggerOf(bat(20, { name, traits: ['forwardCrease'] }), false) !== 'back and across'));
  });

  it('feet get stuck with poor footwork, early on, against pace, in between lengths and after short balls', () => {
    const p = (b: MockBatter, len = 7.5, kph = 140, back = 0) => stuckChance(b, 'press', len, kph, true, back);
    assert.ok(p(bat(4)) > 2.5 * p(bat(18)));
    assert.ok(p(bat(10, { confidence: 0.1 })) > p(bat(10, { confidence: 0.9 })));
    assert.ok(p(bat(10)) > p(bat(10), 7.5, 85));
    assert.ok(p(bat(10)) > p(bat(10), 4));
    assert.ok(p(bat(10), 4, 140, 1) > p(bat(10), 4));
  });

  it('a batter whose feet are stuck is beaten or edges it more often', () => {
    const n = { stuck: [0, 0], ok: [0, 0] };
    for (let i = 0; i < 1600; i++) {
      const d = bowl(SAMPLE_BOWLERS[1], { type: 'stock', batter: 'right', wicket: 'over', lengthM: 4 + (i % 10) * 0.6, lineOffM: 0.1 * (i % 3) }, c, i % 400).result;
      const s = playShot(d, bat(4, { name: `p${i % 20}` }), c, i);
      if (s.contact === 'left alone') continue;
      const q = s.feet?.stuck ? n.stuck : n.ok;
      q[0]++; if (s.contact !== 'middle') q[1]++;
    }
    assert.ok(n.stuck[0] > 100);
    assert.ok(n.stuck[1] / n.stuck[0] > 1.5 * (n.ok[1] / n.ok[0]), JSON.stringify(n));
  });

  it('down the pitch: good movers leave late and get back if it is short, poor ones go early', () => {
    const spin = SAMPLE_BOWLERS.find((b) => /Off/.test(b.name))!;
    const count = (fw: number) => {
      let went = 0, early = 0, checked = 0;
      for (let i = 0; i < 1500; i++) {
        const d = bowl(spin, { type: 'stock', batter: 'right', wicket: 'over', lengthM: 6.5, lineOffM: 0.1 }, c, i % 200).result;
        const f = playShot(d, bat(fw, { traits: ['usesFeet'] }), c, i, { intent: 'attack' }).feet!;
        if (f.early) early++;
        if (f.checked) checked++;
        if (f.early || f.checked) went++;
      }
      return { early: early / went, checked: checked / went };
    };
    const good = count(18), poor = count(3);
    assert.ok(good.early < 0.3 && poor.early > good.early + 0.2, JSON.stringify({ good, poor }));
    assert.ok(good.checked > poor.checked);
  });
});

describe('feet in the 3D replay', () => {
  const cases: [ShotType, number, boolean][] = [['cover', 3.5, true], ['forwardDefence', 5.5, true], ['backFootOff', 9, false], ['pull', 9.5, false], ['cut', 8.5, false]];
  for (const [shot, len, front] of cases) {
    it(`${shot}: the feet step and plant, they never slide`, () => {
      const d = bowl(SAMPLE_BOWLERS[3], { type: 'stock', batter: 'right', wicket: 'over', lengthM: len, lineOffM: 0.2 }, c, 3).result;
      const s = playShot(d, SAMPLE_BATTERS[0], c, 3, { shot, perfect: true });
      assert.ok(s.contactPoint);
      const T = s.contactTime;
      const w = new Swing({ strikerHand: 'right', shot: s, outcome: {} } as unknown as BallRecord, T, V(s.contactPoint.x, s.contactPoint.y, s.contactPoint.z), 1, null, 1);
      let steps = 0;
      for (const k of ['footL', 'footR'] as const) {
        let was = w.at(T - 0.8).pose[k], up = false;
        for (let t = T - 0.79; t < T + 0.9; t += 0.005) {
          const p = w.at(t).pose[k];
          if (p.z < 1e-6 && was.z < 1e-6) assert.ok(Math.hypot(p.x - was.x, p.y - was.y) < 0.01, `${k} slid at ${(t - T).toFixed(2)}`);
          if (p.z > 0.01 && !up) steps++;
          up = p.z > 0.01;
          was = p;
        }
      }
      assert.ok(steps >= 2, `${steps} steps`);
      if (front) {
        const land = w.at(T - 0.1).pose, hit = w.at(T).pose;
        assert.ok(land.footL.distanceTo(hit.footL) < 0.01, 'the front foot is down before the ball arrives');
        assert.ok((hit.heelR ?? 0) > 0.3, 'the back heel is up');
      }
    });
  }
});
