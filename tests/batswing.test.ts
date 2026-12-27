import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_WEATHER, PITCH_PRESETS, SAMPLE_BATTERS, SAMPLE_BOWLERS, ballAfterOvers, bowl, createPitch, playDrive,
  type BallRecord, type DriveShot, type MatchConditions,
} from '../src/engine/index.ts';
import { Swing, overlap } from '../visualiser/batswing.ts';
import { V } from '../visualiser/scene3d.ts';

const c: MatchConditions = { pitch: createPitch(PITCH_PRESETS['Balanced (day 1)']), weather: DEFAULT_WEATHER, ball: ballAfterOvers(2) };
// Shot, length and line outside off (m).
const CASES: [string, number, number][] = [
  ['pull', 9.5, 0], ['pull', 9, 0.2], ['hook', 11, -0.05], ['slog', 5, 0], ['sweep', 4, -0.1], ['flick', 4.5, -0.2], ['glance', 7, -0.3], ['on', 3, -0.1],
  ['cover', 3.5, 0.45], ['straight', 3, 0.05], ['cut', 8.5, 0.6], ['forwardDefence', 5.5, 0.1],
];

describe('bat swings in the 3D replay', () => {
  for (const batter of SAMPLE_BATTERS.slice(0, 2)) {
    for (const [shot, len, line] of CASES) {
      it(`${batter.hand}-hander's ${shot} (${len} m) meets the ball and clears the body`, () => {
        const d = bowl(SAMPLE_BOWLERS[3], { type: 'stock', batter: batter.hand, wicket: 'over', lengthM: len, lineOffM: line }, c, 3).result;
        const s = playDrive(d, batter, c, 3, { shot: shot as DriveShot, perfect: true });
        const p = s.contactPoint;
        assert.ok(p, 'made contact');
        const b = { strikerHand: batter.hand, shot: s, outcome: {} } as unknown as BallRecord;
        const T = s.contactTime, ball = V(p.x, p.y, p.z);
        for (const runAt of [null, T + 0.3]) {
          const w = new Swing(b, T, ball, 1, runAt, 1);
          const at = w.at(T);
          const along = ball.clone().sub(at.hands).dot(at.dir);
          assert.ok(along > 0.3 && along < 0.86, `on the blade: ${along}`);
          assert.ok(ball.distanceTo(at.hands.clone().addScaledVector(at.dir, along)) < 0.03, 'bat on ball');
          let bad = 0, n = 0, toe = V();
          for (let t = T - 0.6; t < T + 1.2; t += 1 / 120, n++) {
            const f = w.at(t), o = overlap(f, 1);
            assert.ok(o.reach < 0.06, `hands on the bat at ${(t - T).toFixed(2)}: ${o.reach}`);
            if (o.body > 0.02) bad++;
            const next = f.hands.clone().addScaledVector(f.dir, 0.86);
            if (n) assert.ok(next.distanceTo(toe) * 120 < 75, `no jumps at ${(t - T).toFixed(2)}`);
            toe = next;
          }
          assert.ok(bad <= 4, `${bad} of ${n} frames clip the body`);
        }
      });
    }
  }
});
