import { type Feet, stuckChance, triggerOf } from './footwork.ts';
import { creaseError, grounded, guardError } from './styles.ts';
import { BALL, BATTER_POPPING_X, BATTER_STUMPS_X, PITCH } from '../physics/constants.ts';
import { type ShotSkills, skillValue, softSpot } from './skills.ts';
import type { DeliveryResult, MatchConditions, Sample, State } from '../physics/delivery.ts';
import { type Rope, ROUND_ROPE, insideRope } from '../match/rope.ts';
import { type FlightSample, flyFrom, outfieldSurface } from '../physics/flight.ts';
import { DEG, clamp, lerp, msToKph } from '../physics/math.ts';
import { type Rng, createRng, deriveSeed } from '../physics/rng.ts';
import { type Vec3, Z, add, cross, dot, len, norm, rotate, scale, sub, v3 } from '../physics/vec3.ts';
import { type MentalAttributes, mentalOf, mu } from '../players/mental.ts';

/**
 * Batting shots, following the batting research report ("Simulating cricket
 * batting: drives") and generalised to the whole shot set: one rigid-body
 * collision between the delivery and a bat whose face direction, speed and
 * contact point come from a shot template, plus timing and contact errors and
 * the movement the batter could not see after committing.
 *
 * Straight-bat shots have a vertical blade, so contact errors across the blade
 * are sideways (outside and inside edges). Cross-bat shots (cut, pull, hook,
 * sweep) have a horizontal blade, so errors across it are up and down: a ball
 * that bounces more than expected takes the top edge.
 */

// ---------------------------------------------------------------- parameters
export interface BattingParams {
  /** Rigid-body bat-ball COR (Allen et al. 2014). */
  batCor: number;
  /** COR falls by this much per 5 m/s of normal speed above 30 m/s. */
  batCorSpeedSlope: number;
  /** Along-face restitution (no cricket value; tuning). */
  alongFaceRestitution: number;
  batFriction: number;
  batMass: number;
  batInertiaCm: number;
  batCmFromToe: number;
  sweetSpotFromToe: number;
  bladeLength: number;
  /** Batter commits to the contact point this long before contact (s). */
  commitTime: number;
  /**
   * Share of the unseen movement a batter still corrects with late hand
   * adjustment ("playing late", soft hands): club .. elite. Tuning values.
   */
  lateAdjustClub: number;
  lateAdjustElite: number;
  /** Extra execution error against a brand-new ball (fades over ~20 overs). */
  newBallDifficulty: number;
  /** Speed loss per cm off the sweet spot along / across the blade (Peploe 2018). */
  lossPerCmAlong: number;
  lossPerCmAcross: number;
  /** Twist deflection: deg × (across cm)³. */
  twistDegPerCm3: number;
  /** Face rotation with timing error, deg per ms (vertical / across). */
  faceTiltDegPerMs: number;
  faceTurnDegPerMs: number;
  /** Across-face edge thresholds (cm). */
  thickEdgeCm: number;
  thinEdgeCm: number;
  missCm: number;
}

export const DEFAULT_BATTING: BattingParams = {
  batCor: 0.46,
  batCorSpeedSlope: 0.01,
  alongFaceRestitution: 0.2,
  batFriction: 0.35,
  batMass: 1.15,
  batInertiaCm: 0.048,
  batCmFromToe: 0.335,
  sweetSpotFromToe: 0.2,
  bladeLength: 0.56,
  commitTime: 0.2,
  lateAdjustClub: 0.3,
  lateAdjustElite: 0.85,
  newBallDifficulty: 1.0,
  lossPerCmAlong: 0.013,
  lossPerCmAcross: 0.03,
  twistDegPerCm3: 1.25,
  faceTiltDegPerMs: 0.33,
  faceTurnDegPerMs: 0.45,
  thickEdgeCm: 3.5,
  thinEdgeCm: 5.4,
  missCm: 9,
};

// ---------------------------------------------------------------- batter
/**
 * Mock batter until batting attributes are designed. `skill` 1-20 sets
 * timing and contact precision (elite 3.5 ms / 1.5 cm, club 14 ms / 5 cm) and
 * judgement of line and length; `power` 1-20 sets the top sweet-spot bat
 * speed (15-24 m/s).
 */
/** The manager's scoring plan: take on the short ball, or look to score through one side of the wicket. */
export type BattingPlan = 'attackShort' | 'legSide' | 'offSide';
export const BATTING_PLAN_LABELS: Record<BattingPlan, string> = {
  attackShort: 'Attack the short ball', legSide: 'Score through the leg side', offSide: 'Score through the off side',
};

export interface MockBatter {
  name: string;
  /** The manager's scoring plan for this batter, if any. */
  plan?: BattingPlan;
  /** Tiredness (0 fresh): a long day in the field takes the edge off. */
  fatigue?: number;
  hand: 'right' | 'left';
  heightM: number;
  skill: number;
  power: number;
  /** Mental attributes: Decisions, Anticipation, Composure, Teamwork, Aggression, Flair, Determination are used. */
  mental?: Partial<MentalAttributes>;
  /**
   * Footwork (1-20): going forward or back to the right ball, getting to the
   * pitch of it, deep in the crease against spin, and front pad out of the
   * line against pace. Default 10.
   */
  footwork?: number;
  /**
   * Technique (1-20): playing the harder shots and executing cleanly, above all
   * when the ball moves. Paired with Anticipation (hand-eye): either can carry
   * a batter. Defaults to `skill`.
   */
  technique?: number;
  /** Where they like to stand. Default balanced. */
  stance?: Stance;
  /** Is the batting side's captain (batting partners get a lift). */
  captain?: boolean;
  /** Running Speed (physical, 1-20): how quickly they run between the wickets. Default 10. */
  runningSpeed?: number;
  /** Shot skills (1-20) on the front and back foot. Without them, every shot plays off Technique alone. */
  shots?: ShotSkills;
  /** Form (1-20): how well they've been batting lately. A batter in form starts with their eye more in. Default 10. */
  form?: number;
  /**
   * How "in" they are right now (0-1): low for a new batter, growing as they
   * face balls. Leave it out for a set batter of average confidence.
   */
  confidence?: number;
  /** Their preferred places in the order, and the extra starting confidence for going in there (see players/positions.ts). */
  spot?: { from: number; to: number; by: number };
  /** Batting traits: sweepsSpin, leavesWell, attacksShort, usesFeet, accumulator, counterPuncher, frontFoot, backFoot, spinBackFoot, slogger, maverick, tailGuide, targetsSpin, targetsPace, slowStarter, fastStarter, batOnBall, metronome, offStump, alongGround, deepCrease, forwardCrease. */
  traits?: string[];
  /** Hidden personality (1-20): Pressure (handling stress) and Big moments. Default 10. */
  pressureAttr?: number;
  bigMoments?: number;
}

/**
 * Getting your eye in: confidence starts from form and grows with balls faced
 * (about two-thirds of the way there after 25 balls). `lift` is extra at the
 * start, for going in at their preferred place in the order.
 */
export function confidenceFor(form = 10, ballsFaced = 0, lift = 0): number {
  const start = lerp(0.05, 0.5, u(form)) + lift;
  return start + (1 - start) * (1 - Math.exp(-ballsFaced / 25));
}
/** Execution error multiplier from confidence: shaky early on, sharper once set. */
const eye = (b: MockBatter) => (b.confidence === undefined ? 1 : lerp(1.4, 0.88, b.confidence)) * (1 + 1.2 * (b.fatigue ?? 0));

/** Stance in the crease: deep (back toward the stumps), balanced, or out in front of the crease. */
export type Stance = 'deep' | 'balanced' | 'forward';
/** How far in front of the popping crease the stance puts the batter (m; negative = back in the crease). */
export const STANCE_OFFSET: Record<Stance, number> = { deep: -0.18, balanced: 0, forward: 0.45 };

/** How the batter is approaching this ball. */
export type Intent = 'survive' | 'balanced' | 'attack';

/**
 * The manager's batting approach. "Natural" lets each batter play their own
 * game (their Aggression sets the tempo, and good players of spin or pace
 * look to score more off it). Reckless swings at nearly everything.
 */
export type BattingApproach = 'survive' | 'defensive' | 'natural' | 'attacking' | 'reckless';
export const APPROACH_LABELS: Record<BattingApproach, string> = {
  survive: 'Survive', defensive: 'Defensive', natural: 'Natural game', attacking: 'Attacking', reckless: 'Reckless',
};

/** How the manager has told the batters to play: an approach, or a target run rate (runs per over). */
export interface Tempo {
  approach?: BattingApproach;
  targetRunRate?: number;
}

const u = (a: number) => clamp((a - 1) / 19, 0, 1);
/**
 * Execution: Technique and Anticipation (hand-eye) together. Either one at
 * 20 carries a batter a long way even if the other is poor; both high is best.
 */
export function handEye(b: MockBatter): number {
  const t = u(b.technique ?? b.skill);
  const a = mu(mentalOf(b.mental).anticipation);
  const he = 0.55 * Math.max(t, a) + 0.45 * (t + a) / 2;
  // A slightly flatter top end: elite hand-eye still helps, a little less steeply.
  return he > 0.8 ? 0.8 + (he - 0.8) * 0.85 : he;
}
/** Reflexes: seeing it early (Anticipation) and having the hands for it (Technique). */
const reflexes = (b: MockBatter) => 0.6 * mu(mentalOf(b.mental).anticipation) + 0.4 * u(b.technique ?? b.skill);
const timingSdMs = (b: MockBatter) => lerp(14, 3.5, handEye(b)) * eye(b);
const contactSdCm = (b: MockBatter) => lerp(5, 1.5, handEye(b)) * eye(b);
const maxBatSpeed = (b: MockBatter) => lerp(15, 24, u(b.power));
/**
 * How fast a rolling ball slows on the outfield (m/s²). At 2.75 a firm drive that
 * beats the infield is often run down short of the rope for two or three,
 * which keeps first-class boundaries near 5-6% of balls (Shield 2022-26: 5.6%).
 */
export const OUTFIELD_ROLLING_DECEL = 2.75;

// ---------------------------------------------------------------- shots
export type DriveShot = 'straight' | 'off' | 'cover' | 'square' | 'on' | 'backFootOff' | 'backFootCover' | 'backFootStraight';
export type ShotType =
  | DriveShot
  | 'leave' | 'duck' | 'sway'
  | 'forwardDefence' | 'backDefence' | 'fend' | 'digOut'
  | 'push' | 'backPush'
  | 'flick' | 'glance'
  | 'cut' | 'lateCut' | 'pull' | 'hook' | 'sweep'
  | 'loftedDrive' | 'bigHit' | 'slog' | 'reverseSweep' | 'ramp' | 'switchHit';

/** Shots that come from Flair rather than the coaching manual. */
export const UNORTHODOX: ShotType[] = ['reverseSweep', 'ramp', 'switchHit', 'slog'];

export type ShotFamily = 'none' | 'defence' | 'straight' | 'cross';

