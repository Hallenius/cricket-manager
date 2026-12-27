import { BATTER_POPPING_X, BATTER_STUMPS_X, BOWLER_POPPING_X } from '../physics/constants.ts';
import type { DeliveryInput, DeliveryResult, MatchConditions } from '../physics/delivery.ts';
import { simulateDelivery } from '../physics/delivery.ts';
import { clamp, lerp } from '../physics/math.ts';
import { type Rng, createRng, deriveSeed } from '../physics/rng.ts';
import { v3 } from '../physics/vec3.ts';
import { type MentalAttributes, type MentalContext, effectiveMental, mentalOf, morale, mu } from '../players/mental.ts';
import {
  DEFAULT_PHYSICAL, FRESH, type PhysicalAttributes, type PlayerCondition, drainForDelivery, fatigueEffects, physicalPaceBonusKph,
} from './stamina.ts';

/**
 * Football Manager style attributes: 1-20, where 20 is the best in the world.
 * Technical first; mental and physical (and hidden) attributes come later.
 */
export interface TechnicalAttributes {
  /** How consistently the ball lands exactly where the bowler meant. */
  control: number;
  /** Top speed: 20 ≈ 160 km/h, 17 ≈ 150, 14 ≈ 140, 11 ≈ 130; spinners in single figures. */
  pace: number;
  /** How much bounce they get: high arm, braced front leg, hitting the deck. */
  bounce: number;
  /** Movement from swing and cut overall, and how reliably the seam comes out as intended. */
  seam: number;
  // Pace delivery types: how well they execute each (amount of movement and consistency).
  yorker: number;
  bouncer: number;
  outswing: number;
  inswing: number;
  legCutter: number;
  offCutter: number;
  slowerBall: number;
  // Spinners: Spin and Flight replace Seam.
  /** Revolutions on the ball: how much it turns, and how much it drifts in the air. */
  spin: number;
  /** How well they add loop and airtime: slower through the air, more dip. */
  flight: number;
  // Wrist spin delivery types.
  legBreak: number;
  wrongUn: number;
  slider: number;
  // Finger spin delivery types.
  offBreak: number;
  doosra: number;
  armBall: number;
  /** Both kinds of spinner. */
  topSpinner: number;
}

/** Which technical attributes a bowler of this kind uses (the rest are ignored). */
export const PACE_ATTRS: (keyof TechnicalAttributes)[] = ['control', 'pace', 'bounce', 'seam', 'yorker', 'bouncer', 'outswing', 'inswing', 'legCutter', 'offCutter', 'slowerBall'];
export const WRIST_ATTRS: (keyof TechnicalAttributes)[] = ['control', 'pace', 'bounce', 'spin', 'flight', 'legBreak', 'wrongUn', 'topSpinner', 'slider'];
export const FINGER_ATTRS: (keyof TechnicalAttributes)[] = ['control', 'pace', 'bounce', 'spin', 'flight', 'offBreak', 'doosra', 'topSpinner', 'armBall'];

/** Bowler archetypes (subcategories to come). */
export type BowlerStyle = 'fast' | 'fastMedium' | 'medium' | 'offSpin' | 'legSpin';

export const BOWLER_STYLE_LABELS: Record<BowlerStyle, string> = {
  fast: 'Fast', fastMedium: 'Fast medium', medium: 'Medium pace', offSpin: 'Off spin', legSpin: 'Leg spin',
};

export const isSpin = (s: BowlerStyle) => s === 'offSpin' || s === 'legSpin';

export interface Bowler {
  name: string;
  arm: 'right' | 'left';
  /** Defaults from Pace: 16+ fast, 11+ fast medium, 8+ medium, below that off spin. */
  style?: BowlerStyle;
  heightM: number;
  technical: TechnicalAttributes;
  physical: PhysicalAttributes;
  mental?: Partial<MentalAttributes>;
  /** Bowling traits: heavyBall, attacksStumps, maverick, metronome. */
  traits?: string[];
}

