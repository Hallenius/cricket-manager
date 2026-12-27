import { BALL } from './constants.ts';
import { type BallCondition, meanRoughness } from './ball.ts';
import { DEG, clamp, lerp } from './math.ts';
import type { PhysicsParams } from './params.ts';
import type { SurfacePatch } from './pitch.ts';
import type { Rng } from './rng.ts';
import { type Vec3, Z, add, cross, dot, len, norm, perp, rotate, scale, v3 } from './vec3.ts';

export interface BounceResult {
  v: Vec3;
  omega: Vec3;
  /** Effective contact normal after slope, roughness and seam. */
  normal: Vec3;
  cor: number;
  friction: number;
  /** True if friction was enough to stop the contact point slipping. */
  gripped: boolean;
  /** 0..1: how squarely the ball landed on its seam. */
  seamContact: number;
  /** Seam deflection applied to the outgoing direction (deg, + = toward +y). */
  seamTiltDeg: number;
  /** Total random (non-seam) tilt of the normal (deg). */
  surfaceTiltDeg: number;
  normalSpeedIn: number;
}

/**
 * Impulsive bounce of a spinning sphere on a deformable pitch.
 *
 * Normal: coefficient of restitution from the pitch, reduced at higher impact
 * speed and for a softened ball, with per-spot jitter.
 * Tangential: Coulomb friction acting on the slip velocity of the contact point
 * (v + ω × r). If friction can stop the slip within the impact the ball
 * "grips" (and slightly over-rotates, Cross 2005); otherwise it slides
 * throughout and friction is μ·Jn. Spin converts into turn through this.
 * Seam: no tested physical model exists (see research report), so the
 * outgoing direction is rotated by a random angle whose spread scales with
 * pitch grass/moisture, seam height and how upright the seam landed.
 */
export function bounce(
  v: Vec3,
  omega: Vec3,
  seamNormal: Vec3,
  patch: SurfacePatch,
  ball: BallCondition,
  p: PhysicsParams,
  rng: Rng | null,
): BounceResult {
  const m = BALL.mass;
  const r = BALL.radius;
  const k = p.inertiaFactor;
  const g = () => (rng ? rng.gauss() : 0);

  // Surface slope + random roughness.
  let normal = norm(v3(-patch.slopeX, -patch.slopeY, 1));
  const sTilt = patch.randomTiltSigmaDeg * DEG;
  const tx = g() * sTilt;
  const ty = g() * sTilt;
  normal = norm(v3(normal.x + tx, normal.y + ty, normal.z));
  const surfaceTiltDeg = Math.hypot(tx, ty) / DEG;

  // Seam presentation: seam plane vertical <=> its normal is horizontal.
  const seamUpright = 1 - Math.abs(dot(seamNormal, Z)); // 1 = bolt upright, 0 = flat
  const seamContact = clamp((seamUpright - 0.5) / 0.45, 0, 1);
  // Which way the seam points across the line of travel (+1 = left).
  const horizV = norm(v3(v.x, v.y, 0));
  const lateral = cross(Z, horizV);
  const nPerp = perp(seamNormal, norm(v));
  const pointing = -Math.sign(dot(seamNormal, norm(v))) * Math.sign(dot(nPerp, lateral));
  const uprightFactor = lerp(p.seamUprightMin, p.seamUprightMax, seamContact);
  const seamSigma = patch.seamTiltSigmaDeg * p.seamDeflectionGain * ball.seamProminence * uprightFactor;
  const seamTiltDeg = seamSigma * (g() + p.seamDeflectionBias * pointing * seamContact);

  const vn = -dot(v, normal);
  if (vn <= 0) {
    return { v, omega, normal, cor: 0, friction: 0, gripped: false, seamContact, seamTiltDeg, surfaceTiltDeg, normalSpeedIn: vn };
  }

  let cor = patch.cor * (1 - p.corSpeedSlope * (vn - p.corRefNormalSpeed));
  cor *= lerp(p.corSoftBallFactor, 1, ball.hardness);
  cor += g() * patch.corJitter;
  cor = clamp(cor, 0.12, 0.85);
  const friction = patch.friction * lerp(1, p.frictionRoughBallFactor, meanRoughness(ball)) * (ball.grip ?? 1);

  const jn = m * (1 + cor) * vn;
  const rc = scale(normal, -r); // centre -> contact point
  const u = add(v, cross(omega, rc));
  const ut = perp(u, normal);
  const slip = len(ut);
  const jStop = (m * k * slip) / (1 + k);
  let jt: Vec3;
  let gripped = false;
  // Rough (footmarks) is loose and deforms: the ball bites and over-rotates, so more spin turns into deviation.
  const jNeeded = jStop * (1 + p.gripTangentialRebound + p.roughBite * (patch.footmark ?? 0));
  if (slip < 1e-9) {
    jt = v3(0, 0, 0);
    gripped = true;
  } else if (friction * jn >= jNeeded) {
    jt = scale(ut, -jNeeded / slip);
    gripped = true;
  } else {
    jt = scale(ut, (-friction * jn) / slip);
  }

  let vOut = add(v, scale(add(scale(normal, jn), jt), 1 / m));
  // Seam movement: rotate the outgoing horizontal velocity (positive = toward +y).
  vOut = rotate(vOut, Z, seamTiltDeg * DEG);
  const omegaOut = add(omega, scale(cross(rc, jt), p.bounceSpinTransfer / (k * m * r * r)));
  return { v: vOut, omega: omegaOut, normal, cor, friction, gripped, seamContact, seamTiltDeg, surfaceTiltDeg, normalSpeedIn: vn };
}