export interface ShotTemplate {
  label: string;
  family: ShotFamily;
  /** Target azimuth: 0 = straight back past the bowler, + toward the batter's off side, ±180 = behind. */
  azimuthDeg: number;
  /** Launch angle the batter tries for (deg): a few degrees up keeps it on the ground. */
  launchDeg: number;
  frontFoot: boolean;
  /** Back-foot contact point: metres behind the popping crease. */
  depthM: number;
  /** Fraction of max bat speed (attacking shots). */
  effort: number;
  /** Fixed bat speed for blocks (m/s); overrides effort. */
  pushMs?: number;
  /** Soft hands: 0 = firm, 1 = fully relaxed grip (less effective bat mass, deader). */
  soft: number;
  /** Blade horizontal at contact (cross-bat shots). */
  horizontal: boolean;
  /** Multipliers on contact and timing error: awkward shots are harder. */
  errMult: number;
  timingMult: number;
  /**
   * When the bat's position is finally set, as a fraction of the commit time.
   * Blocks are played late, under the eyes, so less late movement is unseen.
   */
  lateness: number;
}

const T = (o: Partial<ShotTemplate> & Pick<ShotTemplate, 'label' | 'family' | 'azimuthDeg'>): ShotTemplate => ({
  launchDeg: 1, frontFoot: true, depthM: 0.2, effort: 0.8, soft: 0, horizontal: false, errMult: 1, timingMult: 1,
  lateness: o.family === 'defence' ? 0.7 : o.family === 'cross' ? 0.9 : 1, ...o,
});

export const SHOTS: Record<ShotType, ShotTemplate> = {
  // Drives (from the research report).
  straight: T({ label: 'Straight drive', family: 'straight', azimuthDeg: 0, effort: 0.8 }),
  off: T({ label: 'Off drive', family: 'straight', azimuthDeg: 22, effort: 0.8 }),
  cover: T({ label: 'Cover drive', family: 'straight', azimuthDeg: 57, effort: 0.82 }),
  square: T({ label: 'Square drive', family: 'straight', azimuthDeg: 85, effort: 0.78 }),
  on: T({ label: 'On drive', family: 'straight', azimuthDeg: -22, effort: 0.78 }),
  backFootStraight: T({ label: 'Back-foot drive (straight)', family: 'straight', azimuthDeg: 0, frontFoot: false, launchDeg: 2, effort: 0.72 }),
  backFootOff: T({ label: 'Back-foot punch (off side)', family: 'straight', azimuthDeg: 25, frontFoot: false, launchDeg: 2, effort: 0.72 }),
  backFootCover: T({ label: 'Back-foot punch (cover)', family: 'straight', azimuthDeg: 50, frontFoot: false, launchDeg: 2, effort: 0.72 }),
  // No shot.
  leave: T({ label: 'Leave', family: 'none', azimuthDeg: 0 }),
  duck: T({ label: 'Duck', family: 'none', azimuthDeg: 0 }),
  sway: T({ label: 'Sway out of the way', family: 'none', azimuthDeg: 0 }),
  // Defence: soft hands and a face angled down, so the ball drops close.
  forwardDefence: T({ label: 'Forward defence', family: 'defence', azimuthDeg: 0, launchDeg: -14, pushMs: 2.5, soft: 0.6 }),
  backDefence: T({ label: 'Back-foot defence', family: 'defence', azimuthDeg: 0, launchDeg: -14, frontFoot: false, depthM: 0.3, pushMs: 1.5, soft: 0.6 }),
  fend: T({ label: 'Fend', family: 'defence', azimuthDeg: 10, launchDeg: 6, frontFoot: false, depthM: 0.3, pushMs: 1, soft: 0.35, errMult: 1.6, timingMult: 1.4 }),
  digOut: T({ label: 'Dig out the yorker', family: 'defence', azimuthDeg: 0, launchDeg: -8, depthM: 0, frontFoot: false, pushMs: 3, soft: 0.3, errMult: 1.35, timingMult: 1.3 }),
  // Working the ball into a gap for a single.
  // Soft hands: the single comes from a ball that dies short of the ring and makes a fielder run in.
  push: T({ label: 'Push into the gap', family: 'straight', azimuthDeg: 20, launchDeg: -3, effort: 0.18, lateness: 0.85 }),
  backPush: T({ label: 'Back-foot push', family: 'straight', azimuthDeg: 20, launchDeg: -3, frontFoot: false, depthM: 0.25, effort: 0.15, lateness: 0.85 }),
  // Straight-bat leg-side shots.
  flick: T({ label: 'Flick off the pads', family: 'straight', azimuthDeg: -55, launchDeg: 3, effort: 0.7 }),
  glance: T({ label: 'Leg glance', family: 'straight', azimuthDeg: -135, launchDeg: -2, frontFoot: false, depthM: 0.45, effort: 0.25, errMult: 1.1 }),
  // Cross-bat shots.
  cut: T({ label: 'Square cut', family: 'cross', azimuthDeg: 92, launchDeg: 1, frontFoot: false, depthM: 0.15, effort: 0.85, horizontal: true, errMult: 1.15 }),
  lateCut: T({ label: 'Late cut', family: 'cross', azimuthDeg: 140, launchDeg: -2, frontFoot: false, depthM: 0.5, effort: 0.45, horizontal: true, errMult: 1.2 }),
  pull: T({ label: 'Pull', family: 'cross', azimuthDeg: -70, launchDeg: 4, frontFoot: false, depthM: 0.1, effort: 0.9, horizontal: true, errMult: 1.15 }),
  hook: T({ label: 'Hook', family: 'cross', azimuthDeg: -110, launchDeg: 12, frontFoot: false, depthM: 0.25, effort: 0.92, horizontal: true, errMult: 1.3, timingMult: 1.2 }),
  sweep: T({ label: 'Sweep', family: 'cross', azimuthDeg: -85, launchDeg: 0, effort: 0.9, horizontal: true, errMult: 1.15 }),
  // Aerial and unorthodox shots.
  loftedDrive: T({ label: 'Lofted drive', family: 'straight', azimuthDeg: 0, launchDeg: 20, effort: 0.98, errMult: 1.1, timingMult: 1.1 }),
  bigHit: T({ label: 'Goes big over the top', family: 'straight', azimuthDeg: 0, launchDeg: 33, effort: 1.2, errMult: 1.35, timingMult: 1.25 }),
  slog: T({ label: 'Slog to cow corner', family: 'cross', azimuthDeg: -45, launchDeg: 24, effort: 1.09, horizontal: true, errMult: 1.5, timingMult: 1.3 }),
  reverseSweep: T({ label: 'Reverse sweep', family: 'cross', azimuthDeg: 100, launchDeg: 5, effort: 0.5, horizontal: true, errMult: 1.45, timingMult: 1.2 }),
  ramp: T({ label: 'Ramp over the keeper', family: 'cross', azimuthDeg: -172, launchDeg: 30, effort: 0.25, horizontal: true, errMult: 2, timingMult: 1.4 }),
  switchHit: T({ label: 'Switch hit', family: 'straight', azimuthDeg: 70, launchDeg: 14, effort: 0.85, errMult: 1.8, timingMult: 1.3 }),
};

/** Kept for code written against the drives-only batter. */
export const DRIVES: Record<DriveShot, ShotTemplate> = {
  straight: SHOTS.straight, off: SHOTS.off, cover: SHOTS.cover, square: SHOTS.square, on: SHOTS.on,
  backFootStraight: SHOTS.backFootStraight, backFootOff: SHOTS.backFootOff, backFootCover: SHOTS.backFootCover,
};

/**
 * The drive whose natural line matches the predicted line at the crease;
 * front or back foot from the predicted length.
 * @param lineOutsideOff metres outside off stump at the crease (+ = wider)
 */
export function chooseDrive(lengthFromStumps: number, lineOutsideOff: number): DriveShot {
  const back = lengthFromStumps > 7.5;
  if (back) {
    if (lineOutsideOff > 0.25) return 'backFootCover';
    if (lineOutsideOff > 0.0) return 'backFootOff';
    return 'backFootStraight';
  }
  if (lineOutsideOff < -0.1) return 'on';
  if (lineOutsideOff < 0.03) return 'straight';
  if (lineOutsideOff < 0.15) return 'off';
  if (lineOutsideOff < 0.45) return 'cover';
  return 'square';
}

// ---------------------------------------------------------------- judgement
/** What the batter thinks the ball will do, at the moment they commit. */
export interface Perceived {
  /** Pitching distance from the stumps (m); negative for a full toss. */
  lengthM: number;
  fullToss: boolean;
  /** Metres outside off stump as it reaches the popping crease (+ = wider, negative = straighter or leg side). */
  lineOffCrease: number;
  zCrease: number;
  /** The same at the stumps: would it hit? */
  lineOffStumps: number;
  zStumps: number;
  speedKph: number;
}

const HW = PITCH.stumpsHalfWidth;
const R = BALL.radius;

/**
 * Shot selection from what the batter sees. "Survive" leaves anything missing
 * off stump, defends the good balls and only scores off the bad ones;
 * "attack" looks for runs. Skill sharpens the judgement of off stump.
 */
export function chooseShot(p0: Perceived, batter: MockBatter, intent: Intent, rng: Rng, aggrLevel?: number): ShotType {
  const base = chooseOrthodox(p0, batter, intent, rng, aggrLevel);
  const aggr = aggrLevel ?? (intent === 'attack' ? 1 : intent === 'balanced' ? 0.5 : 0);
  const shot = toPlan(backYourself(footworkAdjust(unorthodox(base, p0, batter, aggr, rng), p0, batter, rng), p0, batter, rng), p0, batter, rng);
  return batter.traits?.includes('slogger') ? slog(shot, p0, batter, rng) : shot;
}

/**
 * A Slogger doesn't bother defending: blocks and pushes become a swing for the
 * boundary (over the top if it's up, a pull or a cut if it's short), and only
 * the wide ones, the ones at the head and a few yorkers are let through.
 */
function slog(shot: ShotType, p: Perceived, batter: MockBatter, rng: Rng): ShotType {
  const slow = clamp(p.speedKph / 135, 0.62, 1);
  const len = p.lengthM >= 0 ? p.lengthM / slow : 0;
  const short = len > 7.5;
  const hScale = batter.heightM / 1.8;
  const attack = (): ShotType => short
    ? (p.lineOffCrease > 0.15 ? 'cut' : 'pull')
    : rng.next() < (p.lineOffCrease < 0.1 ? 0.55 : 0.25) ? 'slog' : 'loftedDrive';
  switch (shot) {
    case 'forwardDefence': case 'push': case 'backDefence': case 'backPush': case 'fend':
      return rng.next() < 0.85 ? attack() : shot;
    case 'digOut':
      return rng.next() < 0.4 ? 'slog' : shot;
    case 'leave':
      // Wide of off or down leg and reachable: have a go at it anyway.
      if (p.zCrease < 1.2 * hScale && p.lineOffCrease < 0.75 && p.lineOffCrease > -0.45 && rng.next() < 0.55) return attack();
      return shot;
    case 'straight': case 'off': case 'on': case 'cover': case 'square':
      return rng.next() < 0.5 ? 'loftedDrive' : shot;
    case 'backFootStraight': case 'backFootOff': case 'backFootCover': case 'glance':
      return rng.next() < 0.6 ? attack() : shot;
    default:
      return shot;
  }
}

