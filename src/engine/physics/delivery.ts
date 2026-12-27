import { type AeroContext, acceleration, aeroForces } from './aero.ts';
import { type BallCondition, NEW_BALL } from './ball.ts';
import { bounce } from './bounce.ts';
import { BALL, BATTER_POPPING_X, BATTER_STUMPS_X, PITCH } from './constants.ts';
import { DEG, kphToMs, msToKph, smoothstep } from './math.ts';
import { type PhysicsParams, withParams } from './params.ts';
import type { Pitch } from './pitch.ts';
import { type Rng, createRng, deriveSeed } from './rng.ts';
import { type Vec3, Z, add, addScaled, cross, dot, len, norm, perp, rotate, scale, v3 } from './vec3.ts';
import { type Weather, airFromWeather } from './weather.ts';

/** Spin at release, in rev/s, expressed relative to the direction of delivery. */
export interface SpinInput {
  /** Backspin (+) / topspin (-) about the horizontal axis across the flight. */
  backRps: number;
  /**
   * Spin about the line of flight ("rifle" component). Positive makes the ball
   * deviate toward the bowler's LEFT (+y) when it grips the pitch:
   * a leg-break or leg-cutter to a right-hander, an off-break to a left-hander.
   */
  turnRps: number;
  /** Spin about the vertical axis. Positive curves the flight toward +y (drift). */
  sideRps: number;
}

export interface SeamInput {
  /**
   * Seam angle to the line of flight (deg). Positive points the seam toward the
   * bowler's left (+y): an outswinger to a right-hander. 15-20° is optimal.
   * Backspin is applied about the seam's axis and the seam spins in its own
   * plane (seam normal = spin axis), so for spinners the spin components set
   * the seam's orientation and this is usually left at 0.
   */
  angleDeg: number;
  /** Seam tilt about the line of flight (deg). 0 = bolt upright; 90 = seam flat. */
  tiltDeg: number;
  /** 1 = rock-steady seam, 0 = scrambled. Lower values make the seam wobble. */
  stability: number;
  /** Which side faces the polished hemisphere, as the bowler sees it. */
  shinySide: 'left' | 'right';
}

/** Where the bowler is trying to land the ball. */
export interface AimTarget {
  /** Distance of the pitching point in front of the batter's stumps (m). */
  lengthM: number;
  /** Lateral position at pitching (m, +y = bowler's left). 0 = middle stump line. */
  lineM: number;
}

export interface DeliveryInput {
  speedKph: number;
  release: Vec3;
  /** Either explicit launch angles... */
  elevationDeg?: number;
  azimuthDeg?: number;
  /** ...or a target, from which the launch angles are solved (with no random effects). */
  target?: AimTarget;
  spin: SpinInput;
  seam: SeamInput;
}

export interface MatchConditions {
  pitch: Pitch;
  weather: Weather;
  ball?: BallCondition;
  params?: Partial<PhysicsParams>;
}

export interface SimOptions {
  /** Turn off all randomness (used by the aiming solver and for "expected" paths). */
  deterministic?: boolean;
  /** Stop at first contact with the ground. */
  stopAtBounce?: boolean;
  /** Trajectory sample spacing (s). 0 disables sampling. */
  sampleEvery?: number;
}

export type Phase = 'flight' | 'after-bounce';

export interface Sample {
  t: number;
  p: Vec3;
  v: Vec3;
  /** Seam normal at this instant (for drawing the seam). */
  seam: Vec3;
  /** Spin (rad/s). */
  omega: Vec3;
  phase: Phase;
}

export type LengthZone = 'full toss' | 'yorker' | 'full' | 'good' | 'back of a length' | 'short';

export interface BounceEvent {
  t: number;
  position: Vec3;
  lengthFromStumpsM: number;
  zone: LengthZone;
  speedInKph: number;
  speedOutKph: number;
  /** Horizontal speed out / in (research target 0.85-0.93). */
  paceRatio: number;
  incidentAngleDeg: number;
  reboundAngleDeg: number;
  /** Rebound angle / incident angle (research target 0.57-0.76). */
  bounceAngleRatio: number;
  cor: number;
  friction: number;
  gripped: boolean;
  seamContact: number;
  seamDeflectionDeg: number;
  /** Total change of horizontal direction (deg, + = toward +y). */
  deviationDeg: number;
  inCrack: boolean;
  footmark: number;
  /** Spin (rev/s) after the bounce. */
  spinOutRps: number;
}