export function bowlerStyle(b: Bowler): BowlerStyle {
  if (b.style) return b.style;
  const p = b.technical.pace;
  return p >= 16 ? 'fast' : p >= 11 ? 'fastMedium' : p >= 8 ? 'medium' : 'offSpin';
}

/** A bowler's style label with arm, e.g. "Left-arm off spin" (left-arm orthodox). */
export function styleLabel(b: Bowler): string {
  const s = bowlerStyle(b);
  if (s === 'offSpin' && b.arm === 'left') return 'Left-arm orthodox spin';
  if (s === 'legSpin' && b.arm === 'left') return 'Left-arm wrist spin';
  return `${b.arm === 'right' ? 'Right' : 'Left'}-arm ${BOWLER_STYLE_LABELS[s].toLowerCase()}`;
}

export type PaceDeliveryType =
  | 'stock' | 'outswinger' | 'inswinger' | 'legCutter' | 'offCutter'
  | 'yorker' | 'bouncer' | 'slowerBall' | 'wobbleSeam' | 'crossSeam';

/** Spin deliveries, named by what they do; labels depend on finger or wrist spin. */
export type SpinDeliveryType = 'stockSpin' | 'topSpinner' | 'armBall' | 'wrongUn';

export type DeliveryType = PaceDeliveryType | SpinDeliveryType;

export const PACE_TYPES: PaceDeliveryType[] = ['stock', 'outswinger', 'inswinger', 'legCutter', 'offCutter', 'yorker', 'bouncer', 'slowerBall', 'wobbleSeam', 'crossSeam'];
export const SPIN_TYPES: SpinDeliveryType[] = ['stockSpin', 'topSpinner', 'armBall', 'wrongUn'];
export const deliveryTypesFor = (s: BowlerStyle): DeliveryType[] => (isSpin(s) ? SPIN_TYPES : PACE_TYPES);

const SPIN_LABELS: Record<'finger' | 'wrist', Record<SpinDeliveryType, string>> = {
  finger: { stockSpin: 'Off break', topSpinner: 'Top spin', armBall: 'Arm ball', wrongUn: 'Doosra' },
  wrist: { stockSpin: 'Leg break', topSpinner: 'Top spinner', armBall: 'Slider', wrongUn: "Wrong'un" },
};

/** Name of a delivery for this bowler (a left-arm finger spinner's stock ball turns away from a right-hander). */
export function deliveryLabel(type: DeliveryType, b?: Bowler): string {
  if ((SPIN_TYPES as string[]).includes(type)) {
    const s = b ? bowlerStyle(b) : 'offSpin';
    if (type === 'stockSpin' && b?.arm === 'left') return s === 'offSpin' ? 'Left-arm orthodox (stock)' : 'Wrist spin (stock)';
    return SPIN_LABELS[s === 'legSpin' ? 'wrist' : 'finger'][type as SpinDeliveryType];
  }
  return PACE_DELIVERY_LABELS[type as PaceDeliveryType];
}

export const PACE_DELIVERY_LABELS: Record<PaceDeliveryType, string> = {
  stock: 'Stock ball (seam up)',
  outswinger: 'Outswinger',
  inswinger: 'Inswinger',
  legCutter: 'Leg cutter',
  offCutter: 'Off cutter',
  yorker: 'Yorker',
  bouncer: 'Bouncer',
  slowerBall: 'Slower ball',
  wobbleSeam: 'Wobble seam',
  crossSeam: 'Cross seam',
};

export interface DeliveryRequest {
  type: DeliveryType;
  batter: 'right' | 'left';
  wicket: 'over' | 'around';
  /** Intended pitching point; defaults depend on the delivery type. */
  lengthM?: number;
  /**
   * Intended line, metres toward the batter's OFF side from middle stump, as
   * the ball reaches the batter (popping crease) on its line from the hand:
   * bowlers adjust for the angle, so the same plan works to right- and
   * left-handers. With `atPitch` it's the line at the pitching point instead
   * (e.g. aiming at the footmarks).
   */
  lineOffM?: number;
  atPitch?: boolean;
  /** Give it a rip: more revs for more turn, at the cost of control (a maverick spinner). */
  ripIt?: boolean;
}