const OFF_SIDE_SHOTS: ShotType[] = ['off', 'cover', 'square', 'backFootOff', 'backFootCover', 'cut', 'lateCut'];
const LEG_SIDE_SHOTS: ShotType[] = ['on', 'flick', 'pull', 'hook', 'sweep'];
/**
 * A scoring plan for one side of the wicket: shots to the other side are
 * swapped for one to the chosen side (playing across the line, a little
 * riskier) or, when the ball is too wide for that, left alone.
 */
function toPlan(shot: ShotType, p: Perceived, batter: MockBatter, rng: Rng): ShotType {
  const plan = batter.plan;
  if (plan === 'legSide' && OFF_SIDE_SHOTS.includes(shot)) {
    if (p.lineOffCrease > 0.32) return rng.next() < 0.6 ? 'leave' : shot;
    if (p.lengthM > 7.5) return p.zCrease > 0.8 ? 'pull' : 'backPush';
    return rng.next() < 0.6 ? 'flick' : 'on';
  }
  if (plan === 'offSide' && LEG_SIDE_SHOTS.includes(shot) && p.lineOffCrease > -0.18) {
    if (p.lengthM > 7.5) return p.lineOffCrease > 0.15 ? 'cut' : 'backFootOff';
    return p.lineOffCrease > 0.05 ? 'cover' : 'off';
  }
  return shot;
}

/**
 * Batters play to their strengths: a weak shot is often swapped for a safer
 * one (a poor puller defends or sways, a poor sweeper gets forward instead),
 * more so for batters with good Decisions. The very weakest rarely try it.
 */
function backYourself(shot: ShotType, p: Perceived, batter: MockBatter, rng: Rng): ShotType {
  const v = skillValue(batter.shots, shot);
  if (v === undefined || v >= 10) return shot;
  if (shot === 'forwardDefence' || shot === 'backDefence' || shot === 'digOut' || shot === 'fend') return shot;
  const dec = u(batter.mental?.decisions ?? 10);
  if (rng.next() >= clamp((10 - v) / 12, 0, 0.75) * lerp(0.6, 1.2, dec)) return shot;
  if (shot === 'loftedDrive' || shot === 'bigHit' || shot === 'slog') return 'straight';
  if (shot === 'pull' || shot === 'hook') return p.zCrease > 1.25 ? 'sway' : 'backDefence';
  const hitting = Math.abs(p.lineOffStumps + HW) < HW + R && p.zStumps < 0.75;
  if (p.lineOffStumps > 0.08 && !hitting) return 'leave';
  const back = shot === 'cut' || shot === 'lateCut' || shot === 'glance' || shot === 'backPush' || shot.startsWith('backFoot');
  return back ? 'backDefence' : 'forwardDefence';
}

/**
 * The batter's aggression level for this ball (0 = survive .. 1 = attack, up to
 * 1.2 = reckless). A target run rate sets a base level and nudges it up when
 * the batters are behind the rate (more for aggressive batters) or down when
 * ahead; it never makes them throw the wicket away: good Decisions still
 * respect the good balls.
 */
export function tempoLevel(tempo: Tempo, batter: MockBatter, spin: boolean, currentRunRate?: number): number {
  const m = mentalOf(batter.mental);
  const own = mu(m.aggression);
  if (tempo.targetRunRate !== undefined) {
    // Calibrated to the current engine's scoring: roughly 1 an over at level 0, 2.5 at level 1.
    const base = clamp((tempo.targetRunRate - 1) / 3.5, 0, 1.1);
    if (currentRunRate === undefined) return base;
    const gap = clamp((tempo.targetRunRate - currentRunRate) / 3, -0.3, 0.35);
    return clamp(base + gap * (gap > 0 ? lerp(0.5, 1, own) : 1), 0, 1.15);
  }
  switch (tempo.approach ?? 'natural') {
    case 'survive': return 0;
    case 'defensive': return 0.25;
    case 'attacking': return 0.78;
    case 'reckless': return 1.2;
    default: {
      // Natural game: their own Aggression, plus confidence against the type of bowling.
      const comfort = spin ? 0.6 * u(batter.footwork ?? 10) + 0.4 * u(batter.technique ?? batter.skill) : u(batter.technique ?? batter.skill);
      return clamp(0.08 + 0.55 * own + 0.2 * (comfort - 0.5), 0, 1);
    }
  }
}

/** The aggression level (0 survive .. 1 attack) for an intent. */
export const intentLevel = (i: Intent) => (i === 'attack' ? 1 : i === 'balanced' ? 0.5 : 0);
export const levelIntent = (a: number): Intent => (a > 0.72 ? 'attack' : a < 0.25 ? 'survive' : 'balanced');

const FRONT_BACK: [ShotType, ShotType][] = [
  ['forwardDefence', 'backDefence'], ['push', 'backPush'], ['straight', 'backFootStraight'], ['off', 'backFootOff'], ['cover', 'backFootCover'],
];

/**
 * A batter's natural lean to one foot: how far (m of length, pace terms) their
 * front/back boundary moves. Positive for a front-foot player, who gets forward
 * to a ball that much shorter; negative for a back-foot player, who goes back
 * to one that much fuller. Strongest around
 * the front/back boundary (7.5 m), fading out toward the full and the short balls.
 */
export function footShiftM(batter: MockBatter, spinning: boolean, lengthM: number): number {
  const tr = batter.traits;
  if (!tr?.length || lengthM < 0) return 0;
  let shift = tr.includes('frontFoot') ? 0.8 : tr.includes('backFoot') ? -0.8 : 0;
  // Deep in the crease they go back a little more, out in front of it forward.
  shift += tr.includes('deepCrease') ? -0.3 : tr.includes('forwardCrease') ? 0.3 : 0;
  if (spinning && tr.includes('spinBackFoot')) shift = Math.min(shift, 0) - 1.1;
  return shift * Math.exp(-(((lengthM - 7.5) / 2.6) ** 2));
}

/**
 * Footwork: the batter picks front or back foot from the length they see; the
 * closer the call, the more likely a batter with poor Footwork gets it wrong
 * (half forward to one they should have gone back to, or stuck on the crease).
 */
function footworkAdjust(shot: ShotType, p: Perceived, batter: MockBatter, rng: Rng): ShotType {
  const pair = FRONT_BACK.find(([f, b]) => f === shot || b === shot);
  if (!pair || p.lengthM < 0) return shot;
  const slow = clamp(p.speedKph / 135, 0.62, 1);
  // The front/back boundary in this ball's terms (moved by a front- or back-foot preference).
  const threshold = (7.5 + footShiftM(batter, p.speedKph < 105, p.lengthM / slow)) * slow;
  const close = Math.exp(-(((p.lengthM - threshold) / (1.6 * slow)) ** 2));
  const wrong = lerp(0.32, 0.03, u(batter.footwork ?? 10)) * close;
  if (rng.next() >= wrong) return shot;
  return shot === pair[0] ? pair[1] : pair[0];
}

/**
 * Flair: now and then the batter tries something off the coaching manual,
 * more so when they're looking to score.
 */
function unorthodox(shot: ShotType, p: Perceived, batter: MockBatter, aggr: number, rng: Rng): ShotType {
  const fl = mu(mentalOf(batter.mental).flair);
  const fam = SHOTS[shot].family;
  if (fam === 'none' || shot === 'duck' || shot === 'sway' || p.fullToss) return shot;
  const chance = Math.pow(fl, 2) * (0.004 + 0.08 * Math.max(0, aggr - 0.2));
  if (rng.next() >= chance) return shot;
  const spin = p.speedKph < 105;
  const slow = clamp(p.speedKph / 135, 0.62, 1);
  const len = p.lengthM / slow;
  if (spin && len > 3.5 && len < 8 && p.lineOffCrease > -0.1) return fl > 0.8 && rng.next() < 0.35 ? 'switchHit' : 'reverseSweep';
  if (!spin && len > 5.5 && len < 9.5 && p.lineOffCrease < 0.25 && p.zCrease < 1.1) return 'ramp';
  if (len < 5.5) return 'slog';
  return shot;
}

