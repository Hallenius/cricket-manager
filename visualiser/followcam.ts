// The director's wide camera for a ball hit into the outfield: high at one end,
// panning with the ball. Kept apart from the renderer so tests can check that
// the ball stays in the picture.
import { type Timeline, at } from './replaytimeline.ts';
import { MID, V, type V3, X_END, mixV, smooth } from './scene3d.ts';

/** A ball finishing nearer the bowler's end of the ground than this is shot from the other end. */
const STRAIGHT_X = -15;

export function followShot(tl: Pick<Timeline, 'path' | 'contactT' | 'catchAt' | 'catchT'>, t: number, ballNow: V3): { pos: V3; tgt: V3; fov: number; label: string } {
  // The usual place is high behind the bowler's arm. A ball hit back down the ground would go
  // under that camera and out of shot, so it's watched from the same spot behind the batter.
  const end = tl.catchAt ?? tl.path[tl.path.length - 1].p;
  const reverse = end.x < STRAIGHT_X;
  // Pan with the ball, looking a little ahead of it.
  const a = at(tl.path, t - 0.2), c = at(tl.path, t + 0.35);
  const g = V((a.x + ballNow.x + c.x) / 3, (a.y + ballNow.y + c.y) / 3, 0);
  const bat = reverse ? V(0, 0, 0.5) : V(X_END - 5, 0, 0.5);
  const far = Math.hypot(g.x - X_END, g.y);
  const k = smooth((t - tl.contactT - 0.12) / 0.5);
  const x = reverse ? 2 * MID + 34 : -34;
  // Tilt up and widen for one hit high.
  const high = Math.max(0, ballNow.z - 4);
  const tgt = mixV(bat, g, 0.3 + 0.4 * k).add(V(0, 0, high * 0.5)), fov = Math.min(58, 19 + Math.min(27, far * 0.5) + high * 0.6);
  // From behind the batter the ball ends up a long way off: zoom in on it as it comes down.
  const done = tl.catchAt ? tl.catchT : tl.path[tl.path.length - 1].t;
  const zoom = reverse ? smooth((t - (done - 1.8)) / 1.6) : 0;
  return { pos: V(x, -g.y * 0.12, 24), tgt: mixV(tgt, ballNow, zoom), fov: fov + (11 - fov) * zoom, label: reverse ? 'Down the ground' : 'Wide' };
}