/** What the bowler meant and what came out, for readouts and the match engine. */
export interface PlannedDelivery {
  input: DeliveryInput;
  intended: { lengthM: number; lineOffM: number; speedKph: number; seamAngleDeg: number };
  executed: { lengthM: number; lineOffM: number; speedKph: number; seamAngleDeg: number; seamStability: number };
  /** Energy when this ball was bowled (1 = fresh). */
  energy: number;
  /** The seam did not come out as intended this ball (wobbled or scrambled). */
  seamMisfired: boolean;
}

/** The pitching line for a wanted line at the crease: on the straight line from the hand (x = release). */
function pitchLine(y: number, relY: number, lengthM: number, atPitch?: boolean): number {
  if (atPitch) return y;
  const relX = BOWLER_POPPING_X + 0.25;
  const pitchX = BATTER_STUMPS_X - Math.max(0.3, lengthM);
  const k = clamp((pitchX - relX) / (BATTER_POPPING_X - relX), 0, 1.2);
  return relY + (y - relY) * k;
}

/** 1..20 → 0..1 */
export const unit = (a: number): number => clamp((a - 1) / 19, 0, 1);

/** Top speed (km/h) from the Pace attribute. */
export function topSpeedKph(pace: number): number {
  const p = clamp(pace, 1, 20);
  // 8..20: ~3.33 km/h per point (20 = 160, 17 = 150, 14 = 140, 11 = 130).
  // 1..8: spinners and slow-mediums, 80..120 km/h.
  return p >= 8 ? 160 - (20 - p) * (10 / 3) : lerp(80, 120, (p - 1) / 7);
}

/** Release height (m) from body height and the Bounce attribute (high arm, upright action). */
export function releaseHeightM(b: Bowler): number {
  return b.heightM * 1.06 + (b.technical.bounce - 10) * 0.012;
}

interface TypeSpec {
  /** Skill at this delivery; `wrist` picks the wrist-spin attribute for spin types. */
  skill: (t: TechnicalAttributes, wrist: boolean) => number;
  lengthM: number;
  lineOffM: number;
  /** Fraction of top speed. */
  effort: (q: number) => number;
}

const SPECS: Record<DeliveryType, TypeSpec> = {
  stockSpin: { skill: (t, w) => (w ? t.legBreak : t.offBreak), lengthM: 4.6, lineOffM: 0.15, effort: () => 1 },
  topSpinner: { skill: (t) => t.topSpinner, lengthM: 4.8, lineOffM: 0.06, effort: () => 0.98 },
  armBall: { skill: (t, w) => (w ? t.slider : t.armBall), lengthM: 4.4, lineOffM: 0.08, effort: () => 1.07 },
  wrongUn: { skill: (t, w) => (w ? t.wrongUn : t.doosra), lengthM: 4.6, lineOffM: 0.1, effort: () => 0.97 },
  stock: { skill: (t) => t.seam, lengthM: 6.5, lineOffM: 0.18, effort: () => 0.955 },
  outswinger: { skill: (t) => t.outswing, lengthM: 5.5, lineOffM: 0.12, effort: () => 0.94 },
  inswinger: { skill: (t) => t.inswing, lengthM: 5.5, lineOffM: 0.3, effort: () => 0.94 },
  legCutter: { skill: (t) => t.legCutter, lengthM: 7, lineOffM: 0.05, effort: () => 0.9 },
  offCutter: { skill: (t) => t.offCutter, lengthM: 7, lineOffM: 0.25, effort: () => 0.9 },
  yorker: { skill: (t) => t.yorker, lengthM: 0.6, lineOffM: 0, effort: () => 0.97 },
  bouncer: { skill: (t) => t.bouncer, lengthM: 13.5, lineOffM: -0.05, effort: () => 0.985 },
  // Better slower balls are slower (and, once there are batters, better disguised).
  slowerBall: { skill: (t) => t.slowerBall, lengthM: 6, lineOffM: 0.12, effort: (q) => lerp(0.86, 0.75, q) },
  wobbleSeam: { skill: (t) => t.seam, lengthM: 7, lineOffM: 0.15, effort: () => 0.95 },
  crossSeam: { skill: (t) => t.seam, lengthM: 7.5, lineOffM: 0.12, effort: () => 0.95 },
};

