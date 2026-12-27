import { BALL, BATTER_STUMPS_X, PITCH } from './constants.ts';
import { clamp } from './math.ts';
import { createRng, deriveSeed } from './rng.ts';
import { type Vec3, add, addScaled, cross, dot, len, norm, rotate, scale, sub, v3, Z } from './vec3.ts';

/**
 * Stumps and bails when the ball hits the wicket.
 *
 * Each stump is a rigid rod standing in the ground. The ball's impact is an
 * impulse at the height it hits (restitution about 0.3, the stump's effective
 * mass at that height from its moment of inertia about the base). The stump
 * then rotates about its base while the soil resists with a roughly constant
 * torque: a gentle hit leaves it leaning back, a hard one tears it out of the
 * ground and it cartwheels as a free body. A bail is knocked out of its
 * grooves once the top of a stump it sits on moves more than a groove's
 * depth, and flies off with that stump top's velocity plus a flick upward.
 */
export const STUMP = {
  /** Mass of one stump (kg). */
  mass: 0.35,
  height: PITCH.stumpsHeight,
  radius: 0.018,
  /** Centre-to-centre spacing. */
  spacing: (PITCH.stumpsHalfWidth * 2 - 0.036) / 2,
  /** Soil's resisting torque on a stump being pushed over (N·m). */
  soilTorque: 25,
  /** Past this lean the stump comes out of the ground (rad). */
  uprootRad: 0.6,
  /** Ball-stump restitution. */
  restitution: 0.3,
  bailLength: 0.1095,
  /** How far a stump top moves before a bail leaves its groove (m). */
  grooveDepth: 0.008,
};

export interface StumpImpact {
  t: number;
  /** Ball centre at contact. */
  p: Vec3;
  /** Ball velocity just before contact. */
  v: Vec3;
  /** 0 = the stump at -y, 1 = middle, 2 = +y. */
  stump: 0 | 1 | 2;
}

const stumpY = (i: number) => (i - 1) * STUMP.spacing;

/**
 * Where a ball's path first meets the stumps (at x = the batter's stumps
 * unless given). Returns null when it passes clear.
 */
export function findStumpImpact(path: { t: number; p: Vec3 }[], x = BATTER_STUMPS_X): StumpImpact | null {
  const reach = STUMP.radius + BALL.radius;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    // Crossing the front face of the stumps (from either side).
    const fa = a.p.x - (x - reach);
    const fb = b.p.x - (x - reach);
    const ra = a.p.x - (x + reach);
    const rb = b.p.x - (x + reach);
    let k = -1;
    if (fa < 0 && fb >= 0) k = fa / (fa - fb);
    else if (ra > 0 && rb <= 0) k = ra / (ra - rb);
    if (k < 0) continue;
    const p = add(a.p, scale(sub(b.p, a.p), k));
    if (p.z - BALL.radius > STUMP.height) continue;
    let best = -1;
    let bestD = Infinity;
    for (let s = 0; s < 3; s++) {
      const d = Math.abs(p.y - stumpY(s));
      if (d < bestD) { bestD = d; best = s; }
    }
    if (bestD > reach) continue;
    const dt = b.t - a.t || 1e-3;
    return { t: a.t + k * dt, p, v: scale(sub(b.p, a.p), 1 / dt), stump: best as 0 | 1 | 2 };
  }
  return null;
}

/** A rod: its two ends. */
export interface Rod { a: Vec3; b: Vec3 }
export interface StumpFrame {
  t: number;
  /** Base to top, for each stump. */
  stumps: [Rod, Rod, Rod];
  bails: [Rod, Rod];
  ball: Vec3;
}

export interface StumpsResult {
  frames: StumpFrame[];
  /** Which stump the ball hit. */
  stump: 0 | 1 | 2;
  /** How far the struck stump was knocked back (degrees), 90+ if it came out. */
  leanDeg: number;
  uprooted: boolean;
  bailsOff: number;
  /** Ball speed at impact (km/h). */
  impactKph: number;
}

interface StumpBody {
  base: Vec3;
  /** Unit axis, base to top. */
  axis: Vec3;
  /** Rotation axis (unit, horizontal) and rate. */
  k: Vec3;
  w: number;
  lean: number;
  free: boolean;
  /** Free flight: centre of mass and its velocity. */
  cm: Vec3;
  vcm: Vec3;
  resting: boolean;
}
interface BailBody { c: Vec3; v: Vec3; dir: Vec3; spinAxis: Vec3; spin: number; off: boolean; resting: boolean }

