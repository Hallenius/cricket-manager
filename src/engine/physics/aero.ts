import { BALL, G } from './constants.ts';
import { type BallCondition, meanRoughness, roughnessContrast } from './ball.ts';
import { DEG, clamp, lerp, smoothstep } from './math.ts';
import type { PhysicsParams } from './params.ts';
import { type Air, NU_STANDARD } from './weather.ts';
import { type Vec3, ZERO, add, cross, dot, len, norm, perp, scale, sub, v3 } from './vec3.ts';

const AREA = Math.PI * BALL.radius * BALL.radius;
const DIAM = 2 * BALL.radius;

/** Everything the force model needs that stays fixed through one delivery. */
export interface AeroContext {
  air: Air;
  ball: BallCondition;
  params: PhysicsParams;
  /** Weather multiplier on swing (humidity / cloud), see params. */
  swingClimateFactor: number;
  /** +1 if the shiny hemisphere is on the +seamNormal side, -1 otherwise. */
  shinySign: 1 | -1;
}

export interface AeroBreakdown {
  drag: Vec3;
  magnus: Vec3;
  swingSeam: Vec3;
  swingContrast: Vec3;
  /** Signed seam angle to the airflow (deg). */
  seamAngleDeg: number;
  /** Swing regime multiplier: >0 conventional, <0 reverse. */
  regime: number;
  equivalentSpeed: number;
  cd: number;
  cl: number;
}

/**
 * Swing regime as a function of equivalent speed.
 * +1: fully developed conventional swing, 0: none, negative: reverse swing.
 */
export function swingRegime(veq: number, roughness: number, p: PhysicsParams): number {
  const fadeStart = lerp(p.swingFadeStartEqNew, p.swingFadeStartEqWorn, roughness);
  const cross = lerp(p.reverseCrossEqNew, p.reverseCrossEqWorn, roughness);
  if (veq < cross) {
    const up = smoothstep(p.swingOnsetEq, p.swingFullEq, veq);
    const down = 1 - smoothstep(Math.min(fadeStart, cross - 0.5), cross, veq);
    return up * down;
  }
  return -p.reverseStrength * smoothstep(cross, cross + p.reverseBuildEq, veq);
}

/**
 * How much conventional swing a ball has left (1 = new). It needs a smooth
 * leading side, so it dies away as the ball scuffs, however different the two
 * sides are. Reverse swing is what a scuffed ball does instead.
 */
export function conventionalLife(ball: BallCondition, p: PhysicsParams): number {
  return lerp(1, p.swingWornConventional, smoothstep(0, p.swingWornRoughness, ball.roughSideRoughness));
}

/** Seam-angle shape: 0 at 0°, 1 from the best angle to the fade start, 0 past the fade end. */
export function seamAngleShape(absDeg: number, p: PhysicsParams): number {
  return smoothstep(0, p.swingBestSeamAngleDeg, absDeg) * (1 - smoothstep(p.swingSeamFadeStartDeg, p.swingSeamFadeEndDeg, absDeg));
}

export function dragCoefficient(veq: number, roughness: number, p: PhysicsParams): number {
  const centre = lerp(p.dragCrisisEqNew, p.dragCrisisEqWorn, roughness);
  const t = smoothstep(centre - p.dragCrisisWidthEq / 2, centre + p.dragCrisisWidthEq / 2, veq);
  return lerp(p.cdSubcritical, p.cdSupercritical, t) + p.cdWornExtra * roughness;
}

/**
 * Aerodynamic forces on the ball (Newtons).
 * @param v ball velocity, @param omega spin (rad/s), @param seamNormal unit normal to the seam plane.
 */
export function aeroForces(v: Vec3, omega: Vec3, seamNormal: Vec3, ctx: AeroContext): AeroBreakdown {
  const { air, ball, params: p } = ctx;
  const vRel = sub(v, air.wind);
  const speed = len(vRel);
  if (speed < 1e-6) {
    return { drag: ZERO, magnus: ZERO, swingSeam: ZERO, swingContrast: ZERO, seamAngleDeg: 0, regime: 0, equivalentSpeed: 0, cd: 0, cl: 0 };
  }
  const vhat = scale(vRel, 1 / speed);
  const q = 0.5 * air.rho * speed * speed * AREA;
  const rough = meanRoughness(ball);
  const veq = (speed * DIAM / air.nu) * NU_STANDARD / DIAM;

  // Drag
  const cd = dragCoefficient(veq, rough, p);
  const drag = scale(vhat, -q * cd);

  // Magnus: only spin perpendicular to the airflow produces lift.
  const wPerp = perp(omega, vhat);
  const spinParam = (BALL.radius * len(wPerp)) / speed;
  const cl = spinParam > 0 ? Math.min(p.magnusMax, p.magnusCoef * Math.pow(spinParam, p.magnusExp)) : 0;
  const magnus = scale(norm(cross(wPerp, vhat)), q * cl);

  // Swing: asymmetric boundary-layer separation across the seam.
  const nDotV = clamp(dot(seamNormal, vhat), -1, 1);
  const alphaDeg = Math.asin(nDotV) / DEG;
  const nPerp = norm(perp(seamNormal, vhat));
  const raw = swingRegime(veq, rough, p);
  // Past the crossover the ball only reverses if it's ready to; otherwise it just stops swinging.
  const regime = raw < 0 ? raw * (ball.reverseReady ?? 1) : raw;
  const climate = ctx.swingClimateFactor;
  const keep = regime > 0 ? conventionalLife(ball, p) : 1;

  // Seam term: conventionally toward where the seam points.
  const seamMag = p.swingCsSeam * Math.sqrt(ball.seamProminence) * (0.7 + 0.3 * ball.lacquer) * seamAngleShape(Math.abs(alphaDeg), p);
  const seamDir = scale(nPerp, -Math.sign(nDotV));
  const swingSeam = scale(seamDir, q * seamMag * regime * climate * keep);

  // Contrast term: conventionally toward the rough side, reverse toward the shiny side.
  const contrast = roughnessContrast(ball);
  const roughDir = scale(nPerp, -ctx.shinySign);
  const contrastMag = p.swingCsContrast * contrast * Math.cos(alphaDeg * DEG);
  const swingContrast = scale(roughDir, q * contrastMag * regime * climate * keep);

  return { drag, magnus, swingSeam, swingContrast, seamAngleDeg: alphaDeg, regime, equivalentSpeed: veq, cd, cl };
}

/** Linear acceleration (m/s²) including gravity. */
export function acceleration(v: Vec3, omega: Vec3, seamNormal: Vec3, ctx: AeroContext): Vec3 {
  const f = aeroForces(v, omega, seamNormal, ctx);
  const total = add(add(f.drag, f.magnus), add(f.swingSeam, f.swingContrast));
  return add(scale(total, 1 / BALL.mass), v3(0, 0, -G));
}