function chooseOrthodox(p0: Perceived, batter: MockBatter, intent: Intent, rng: Rng, aggrLevel?: number): ShotType {
  // Against slower bowling every length is "fuller": scale lengths to pace terms.
  const slow = clamp(p0.speedKph / 135, 0.62, 1);
  // A front-foot player sees the ball as a little fuller, a back-foot player as a little shorter.
  const len0 = p0.lengthM >= 0 ? p0.lengthM / slow : p0.lengthM;
  const p = { ...p0, lengthM: p0.fullToss ? len0 : len0 - footShiftM(batter, p0.speedKph < 105, len0) };
  const m = mentalOf(batter.mental);
  const q = 0.7 * u(batter.skill) + 0.3 * mu(m.decisions);
  const aggr = aggrLevel ?? intentLevel(intent);
  // Decisions: good judges score off the bad balls and respect the good ones.
  const dec = mu(m.decisions);
  const badBall = lerp(0.8, 1.25, dec);
  const goodBall = aggr > 1 ? 1.6 : lerp(1.5, 0.55, dec); // reckless: swings at the good ones too
  const hScale = batter.heightM / 1.8;
  const legSide = p.lineOffCrease < -2 * HW - 0.03; // whole line outside leg stump: on the pads or down leg
  const wayDownLeg = p.lineOffCrease < -2 * HW - 0.5;
  // A safety margin outside off stump: good players leave closer to the stumps.
  // Against spin there's time to play almost everything: only the wide ones are left.
  const spinning = p0.speedKph < 105;
  const tr = batter.traits ?? [];
  const leaves = tr.includes('leavesWell');
  // Likes to feel bat on ball: goes looking for ones others would let go.
  const feels = tr.includes('batOnBall');
  const missesOff = p.lineOffStumps > R + (spinning ? 0.3 : lerp(0.24, 0.13, q) * (1 - 0.3 * aggr) * (leaves ? 0.75 : feels ? 1.12 : 1));
  // Taking on the short ball: the trait, the manager's plan, or both.
  const shortP = (tr.includes('attacksShort') ? 2.2 : 1) * (batter.plan === 'attackShort' ? 2 : 1);
  const overTop = !p.fullToss && p.zStumps > PITCH.stumpsHeight + R + lerp(0.15, 0.05, q);
  const z = p.zCrease;

  // Head high: get out of the way, or take it on.
  if (z > 1.5 * hScale) {
    if (p.lineOffCrease < 0.2 && rng.next() < (0.1 + 0.55 * aggr) * shortP) return 'hook';
    return p.lineOffCrease > 0 ? 'sway' : 'duck';
  }
  // Chest and rib high.
  if (z > 1.05 * hScale) {
    if (p.lengthM > 8.5 && p.lineOffCrease < 0.15 && rng.next() < (0.12 + 0.6 * aggr) * shortP) return 'pull';
    if (p.lengthM > 8.5 && p.lineOffCrease > 0.3 && rng.next() < 0.1 + 0.5 * aggr) return 'cut';
    if (missesOff || (overTop && p.lineOffCrease > -2 * HW)) return p.lineOffCrease > 0.05 ? 'leave' : 'sway';
    return z > 1.3 * hScale ? 'sway' : 'fend';
  }
  if (wayDownLeg) return 'leave';
  if (p.fullToss || p.lengthM < 0.3) return legSide ? 'flick' : chooseDrive(p.lengthM, p.lineOffCrease);
  // Yorker length: jam the bat down.
  if (p.lengthM < 1.6) return legSide && rng.next() < 0.5 ? 'flick' : 'digOut';
  // Spin: sweep the ball on the stumps or pads from a good length.
  const sweeper = tr.includes('sweepsSpin');
  // Deep in the crease to spin: rarely gets forward to sweep.
  const sweepP = sweeper ? 3.5 : tr.includes('spinBackFoot') ? 0.4 : 1;
  // An accumulator works the ball into the gaps rather than driving or going aerial.
  const acc = tr.includes('accumulator');
  // An accumulator nudges more of them into gaps, and so does a metronome, who turns the strike over.
  const nudge = (acc ? 0.18 : 0) + (tr.includes('metronome') ? 0.08 : 0);
  if (p0.speedKph < 105 && p.lengthM > (sweeper ? 3.2 : 3.8) && p.lengthM < 7.5 && p.lineOffCrease < (sweeper ? 0.4 : 0.1) && rng.next() < (0.05 + 0.1 * aggr) * sweepP) return 'sweep';
  if (legSide) {
    if (p.lengthM > 9 && z > 0.7 && rng.next() < 0.25 + 0.5 * aggr) return 'pull';
    return p.lengthM > 7.5 ? 'glance' : 'flick';
  }
  // Outside off and (they think) missing: leave, unless it's there to hit.
  // A ball on the stumps that would bounce over them is still at the body: play it.
  if (missesOff || (overTop && p.lineOffStumps > 0)) {
    const w = p.lineOffCrease;
    if (p.lengthM > 8 && w > 0.35 && z < 1.0 && rng.next() < (0.35 + 0.5 * aggr + 0.15 * q) * badBall) return w > 0.75 ? 'lateCut' : 'cut';
    if (p.lengthM < 4 && w < 0.75 && rng.next() < (0.6 + 0.4 * aggr) * badBall) return chooseDrive(p.lengthM, w);
    // Poor judges chase the wide good-length ball.
    if (!leaves && p.lengthM >= 4 && p.lengthM < 8 && w < 0.45 && rng.next() < 0.25 * aggr * (goodBall - 0.55) * (feels ? 1.6 : 1) + (feels ? 0.05 : 0)) return chooseDrive(p.lengthM, w);
    // Within reach: work it away (a push through the covers, a punch, a steer) rather than always leaving.
    if (w < 0.65 && z < 1.0 * hScale && rng.next() < (spinning ? 0.75 : (0.36 + 0.45 * aggr) * (leaves ? 0.7 : feels ? 1.35 : 1)) * (1 - w / 0.75) * lerp(1.15, 0.85, dec)) {
      return p.lengthM > 7.5 ? (rng.next() < 0.5 ? 'backPush' : w > 0.25 ? 'backFootCover' : 'backFootOff') : rng.next() < 0.7 ? 'push' : chooseDrive(p.lengthM, w);
    }
    return 'leave';
  }
  // At the stumps (or close enough to have to play).
  if (p.lengthM < 3.8) {
    if (acc && rng.next() < 0.3) return 'push';
    if (rng.next() < 0.65 + 0.35 * aggr) return aggr > 0.6 && rng.next() < 0.3 * aggr * (acc ? 0.3 : 1) ? 'loftedDrive' : chooseDrive(p.lengthM, p.lineOffCrease);
    return 'forwardDefence';
  }
  // Set up in front of the stumps: a skilled batter works the ball at the stumps away through the leg side.
  const setsUp = tr.includes('offStump');
  if (setsUp && p.lineOffCrease < 0.05 && p.lengthM < 9 && z < 0.95 * hScale && rng.next() < (0.06 + 0.17 * aggr) * clamp((q - 0.4) / 0.35, 0, 1)) return p.lengthM < 7.5 ? 'flick' : 'glance';
  // Close to the stumps they defend; a little further from danger they work it into a gap.
  const safe = p.lineOffStumps > -0.02 && p.lineOffStumps < R + 0.2 ? (setsUp ? lerp(0.6, 0.8, clamp((q - 0.4) / 0.35, 0, 1)) : 0.6) : 1;
  if (p.lengthM < 7.5) {
    // Against spin there's time to work almost anything into a gap: strike rotates far more.
    const driveP = (0.04 + 0.4 * aggr) * (p.lengthM < 5.5 ? 1 : 0.35) * goodBall * (spinning ? 3 : 1) * (acc ? 0.65 : 1);
    const r = rng.next();
    if (r < driveP) return chooseDrive(p.lengthM, p.lineOffCrease);
    return r < driveP + Math.min(0.92, (spinning ? 0.5 + 0.25 * aggr : (0.3 + 0.2 * aggr) * safe) + nudge) ? 'push' : 'forwardDefence';
  }
  // Told to attack the short ball: anything back of a length and above the waist gets pulled or cut.
  if (batter.plan === 'attackShort' && p.lengthM > 8.5 && z > 0.6 * hScale) {
    if (p.lineOffCrease < 0.2 && rng.next() < 0.45 + 0.35 * aggr) return z > 1.3 * hScale ? 'hook' : 'pull';
    if (p.lineOffCrease > 0.3 && rng.next() < 0.45 + 0.35 * aggr) return 'cut';
  }
  if (z > 0.85 * hScale && p.lineOffCrease < 0.05 && rng.next() < (0.08 + 0.5 * aggr) * shortP) return 'pull';
  if (p.lineOffCrease > 0 && z < 0.95 * hScale && rng.next() < (spinning ? 0.2 : 0.05) + 0.4 * aggr) return p.lineOffCrease > 0.25 ? (spinning && p.lineOffCrease > 0.35 ? 'cut' : 'backFootCover') : 'backFootOff';
  if (spinning && p.lineOffCrease <= 0 && rng.next() < 0.15 + 0.35 * aggr) return 'pull';
  return z < 1.0 * hScale && rng.next() < (spinning ? 0.55 + 0.2 * aggr : (0.3 + 0.2 * aggr) * (p.lineOffStumps > -0.02 && p.lineOffStumps < R + 0.2 ? 0.6 : 1)) + nudge ? 'backPush' : 'backDefence';
}

// ---------------------------------------------------------------- body
/** Part of the batter the ball can hit if it gets past (or isn't offered) the bat: world-frame box. */
export interface BodyBox {
  part: 'leg' | 'body' | 'head';
  cx: number; cy: number; hx: number; hy: number; z0: number; z1: number;
}

/**
 * Where the batter's legs, body and head are for a shot. Front-foot shots
 * put the front pad just inside the line of the ball at the contact point;
 * back-foot shots go back and across to about off stump.
 */
export function stanceFor(shot: ShotType, tpl: ShotTemplate, contact: Vec3 | null, off: number, heightM: number, footwork = 0.5, forwardM = 0, inFront = 0): BodyBox[] {
  const h = heightM / 1.8;
  const legs = (frontX: number, frontY: number, backX: number, backY: number, legTop = 0.85 * h): BodyBox[] => [
    { part: 'leg', cx: frontX, cy: frontY, hx: 0.08, hy: 0.09, z0: 0, z1: legTop },
    { part: 'leg', cx: backX, cy: backY, hx: 0.08, hy: 0.09, z0: 0, z1: legTop },
  ];
  const upper = (x: number, y: number, low: number, high: number): BodyBox[] => [
    { part: 'body', cx: x, cy: y, hx: 0.12, hy: 0.17, z0: low, z1: high },
    { part: 'head', cx: x, cy: y, hx: 0.11, hy: 0.11, z0: high, z1: high + 0.3 * h },
  ];
  const P = BATTER_POPPING_X - forwardM;
  if (shot === 'duck') return [...legs(P + 0.1, -off * 0.15, P + 0.45, off * 0.02, 0.5 * h), ...upper(P + 0.3, -off * 0.05, 0.45 * h, 0.95 * h)];
  if (shot === 'sway') {
    const away = contact ? -Math.sign(contact.y || -off) : -off;
    return [...legs(P + 0.1, -off * 0.15, P + 0.45, off * 0.02), ...upper(P + 0.35, away * 0.35 - off * 0.05, 0.85 * h, 1.45 * h)];
  }
  if (tpl.family === 'none') return [...legs(P + 0.1, -off * 0.18, P + 0.45, off * 0.03), ...upper(P + 0.3, -off * 0.06, 0.85 * h, 1.45 * h)];
  // Set up in front of the stumps: the pads are on the line of a straight ball.
  const clear = 1 - inFront;
  if (tpl.frontFoot && contact) {
    // Good footwork gets the pad outside the line of the ball, so the bat comes down past it;
    // poor footwork leaves the pad in the way (more LBW shouts).
    const fy = clamp(contact.y - off * lerp(0.07, 0.19, footwork) * clear, -0.45, 0.45);
    return [...legs(contact.x + 0.16, fy, P + 0.42, -off * 0.12 * clear), ...upper(contact.x + 0.35, (fy - off * 0.12) / 2, 0.85 * h, 1.4 * h)];
  }
  // Back foot: back and across (deeper for good footwork).
  const d = contact ? clamp(contact.x - P - tpl.depthM, 0, 0.4) : 0;
  if (d > 0) return [...legs(P - 0.1 + d, -off * 0.22, Math.min(P + 0.5 + d, BATTER_STUMPS_X - 0.1), off * 0.03), ...upper(P + 0.35 + d, -off * 0.05, 0.85 * h, 1.45 * h)];
  return [...legs(P - 0.1, -off * 0.22, P + 0.5, off * 0.03), ...upper(P + 0.35, -off * 0.05, 0.85 * h, 1.45 * h)];
}

// ---------------------------------------------------------------- result
export type ContactType = 'middle' | 'thick edge' | 'thin edge' | 'missed' | 'left alone';

export interface ShotResult {
  shot: ShotType | null;
  label: string;
  family: ShotFamily;
  contact: ContactType;
  intent: Intent;
  /** Pressure got to them: a rash shot. */
  rash?: boolean;
  /** Lost focus against a part-timer or weaker bowler and went after them. */
  lostFocus?: boolean;
  /** Misread a spinner's variation. */
  misread?: boolean;
  /** Came down the pitch (metres out of the crease at contact). */
  charged?: number;
  /** Went off the manager's plan this ball (low Teamwork). */
  ownPlan?: boolean;
  /** How the feet moved. */
  feet?: Feet;
  /** How far in front of the popping crease the batter was (m). */
  outOfCreaseM: number;
  /** What the batter saw at the commit point (after their judgement error). */
  predicted: { lengthFromStumps: number; lineOutsideOff: number; contactHeight: number };
  perceived: Perceived | null;
  /** Ball position at the bat. */
  contactPoint: Vec3 | null;
  contactTime: number;
  errors: { timingMs: number; alongCm: number; acrossCm: number; unseenAcrossCm: number; unseenAlongCm: number };
  batSpeed: number;
  exitSpeedKph: number;
  launchAngleDeg: number;
  /** Direction off the bat: 0 = straight back, + toward the batter's off side, ±180 = behind. */
  azimuthDeg: number;
  /** Where it went, in fielding terms. */
  region: string;
  /** Horizontal distance (from the contact point) to the first bounce, if it was in the air. */
  carryM: number;
  /** Time of the first bounce off the bat (0 if it never landed before stopping). */
  firstBounceT: number;
  /** Distance from the middle of the pitch where it stopped (ignoring fielders). */
  distanceM: number;
  reachedBoundary: boolean;
  /** Edge direction: + = toward the off side or top edge, - = inside or bottom edge. */
  edgeSide: number;
  /** The batter's legs, body and head for this shot. */
  stance: BodyBox[];
  samples: FlightSample[];
}