export interface CreaseCrossing {
  t: number;
  y: number;
  z: number;
  speedKph: number;
}

export interface DeliveryResult {
  seed: number;
  release: {
    position: Vec3;
    speedKph: number;
    elevationDeg: number;
    azimuthDeg: number;
    spinRps: number;
  };
  bounces: BounceEvent[];
  /** Lateral movement in the air before pitching, split by cause (m, + = toward +y). */
  air: {
    swingM: number;
    driftM: number;
    windM: number;
    /** Lateral distance from the straight line of release at the pitching point (or stumps). */
    totalLateralM: number;
    /** Peak swing regime seen (+ conventional, - reverse). */
    regimeAtRelease: number;
    seamAngleAtReleaseDeg: number;
    speedLossPct: number;
    flightTime: number;
  };
  atPoppingCrease: CreaseCrossing | null;
  atStumps: (CreaseCrossing & { hitting: boolean }) | null;
  fullToss: boolean;
  samples: Sample[];
  /** Final state, e.g. to hand to a batting model. */
  final: { t: number; p: Vec3; v: Vec3; omega: Vec3 };
}

export function lengthZone(lengthFromStumps: number): LengthZone {
  if (lengthFromStumps < 0) return 'full toss';
  if (lengthFromStumps < 2) return 'yorker';
  if (lengthFromStumps < 5) return 'full';
  if (lengthFromStumps < 8) return 'good';
  if (lengthFromStumps < 10) return 'back of a length';
  return 'short';
}

/** Multiplier on swing from the weather (see params for evidence notes). */
export function swingClimateFactor(w: Weather, p: PhysicsParams): number {
  const bonus = 1 + p.swingHumidityGain * Math.max(0, w.humidity - 0.6) + p.swingCloudGain * w.cloudCover;
  const dark = w.light === 'night' ? 1 : w.light === 'twilight' ? 0.5 : 0;
  const sunHeat = (1 - dark) * (1 - w.cloudCover) * smoothstep(15, 35, w.temperatureC);
  return bonus * (1 + p.swingLightsGain * dark) * (1 - p.sunTurbulencePenalty * sunHeat);
}

interface Built {
  v0: Vec3;
  omega: Vec3;
  seamNormal: Vec3;
  shinySign: 1 | -1;
  elevationDeg: number;
  azimuthDeg: number;
  left: Vec3;
}

function buildRelease(input: DeliveryInput, el: number, az: number, p: PhysicsParams, rng: Rng | null): Built {
  const speed = kphToMs(input.speedKph);
  const f = v3(Math.cos(az * DEG), Math.sin(az * DEG), 0);
  const left = cross(Z, f);
  const v0 = v3(f.x * speed * Math.cos(el * DEG), f.y * speed * Math.cos(el * DEG), speed * Math.sin(el * DEG));

  const { seam, spin } = input;
  // Seam normal: start from the pure-backspin axis (-left), roll by tilt, yaw by seam angle.
  const n0 = norm(rotate(rotate(scale(left, -1), f, seam.tiltDeg * DEG), Z, seam.angleDeg * DEG));
  const omega = scale(
    add(add(scale(n0, spin.backRps), scale(f, -spin.turnRps)), scale(Z, spin.sideRps)),
    2 * Math.PI,
  );
  // The seam spins in its own plane: its normal is the spin axis.
  const wMag = len(omega);
  const nSpin = wMag > 1e-9 ? scale(omega, 1 / wMag) : n0;

  // Wobble: offset the seam from the spin axis so it precesses during flight.
  const wobble = (1 - Math.max(0, Math.min(1, seam.stability))) * p.maxSeamWobbleDeg * DEG;
  let seamNormal: Vec3;
  if (wobble > 0) {
    const a = norm(Math.abs(dot(f, nSpin)) > 0.95 ? perp(Z, nSpin) : perp(f, nSpin));
    const b = cross(nSpin, a);
    const phase = rng ? rng.range(0, 2 * Math.PI) : 0;
    const axis = add(scale(a, Math.cos(phase)), scale(b, Math.sin(phase)));
    seamNormal = rotate(nSpin, axis, wobble);
  } else {
    seamNormal = nSpin;
  }
  const d = dot(nSpin, left);
  const shinyOnPlus = Math.abs(d) < 1e-6 ? true : d > 0;
  const wantLeft = seam.shinySide === 'left';
  const shinySign: 1 | -1 = shinyOnPlus === wantLeft ? 1 : -1;
  return { v0, omega, seamNormal, shinySign, elevationDeg: el, azimuthDeg: az, left };
}