const G = 9.81;

/** Stumps, bails and ball for a few seconds after the ball hits the wicket. */
export function simulateStumps(impact: StumpImpact, seed: number, opts: { duration?: number; frameEvery?: number } = {}): StumpsResult {
  const rng = createRng(deriveSeed(seed, 'stumps'));
  const X0 = BATTER_STUMPS_X;
  const H = STUMP.height;
  const I = (STUMP.mass * H * H) / 3;
  const stumps: StumpBody[] = [0, 1, 2].map((i) => ({
    base: v3(X0, stumpY(i), 0), axis: Z, k: v3(0, 1, 0), w: 0, lean: 0, free: false,
    cm: v3(X0, stumpY(i), H / 2), vcm: v3(0, 0, 0), resting: false,
  }));
  const top = (s: StumpBody) => (s.free ? addScaled(s.cm, s.axis, H / 2) : addScaled(s.base, s.axis, H));
  const bottom = (s: StumpBody) => (s.free ? addScaled(s.cm, s.axis, -H / 2) : s.base);
  const bails: BailBody[] = [0, 1].map((j) => ({
    c: v3(X0, (stumpY(j) + stumpY(j + 1)) / 2, H + 0.006), v: v3(0, 0, 0), dir: v3(0, 1, 0), spinAxis: Z, spin: 0, off: false, resting: false,
  }));

  // The impulse: along the line from the ball's centre to the stump's axis (horizontal).
  const s0 = stumps[impact.stump];
  const toAxis = v3(s0.base.x - impact.p.x, s0.base.y - impact.p.y, 0);
  const n = len(toAxis) > 1e-6 ? norm(toAxis) : v3(1, 0, 0);
  const vn = Math.max(0, dot(impact.v, n));
  const l = clamp(impact.p.z, 0.03, H);
  const mEff = I / (l * l);
  const J = ((1 + STUMP.restitution) * vn) / (1 / BALL.mass + 1 / mEff);
  s0.k = norm(cross(Z, n));
  s0.w = (J * l) / I;
  let ballV = addScaled(impact.v, n, -J / BALL.mass);
  let ballP = impact.p;
  // A ball that hits the stump hard pushes its neighbours a little through the bails.
  for (const j of [impact.stump - 1, impact.stump + 1]) {
    if (j < 0 || j > 2) continue;
    stumps[j].k = s0.k;
    stumps[j].w = s0.w * (0.06 + 0.06 * rng.next());
  }
  const rest = stumps.map((s) => top(s));

  const dt = 1 / 1000;
  const every = opts.frameEvery ?? 1 / 120;
  const duration = opts.duration ?? 2.5;
  const frames: StumpFrame[] = [];
  let next = 0;
  let maxLean = 0;
  for (let t = 0; t <= duration + 1e-9; t += dt) {
    if (t >= next - 1e-9) {
      frames.push({
        t: impact.t + t,
        stumps: stumps.map((s) => ({ a: bottom(s), b: top(s) })) as [Rod, Rod, Rod],
        bails: bails.map((b) => ({ a: addScaled(b.c, b.dir, -STUMP.bailLength / 2), b: addScaled(b.c, b.dir, STUMP.bailLength / 2) })) as [Rod, Rod],
        ball: ballP,
      });
      next += every;
    }
    // Stumps.
    for (const s of stumps) {
      if (s.resting) continue;
      if (!s.free) {
        if (s.w <= 0 && s.lean <= 0) continue;
        // Gravity tips it further once leaning; the soil resists while it moves.
        const grav = (STUMP.mass * G * (H / 2) * Math.sin(s.lean)) / I;
        const soil = STUMP.soilTorque / I;
        // Only forward motion: the soil holds a stump that has stopped unless gravity beats it.
        s.w = Math.max(0, s.w + (grav - soil) * dt);
        const dTheta = s.w * dt;
        s.lean += dTheta;
        s.axis = norm(rotate(s.axis, s.k, dTheta));
        maxLean = Math.max(maxLean, s.lean);
        if (s.lean > STUMP.uprootRad) {
          // Out of the ground: a free body with the top's motion.
          s.free = true;
          s.cm = addScaled(s.base, s.axis, H / 2);
          s.vcm = scale(cross(scale(s.k, s.w), s.axis), H / 2);
          s.vcm = add(s.vcm, v3(0, 0, 0.6 + 0.8 * rng.next()));
        }
      } else {
        s.vcm = addScaled(s.vcm, Z, -G * dt);
        s.cm = addScaled(s.cm, s.vcm, dt);
        s.axis = norm(rotate(s.axis, s.k, s.w * dt));
        const lowZ = Math.min(top(s).z, bottom(s).z);
        if (lowZ < 0) {
          s.cm = v3(s.cm.x, s.cm.y, s.cm.z - lowZ);
          if (s.vcm.z < 0) s.vcm = v3(s.vcm.x * 0.6, s.vcm.y * 0.6, -s.vcm.z * 0.25);
          s.w *= 0.55;
          // Settle flat once it has nearly stopped.
          if (len(s.vcm) < 0.25 && Math.abs(s.w) < 1.5) {
            const flat = norm(v3(s.axis.x, s.axis.y, 0));
            s.axis = len(flat) > 0 ? flat : v3(1, 0, 0);
            s.cm = v3(s.cm.x, s.cm.y, STUMP.radius);
            s.resting = true;
          }
        }
      }
    }
    // Bails: off once a stump top under them has moved a groove's depth.
    bails.forEach((b, j) => {
      if (!b.off) {
        const under = [j, j + 1];
        const moved = Math.max(...under.map((i) => len(sub(top(stumps[i]), rest[i]))));
        if (moved > STUMP.grooveDepth) {
          const i = under.reduce((a, c) => (len(sub(top(stumps[c]), rest[c])) > len(sub(top(stumps[a]), rest[a])) ? c : a), under[0]);
          const st = stumps[i];
          const vTop = st.free ? st.vcm : scale(cross(scale(st.k, st.w), st.axis), H);
          const sp = len(vTop);
          b.off = true;
          b.v = add(scale(vTop, 0.9 + 0.3 * rng.next()), v3(rng.gauss() * 0.4, rng.gauss() * 0.6, 0.6 * sp * (0.4 + 0.6 * rng.next()) + 0.5));
          b.spinAxis = norm(v3(rng.gauss(), rng.gauss(), rng.gauss()));
          b.spin = (20 + 40 * rng.next()) * (0.4 + sp / 8);
        }
        return;
      }
      if (b.resting) return;
      // Light and flat: air drag slows a flying bail hard.
      b.v = addScaled(addScaled(b.v, Z, -G * dt), b.v, -0.08 * len(b.v) * dt);
      b.c = addScaled(b.c, b.v, dt);
      b.dir = norm(rotate(b.dir, b.spinAxis, b.spin * dt));
      const low = b.c.z - Math.abs(b.dir.z) * STUMP.bailLength / 2;
      if (low < 0) {
        b.c = v3(b.c.x, b.c.y, b.c.z - low);
        if (b.v.z < 0) b.v = v3(b.v.x * 0.55, b.v.y * 0.55, -b.v.z * 0.3);
        b.spin *= 0.5;
        if (len(b.v) < 0.2) {
          b.dir = norm(v3(b.dir.x, b.dir.y, 0));
          if (len(b.dir) === 0) b.dir = v3(0, 1, 0);
          b.c = v3(b.c.x, b.c.y, 0.008);
          b.resting = true;
        }
      }
    });
    // The ball carries on after the hit, bouncing on the grass.
    ballV = addScaled(ballV, Z, -G * dt);
    ballP = addScaled(ballP, ballV, dt);
    if (ballP.z < BALL.radius) {
      ballP = v3(ballP.x, ballP.y, BALL.radius);
      ballV = ballV.z < 0 ? v3(ballV.x * 0.8, ballV.y * 0.8, -ballV.z * 0.4) : ballV;
    }
  }
  const s = stumps[impact.stump];
  return {
    frames, stump: impact.stump, leanDeg: s.free ? 90 : (maxLean * 180) / Math.PI, uprooted: stumps.some((x) => x.free),
    bailsOff: bails.filter((b) => b.off).length, impactKph: len(impact.v) * 3.6,
  };
}
