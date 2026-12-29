import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { BallRecord } from '../src/engine/index.ts';
import { type Pt, buildTimeline, easiestTake } from '../visualiser/replaytimeline.ts';

const BAT = { x: 18.5, z: 0.8 };
/**
 * A catch to a fielder `d` metres straight down the ground (and `wide` off the line): hit at `speed` m/s
 * and `up` degrees, with the engine taking it at time `first`.
 */
function ball(d: number, wide: number, speed: number, up: number, first: number, kind: 'caught' | 'dropped' = 'caught'): { b: BallRecord; engine: Pt } {
  const a = (up * Math.PI) / 180, vx = -speed * Math.cos(a), vz = speed * Math.sin(a);
  const p = (t: number) => ({ x: BAT.x + vx * t, y: 0, z: BAT.z + vz * t - 4.905 * t * t });
  const samples = [];
  let t = 0;
  for (; p(t).z > 0.04; t += 0.02) samples.push({ t: 1 + t, p: p(t), v: { x: vx, y: 0, z: vz - 9.81 * t } });
  const engine = { t: 1 + first, p: p(first) };
  const b = {
    delivery: { samples: [{ t: 0, p: { x: 1, y: 0, z: 2 }, v: { x: 35, y: 0, z: 0 } }], release: { speedKph: 130 } },
    shot: { samples, contactTime: 1, contactPoint: p(0), firstBounceT: 1 + t, stance: [] },
    fielders: [{ name: 'mid off', d, p: { x: BAT.x - d, y: wide, z: 0 } }],
    outcome: { runs: 0, wicket: kind === 'caught' ? { kind } : null, fielding: { kind, fielder: 'mid off', at: engine.p, t: first + (kind === 'dropped' ? 0.8 : 0), runs: 0 } },
    bowlerStyle: 'fast',
  } as unknown as BallRecord;
  return { b, engine };
}
const gap = (b: BallRecord, q: Pt) => Math.hypot(q.p.x - b.fielders[0].p.x, q.p.y - b.fielders[0].p.y);

describe('where a catch is taken in the replay', () => {
  it('waits for one hit straight to them, instead of diving forward', () => {
    const { b, engine } = ball(28, 0, 26, 12, 0.9);
    assert.ok(gap(b, engine) > 4);
    const q = easiestTake(b, engine);
    assert.ok(gap(b, q) < 0.6 && q.t > engine.t, `${gap(b, q).toFixed(2)} m away`);
  });
  it('still comes forward for one that would drop short', () => {
    const { b, engine } = ball(28, 0, 17, 18, 1.15);
    const q = easiestTake(b, engine), land = b.shot.samples[b.shot.samples.length - 1].p;
    assert.ok(b.fielders[0].p.x + 1.5 < land.x, 'lands in front of them');
    assert.ok(gap(b, q) > 1.5 && q.t <= b.shot.firstBounceT);
  });
  it('goes across, not forward, for a wide one', () => {
    const { b, engine } = ball(28, 2.2, 26, 12, 0.9);
    const q = easiestTake(b, engine);
    assert.ok(Math.abs(q.p.x - b.fielders[0].p.x) < 0.8, `${(q.p.x - b.fielders[0].p.x).toFixed(2)} m in front`);
  });
  it('keeps the rest of the replay in step, for a catch and a drop', () => {
    for (const kind of ['caught', 'dropped'] as const) {
      const { b, engine } = ball(28, 0, 26, 12, 0.9, kind), q = easiestTake(b, engine), tl = buildTimeline(b, 1);
      assert.equal(tl.catchT, q.t);
      assert.ok(Math.abs(tl.endT - (q.t + 1.2 + (kind === 'dropped' ? 0.8 : 0))) < 1e-9);
      assert.ok(tl.path.every((s, i) => !i || s.t >= tl.path[i - 1].t));
      if (kind === 'caught') assert.equal(tl.eventT, q.t);
    }
  });
});