/** Advance the seam normal by spinning it about the spin axis. */
function spinSeam(n: Vec3, omega: Vec3, dt: number): Vec3 {
  const w = len(omega);
  return w > 1e-9 ? rotate(n, scale(omega, 1 / w), w * dt) : n;
}

export interface State {
  t: number;
  p: Vec3;
  v: Vec3;
  omega: Vec3;
  seam: Vec3;
}

export function rk4(s: State, h: number, ctx: AeroContext, decay: number): State {
  const n0 = s.seam;
  const nh = spinSeam(n0, s.omega, h / 2);
  const n1 = spinSeam(n0, s.omega, h);
  const a1 = acceleration(s.v, s.omega, n0, ctx);
  const v2 = addScaled(s.v, a1, h / 2);
  const a2 = acceleration(v2, s.omega, nh, ctx);
  const v3_ = addScaled(s.v, a2, h / 2);
  const a3 = acceleration(v3_, s.omega, nh, ctx);
  const v4 = addScaled(s.v, a3, h);
  const a4 = acceleration(v4, s.omega, n1, ctx);
  const p = addScaled(s.p, add(add(s.v, scale(add(v2, v3_), 2)), v4), h / 6);
  const v = addScaled(s.v, add(add(a1, scale(add(a2, a3), 2)), a4), h / 6);
  return { t: s.t + h, p, v, omega: scale(s.omega, 1 - decay * h), seam: n1 };
}

const r = BALL.radius;