/** A bowler's skill (1-20) at a delivery type, using the right attribute for wrist or finger spin. */
export const deliverySkill = (b: Bowler, type: DeliveryType): number => SPECS[type].skill(tech(b.technical), bowlerStyle(b) === 'legSpin');

/** The attribute a delivery type draws on, for wrist or finger spin (the one deliverySkill reads). */
export function deliveryAttr(type: DeliveryType, wrist: boolean): keyof TechnicalAttributes {
  switch (type) {
    case 'stockSpin': return wrist ? 'legBreak' : 'offBreak';
    case 'armBall': return wrist ? 'slider' : 'armBall';
    case 'wrongUn': return wrist ? 'wrongUn' : 'doosra';
    case 'outswinger': return 'outswing';
    case 'inswinger': return 'inswing';
    case 'stock': case 'wobbleSeam': case 'crossSeam': return 'seam';
    default: return type;
  }
}

/** Default target for a delivery type. */
export const defaultTarget = (type: DeliveryType) => ({ lengthM: SPECS[type].lengthM, lineOffM: SPECS[type].lineOffM });

/**
 * Turn a bowler's attributes and intent into an actual release, with
 * execution error. All randomness comes from `seed`.
 *
 * - Control and the delivery skill set the spread of length, line and speed.
 * - Pace sets the speed; Bounce adds release height.
 * - Seam (with the swing/cutter skill) sets how close the seam angle gets to
 *   the ideal ~18°, how steady it stays, and how often it misfires (wobbles).
 * - Cutters spin the ball with the fingers down one side of the seam.
 */