/** Ball state at time t by interpolating the delivery samples. */
export function stateAt(samples: Sample[], t: number): State {
  let i = 1;
  while (i < samples.length - 1 && samples[i].t < t) i++;
  let a = samples[i - 1];
  const b = samples[i];
  if (b.t - a.t < 1e-9) a = b;
  const k = b.t > a.t ? clamp((t - a.t) / (b.t - a.t), 0, 1) : 0;
  const mix = (x: Vec3, y: Vec3) => add(scale(x, 1 - k), scale(y, k));
  return { t, p: mix(a.p, b.p), v: mix(a.v, b.v), omega: mix(a.omega, b.omega), seam: norm(mix(a.seam, b.seam)) };
}

/** First time the sampled path reaches x (linear interpolation), or null. */
export function timeAtX(samples: { t: number; p: Vec3 }[], x: number): number | null {
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1];
    const b = samples[i];
    if (a.p.x < x && b.p.x >= x) return a.t + ((x - a.p.x) / (b.p.x - a.p.x)) * (b.t - a.t);
  }
  return null;
}

/** Fielding region for a shot azimuth (off-positive, 0 = straight back). */
export function regionFor(az: number): string {
  const a = ((az + 540) % 360) - 180;
  const abs = Math.abs(a);
  const offSide = a > 0;
  if (abs < 8) return 'straight down the ground';
  if (abs < 35) return offSide ? 'mid-off' : 'mid-on';
  if (abs < 70) return offSide ? 'cover' : 'midwicket';
  if (abs < 105) return offSide ? 'point' : 'square leg';
  if (abs < 150) return offSide ? 'third man / gully' : 'fine leg';
  return offSide ? 'slips / keeper' : 'leg slip / keeper';
}

/** What the batter expects from the commit point: no more swing or seam, an "average" bounce. */
export function perceive(
  delivery: DeliveryResult, batter: MockBatter, cond: MatchConditions, P: BattingParams, rng: Rng | null, commitTime = P.commitTime,
  view: { judgementFactor?: number; expectTurnRps?: number } = {},
) {
  const samples = delivery.samples;
  const off = batter.hand === 'right' ? 1 : -1;
  const tCrease = timeAtX(samples, BATTER_POPPING_X) ?? samples[samples.length - 1].t;
  const tCommit = Math.max(0, tCrease - 0.03 - commitTime);
  let atCommit = stateAt(samples, tCommit);
  const bounced = delivery.bounces.length > 0 && delivery.bounces[0].t <= tCommit;
  if (view.expectTurnRps !== undefined && !bounced) {
    // Misread: they expect the stock ball's turn (the spin about the line of flight).
    const f = norm(atCommit.v);
    const rifle = dot(atCommit.omega, f);
    atCommit = { ...atCommit, omega: add(atCommit.omega, scale(f, -rifle - 2 * Math.PI * view.expectTurnRps)) };
  }
  const predicted = flyFrom(atCommit, cond, {
    surfaceAt: cond.pitch.surfaceAt, rng: null, noSwing: true, sampleEvery: 0.002, maxTime: 1.5,
    stop: (s) => s.p.x > BATTER_STUMPS_X + 0.5,
  });
  const pBounce = bounced ? delivery.bounces[0].position : predicted.hits.find((h) => h.p.x < BATTER_STUMPS_X)?.p;
  const lengthM = pBounce ? BATTER_STUMPS_X - pBounce.x : -1;
  const atCrease = stateAtPath(predicted.samples, BATTER_POPPING_X);
  const atStumps = stateAtPath(predicted.samples, BATTER_STUMPS_X);
  // Judgement: better players read line and length more precisely.
  const q = u(batter.skill);
  const jf = (view.judgementFactor ?? 1) * lerp(1.3, 0.75, mu(mentalOf(batter.mental).decisions));
  const g = () => (rng ? rng.gauss() * jf : 0);
  const eLine = g() * lerp(0.06, 0.015, q);
  const eLen = g() * lerp(0.5, 0.15, q);
  const eZ = g() * lerp(0.08, 0.03, q);
  const lineOff = (y: number) => off * y - HW;
  const perceived: Perceived = {
    lengthM: lengthM + (lengthM >= 0 ? eLen : 0),
    fullToss: !pBounce,
    lineOffCrease: (atCrease ? lineOff(atCrease.p.y) : 0) + eLine,
    zCrease: (atCrease?.p.z ?? 0.5) + eZ,
    lineOffStumps: (atStumps ? lineOff(atStumps.p.y) : 0) + eLine,
    zStumps: (atStumps?.p.z ?? 0.5) + eZ,
    speedKph: delivery.release.speedKph,
  };
  return { perceived, predicted, pBounce, tCommit, atCommit, exact: { lengthM, lineOffCrease: atCrease ? lineOff(atCrease.p.y) : 0, zCrease: atCrease?.p.z ?? 0 } };
}

/** What failing light costs a batter at its worst: judging line and length, and middling it. */
export const DIM_LIGHT = { judgement: 0.25, contact: 0.2 };

export interface ShotOptions {
  /** Force a shot instead of the batter's choice. */
  shot?: ShotType;
  intent?: Intent;
  params?: Partial<BattingParams>;
  /** A round ground of this size; `rope` for a real one's shape. */
  boundaryM?: number;
  rope?: Rope;
  /** No execution error, no judgement error and no unseen movement. */
  perfect?: boolean;
  /** Force specific errors (testing / replays). */
  force?: { timingMs?: number; acrossCm?: number; alongCm?: number };
  /** Added to the batter's aggression level for this ball (a counter puncher coming in after a wicket). */
  levelBoost?: number;
  /** How far into a slow start the batter is (1 on arrival, 0 once in): see startStyle in styles.ts. */
  guard?: number;
  /** Where the fielders are (azimuths, off-side positive): the batter aims for the gaps. */
  fieldAzimuths?: number[];
  /** The bowler's azimuth in the follow-through: a drive down the ground goes past them. */
  bowlerAzimuth?: number;
  /** Pressure from dot balls (0..1): low Composure may play a rash shot. */
  pressure?: number;
  /** A big moment (0..1): the nineties, a final. Big moments and Pressure decide who rises to it. */
  bigMoment?: number;
  /** Weight pushed back by a run of short balls (0..1): the full ball, above all the yorker, is harder to get forward to. */
  weightBack?: number;
  /** How hard the ball is to pick up (0..1): a pink ball at twilight, less so once it's dark. */
  dim?: number;
  /** Intimidation from an aggressive quick (0..1): judgement suffers without Composure. */
  intimidation?: number;
  /** The batter misread a spinner's variation and expects this (world-frame) turn. */
  expectTurnRps?: number;
  /** The manager's stance for this batter, overriding their own preference. */
  stance?: Stance;
  /** The manager's approach or target run rate (overrides `intent`). */
  tempo?: Tempo;
  /** The innings run rate so far (for a target run rate). */
  currentRunRate?: number;
  /**
   * How inviting it is to hit over the top (0..1): a soft ball, a tired or
   * weaker bowler, spin. The batter's Aggression, Power and confidence decide.
   */
  loft?: number;
  /** How new the ball is (1 = brand new, 0 after ~20 overs): harder to play. */
  newBall?: number;
  /** How much of a part-timer the bowler is (0 a front-line bowler, 1 a real part-timer). */
  weakBowler?: number;
}

/**
 * Aim for a gap: the middle of the widest gap in the field near the shot's
 * natural direction. Better players pick it out more precisely.
 */
/** Placement shots (pushes, nudges, flicks, cuts): worked into the middle of the widest gap nearby. */
export function placeInGap(natural: number, fieldAz: number[], skill: number, rng: Rng | null): number {
  const az = [...fieldAz].map(wrap).sort((a, b) => a - b);
  let best = natural;
  let bestScore = -Infinity;
  for (let i = 0; i < az.length; i++) {
    const a = az[i];
    const b = i + 1 < az.length ? az[i + 1] : az[0] + 360;
    const mid = wrap((a + b) / 2);
    const diff = Math.abs(wrap(mid - natural));
    if (diff > 45) continue;
    const score = (b - a) - 0.8 * diff;
    if (score > bestScore) { bestScore = score; best = mid; }
  }
  return best + (rng ? rng.gauss() * lerp(12, 3, u(skill)) : 0);
}

export function gapAzimuth(natural: number, fieldAz: number[], skill: number, rng: Rng | null): number {
  const az = [...fieldAz].map(wrap).sort((a, b) => a - b);
  // A batter steers the shot a little toward a gap, not anywhere: better players steer further.
  const maxSteer = lerp(10, 24, u(skill));
  const margin = 7; // degrees clear of a fielder
  let best = natural;
  let bestScore = -Infinity;
  for (let i = 0; i < az.length; i++) {
    const a = az[i];
    const b = i + 1 < az.length ? az[i + 1] : az[0] + 360;
    if (b - a < 2 * margin) continue;
    // The aim nearest the natural line that is clear of both fielders.
    let aimBest = NaN; let diffBest = Infinity;
    for (const n of [natural - 360, natural, natural + 360]) {
      const aim = clamp(n, a + margin, b - margin);
      const d = Math.abs(aim - n);
      if (d < diffBest) { diffBest = d; aimBest = aim; }
    }
    if (diffBest > maxSteer) continue;
    const score = Math.min(b - a, 40) - 1.5 * diffBest;
    if (score > bestScore) { bestScore = score; best = wrap(aimBest); }
  }
  return best + (rng ? rng.gauss() * lerp(12, 3, u(skill)) : 0);
}

/**
 * The batter plays a delivery: judges it, picks a shot (or is told one),
 * and the bat meets the ball with physics. Needs the delivery's samples
 * (simulateDelivery with sampleEvery > 0).
 */
