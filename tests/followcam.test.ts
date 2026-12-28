import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as THREE from 'three';
import { followShot } from '../visualiser/followcam.ts';
import { at, type Pt } from '../visualiser/replaytimeline.ts';
import { V, X_END } from '../visualiser/scene3d.ts';

/** A hit landing `dist` metres away at `deg` (0 = straight back down the ground), going up to `top`, over `time` seconds. */
const hit = (deg: number, dist: number, top: number, time: number): Pt[] => Array.from({ length: 41 }, (_, i) => {
  const k = i / 40, a = (deg * Math.PI) / 180;
  return { t: 0.6 + k * time, p: { x: X_END - 1 - Math.cos(a) * dist * k, y: Math.sin(a) * dist * k, z: 0.4 + 4 * top * k * (1 - k) } };
});

describe('the replay camera that follows the ball into the outfield', () => {
  for (const [name, top, time] of [['along the ground', 0, 3], ['a lofted drive', 14, 3.5], ['a skier', 28, 5]] as const) {
    it(`${name}: keeps the ball in the picture, wherever it goes`, () => {
      const cam = new THREE.PerspectiveCamera(30, 16 / 9, 0.5, 1200);
      cam.up.set(0, 0, 1);
      for (let deg = -180; deg < 180; deg += 10) for (const dist of [20, 45, 74]) {
        const path = hit(deg, dist, top, time), tl = { path, contactT: 0.6, catchAt: null, catchT: Infinity };
        for (let t = 0.73; t <= 0.6 + time; t += 0.1) {
          const p = at(path, t), ball = V(p.x, p.y, p.z), s = followShot(tl, t, ball);
          cam.fov = s.fov; cam.updateProjectionMatrix();
          cam.position.copy(s.pos); cam.lookAt(s.tgt); cam.updateMatrixWorld();
          const v = ball.clone().project(cam);
          assert.ok(v.z < 1 && Math.abs(v.x) < 1 && Math.abs(v.y) < 1, `lost it: ${deg} degrees, ${dist} m, ${t.toFixed(1)} s`);
        }
      }
    });
  }
});
