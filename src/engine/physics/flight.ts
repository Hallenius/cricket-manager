import type { AeroContext } from './aero.ts';
import { NEW_BALL } from './ball.ts';
import { bounce } from './bounce.ts';
import { BALL } from './constants.ts';
import { type MatchConditions, type State, rk4, swingClimateFactor } from './delivery.ts';
import { withParams } from './params.ts';
import type { SurfacePatch } from './pitch.ts';
import type { Rng } from './rng.ts';
import { type Vec3, len, v3 } from './vec3.ts';
import { airFromWeather } from './weather.ts';

const r = BALL.radius;

export interface FlightSample { t: number; p: Vec3; v: Vec3 }
export interface GroundHit { t: number; p: Vec3; vIn: Vec3; vOut: Vec3 }

export interface FlyOptions {
  /** Ground the ball bounces on (pitch or outfield). */
  surfaceAt: (x: number, y: number) => SurfacePatch;
  /** Random effects at each bounce; null = deterministic. */
  rng: Rng | null;
  /** Turn swing off (e.g. for a batter's prediction). */
  noSwing?: boolean;
  shinySign?: 1 | -1;
  sampleEvery?: number;
  maxTime?: number;
  /** Stop when this returns true (checked every step). */
  stop?: (s: State) => boolean;
  /** Stop at the first ground contact. */
  stopAtGround?: boolean;
  maxBounces?: number;
  /** Rolling deceleration (m/s²); defaults to the pitch value. */
  rollingDecel?: number;
  /** Integration step (s). Defaults to the physics step, at least 1 ms. */
  dt?: number;
}

/**
 * Fly a ball from any state with the same aero and bounce physics as a
 * delivery: used for batters' predictions and for the ball off the bat.
 */
export function flyFrom(start: State, cond: MatchConditions, o: FlyOptions) {
  const p = withParams({ ...cond.params, ...(o.noSwing ? { swingCsSeam: 0, swingCsContrast: 0 } : {}) });
  const ball = cond.ball ?? NEW_BALL;
  const ctx: AeroContext = {
    air: airFromWeather(cond.weather), ball, params: p,
    swingClimateFactor: swingClimateFactor(cond.weather, p), shinySign: o.shinySign ?? 1,
  };
  const every = o.sampleEvery ?? 0.01;
  const maxTime = start.t + (o.maxTime ?? 8);
  const samples: FlightSample[] = [{ t: start.t, p: start.p, v: start.v }];
  const hits: GroundHit[] = [];
  let s = start;
  let next = start.t + every;
  let rolling = false;
  const dt = o.dt ?? Math.max(p.dt, 0.001);
  while (s.t < maxTime) {
    let n: State;
    if (rolling) {
      // Along the ground the air hardly matters: roll it out with a larger step.
      const step = Math.max(dt, 0.01);
      const h = Math.hypot(s.v.x, s.v.y);
      const k = h > 1e-6 ? Math.max(0, h - (o.rollingDecel ?? p.rollingDecel) * step) / h : 0;
      n = { ...s, t: s.t + step, p: v3(s.p.x + s.v.x * step, s.p.y + s.v.y * step, r), v: v3(s.v.x * k, s.v.y * k, 0) };
      if (h * k < 0.05) { s = n; break; }
    } else n = rk4(s, dt, ctx, p.spinDecayPerSec);
    if (!rolling && n.p.z <= r && n.v.z < 0) {
      let lo = 0;
      let hi = dt;
      for (let i = 0; i < 12; i++) {
        const mid = (lo + hi) / 2;
        if (rk4(s, mid, ctx, p.spinDecayPerSec).p.z > r) lo = mid; else hi = mid;
      }
      const c = rk4(s, hi, ctx, p.spinDecayPerSec);
      samples.push({ t: c.t, p: c.p, v: c.v });
      if (o.stopAtGround) { s = c; hits.push({ t: c.t, p: c.p, vIn: c.v, vOut: c.v }); break; }
      const res = bounce(c.v, c.omega, c.seam, o.surfaceAt(c.p.x, c.p.y), ball, p, o.rng);
      hits.push({ t: c.t, p: c.p, vIn: c.v, vOut: res.v });
      n = { t: c.t, p: v3(c.p.x, c.p.y, r + 1e-6), v: res.v, omega: res.omega, seam: c.seam };
      if (res.v.z < 0.4 || hits.length >= (o.maxBounces ?? 12)) {
        rolling = true;
        n = { ...n, v: v3(res.v.x, res.v.y, 0) };
      }
    }
    s = n;
    if (s.t >= next) { samples.push({ t: s.t, p: s.p, v: s.v }); next = s.t + every; }
    if (o.stop?.(s)) break;
  }
  samples.push({ t: s.t, p: s.p, v: s.v });
  return { samples, hits, final: s, speed: len(s.v) };
}

/** A grass outfield: low bounce, high friction. Tuning values until fielding physics. */
export function outfieldSurface(cor = 0.35, friction = 0.55) {
  const patch: SurfacePatch = {
    cor, friction, slopeX: 0, slopeY: 0, randomTiltSigmaDeg: 1.5, seamTiltSigmaDeg: 0,
    corJitter: 0.04, inCrack: false, footmark: 0,
  };
  return (_x: number, _y: number) => patch;
}