export function playShot(delivery: DeliveryResult, batter: MockBatter, cond: MatchConditions, seed: number, opts: ShotOptions = {}): ShotResult {
  const P = { ...DEFAULT_BATTING, ...opts.params };
  const rng = createRng(deriveSeed(seed, 'drive'));
  const judge = createRng(deriveSeed(seed, 'judgement'));
  const step = createRng(deriveSeed(seed, 'feet'));
  const off = batter.hand === 'right' ? 1 : -1;
  const samples = delivery.samples;
  const rope: Rope = opts.rope ?? (opts.boundaryM ? { straight: opts.boundaryM, square: opts.boundaryM } : ROUND_ROPE);
  const midPitch = v3(BATTER_STUMPS_X / 2, 0, 0);
  const m = mentalOf(batter.mental);
  // Hidden Pressure blends with Composure; Big moments matters when it counts (the nineties, a final).
  const moment = opts.bigMoment ?? 0;
  const calm = clamp(mu(m.composure) + 0.25 * (u(batter.pressureAttr ?? 10) - 0.5) + 0.5 * moment * (u(batter.bigMoments ?? 10) - 0.5), 0, 1);
  const det = mu(m.determination);
  const fw = u(batter.footwork ?? 10);
  // In front of the stumps: how much the pads are in the way comes down to reflexes.
  const setsUp = !!batter.traits?.includes('offStump');
  const reflex = reflexes(batter);
  const inFront = setsUp ? lerp(0.9, 0.35, reflex) : 0;
  const spin = delivery.release.speedKph < 105;
  // The nineties or a final add a little pressure; those who shrink in big moments feel it most.
  const pressure = Math.min(1, (opts.pressure ?? 0) + 0.2 * moment * (1 - u(batter.bigMoments ?? 10)));
  // Hemmed in: low Composure may try to break the shackles; Determination digs in instead.
  const rash = !opts.shot && !opts.perfect && pressure > 0 && judge.next() < pressure * 0.35 * (1 - calm) * lerp(1.3, 0.5, det);
  // The manager's intent, or (low Teamwork) the batter's own: Aggression 10 is balanced.
  const own = mu(m.aggression);
  const ownPlan = !opts.shot && !opts.perfect && judge.next() < 0.35 * (1 - mu(m.teamwork));
  const planLevel = opts.tempo ? tempoLevel(opts.tempo, batter, spin, opts.currentRunRate) : intentLevel(opts.intent ?? 'balanced');
  let level = ownPlan ? own : planLevel;
  // A Slogger attacks whatever the plan says.
  if (batter.traits?.includes('slogger')) level = Math.max(level, 0.85);
  // A counter puncher (or anyone the match situation fires up) takes the attack to them.
  if (opts.levelBoost) level = clamp(level + opts.levelBoost, 0, 1.1);
  // A tail-ender without the technique to block it out all day plays their shots: runs while they last.
  const swing = clamp((10 - batter.skill) / 7, 0, 1);
  if (!opts.shot && !opts.perfect) level = clamp(level + 0.5 * swing, 0, 1.1);
  if (rash) level = 1;
  // Against a part-timer, low Composure loses focus and tries to cash in: quick runs, at a risk.
  const weak = opts.weakBowler ?? 0;
  const lostFocus = !rash && !opts.shot && !opts.perfect && weak > 0 && judge.next() < weak * 0.5 * Math.pow(1 - calm, 1.5);
  if (lostFocus) level = Math.max(level, 0.92);
  const intent: Intent = levelIntent(level);
  // Intimidation and pressure cost judgement without Composure; Determination finds a little extra under pressure.
  const dim = opts.dim ?? 0;
  const judgementFactor = (1 + DIM_LIGHT.judgement * dim) * (1 + 0.35 * (opts.intimidation ?? 0) * (1 - calm)) * (1 - 0.15 * pressure * Math.max(0, det - 0.5) * 2);
  // Where they stand, and whether they come down the pitch to a spinner (Aggression, Flair, Footwork).
  const stance = opts.stance ?? batter.stance ?? 'balanced';
  const standX = STANCE_OFFSET[stance];
  // Someone who prefers it there has made it work (and has its weak spot); told to stand somewhere else, they lose both.
  const crease = stance === 'deep' && batter.traits?.includes('deepCrease') ? 'deep' : stance === 'forward' && batter.traits?.includes('forwardCrease') ? 'forward' : null;
  const chargeP = spin && !opts.shot && !opts.perfect ? clamp(level * (0.02 + 0.1 * own * own + 0.06 * mu(m.flair)) * (batter.traits?.includes('usesFeet') ? 2.8 : 1) * (batter.traits?.includes('spinBackFoot') ? 0.35 : 1) + (batter.traits?.includes('usesFeet') ? 0.03 : 0), 0, 0.35) : 0;
  let charge = judge.next() < chargeP ? lerp(0.9, 1.8, fw) : 0;
  const feet: Feet = { trigger: triggerOf(batter, spin), guardM: standX, acrossM: 0.12 * inFront };
  // Good movers leave late, once it is out of the hand; the rest are off early and guessing.
  if (charge && step.next() < lerp(0.55, 0.06, fw)) feet.early = true;
  // Anticipation: picking up the flight early buys time to commit later.
  // Slower bowling gives time to watch it off the pitch before the stroke is locked in.
  const commit = P.commitTime * lerp(1.12, 0.88, mu(m.anticipation)) * lerp(0.7, 1, clamp((delivery.release.speedKph - 80) / 55, 0, 1)) + (feet.early ? 0.1 : 0) + (standX + charge) / Math.max(15, delivery.release.speedKph / 3.6);

  const seen = perceive(delivery, batter, cond, P, opts.perfect ? null : judge, commit, { judgementFactor, expectTurnRps: opts.expectTurnRps });
  const { perceived, predicted, pBounce } = seen;
  const creaseErr = crease && !opts.perfect ? creaseError(crease, seen.exact.lengthM, delivery.release.speedKph) : 1;
  // Left late and it's dropped short: they can still stop and get back.
  if (charge && !feet.early && perceived.lengthM > 5.5 && step.next() < lerp(0.35, 0.9, fw)) {
    charge = 0;
    feet.checked = true;
  }
  // New batters are more watchful; set ones play their shots.
  const playLevel = batter.confidence === undefined ? level : level * lerp(0.75, 1.1, batter.confidence);
  let shot = opts.shot ?? chooseShot(perceived, batter, intent, judge, playLevel);
  // Down the pitch: hit it on the full or the half-volley, or smother it.
  if (charge && !opts.shot) {
    const fam = SHOTS[shot].family;
    shot = level < 0.3 ? 'forwardDefence' : fam === 'none' || !SHOTS[shot].frontFoot || fam === 'cross' && shot !== 'slog' ? (level > 0.6 ? 'loftedDrive' : 'straight') : shot;
  }
  // Likes to keep shots along the ground: drives it instead of lofting it, unless the orders are to swing at everything.
  const keepsDown = !!batter.traits?.includes('alongGround') && !opts.shot && !opts.perfect;
  if (keepsDown && judge.next() < (level > 1 ? 0.35 : 0.7)) shot = grounded(shot, perceived.lineOffCrease);
  // Going big: a pitched-up ball, a reason to take it on, and the power to clear the rope.
  if (!opts.shot && opts.loft && perceived.lengthM < 5 && perceived.lineOffCrease < 0.5 && !perceived.fullToss
      && (charge || ['straight', 'off', 'on', 'cover', 'loftedDrive', 'slog', 'push'].includes(shot))) {
    const set = batter.confidence === undefined ? 1 : clamp((batter.confidence - 0.45) / 0.4, 0, 1);
    const muscle = clamp((batter.power - 7) / 9, 0, 1);
    // An accumulator keeps it on the ground; a maverick backs himself to clear the rope, fielder out or not, above all against spin.
    const trait = (batter.traits?.includes('accumulator') ? 0.35 : batter.traits?.includes('maverick') ? (spin ? 3 : 1.8) : 1) * (batter.traits?.includes('slogger') ? 2.5 : 1) * (keepsDown ? 0.25 : 1);
    const pGo = opts.loft * set * muscle * lerp(0.4, 1.6, own) * lerp(0.5, 1.4, level) * (charge ? 3 : 1) * (shot === 'push' ? 0.12 : 0.28) * (lostFocus ? 2.5 : 1) * trait;
    if (judge.next() < pGo) shot = 'bigHit';
  }
  const tpl = SHOTS[shot];
  // Do the feet go? (Told exactly what to play, they always do.)
  const slow = clamp(delivery.release.speedKph / 135, 0.62, 1);
  if (tpl.family !== 'none' && !charge && !opts.shot && !opts.perfect && seen.exact.lengthM >= 2
    && step.next() < stuckChance(batter, feet.trigger, seen.exact.lengthM / slow, delivery.release.speedKph, tpl.frontFoot, spin ? 0 : opts.weightBack)) feet.stuck = true;
  // A shot well below their own standard is one bowlers can go after. The quick short ball finds out a poor
  // puller whatever they play: the hook goes up in the air, and the fend pops off the glove.
  const quickShort = !spin && seen.exact.lengthM > 8.5 && delivery.release.speedKph > 120;
  const soft = opts.perfect ? 1 : softSpot(batter.shots, shot, quickShort);
  const hurried = quickShort ? Math.max(0, soft - 1) : 0;
  // Pulling or hooking in the air: an attacking batter takes on the man in the deep rather than rolling the wrists.
  const pullUp = (shot === 'pull' || shot === 'hook') && !opts.shot && !opts.perfect
    && judge.next() < (0.06 + 0.5 * clamp(level - 0.4, 0, 1) + 0.1 * clamp((batter.power - 10) / 8, 0, 1) + 0.5 * hurried) * (keepsDown ? 0.3 : 1)
    ? lerp(10, 24, judge.next()) : 0;

  const empty = (contact: ContactType, contactPoint: Vec3 | null = null): ShotResult => ({
    shot, label: charge ? `Down the pitch: ${tpl.label.toLowerCase()}` : tpl.label, family: tpl.family, contact, intent, rash, lostFocus: lostFocus || undefined, misread: opts.expectTurnRps !== undefined,
    feet, charged: charge || undefined, ownPlan: ownPlan || undefined, outOfCreaseM: Math.max(0, standX + charge),
    predicted: { lengthFromStumps: perceived.lengthM, lineOutsideOff: perceived.lineOffCrease, contactHeight: perceived.zCrease },
    perceived,
    contactPoint, contactTime: 0,
    errors: { timingMs: 0, alongCm: 0, acrossCm: 0, unseenAcrossCm: 0, unseenAlongCm: 0 },
    batSpeed: 0, exitSpeedKph: 0, launchAngleDeg: 0, azimuthDeg: 0, region: '', carryM: 0, firstBounceT: 0, distanceM: 0,
    reachedBoundary: false, edgeSide: 0,
    stance: stanceFor(shot, tpl, contactPoint, off, batter.heightM, fw, standX + charge, inFront),
    samples: [],
  });

  if (tpl.family === 'none') {
    const atCrease = stateAtPath(predicted.samples, BATTER_POPPING_X);
    return empty('left alone', atCrease?.p ?? null);
  }

  // Where the bat meets the ball: front foot gets towards the pitch of the ball.
  // Footwork: a longer, better-directed stride; deeper in the crease to spin.
  const reach = 0.5 * batter.heightM * lerp(0.85, 1.15, fw);
  const front = BATTER_POPPING_X - standX - charge; // where they're standing (x of the front of the crease they play from)
  let xc: number;
  if (tpl.frontFoot) {
    const inFront = pBounce ? front - pBounce.x : 0;
    xc = front - clamp(inFront - 0.5, 0.3, feet.stuck ? 0.4 * reach : reach);
  } else {
    // Playing spin off the back foot: right back, to watch it off the pitch.
    const deep = spin ? lerp(0, 0.3, fw) + (batter.traits?.includes('spinBackFoot') ? 0.15 : 0) : 0;
    xc = Math.min(BATTER_STUMPS_X - 0.35, front + (feet.stuck ? 0.4 : 1) * (tpl.depthM + deep));
  }
  // Blocks are adjusted later than drives: re-read the ball from that moment.
  const placing = tpl.lateness < 1 ? perceive(delivery, batter, cond, P, null, P.commitTime * tpl.lateness, { expectTurnRps: opts.expectTurnRps }).predicted : predicted;
  const pred = stateAtPath(placing.samples, xc);
  const tActual = timeAtX(samples, xc);
  if (!pred || tActual === null) return empty('missed');
  const actual = stateAt(samples, tActual);

  // Target: the shot's natural direction (pushes follow the line), steered toward a gap.
  let targetAz = tpl.azimuthDeg;
  if (shot === 'push' || shot === 'backPush') targetAz = clamp(naturalAzimuth(seen.exact.lineOffCrease) * 0.8, -50, 70);
  // A scoring plan for one side: work the placement shots and drives round toward it.
  if (batter.plan === 'legSide' && tpl.family !== 'defence') targetAz = Math.max(-150, targetAz - 18);
  if (batter.plan === 'offSide' && tpl.family !== 'defence') targetAz = Math.min(150, targetAz + 18);
  if (opts.fieldAzimuths?.length && tpl.family !== 'defence' && !opts.perfect && shot !== 'glance' && shot !== 'lateCut') {
    // Drives go along their line, steered a little; placement shots are worked into the gaps.
    const drive = ['straight', 'off', 'on', 'cover', 'square', 'loftedDrive', 'bigHit', 'backFootStraight'].includes(shot);
    const noBowler = opts.bowlerAzimuth === undefined ? opts.fieldAzimuths : opts.fieldAzimuths.filter((a) => a !== opts.bowlerAzimuth);
    // Better players often pierce the gap with a drive; otherwise it goes along its line, steered a little.
    const pierce = drive && rng.next() < lerp(0.4, 0.75, u(batter.skill));
    targetAz = drive && !pierce ? gapAzimuth(targetAz, noBowler, batter.skill, rng) : placeInGap(targetAz, opts.fieldAzimuths, batter.traits?.includes('accumulator') ? Math.min(20, batter.skill + 3) : batter.skill, rng);
  }
  // Face and blade geometry for the intended shot.
  const nAim = faceNormal(targetAz, 0, off);
  // A straight bat isn't vertical: the toe points out toward the off side and
  // the handle in, more so on the front foot. So an outside edge flies up a
  // little (toward the slips) and an inside edge goes down (onto pad or stumps).
  const lean = (tpl.frontFoot ? 22 : 12) * DEG;
  const blade = tpl.horizontal ? norm(cross(Z, nAim)) : norm(v3(0, -off * Math.sin(lean), Math.cos(lean)));
  let across = norm(cross(nAim, blade));
  if (tpl.horizontal ? across.z < 0 : off * across.y < 0) across = scale(across, -1); // + = off side, or up for a cross bat

  // Execution error plus the movement the batter couldn't see.
  const d = sub(actual.p, pred.p);
  const unseenAcrossCm = 100 * dot(d, across);
  const unseenAlongCm = 100 * dot(d, blade);
  const unseenTimingMs = 1000 * (tActual - pred.t) - (1000 * dot(d, nAim)) / Math.max(5, actual.v.x);
  // Playing across the line costs timing precision (drives), and some shots are just harder.
  // Aiming for a gap a little off the shot's natural line costs less than playing the wrong shot to the line.
  const lineFit = tpl.family === 'straight' && targetAz > -60
    ? Math.abs(tpl.azimuthDeg - naturalAzimuth(seen.exact.lineOffCrease)) + 0.3 * Math.abs(targetAz - tpl.azimuthDeg) : 0;
  const shotSk = skillValue(batter.shots, shot);
  // Pinned back by the short stuff: slow to get forward to the full one (good Footwork recovers sooner).
  const pinned = !spin && seen.exact.lengthM < 4 ? (opts.weightBack ?? 0) * (seen.exact.lengthM < 2 ? 1 : 0.5) * lerp(1, 0.5, fw) : 0;
  const tSd = (timingSdMs(batter) + 0.15 * lineFit) * tpl.timingMult * Math.sqrt(shotSk === undefined ? 1 : lerp(1.3, 0.78, u(shotSk))) * (1 + 0.7 * pinned) * Math.sqrt(creaseErr) * (feet.stuck ? 1.15 : 1);
  // Against pace, poor footwork means playing around the front pad to straight balls.
  const straightBall = Math.abs(seen.exact.lineOffCrease + HW) < HW + 0.1;
  const padFactor = !spin && straightBall && tpl.frontFoot ? lerp(1.3, 0.85, fw) : 1;
  // Set up in front of the stumps: a straight ball missed is a ball on the pad. Quick hands get there in time.
  const straightRisk = setsUp && straightBall ? lerp(1.9, 1.29, reflex) : 1;
  // Technique makes the harder shots easier.
  const tech = u(batter.technique ?? batter.skill);
  // Their skill at this particular shot (front-foot drive, cut, sweep...).
  const skillAt = skillValue(batter.shots, shot);
  const shotSkill = skillAt === undefined ? 1 : lerp(1.3, 0.78, u(skillAt));
  // The new ball: harder, shinier and moving more; tougher still before the eye is in.
  const fresh = spin ? 0 : (opts.newBall ?? 0) * (batter.confidence === undefined ? 1 : lerp(1.4, 0.7, batter.confidence));
  // A Slogger's rare block is a half-hearted one.
  const halfHearted = tpl.family === 'defence' && batter.traits?.includes('slogger') ? 1.4 : 1;
  // A slow starter defends tightly early on, but can't yet attack.
  const guard = guardError(opts.guard ?? 0, tpl.family === 'defence', level);
  // Reaching for it with the feet stuck, or on the charge and not to the pitch of it.
  const feetErr = feet.stuck ? 1.7 : feet.early ? 1.6 : 0.95;
  const errMult = guard * creaseErr * feetErr * (1 + (tpl.errMult - 1) * lerp(1.4, 0.6, tech)) * shotSkill * soft * (1 + P.newBallDifficulty * fresh) * (1 + DIM_LIGHT.contact * dim) * halfHearted;
  const cSd = contactSdCm(batter) * errMult * padFactor * straightRisk * (1 + 0.5 * pinned);
  const noise = opts.perfect ? 0 : 1;
  // Unseen movement left after late adjustment. Small late movement is handled
  // by hand-eye; the more the ball moves, the more it takes Technique.
  const moving = clamp((Math.abs(unseenAcrossCm) + 0.5 * Math.abs(unseenAlongCm)) / 8, 0, 1);
  const corrector = lerp(handEye(batter), tech, moving);
  const keep = 1 - clamp(lerp(P.lateAdjustClub, P.lateAdjustElite, corrector), 0, 0.9);
  // Pace off the pitch is easier to adjust to late (wrists, playing late) than sideways movement.
  const timingMs = opts.force?.timingMs ?? noise * (rng.gauss() * tSd + 0.5 * keep * unseenTimingMs);
  // Now and then the line is misjudged outright: that is where plays-and-misses
  // come from, far more than from small errors (a heavy tail, not a wider bell).
  const misjudge = rng.next() < (0.11 + 0.3 * Math.pow(1 - handEye(batter), 1.2)) * (straightBall ? (setsUp ? lerp(0.7, 0.49, reflex) : 0.2) : 1) * errMult * (tpl.family === 'defence' ? 0.35 : 1) * (1 + moving) * lerp(0.3, 1, clamp((delivery.release.speedKph - 80) / 55, 0, 1)) ? rng.gauss() * 34 : 0;
  const acrossCm = opts.force?.acrossCm ?? noise * (rng.gauss() * cSd * 0.48 + misjudge + keep * unseenAcrossCm);
  const alongCm = opts.force?.alongCm ?? noise * (rng.gauss() * cSd * 0.9 + keep * unseenAlongCm);

  const missed = Math.abs(acrossCm) > P.missCm
    || P.sweetSpotFromToe + alongCm / 100 < -0.04
    || P.sweetSpotFromToe + alongCm / 100 > P.bladeLength + 0.04
    // A straight bat can't reach much above the chest.
    || (!tpl.horizontal && actual.p.z > 1.45 * (batter.heightM / 1.8));
  const errors = { timingMs, alongCm, acrossCm, unseenAcrossCm, unseenAlongCm };
  if (missed) return { ...empty('missed', actual.p), contactTime: tActual, errors };

  // Bat at contact. The batter sets the face so the PREDICTED ball would go to
  // the target (an angled face drags the ball along it), then timing rotates it.
  // Against slower bowling a push needs more bat to reach the gap: there's no pace to use.
  const workIt = (shot === 'push' || shot === 'backPush') ? lerp(1.7, 1, clamp((delivery.release.speedKph - 80) / 55, 0, 1)) : 1;
  // Rolling the wrists and playing it late keeps the ball down, for a little less power.
  const rolled = keepsDown && tpl.family !== 'defence' && !['bigHit', 'loftedDrive', 'slog', 'ramp'].includes(shot) ? 3 : 0;
  // No weight going into it: all arms.
  const batSpeed = (rolled ? 0.94 : 1) * (feet.stuck && !tpl.pushMs ? 0.92 : 1) * (tpl.pushMs ?? maxBatSpeed(batter) * tpl.effort * workIt * (pullUp ? 1.15 : 1)) * (Math.abs(timingMs) > 25 ? 0.7 : 1);
  const PP = tpl.soft > 0 ? { ...P, batMass: P.batMass * (1 - 0.6 * tpl.soft), batCor: P.batCor * (1 - 0.45 * tpl.soft) } : P;
  // Blocks: the face goes square to the ball's path, angled down (or, for a fend, a little up).
  const back = shotAngles(scale(pred.v, -1), off);
  const aim = tpl.family === 'defence'
    ? { faceAzimuthDeg: back.azimuthDeg + 0.3 * tpl.azimuthDeg, faceTiltDeg: -back.launchDeg - 0.6 * tpl.launchDeg + 14 * hurried * (actual.p.z > 0.9 ? 1 : 0) }
    : aimFace(pred.v, actual.omega, batSpeed, targetAz, tpl.launchDeg + pullUp - rolled, off, PP);
  const turn = targetAz < -60 ? -1 : 1; // leg-side shots open the other way when late
  const phi = aim.faceAzimuthDeg + turn * P.faceTurnDegPerMs * timingMs; // late = squarer on the off side
  const beta = aim.faceTiltDeg + clamp(P.faceTiltDegPerMs * timingMs, -9, 12); // late = face pointing down
  const n = faceNormal(phi, beta, off);

  const absAcross = Math.abs(acrossCm);
  const edgeDir = scale(across, Math.sign(acrossCm) || 1);
  const toward = (v: Vec3, deg: number) => {
    const axis = cross(v, edgeDir);
    return len(axis) < 1e-9 ? v : rotate(v, norm(axis), deg * DEG);
  };
  let vOut: Vec3;
  let omegaOut = actual.omega;
  let contact: ContactType;
  if (absAcross >= P.thinEdgeCm) {
    // Thin edge: the ball keeps most of its own speed and is deflected a little.
    contact = 'thin edge';
    const t = (absAcross - P.thinEdgeCm) / (P.missCm - P.thinEdgeCm);
    vOut = scale(toward(actual.v, lerp(20, 5, t)), lerp(0.8, 0.95, t) * (1 - 0.1 * tpl.soft));
    // The rounded edge rides the ball up: the thicker the nick, the more it climbs (and carries to the cordon).
    const up = 5 * (1 - t) * DEG;
    vOut = { ...vOut, z: vOut.z + Math.hypot(vOut.x, vOut.y) * Math.tan(up) };
  } else {
    ({ v: vOut, omega: omegaOut } = batCollision(actual.v, actual.omega, n, batSpeed, alongCm, PP));
    // Off-centre losses (vibration and twist), measured by Peploe et al. 2018.
    let kv = Math.max(0.3, 1 - P.lossPerCmAlong * Math.abs(alongCm) - P.lossPerCmAcross * absAcross);
    let twist = P.twistDegPerCm3 * absAcross ** 3;
    if (absAcross >= P.thickEdgeCm) {
      contact = 'thick edge';
      const t = (absAcross - P.thickEdgeCm) / (P.thinEdgeCm - P.thickEdgeCm);
      kv = lerp(0.7, 0.4, t);
      twist = lerp(30, 80, t);
    } else {
      contact = 'middle';
      twist = Math.min(twist, 30);
    }
    vOut = toward(scale(vOut, kv), twist);
  }

  // Fly it: off the bat, onto the outfield, until it stops or reaches the rope.
  const start: State = { t: tActual, p: actual.p, v: vOut, omega: omegaOut, seam: actual.seam };
  const flight = flyFrom(start, cond, {
    surfaceAt: outfieldSurface(), rng: createRng(deriveSeed(seed, 'outfield')), sampleEvery: 0.02, maxTime: 10, dt: 0.003,
    rollingDecel: OUTFIELD_ROLLING_DECEL,
    stop: (s) => insideRope(rope, s.p.x, s.p.y) < -2,
  });
  const first = flight.hits[0];
  // No bounce before the flight stopped: it cleared the rope on the full.
  const overRope = !first && flight.final.p.z > 0.1;
  const carryM = first && first.t > tActual + 0.02 ? Math.hypot(first.p.x - actual.p.x, first.p.y - actual.p.y)
    : overRope ? Math.hypot(flight.final.p.x - actual.p.x, flight.final.p.y - actual.p.y) : 0;
  const end = flight.final.p;
  const distanceM = Math.hypot(end.x - midPitch.x, end.y);
  const horiz = Math.hypot(vOut.x, vOut.y);
  const azimuthDeg = Math.atan2(off * vOut.y, -vOut.x) / DEG;
  return {
    shot, label: charge ? `Down the pitch: ${tpl.label.toLowerCase()}` : tpl.label, family: tpl.family, contact, intent, rash, lostFocus: lostFocus || undefined, misread: opts.expectTurnRps !== undefined,
    feet, charged: charge || undefined, ownPlan: ownPlan || undefined, outOfCreaseM: Math.max(0, standX + charge),
    predicted: { lengthFromStumps: perceived.lengthM, lineOutsideOff: perceived.lineOffCrease, contactHeight: pred.p.z },
    perceived,
    contactPoint: actual.p, contactTime: tActual, errors, batSpeed,
    exitSpeedKph: msToKph(len(vOut)),
    launchAngleDeg: Math.atan2(vOut.z, horiz) / DEG,
    azimuthDeg,
    region: regionFor(azimuthDeg),
    carryM,
    firstBounceT: first?.t ?? (overRope ? flight.final.t : 0),
    distanceM,
    reachedBoundary: insideRope(rope, end.x, end.y) <= 0,
    edgeSide: contact === 'middle' ? 0 : Math.sign(acrossCm),
    stance: stanceFor(shot, tpl, actual.p, off, batter.heightM, fw, standX + charge, inFront),
    samples: flight.samples,
  };
}