export function planDelivery(b: Bowler, req: DeliveryRequest, seed: number, condition: PlayerCondition = FRESH, mctx: MentalContext = {}): PlannedDelivery {
  // Concentration: keeping the standard up when tired.
  const tired0 = fatigueEffects(condition.energy);
  const conc = mu(mentalOf(b.mental).concentration ?? 10);
  const tired = { ...tired0, errorFactor: 1 + (tired0.errorFactor - 1) * lerp(1.3, 0.6, conc) };
  const m = effectiveMental(mentalOf(b.mental), mctx);
  const style = bowlerStyle(b);
  const spin = isSpin(style);
  if (spin !== (SPIN_TYPES as string[]).includes(req.type)) req = { ...req, type: spin ? 'stockSpin' : 'stock' };
  const rng = createRng(deriveSeed(seed, 'bowler-plan'));
  const t = tech(b.technical);
  const spec = SPECS[req.type];
  const wrist = style === 'legSpin';
  const q = unit(spec.skill(t, wrist)); // skill at this delivery
  const seam = unit(t.seam);
  // Accuracy mixes general Control with the delivery's own skill.
  const acc = 0.6 * unit(t.control) + 0.4 * q;
  // Mind: aggression costs accuracy if the technique isn't there; being rattled
  // costs more with low Composure; low morale a little more again.
  const aggr = spin ? 0 : mu(m.aggression);
  const rattled = condition.rattled ?? 0;
  const mind = (1 + 0.5 * aggr * (1 - unit(t.control)))
    * (1 + rattled * lerp(0.9, 0.15, mu(m.composure)))
    * (1 + Math.max(0, 0.7 - morale(m, mctx.situation)) * 0.4)
    // Confidence: on a roll they hit the spot; low on it they lose their radar.
    * (1 + 0.6 * (0.5 - (condition.confidence ?? 0.5)));
  // Finger spinners are more accurate than wrist spinners, loosely speaking.
  const styleErr = spin ? (wrist ? 1.2 : 0.85) : 1;
  const rip = spin && !!req.ripIt;
  // A metronome lands it on the same spot all day.
  const metronome = b.traits?.includes('metronome');
  const err = (metronome ? 0.7 : 1) * Math.pow(1 - acc, 1.3) * tired.errorFactor * mind * styleErr * (rip ? 1.5 : 1) + (rip ? 0.06 : 0);

  // Toward the batter's off side in world y.
  const off = req.batter === 'right' ? 1 : -1;
  // Release point: over the wicket = bowling arm by the stumps.
  const armSide = b.arm === 'right' ? 1 : -1; // right-armers' arm is on the bowler's left of the stumps (+y) when over
  const relY = req.wicket === 'over' ? armSide * (spin ? 0.22 : 0.28) : -armSide * (spin ? 0.55 : 0.75);

  const intendedLength = req.lengthM ?? spec.lengthM;
  const intendedLine = req.lineOffM ?? spec.lineOffM;
  // A spinner's variation that comes out wrong is a long hop or a full toss.
  const spinMisfire = spin && req.type !== 'stockSpin'
    ? rng.next() < (0.04 + 0.25 * Math.pow(1 - q, 1.5)) * (wrist ? 1.2 : 0.8)
    : spin && rng.next() < (0.03 * (1 - 0.5 * unit(t.control) - 0.5 * q) * (wrist ? 1.3 : 0.8) * (metronome ? 0.5 : 1) + (rip ? 0.07 : 0));
  // Quicks bowl the odd loose one too: overpitched into a half-volley, or dragged short.
  // Less often with good Control; more when tired, rattled or over-aggressive.
  const paceLoose = !spin && req.type !== 'yorker' && req.type !== 'bouncer'
    && rng.next() < (metronome ? 0.35 : 1) * lerp(0.11, 0.025, acc) * Math.min(2, tired.errorFactor * mind);
  const dragDown = spinMisfire ? (rng.next() < 0.6 ? 2.8 : -2.6)
    : paceLoose ? (rng.next() < 0.55 ? -(2 + 1.2 * rng.next()) : 2.6 + 1.6 * rng.next()) : 0;
  // Yorkers and bouncers are harder to land than a stock length unless skilled.
  const typeErr = req.type === 'yorker' || req.type === 'bouncer' ? lerp(1.4, 0.8, q) : 1;
  const lengthSd = (0.2 + 1.4 * err) * typeErr;
  const lineSd = (0.04 + 0.32 * err) * typeErr;
  const lengthM = Math.max(-1.5, intendedLength + dragDown + rng.gauss() * lengthSd);
  const lineOffM = intendedLine + rng.gauss() * lineSd;

  const top = (bowlerTopSpeedKph(b) + 2.5 * aggr + 3 * ((condition.confidence ?? 0.5) - 0.5)) * tired.paceFactor;
  // Flight: a well-flighted stock ball (and wrong'un) is slower through the air, so it loops and dips.
  const flighted = req.type === 'stockSpin' || req.type === 'wrongUn' ? lerp(1, 0.92, unit(t.flight)) : 1;
  const intendedSpeed = top * spec.effort(q) * flighted;
  const speedKph = intendedSpeed * (1 + rng.gauss() * (0.008 + 0.02 * err) * tired.speedVariationFactor);

  // Seam: ideal angle toward where the ball should go, achieved imperfectly.
  let seamAngle = 0; // + toward the batter's off side
  let stability = lerp(0.6, 0.95, seam);
  let tilt = rng.gauss() * lerp(14, 3, seam);
  let backRps = lerp(8, 14, seam);
  let turnOff = 0; // cutter spin, + = deviates toward the off side
  let shinyOff = false;
  switch (req.type) {
    case 'outswinger':
      seamAngle = lerp(9, 19, (q + seam) / 2);
      stability = lerp(0.55, 0.95, (q + seam) / 2);
      shinyOff = false; // rough side on the off side helps conventional outswing
      break;
    case 'inswinger':
      seamAngle = -lerp(9, 19, (q + seam) / 2);
      stability = lerp(0.55, 0.95, (q + seam) / 2);
      shinyOff = true;
      break;
    case 'legCutter':
      turnOff = lerp(7, 18, (q + seam) / 2);
      backRps = lerp(2, -2, q);
      seamAngle = 8;
      break;
    case 'offCutter':
      turnOff = -lerp(7, 18, (q + seam) / 2);
      backRps = lerp(2, -2, q);
      seamAngle = -8;
      break;
    case 'slowerBall':
      // Back-of-the-hand style: little backspin, some topspin and sideways spin.
      backRps = lerp(2, -6, q);
      turnOff = lerp(0, 4, q);
      stability = lerp(0.3, 0.7, q);
      break;
    case 'wobbleSeam':
      // Deliberately unstable: skilled bowlers keep it upright-ish but wobbling.
      stability = lerp(0.35, 0.15, seam);
      backRps = lerp(6, 4, seam);
      break;
    case 'stockSpin':
    case 'topSpinner':
    case 'armBall':
    case 'wrongUn':
      break;
    case 'crossSeam':
      tilt = 85 + rng.gauss() * 5;
      backRps = 9;
      stability = 0.7;
      break;
    default:
      break;
  }
  // Spin: revs from Spin, drift and dip from Flight. Turn direction is fixed
  // by arm and style (world frame): a right-arm off break turns to the
  // bowler's right, a leg break to the left.
  let worldTurn = 0;
  let worldSide = 0;
  if (spin) {
    const turnSign = (style === 'offSpin' ? -1 : 1) * armSide;
    // Revs: Spin sets them, wrist spinners get more; skill at the delivery adds a little.
    const revs = spinRevs(t.spin, wrist) * lerp(0.9, 1.05, q) * (rip ? 1.3 : 1);
    // Drift comes from the revs (sidespin) and is helped by the loop of Flight.
    const drift = lerp(1.5, 5.5, unit(t.spin)) * lerp(0.8, 1.25, unit(t.flight));
    const dip = lerp(3, 12, unit(t.flight)); // topspin from a flighted, over-the-top action
    stability = lerp(0.55, 0.85, q);
    tilt = rng.gauss() * 6;
    seamAngle = 0;
    switch (req.type) {
      case 'topSpinner': backRps = -lerp(14, 24, q) - dip * 0.3; worldTurn = turnSign * 0.15 * revs; break;
      case 'armBall': backRps = lerp(6, 12, q); worldTurn = 0; worldSide = -turnSign * lerp(1, 3, q); break;
      case 'wrongUn': backRps = -dip * 0.6; worldTurn = -turnSign * revs * lerp(0.55, 0.9, q); worldSide = turnSign * drift * 0.5; break;
      default: backRps = -dip; worldTurn = turnSign * revs; worldSide = -turnSign * drift;
    }
    worldTurn *= 1 + rng.gauss() * lerp(0.15, 0.05, q);
  }
  // Execution error on the seam: a few degrees for the best, ten for the worst.
  const intendedSeamAngle = seamAngle;
  if (!spin && req.type !== 'crossSeam' && req.type !== 'wobbleSeam') seamAngle += rng.gauss() * lerp(9, 2.5, seam);
  // Occasionally the seam just doesn't come out right.
  const misfireP = req.type === 'wobbleSeam' || spin ? 0 : 0.02 + 0.3 * Math.pow(1 - seam, 1.5) + tired.extraMisfire;
  const seamMisfired = rng.next() < misfireP;
  if (seamMisfired) {
    stability = rng.range(0.05, 0.35);
    seamAngle = rng.gauss() * 20;
    tilt += rng.gauss() * 25;
  }

  // Spinners allow for the turn they expect: straighter for the ball turning away, wider for the one turning in.
  const turnAllowance = spin && !req.atPitch ? 0.5 * Math.sign(off * worldTurn) * clamp(Math.abs(worldTurn) / 25, 0, 1.2) * 0.22 : 0;
  const input: DeliveryInput = {
    speedKph,
    release: v3(BOWLER_POPPING_X + 0.25, relY, releaseHeightM(b)),
    target: { lengthM, lineM: pitchLine(off * (lineOffM - turnAllowance), relY, lengthM, req.atPitch) },
    spin: spin ? { backRps, turnRps: worldTurn, sideRps: worldSide } : { backRps, turnRps: off * turnOff, sideRps: 0 },
    seam: {
      angleDeg: off * seamAngle,
      tiltDeg: tilt,
      stability,
      shinySide: (shinyOff ? off : -off) > 0 ? 'left' : 'right',
    },
  };
  return {
    input,
    intended: { lengthM: intendedLength, lineOffM: intendedLine, speedKph: intendedSpeed, seamAngleDeg: intendedSeamAngle },
    executed: { lengthM, lineOffM, speedKph, seamAngleDeg: seamAngle, seamStability: stability },
    seamMisfired: seamMisfired || spinMisfire,
    energy: condition.energy,
  };
}