/** Simulate one delivery from release until it passes the batter's stumps. */
export function simulateDelivery(
  input: DeliveryInput,
  cond: MatchConditions,
  seed = 1,
  opts: SimOptions = {},
): DeliveryResult {
  const p = withParams(cond.params);
  const ball = cond.ball ?? NEW_BALL;
  const deterministic = opts.deterministic ?? false;
  const sampleEvery = opts.sampleEvery ?? 0.004;

  let el = input.elevationDeg ?? 0;
  let az = input.azimuthDeg ?? 0;
  if (input.target && (input.elevationDeg === undefined || input.azimuthDeg === undefined)) {
    ({ elevationDeg: el, azimuthDeg: az } = solveLaunch(input, cond));
  }

  const releaseRng = deterministic ? null : createRng(deriveSeed(seed, 'release'));
  const bounceRng = deterministic ? null : createRng(deriveSeed(seed, 'bounce'));
  const b = buildRelease(input, el, az, p, releaseRng);
  const air = airFromWeather(cond.weather);
  const ctx: AeroContext = {
    air,
    ball,
    params: p,
    swingClimateFactor: swingClimateFactor(cond.weather, p),
    shinySign: b.shinySign,
  };

  let s: State = { t: 0, p: input.release, v: b.v0, omega: b.omega, seam: b.seamNormal };
  const samples: Sample[] = [];
  const bounces: BounceEvent[] = [];
  let phase: Phase = 'flight';
  let nextSample = 0;
  const record = (st: State, force = false) => {
    if (sampleEvery <= 0) return;
    if (force || st.t >= nextSample - 1e-9) {
      samples.push({ t: st.t, p: st.p, v: st.v, seam: st.seam, omega: st.omega, phase });
      nextSample = st.t + sampleEvery;
    }
  };
  record(s, true);

  const f0 = aeroForces(s.v, s.omega, s.seam, ctx);
  // Lateral displacement accounting (pre-bounce), along the initial "left" axis.
  let dvSwing = 0, dSwing = 0, dvDrift = 0, dDrift = 0, dvWind = 0, dWind = 0;
  let airDone = false;
  let rolling = false;
  let atPopping: CreaseCrossing | null = null;
  let atStumps: (CreaseCrossing & { hitting: boolean }) | null = null;
  const xEnd = BATTER_STUMPS_X + p.runoutPastStumps;
  const dt = p.dt;

  const crossing = (a: State, c: State, x: number): CreaseCrossing | null => {
    if (a.p.x < x && c.p.x >= x) {
      const k = (x - a.p.x) / (c.p.x - a.p.x);
      const vv = add(scale(a.v, 1 - k), scale(c.v, k));
      return {
        t: a.t + k * (c.t - a.t),
        y: a.p.y + k * (c.p.y - a.p.y),
        z: a.p.z + k * (c.p.z - a.p.z),
        speedKph: msToKph(len(vv)),
      };
    }
    return null;
  };

  while (s.t < p.maxTime) {
    if (!airDone) {
      const fb = aeroForces(s.v, s.omega, s.seam, ctx);
      const latSwing = dot(add(fb.swingSeam, fb.swingContrast), b.left) / BALL.mass;
      const latMag = dot(fb.magnus, b.left) / BALL.mass;
      const latWind = dot(fb.drag, b.left) / BALL.mass; // drag only has a lateral part in a crosswind
      dvSwing += latSwing * dt; dSwing += dvSwing * dt;
      dvDrift += latMag * dt; dDrift += dvDrift * dt;
      dvWind += latWind * dt; dWind += dvWind * dt;
    }
    let next = rk4(s, dt, ctx, p.spinDecayPerSec);
    if (rolling) {
      // Ball running along the surface: pin it to the ground, roll it out.
      const h = Math.hypot(next.v.x, next.v.y);
      const k = h > 1e-6 ? Math.max(0, h - p.rollingDecel * dt) / h : 0;
      next = { ...next, p: v3(next.p.x, next.p.y, r), v: v3(next.v.x * k, next.v.y * k, 0) };
    }

    if (!rolling && next.p.z <= r && next.v.z < 0) {
      // Find the moment of contact by bisection on the step length.
      let lo = 0;
      let hi = dt;
      for (let i = 0; i < 14; i++) {
        const mid = (lo + hi) / 2;
        if (rk4(s, mid, ctx, p.spinDecayPerSec).p.z > r) lo = mid;
        else hi = mid;
      }
      const contact = rk4(s, hi, ctx, p.spinDecayPerSec);
      const cp = crossing(s, contact, BATTER_POPPING_X);
      if (cp && !atPopping) atPopping = cp;
      const cs = crossing(s, contact, BATTER_STUMPS_X);
      if (cs && !atStumps) atStumps = { ...cs, hitting: hitsStumps(cs) };
      record(contact, true);
      airDone = true;
      if (opts.stopAtBounce) {
        s = contact;
        break;
      }
      const patch = cond.pitch.surfaceAt(contact.p.x, contact.p.y);
      const res = bounce(contact.v, contact.omega, contact.seam, patch, ball, p, bounceRng);
      const vin = contact.v;
      const vout = res.v;
      const hIn = Math.hypot(vin.x, vin.y);
      const hOut = Math.hypot(vout.x, vout.y);
      const angIn = Math.atan2(-vin.z, hIn) / DEG;
      const angOut = Math.atan2(vout.z, hOut) / DEG;
      const length = BATTER_STUMPS_X - contact.p.x;
      bounces.push({
        t: contact.t,
        position: contact.p,
        lengthFromStumpsM: length,
        zone: lengthZone(length),
        speedInKph: msToKph(len(vin)),
        speedOutKph: msToKph(len(vout)),
        paceRatio: hOut / hIn,
        incidentAngleDeg: angIn,
        reboundAngleDeg: angOut,
        bounceAngleRatio: angOut / angIn,
        cor: res.cor,
        friction: res.friction,
        gripped: res.gripped,
        seamContact: res.seamContact,
        seamDeflectionDeg: res.seamTiltDeg,
        deviationDeg: (Math.atan2(vout.y, vout.x) - Math.atan2(vin.y, vin.x)) / DEG,
        inCrack: patch.inCrack,
        footmark: patch.footmark,
        spinOutRps: len(res.omega) / (2 * Math.PI),
      });
      phase = 'after-bounce';
      next = { t: contact.t, p: v3(contact.p.x, contact.p.y, r + 1e-6), v: vout, omega: res.omega, seam: contact.seam };
      record(next, true);
      // A ball that barely leaves the ground is effectively rolling (a shooter).
      if (vout.z < 0.3 || bounces.length >= 8) {
        rolling = true;
        next = { ...next, v: v3(vout.x, vout.y, 0) };
      }
    } else {
      const cp = crossing(s, next, BATTER_POPPING_X);
      if (cp && !atPopping) atPopping = cp;
      const cs = crossing(s, next, BATTER_STUMPS_X);
      if (cs && !atStumps) {
        atStumps = { ...cs, hitting: hitsStumps(cs) };
        if (bounces.length === 0) airDone = true;
      }
    }
    s = next;
    record(s);
    if (!opts.stopAtBounce && s.p.x > xEnd) break;
    if (s.v.x <= 0) break;
  }
  record(s, true);

  const firstBounce = bounces[0];
  const airEndX = firstBounce ? firstBounce.position.x : BATTER_STUMPS_X;
  const straightY = input.release.y + Math.tan(az * DEG) * (airEndX - input.release.x);
  const airEndY = firstBounce ? firstBounce.position.y : (atStumps?.y ?? s.p.y);
  const airEndSpeed = firstBounce ? firstBounce.speedInKph : (atStumps?.speedKph ?? msToKph(len(s.v)));
  const flightTime = firstBounce ? firstBounce.t : (atStumps?.t ?? s.t);

  return {
    seed,
    release: {
      position: input.release,
      speedKph: input.speedKph,
      elevationDeg: el,
      azimuthDeg: az,
      spinRps: len(b.omega) / (2 * Math.PI),
    },
    bounces,
    air: {
      swingM: dSwing,
      driftM: dDrift,
      windM: dWind,
      totalLateralM: airEndY - straightY,
      regimeAtRelease: f0.regime,
      seamAngleAtReleaseDeg: f0.seamAngleDeg,
      speedLossPct: 100 * (1 - airEndSpeed / input.speedKph),
      flightTime,
    },
    atPoppingCrease: atPopping,
    atStumps,
    fullToss: bounces.length === 0 || bounces[0].position.x > BATTER_POPPING_X,
    samples,
    final: { t: s.t, p: s.p, v: s.v, omega: s.omega },
  };
}