/**
 * The drives-only mock batter (kept from the first batting version): leaves
 * the very wide ones and anything above the chest, drives everything else.
 */
export function playDrive(
  delivery: DeliveryResult, batter: MockBatter, cond: MatchConditions, seed: number,
  opts: { shot?: DriveShot; params?: Partial<BattingParams>; boundaryM?: number; perfect?: boolean; force?: { timingMs?: number; acrossCm?: number; alongCm?: number } } = {},
): ShotResult {
  const P = { ...DEFAULT_BATTING, ...opts.params };
  const seen = perceive(delivery, batter, cond, P, null);
  const p = seen.exact;
  let shot: ShotType = opts.shot ?? chooseDrive(p.lengthM, p.lineOffCrease);
  if (!opts.shot && (p.lineOffCrease > 0.85 || p.zCrease > 1.3)) shot = 'leave';
  return playShot(delivery, batter, cond, seed, { ...opts, shot, perfect: opts.perfect, intent: 'attack' });
}

/**
 * Rigid bat-ball collision (Cross; Allen et al. 2014; Kensrud et al. 2016).
 * n: unit face normal (pointing where the ball should go), batSpeed: speed of
 * the contact point along n, alongCm: contact offset from the sweet spot toward the handle.
 */
export function batCollision(vIn: Vec3, omegaIn: Vec3, n: Vec3, batSpeed: number, alongCm: number, P: BattingParams = DEFAULT_BATTING) {
  const m = BALL.mass;
  const pointFromToe = clamp(P.sweetSpotFromToe + alongCm / 100, 0, P.bladeLength);
  const b = Math.abs(P.batCmFromToe - pointFromToe);
  const Me = 1 / (1 / P.batMass + (b * b) / P.batInertiaCm);
  const vBat = scale(n, batSpeed);
  const rel = sub(vIn, vBat);
  const relN = dot(rel, n);
  const e = P.batCor - P.batCorSpeedSlope * Math.max(0, (Math.abs(relN) - 30) / 5);
  const eA = (e * Me - m) / (Me + m);
  const vN = dot(vIn, n);
  const vNOut = -eA * vN + (1 + eA) * batSpeed;
  // Along the face: friction removes part of the sliding velocity and turns it into spin.
  const relT = sub(rel, scale(n, relN));
  const slip = len(relT);
  const k = 0.4;
  const dvT = slip > 1e-9 ? Math.min(((1 + P.alongFaceRestitution) * k * slip) / (1 + k), P.batFriction * Math.abs(vNOut - vN)) : 0;
  const vT = sub(vIn, scale(n, vN));
  const vTOut = slip > 1e-9 ? sub(vT, scale(relT, dvT / slip)) : vT;
  const jT = slip > 1e-9 ? scale(relT, (-m * dvT) / slip) : v3(0, 0, 0);
  const omega = add(scale(omegaIn, 0.3), scale(cross(scale(n, -BALL.radius), jT), 1 / (k * m * BALL.radius ** 2)));
  return { v: add(scale(n, vNOut), vTOut), omega, apparentCor: eA };
}

