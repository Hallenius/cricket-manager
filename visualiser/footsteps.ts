// Where the batter's feet are through a stroke: planted, or stepping from one spot to the next.
//
// Feet never slide. A foot either stands still or is in the air between two
// spots, coming down heel first; the back heel lifts as the weight goes on to
// the front leg. Timings follow studies of batters filmed in matches: a small
// trigger movement as the bowler lets go, the stride starting about 0.38 s
// before contact, and the front foot landing about 0.13 s before it.
import { V, clamp01, mixV, type V3 } from './scene3d.ts';

export interface Step { t0: number; t1: number; to: V3; lift?: number }
/** From `t`, the heel reaches `k` (0 flat, 1 right up on the toe) over `over` seconds. */
export interface Heel { t: number; k: number; over: number }
export interface FootAt { p: V3; heel: number }

const ease = (u: number) => u * u * (3 - 2 * u);

export class FootTrack {
  private from: V3;
  private steps: Step[];
  private heels: Heel[];
  constructor(from: V3, steps: Step[] = [], heels: Heel[] = []) {
    this.from = from;
    this.steps = steps.filter((s) => s.t1 > s.t0).sort((a, b) => a.t0 - b.t0);
    this.heels = heels;
  }

  at(t: number): FootAt {
    let p = this.from, air = 0;
    for (const s of this.steps) {
      if (t <= s.t0) break;
      const u = clamp01((t - s.t0) / (s.t1 - s.t0));
      const d = Math.hypot(s.to.x - p.x, s.to.y - p.y);
      const up = s.lift ?? Math.min(0.1, 0.02 + 0.12 * d);
      p = mixV(p, s.to, ease(u));
      if (u < 1) {
        p = p.clone().add(V(0, 0, up * Math.sin(Math.PI * u)));
        // Off the toe, down on the heel.
        air = Math.sin(2 * Math.PI * u) * Math.min(1, up / 0.08) * (u < 0.5 ? 0.5 : 0.3);
      }
    }
    let heel = 0;
    for (const h of this.heels) if (t > h.t) heel += (h.k - heel) * ease(clamp01((t - h.t) / h.over));
    return { p, heel: heel + air };
  }

  /** Is this foot off its spot (in the air) at `t`? */
  moving(t: number): boolean { return this.steps.some((s) => t > s.t0 && t < s.t1); }
}