/** Revs (rev/s) from Spin: wrist spinners generate more than finger spinners. */
export const spinRevs = (spin: number, wrist: boolean): number => lerp(wrist ? 15 : 12, wrist ? 31 : 25, unit(spin));

/** The world-frame turn (rev/s about the line of flight) of this bowler's stock ball: what a batter expects. */
export function stockTurnRps(b: Bowler): number {
  const style = bowlerStyle(b);
  if (!isSpin(style)) return 0;
  const armSide = b.arm === 'right' ? 1 : -1;
  return (style === 'offSpin' ? -1 : 1) * armSide * spinRevs(b.technical.spin, style === 'legSpin');
}

/** Top speed including the small Running speed and Strength modifiers (fresh). */
export function bowlerTopSpeedKph(b: Bowler): number {
  return topSpeedKph(b.technical.pace) + physicalPaceBonusKph(b.physical ?? DEFAULT_PHYSICAL);
}

/** Plan and simulate one delivery, and spend the bowler's energy on it. */
export function bowl(
  b: Bowler, req: DeliveryRequest, cond: MatchConditions, seed: number, condition: PlayerCondition = FRESH, mctx: MentalContext = {},
): { plan: PlannedDelivery; result: DeliveryResult; conditionAfter: PlayerCondition } {
  const plan = planDelivery(b, req, seed, condition, mctx);
  const conditionAfter = drainForDelivery(condition, b.physical ?? DEFAULT_PHYSICAL, plan.executed.speedKph, req.type, mu(mentalOf(b.mental).aggression));
  return { plan, result: simulateDelivery(plan.input, cond, seed), conditionAfter };
}

