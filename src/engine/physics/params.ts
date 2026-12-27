/**
 * Every tunable coefficient of the ball model lives here, so the research
 * findings can be dropped in without touching the integrator.
 *
 * Speeds marked "_eq" are "equivalent speeds": the ball speed (m/s) that
 * gives the same Reynolds number in standard air (15 °C, sea level). The
 * engine converts real Reynolds numbers back to these, so hot / thin air
 * shifts the swing windows automatically.
 */
export interface PhysicsParams {
  // ----- integration -----
  /** Time step in seconds. 0.5 ms is accurate; 2 ms is fine for bulk sims. */
  dt: number;
  /** Stop simulating this far past the batter's stumps (m). */
  runoutPastStumps: number;
  maxTime: number;
  /** Deceleration of a ball rolling along the pitch (m/s²). */
  rollingDecel: number;

  // ----- ball body -----
  /** Moment of inertia factor: I = k m r². Solid sphere = 0.4. */
  inertiaFactor: number;
  /** Fractional spin decay per second in flight. */
  spinDecayPerSec: number;

  // ----- drag -----
  cdSubcritical: number;
  cdSupercritical: number;
  /** Drag crisis centre for a new ball / a fully worn ball (equivalent speed m/s). */
  dragCrisisEqNew: number;
  dragCrisisEqWorn: number;
  dragCrisisWidthEq: number;
  /** Extra drag on a fully roughened ball. */
  cdWornExtra: number;

  // ----- Magnus (spin) lift -----
  /** Magnus lift C_L = magnusCoef * S^magnusExp, S = rω/v (Robinson & Robinson 2015). */
  magnusCoef: number;
  magnusExp: number;
  magnusMax: number;

  // ----- swing -----
  /** Peak side-force coefficient from an angled seam (new ball, ideal speed). */
  swingCsSeam: number;
  /** Side-force coefficient from full rough/shiny contrast with seam upright. */
  swingCsContrast: number;
  /** Share of conventional swing left once the ball is worn, and the rough-side roughness (0..1) by which it's down to that. */
  swingWornConventional: number;
  swingWornRoughness: number;
  /** Seam angle (deg) giving the most conventional swing; force plateaus up to the fade angle. */
  swingBestSeamAngleDeg: number;
  /** Seam angles between these (deg) lose swing; spinners' steep seams barely swing. */
  swingSeamFadeStartDeg: number;
  swingSeamFadeEndDeg: number;
  /** Equivalent speed below which the seam cannot trip the boundary layer. */
  swingOnsetEq: number;
  /** Equivalent speed by which conventional swing is fully developed. */
  swingFullEq: number;
  /** Conventional swing starts to fade above this speed (new ball / worn ball). */
  swingFadeStartEqNew: number;
  swingFadeStartEqWorn: number;
  /** Speed where swing reverses direction (new ball / worn ball). */
  reverseCrossEqNew: number;
  reverseCrossEqWorn: number;
  /** Speed range above the crossover over which reverse swing builds up. */
  reverseBuildEq: number;
  /** Reverse swing strength relative to conventional. */
  reverseStrength: number;
  /** Max seam wobble (deg) for a delivery with seam stability 0. */
  maxSeamWobbleDeg: number;
  /**
   * Weather effect on swing. Wind tunnels show NO measurable humidity effect,
   * so these are small "game feel" terms (research: humidity 0-5%, cloud 0-10%).
   * Hot sun raises air turbulence over the pitch, which disrupts conventional swing.
   * factor = (1 + humidityGain*max(0,RH-0.6) + cloudGain*cloud) * (1 - sunTurbulencePenalty*sun*heat)
   */
  swingHumidityGain: number;
  swingCloudGain: number;
  sunTurbulencePenalty: number;
  /** Extra swing under lights (cool, still, damp air). Game feel like the terms above; twilight gets half. */
  swingLightsGain: number;

  // ----- bounce -----
  /** COR falls with impact speed: e = e0 * (1 - k * (vn - vnRef)). */
  corSpeedSlope: number;
  corRefNormalSpeed: number;
  /**
   * Fraction of the rigid-body friction torque that ends up as spin after the
   * bounce (the rest goes into ball and pitch deformation). The rigid model
   * gives a skidding ball ~60 rev/s of topspin, whose Magnus force then drags
   * a bouncer down to waist height; 0.4 brings short balls up to the head-high
   * heights seen in ball-tracking. Tuning value.
   */
  bounceSpinTransfer: number;
  /** Horizontal "rebound" of the contact point when the ball grips (Cross model). 0 = pure roll. */
  /** Extra over-rotation when the ball lands in footmarks (rough): more turn out of the rough. */
  roughBite: number;
  gripTangentialRebound: number;
  /** COR multiplier for a soft, old ball (hardness 0). */
  corSoftBallFactor: number;
  /** Friction multiplier for a fully roughened ball. */
  frictionRoughBallFactor: number;
  /**
   * Seam movement: the outgoing horizontal velocity is rotated by a random
   * angle with sd = pitch seam sigma × seam height × uprightness × this gain.
   */
  seamDeflectionGain: number;
  /** Uprightness factor range: scrambled seam .. bolt upright (research: 0.3..1.5). */
  seamUprightMin: number;
  seamUprightMax: number;
  /** Bias of seam deflection toward the side the seam points (0 = purely random). */
  seamDeflectionBias: number;
}

export const DEFAULT_PARAMS: PhysicsParams = {
  dt: 0.001,
  runoutPastStumps: 1.5,
  maxTime: 3,
  rollingDecel: 1.5,

  inertiaFactor: 0.4,
  spinDecayPerSec: 0.02,

  cdSubcritical: 0.45,
  cdSupercritical: 0.36,
  dragCrisisEqNew: 40,
  dragCrisisEqWorn: 32,
  dragCrisisWidthEq: 12,
  cdWornExtra: 0.02,

  magnusCoef: 0.54,
  magnusExp: 0.4,
  magnusMax: 0.45,

  swingCsSeam: 0.24,
  swingCsContrast: 0.4,
  swingWornConventional: 0.2,
  swingWornRoughness: 0.9,
  swingBestSeamAngleDeg: 18,
  swingSeamFadeStartDeg: 35,
  swingSeamFadeEndDeg: 70,
  swingOnsetEq: 14,
  swingFullEq: 22,
  swingFadeStartEqNew: 38,
  swingFadeStartEqWorn: 28,
  reverseCrossEqNew: 41,
  reverseCrossEqWorn: 30.5,
  reverseBuildEq: 2.5,
  reverseStrength: 0.7,
  maxSeamWobbleDeg: 35,
  swingHumidityGain: 0.1,
  swingCloudGain: 0.08,
  sunTurbulencePenalty: 0.15,
  swingLightsGain: 0.2,

  corSpeedSlope: 0.012,
  corRefNormalSpeed: 8,
  gripTangentialRebound: 0.1,
  roughBite: 0.9,
  bounceSpinTransfer: 0.4,
  corSoftBallFactor: 0.9,
  frictionRoughBallFactor: 1.1,
  seamDeflectionGain: 1,
  seamUprightMin: 0.3,
  seamUprightMax: 1.3,
  seamDeflectionBias: 0.2,
};

export const withParams = (p: Partial<PhysicsParams> = {}): PhysicsParams => ({
  ...DEFAULT_PARAMS,
  ...p,
});