function hitsStumps(c: CreaseCrossing): boolean {
  return Math.abs(c.y) <= PITCH.stumpsHalfWidth + r && c.z - r <= PITCH.stumpsHeight;
}

/**
 * Find launch angles that pitch the ball on `input.target`, assuming no random
 * effects (the bowler aims at the expected path). Newton's method on
 * (elevation, azimuth) with a finite-difference Jacobian; converges in a few steps.
 */
export function solveLaunch(input: DeliveryInput, cond: MatchConditions): { elevationDeg: number; azimuthDeg: number } {
  const target = input.target;
  if (!target) throw new Error('solveLaunch needs input.target');
  const tx = BATTER_STUMPS_X - target.lengthM;
  const ty = target.lineM;
  const rel = input.release;
  const landing = (el: number, az: number) => {
    const res = simulateDelivery(
      { ...input, target: undefined, elevationDeg: el, azimuthDeg: az },
      { ...cond, params: { ...cond.params, maxTime: 4, dt: 0.002 } },
      0,
      { deterministic: true, stopAtBounce: true, sampleEvery: 0 },
    );
    return res.final.p;
  };
  let az = Math.atan2(ty - rel.y, tx - rel.x) / DEG;
  // Vacuum estimate for the first guess.
  const speed = kphToMs(input.speedKph);
  const dx = tx - rel.x;
  const tFlight = dx / speed;
  let el = Math.atan2(-(rel.z - r) + 0.5 * 9.81 * tFlight * tFlight, dx) / DEG;
  const h = 0.02;
  // Chord method: the Jacobian from the first guess is reused (the landing
  // point is close to linear in the angles), so later steps cost one flight.
  let J: [number, number, number, number] | null = null;
  for (let i = 0; i < 12; i++) {
    const p0 = landing(el, az);
    const ex = p0.x - tx;
    const ey = p0.y - ty;
    if (Math.abs(ex) < 0.006 && Math.abs(ey) < 0.006) break;
    if (!J || i % 5 === 4) {
      const pe = landing(el + h, az);
      const pa = landing(el, az + h);
      J = [(pe.x - p0.x) / h, (pa.x - p0.x) / h, (pe.y - p0.y) / h, (pa.y - p0.y) / h];
    }
    const [j11, j12, j21, j22] = J;
    const det = j11 * j22 - j12 * j21;
    if (Math.abs(det) < 1e-12) break;
    let dEl = (-ex * j22 + ey * j12) / det;
    let dAz = (-ey * j11 + ex * j21) / det;
    // Damp large steps.
    const m = Math.max(Math.abs(dEl), Math.abs(dAz));
    if (m > 3) {
      dEl *= 3 / m;
      dAz *= 3 / m;
    }
    el += dEl;
    az += dAz;
  }
  return { elevationDeg: el, azimuthDeg: az };
}