export const tech = (o: Partial<TechnicalAttributes>): TechnicalAttributes => ({
  control: 12, pace: 12, bounce: 12, seam: 12, yorker: 10, bouncer: 10, outswing: 10, inswing: 10,
  legCutter: 8, offCutter: 8, slowerBall: 8,
  spin: 4, flight: 4, legBreak: 4, wrongUn: 4, slider: 4, offBreak: 4, doosra: 4, armBall: 4, topSpinner: 4, ...o,
});
const mind = (o: Partial<MentalAttributes>): MentalAttributes => mentalOf(o);

/** Made-up example bowlers for testing (not real players). */
export const SAMPLE_BOWLERS: Bowler[] = [
  { name: 'Express quick', style: 'fast', physical: { runningSpeed: 14, strength: 14, stamina: 11 }, arm: 'right', heightM: 1.93, technical: tech({ control: 12, pace: 19, bounce: 17, seam: 11, yorker: 15, bouncer: 18, outswing: 9, inswing: 11, legCutter: 6, offCutter: 9, slowerBall: 12 }), mental: mind({ decisions: 11, anticipation: 12, composure: 10, teamwork: 9, leadership: 8, aggression: 19, determination: 15 }) },
  { name: 'Swing bowler', style: 'fastMedium', physical: { runningSpeed: 11, strength: 11, stamina: 15 }, arm: 'right', heightM: 1.85, technical: tech({ control: 16, pace: 13, bounce: 11, seam: 18, yorker: 13, bouncer: 9, outswing: 19, inswing: 16, legCutter: 12, offCutter: 11, slowerBall: 13 }), mental: mind({ decisions: 16, anticipation: 13, composure: 15, teamwork: 16, leadership: 13, aggression: 9, determination: 14 }) },
  { name: 'Left-arm seamer', style: 'fastMedium', physical: { runningSpeed: 13, strength: 13, stamina: 13 }, arm: 'left', heightM: 1.9, technical: tech({ control: 15, pace: 15, bounce: 14, seam: 16, yorker: 14, bouncer: 13, outswing: 12, inswing: 17, legCutter: 9, offCutter: 13, slowerBall: 11 }), mental: mind({ decisions: 13, anticipation: 12, composure: 13, teamwork: 12, leadership: 10, aggression: 13, determination: 16 }) },
  { name: 'Metronome', style: 'fastMedium', physical: { runningSpeed: 10, strength: 12, stamina: 18 }, arm: 'right', heightM: 1.88, technical: tech({ control: 19, pace: 12, bounce: 13, seam: 16, yorker: 12, bouncer: 8, outswing: 14, inswing: 14, legCutter: 15, offCutter: 15, slowerBall: 16 }), mental: mind({ decisions: 15, anticipation: 11, composure: 18, teamwork: 19, leadership: 15, aggression: 6, determination: 15 }) },
  { name: 'Maverick tearaway', style: 'fast', physical: { runningSpeed: 15, strength: 13, stamina: 10 }, arm: 'left', heightM: 1.88, technical: tech({ control: 9, pace: 17, bounce: 15, seam: 12, yorker: 14, bouncer: 16, outswing: 10, inswing: 15, legCutter: 8, offCutter: 10, slowerBall: 9 }), mental: mind({ decisions: 8, anticipation: 13, composure: 7, teamwork: 4, leadership: 6, aggression: 18, determination: 12 }) },
  { name: 'Medium-pace stock bowler', style: 'medium', physical: { runningSpeed: 9, strength: 11, stamina: 17 }, arm: 'right', heightM: 1.83, technical: tech({ control: 16, pace: 9, bounce: 10, seam: 14, yorker: 11, bouncer: 6, outswing: 13, inswing: 12, legCutter: 13, offCutter: 13, slowerBall: 14 }), mental: mind({ decisions: 13, composure: 14, teamwork: 17, aggression: 7 }) },
  { name: 'Off spinner', style: 'offSpin', physical: { runningSpeed: 10, strength: 10, stamina: 17 }, arm: 'right', heightM: 1.86, technical: tech({ control: 16, pace: 3, bounce: 13, spin: 14, flight: 14, offBreak: 16, doosra: 7, topSpinner: 11, armBall: 13 }), mental: mind({ decisions: 15, composure: 15, teamwork: 15, leadership: 14, aggression: 8, determination: 14 }) },
  { name: 'Leg spinner', style: 'legSpin', physical: { runningSpeed: 11, strength: 10, stamina: 15 }, arm: 'right', heightM: 1.78, technical: tech({ control: 12, pace: 2, bounce: 12, spin: 18, flight: 16, legBreak: 17, wrongUn: 15, topSpinner: 14, slider: 12 }), mental: mind({ decisions: 13, composure: 11, teamwork: 10, leadership: 9, aggression: 12, determination: 13 }) },
  { name: 'Left-arm orthodox', style: 'offSpin', physical: { runningSpeed: 10, strength: 9, stamina: 16 }, arm: 'left', heightM: 1.82, technical: tech({ control: 17, pace: 3, bounce: 11, spin: 13, flight: 15, offBreak: 16, doosra: 3, topSpinner: 9, armBall: 15 }), mental: mind({ decisions: 14, composure: 16, teamwork: 17, leadership: 11, aggression: 6, determination: 13 }) },
  { name: 'Club trundler', style: 'medium', physical: { runningSpeed: 8, strength: 9, stamina: 7 }, arm: 'right', heightM: 1.78, technical: tech({ control: 7, pace: 8, bounce: 6, seam: 7, yorker: 5, bouncer: 4, outswing: 6, inswing: 7, legCutter: 4, offCutter: 5, slowerBall: 5 }), mental: mind({ decisions: 6, anticipation: 6, composure: 6, teamwork: 10, leadership: 5, aggression: 8, determination: 9 }) },
];