/** Face normal for a face azimuth (off-positive, 0 = straight back) and forward tilt (+ = face down). */
export function faceNormal(azDeg: number, tiltDeg: number, off: number): Vec3 {
  const dir = v3(-Math.cos(azDeg * DEG), off * Math.sin(azDeg * DEG), 0);
  return norm(sub(scale(dir, Math.cos(tiltDeg * DEG)), scale(Z, Math.sin(tiltDeg * DEG))));
}

/** Direction of a velocity in shot terms. */
export function shotAngles(v: Vec3, off: number) {
  return { azimuthDeg: Math.atan2(off * v.y, -v.x) / DEG, launchDeg: Math.atan2(v.z, Math.hypot(v.x, v.y)) / DEG };
}

const wrap = (a: number) => ((a + 540) % 360) - 180;

/** Find the face orientation that sends a middled ball to (azimuth, launch). */
export function aimFace(vIn: Vec3, omega: Vec3, batSpeed: number, azDeg: number, launchDeg: number, off: number, P: BattingParams = DEFAULT_BATTING) {
  let faceAz = azDeg;
  let tilt = 8;
  for (let i = 0; i < 10; i++) {
    const out = shotAngles(batCollision(vIn, omega, faceNormal(faceAz, tilt, off), batSpeed, 0, P).v, off);
    faceAz += 0.8 * wrap(azDeg - out.azimuthDeg);
    tilt -= 0.8 * (launchDeg - out.launchDeg);
    faceAz = clamp(faceAz, Math.min(-60, azDeg - 50), Math.max(110, azDeg + 50));
    tilt = clamp(tilt, -30, 40);
  }
  return { faceAzimuthDeg: faceAz, faceTiltDeg: tilt };
}

/** The drive whose natural direction suits a line (for the across-the-line timing penalty). */
function naturalAzimuth(lineOutsideOff: number): number {
  return clamp(-22 + 150 * (lineOutsideOff + 0.1), -30, 90);
}

/** Interpolated state where a flown path crosses x. */
export function stateAtPath(samples: { t: number; p: Vec3; v: Vec3 }[], x: number): { t: number; p: Vec3; v: Vec3 } | null {
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1];
    const b = samples[i];
    if (a.p.x < x && b.p.x >= x) {
      const k = (x - a.p.x) / (b.p.x - a.p.x);
      return { t: a.t + k * (b.t - a.t), p: add(scale(a.p, 1 - k), scale(b.p, k)), v: add(scale(a.v, 1 - k), scale(b.v, k)) };
    }
  }
  return null;
}

export const SAMPLE_BATTERS: MockBatter[] = [
  { name: 'Elite stroke-maker', hand: 'right', heightM: 1.8, skill: 18, power: 15, footwork: 18, stance: 'balanced', mental: { decisions: 16, anticipation: 17, composure: 16, teamwork: 14, leadership: 15, aggression: 13, determination: 15, flair: 13 } },
  { name: 'Elite left-hander', hand: 'left', heightM: 1.83, skill: 17, power: 16, footwork: 15, stance: 'forward', mental: { decisions: 14, anticipation: 16, composure: 13, teamwork: 11, leadership: 10, aggression: 15, determination: 13, flair: 16 } },
  { name: 'Gritty opener', hand: 'right', heightM: 1.76, skill: 15, power: 10, footwork: 15, stance: 'deep', mental: { decisions: 17, anticipation: 14, composure: 19, teamwork: 17, leadership: 14, aggression: 5, determination: 19, flair: 3 } },
  { name: 'County journeyman', hand: 'left', heightM: 1.85, skill: 11, power: 12, footwork: 10, stance: 'balanced', mental: { decisions: 11, anticipation: 10, composure: 11, teamwork: 13, leadership: 9, aggression: 10, determination: 12, flair: 8 } },
  { name: 'Club batter', hand: 'right', heightM: 1.78, skill: 7, power: 9, footwork: 6, stance: 'balanced', mental: { decisions: 8, anticipation: 7, composure: 8, teamwork: 10, leadership: 6, aggression: 11, determination: 9, flair: 9 } },
  { name: 'Tail-ender', hand: 'right', heightM: 1.9, skill: 3, power: 11, footwork: 3, stance: 'balanced', mental: { decisions: 5, anticipation: 5, composure: 6, teamwork: 8, leadership: 5, aggression: 14, determination: 10, flair: 12 } },
  { name: 'Maverick dasher', hand: 'right', heightM: 1.75, skill: 15, power: 17, footwork: 16, stance: 'forward', mental: { decisions: 10, anticipation: 15, composure: 11, teamwork: 5, leadership: 7, aggression: 19, determination: 12, flair: 19 } },
];
