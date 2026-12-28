import { clamp } from '../physics/math.ts';
import type { Development } from './development.ts';
import type { MockBatter, Stance } from '../batting/shots.ts';
import { type Bowler, type BowlerStyle, type TechnicalAttributes, FINGER_ATTRS, PACE_ATTRS, WRIST_ATTRS, isSpin } from '../bowling/bowler.ts';
import type { PhysicalAttributes } from '../bowling/stamina.ts';
import { type ShotSkills, allSkills, FRONT_FOOT_KEYS, BACK_FOOT_KEYS } from '../batting/skills.ts';
import { type MentalAttributes, mentalOf } from './mental.ts';
import type { FieldingPlayer } from '../match/fielding.ts';
import { batLift } from './positions.ts';

/**
 * A cricketer: everyone has batting, bowling, mental and physical attributes
 * (1-20), weighted toward what they are. The engine reads the attributes to
 * name their role, the way Football Manager names a player's best role.
 */
export interface BattingAttributes {
  /** Playing the harder shots and executing cleanly, above all when the ball moves. */
  technique: number;
  /** Forward and back to the right ball, to the pitch of it, front pad out of the line. */
  footwork: number;
  /** Shot skills, under Front foot and Back foot. */
  shots: ShotSkills;
}

/** Fielding (1-20). Strength sets throwing speed, Running Speed movement, Anticipation close-in reactions. */
export interface FieldingAttributes {
  /** Catch chance, and the harder catches: diving, one-handed, on the boundary edge. */
  catching: number;
  /** Throwing accuracy: run-out chances and clean returns to the keeper. */
  throwing: number;
  /** Moving around the field, ground fielding, clean pick-ups, slides and dives. */
  agility: number;
  /** Wicket-keeping, from experience of the role (like FM's goalkeeper rating). */
  keeping: number;
}
export const FIELDING_KEYS: (keyof FieldingAttributes)[] = ['catching', 'throwing', 'agility', 'keeping'];
export const FIELDING_LABELS: Record<keyof FieldingAttributes, string> = { catching: 'Catching', throwing: 'Throwing accuracy', agility: 'Agility', keeping: 'Wicket-keeping' };

export interface Player {
  id: string;
  name: string;
  age: number;
  batHand: 'right' | 'left';
  bowlArm: 'right' | 'left';
  heightM: number;
  /** The kind of bowling they bowl (even if they hardly bowl). */
  bowlStyle: BowlerStyle;
  batting: BattingAttributes;
  bowling: TechnicalAttributes;
  fielding: FieldingAttributes;
  mental: MentalAttributes;
  physical: PhysicalAttributes;
  /** Where they like to stand at the crease. */
  stance: Stance;
  /** Recent form (1-20, 10 = average): a batter in form comes in with their eye more in. */
  form: number;
  /** Current ability, 1-200 (Football Manager style): a weighted sum of the attributes for their role. */
  ca: number;
  role: PlayerRole;
  /** Potential, personality, training, traits, career and form (see development.ts). */
  dev?: Development;
}

export interface PlayerRole {
  /** e.g. "Defensive-minded batsman", "Tail-ender". */
  batting: string;
  /** e.g. "Swing bowler", "Part-time off spinner", or "" if they don't bowl. */
  bowling: string;
  /** Both together, e.g. "Defensive-minded batsman, part-time off spinner". */
  label: string;
  /** Batter, bowler or all-rounder. */
  kind: 'batter' | 'bowler' | 'allRounder';
  /** Where they're best in the field: Wicket-keeper, Slip cordon, Infielder, Outfielder or Fielder. */
  fielding: string;
}

/** Where a player's fielding attributes suit them best. */
export function fieldingRoleName(p: Pick<Player, 'fielding' | 'mental' | 'physical'>): string {
  const f = p.fielding;
  if (f.keeping >= 13) return 'Wicket-keeper';
  const slip = (f.catching + p.mental.anticipation + p.mental.concentration) / 3;
  const inner = (f.agility + p.mental.anticipation + f.catching) / 3;
  const outer = (p.physical.runningSpeed + p.physical.strength + f.throwing + f.catching) / 4;
  const best = Math.max(slip, inner, outer);
  if (best < 11) return 'Fielder';
  return best === slip ? 'Slip cordon' : best === inner ? 'Infielder' : 'Outfielder';
}

const u = (a: number) => clamp((a - 1) / 19, 0, 1);
const avg = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;

/** Batting ability (1-20) from the attributes that matter most at the crease. */
export function battingRating(p: Pick<Player, 'batting' | 'mental' | 'physical'>): number {
  const m = p.mental;
  return 0.3 * p.batting.technique + 0.15 * p.batting.footwork + 0.15 * avg(allSkills(p.batting.shots)) + 0.12 * m.anticipation + 0.1 * m.decisions
    + 0.08 * m.composure + 0.05 * m.determination + 0.05 * p.physical.strength;
}

/** The technical attributes this kind of bowler uses. */
export const bowlingAttrsFor = (style: BowlerStyle) => (style === 'legSpin' ? WRIST_ATTRS : style === 'offSpin' ? FINGER_ATTRS : PACE_ATTRS);

/** Bowling ability (1-20) for their style: Control and the style's main weapons count most. */
export function bowlingRating(p: Pick<Player, 'bowling' | 'bowlStyle' | 'physical' | 'mental'>): number {
  const t = p.bowling;
  const spin = p.bowlStyle === 'offSpin' || p.bowlStyle === 'legSpin';
  const deliveries = spin
    ? (p.bowlStyle === 'legSpin' ? [t.legBreak, t.wrongUn, t.topSpinner, t.slider] : [t.offBreak, t.armBall, t.topSpinner, t.doosra])
    : [t.outswing, t.inswing, t.yorker, t.bouncer, t.legCutter, t.offCutter, t.slowerBall];
  // The best two variations matter more than the rest.
  const sorted = [...deliveries].sort((a, b) => b - a);
  const weapons = 0.6 * avg(sorted.slice(0, 2)) + 0.4 * avg(sorted.slice(2));
  const main = spin ? 0.55 * t.spin + 0.45 * t.flight : 0.5 * t.pace + 0.5 * t.seam;
  // Medium pacers live on accuracy; quicker bowlers need pace more.
  return 0.3 * t.control + 0.3 * main + 0.25 * weapons + 0.08 * p.physical.stamina + 0.07 * p.mental.decisions;
}

/** The batter the engine plays with. Skill is a stand-in for judgement until batting attributes grow. */
export function asBatter(p: Player, captain = false): MockBatter {
  const m = p.mental;
  return {
    name: p.name,
    hand: p.batHand,
    heightM: p.heightM,
    skill: Math.round(0.5 * p.batting.technique + 0.25 * m.anticipation + 0.25 * m.decisions),
    power: p.physical.strength,
    technique: p.batting.technique,
    footwork: p.batting.footwork,
    shots: p.batting.shots,
    form: p.form,
    spot: batLift(p),
    stance: stanceOf(p),
    runningSpeed: p.physical.runningSpeed,
    mental: { ...m },
    captain,
    // A specialist bowler's Metronome is about their bowling, a specialist batter's about their batting.
    traits: p.dev?.traits.filter((t) => BAT_TRAITS.has(t) && !(t === 'metronome' && p.role.kind === 'bowler')),
    pressureAttr: p.dev?.personality.pressure,
    bigMoments: p.dev?.personality.bigMoments,
  };
}

/** Where they stand at the crease: their preference as a trait first, then how they were born. */
export const stanceOf = (p: Pick<Player, 'stance' | 'dev'>): Stance =>
  p.dev?.traits.includes('deepCrease') ? 'deep' : p.dev?.traits.includes('forwardCrease') ? 'forward' : p.stance;

const BAT_TRAITS = new Set(['sweepsSpin', 'leavesWell', 'attacksShort', 'usesFeet', 'accumulator', 'counterPuncher', 'frontFoot', 'backFoot', 'spinBackFoot', 'slogger', 'maverick', 'tailGuide', 'targetsSpin', 'targetsPace', 'slowStarter', 'fastStarter', 'batOnBall', 'metronome', 'offStump', 'alongGround', 'deepCrease', 'forwardCrease']);
const BOWL_TRAITS = new Set(['heavyBall', 'attacksStumps', 'maverick', 'metronome']);

const FIELD_TRAITS = new Set(['velcroHands', 'acrobat', 'bulletArm', 'deadeye']);

/**
 * Fast bowlers field in the outfield between spells. A seam-bowling all-rounder
 * counts too, unless the slips are where they field best.
 */
export const isQuick = (p: Pick<Player, 'role' | 'bowlStyle'>): boolean =>
  !isSpin(p.bowlStyle) && (p.role.kind === 'bowler' || (p.role.kind === 'allRounder' && p.role.fielding !== 'Slip cordon'));

/** The fielder the engine places. */
export function asFielder(p: Player, keeper = false): FieldingPlayer {
  return {
    name: p.name, keeper, quick: isQuick(p), traits: p.dev?.traits.filter((t) => FIELD_TRAITS.has(t)),
    skills: { ...p.fielding, anticipation: p.mental.anticipation, concentration: p.mental.concentration, runningSpeed: p.physical.runningSpeed, strength: p.physical.strength },
  };
}

/** The bowler the engine plays with. */
export function asBowler(p: Player): Bowler {
  const traits = p.dev?.traits.filter((t) => BOWL_TRAITS.has(t) && !(t === 'metronome' && p.role.kind === 'batter'));
  // A heavy ball: hits the deck hard and gets up.
  const technical = traits?.includes('heavyBall') ? { ...p.bowling, bounce: Math.min(20, p.bowling.bounce + 2) } : { ...p.bowling };
  return { name: p.name, arm: p.bowlArm, style: p.bowlStyle, heightM: p.heightM, technical, physical: { ...p.physical }, mental: mentalOf(p.mental), traits };
}

// ---------------------------------------------------------------- roles
const STYLE_NAMES: Record<BowlerStyle, (arm: 'right' | 'left') => string> = {
  fast: () => 'fast bowler',
  fastMedium: () => 'fast-medium bowler',
  medium: () => 'medium pacer',
  offSpin: (arm) => (arm === 'left' ? 'left-arm orthodox spinner' : 'off spinner'),
  legSpin: (arm) => (arm === 'left' ? 'left-arm wrist spinner' : 'leg spinner'),
};

function bowlingRoleName(p: Pick<Player, 'bowling' | 'bowlStyle' | 'bowlArm' | 'mental' | 'physical'>, rating: number, specialist: boolean): string {
  const t = p.bowling;
  const base = STYLE_NAMES[p.bowlStyle](p.bowlArm);
  if (rating < 6 && !specialist) return '';
  if (rating < 11 && !specialist) return `Part-time ${base}`;
  switch (p.bowlStyle) {
    case 'fast':
      if (t.pace >= 17) return 'Express fast bowler';
      if (t.bouncer >= 14 && p.mental.aggression >= 14) return 'Enforcer';
      if (Math.max(t.outswing, t.inswing) >= 15) return 'Fast swing bowler';
      return 'Fast bowler';
    case 'fastMedium':
      if (Math.max(t.outswing, t.inswing) >= 15) return 'Swing bowler';
      if (t.seam >= 15) return 'Seam bowler';
      if (Math.max(t.legCutter, t.offCutter) >= 15) return 'Cutter specialist';
      return 'Fast-medium seamer';
    case 'medium':
      if (t.control >= 15) return 'Line-and-length bowler';
      if (Math.max(t.outswing, t.inswing) >= 14) return 'Medium-pace swing bowler';
      return 'Medium pacer';
    case 'offSpin':
      if (t.flight >= 15) return p.bowlArm === 'left' ? 'Flighty left-arm orthodox' : 'Flight-and-loop off spinner';
      if (t.armBall >= 15 || t.control >= 16) return p.bowlArm === 'left' ? 'Accurate left-arm orthodox' : 'Accurate off spinner';
      return p.bowlArm === 'left' ? 'Left-arm orthodox spinner' : 'Off spinner';
    case 'legSpin':
      if (t.wrongUn >= 15) return p.bowlArm === 'left' ? 'Mystery wrist spinner' : 'Attacking leg spinner';
      if (t.control >= 14) return 'Control leg spinner';
      return p.bowlArm === 'left' ? 'Left-arm wrist spinner' : 'Leg spinner';
  }
}

function battingRoleName(p: Pick<Player, 'batting' | 'mental' | 'physical'>, rating: number): string {
  const m = p.mental;
  const b = p.batting;
  if (rating < 6.5) return 'Tail-ender';
  if (rating < 9.5) return p.physical.strength >= 13 && m.aggression >= 13 ? 'Lower-order hitter' : 'Lower-order batsman';
  if (m.flair >= 16 && m.aggression >= 14) return 'Unorthodox hitter';
  if (m.aggression >= 15 && p.physical.strength >= 12) return 'Aggressive stroke-maker';
  if (m.aggression <= 8 && avg([b.technique, m.composure, m.determination]) >= 12.5) return 'Defensive-minded batsman';
  if (b.technique >= 15 && m.anticipation >= 13) return 'Technically correct batsman';
  if (b.footwork >= 15) return 'Nimble-footed batsman';
  const front = avg(FRONT_FOOT_KEYS.map((k) => b.shots.frontFoot[k]));
  const back = avg(BACK_FOOT_KEYS.map((k) => b.shots.backFoot[k]));
  if (b.shots.backFoot.cut >= 15 && b.shots.backFoot.pull >= 15) return 'Cutter and puller';
  if (back - front >= 2.5) return 'Back-foot player';
  if (b.shots.frontFoot.drive >= 15 && front - back >= 2.5) return 'Front-foot driver';
  if (b.shots.frontFoot.sweep >= 15 && b.footwork >= 12) return 'Sweeper of spin';
  if (m.decisions >= 14 && m.composure >= 13) return 'Accumulator';
  return 'Batsman';
}

/** Read a player's role from their attributes. */
export function readRole(p: Pick<Player, 'batting' | 'bowling' | 'bowlStyle' | 'bowlArm' | 'mental' | 'physical' | 'fielding'>): PlayerRole {
  const bat = battingRating(p);
  const bowl = bowlingRating(p);
  const kind = Math.min(bat, bowl) >= 9.5 && Math.min(bat, bowl) >= 0.78 * Math.max(bat, bowl) ? 'allRounder' : bowl > bat ? 'bowler' : 'batter';
  const batting = battingRoleName(p, bat);
  const bowling = bowlingRoleName(p, bowl, kind !== 'batter');
  let label: string;
  if (kind === 'allRounder') label = `All-rounder: ${batting.toLowerCase()} and ${bowling.toLowerCase()}`;
  else if (kind === 'bowler') label = batting === 'Tail-ender' || batting.startsWith('Lower') ? `${bowling}, ${batting.toLowerCase()}` : `${bowling}, useful ${batting.toLowerCase()}`;
  else label = bowling ? `${batting}, ${bowling.toLowerCase()}` : batting;
  const fielding = fieldingRoleName(p);
  // A keeper who bats is a wicket-keeper-batsman: that is their role in the side.
  if (fielding === 'Wicket-keeper' && kind !== 'bowler') label = `Wicket-keeper-batsman (${batting.toLowerCase()})`;
  return { batting, bowling, label, kind, fielding };
}

/** The short code for where a player fits in a side, for lists. */
export type Position = 'BAT' | 'WK' | 'PCE' | 'OS' | 'LS';
/** In the order lists sort them. */
export const POSITION_CODES: Position[] = ['BAT', 'WK', 'PCE', 'OS', 'LS'];
export const POSITION_LABELS: Record<Position, string> = { BAT: 'Batsman', WK: 'Wicket-keeper', PCE: 'Pace bowler', OS: 'Off spinner', LS: 'Leg spinner' };
/** Finger spinners of either arm are OS, wrist spinners LS, and every seamer PCE. */
export const bowlingPosition = (style: BowlerStyle): Position => (style === 'offSpin' ? 'OS' : style === 'legSpin' ? 'LS' : 'PCE');
/** A player's one position. All-rounders go by the stronger of their batting and bowling. */
export function positionOf(p: Player): Position {
  if (p.role.kind !== 'bowler' && p.role.fielding === 'Wicket-keeper') return 'WK';
  const bowls = p.role.kind === 'bowler' || (p.role.kind === 'allRounder' && bowlingRating(p) > battingRating(p));
  return bowls ? bowlingPosition(p.bowlStyle) : 'BAT';
}

// ---------------------------------------------------------------- current ability
const BAT_SKILL_W = { technique: 1.2, footwork: 0.7, shot: 0.2 };

/** Batting skill (1-20): technique, footwork and the shots alone, weighted as CA weighs them. */
export function battingSkill(p: Pick<Player, 'batting'>): number {
  const shots = allSkills(p.batting.shots);
  const w = BAT_SKILL_W.technique + BAT_SKILL_W.footwork + BAT_SKILL_W.shot * shots.length;
  return (BAT_SKILL_W.technique * p.batting.technique + BAT_SKILL_W.footwork * p.batting.footwork + BAT_SKILL_W.shot * shots.reduce((s, x) => s + x, 0)) / w;
}

/**
 * Bowling skill (1-20): the style's own attributes, weighted as CA weighs them.
 * Pace is left out (it is a speed, and a spinner is slow by nature), and so is
 * bounce for a spinner.
 */
export function bowlingSkill(p: Pick<Player, 'bowling' | 'bowlStyle'>): number {
  const spin = p.bowlStyle === 'offSpin' || p.bowlStyle === 'legSpin';
  let s = 0, w = 0;
  for (const key of bowlingAttrsFor(p.bowlStyle)) {
    if (key === 'pace' || (spin && key === 'bounce')) continue;
    const x = key === 'control' || key === 'spin' ? 1.1 : 0.55;
    s += x * p.bowling[key]; w += x;
  }
  return s / w;
}

/**
 * What a player's game is built on: batting, bowling, or both. A clear gap
 * between the two makes a specialist, and a wicket-keeper is a batter however
 * well they bowl. (`role.kind` asks how good they are at each; this asks what
 * their ability goes into, so a raw young all-rounder already counts as one.)
 */
export const SPECIALIST_GAP = 4.5;
export function gameOf(p: Pick<Player, 'batting' | 'bowling' | 'bowlStyle' | 'fielding'>): 'batter' | 'bowler' | 'both' {
  const gap = battingSkill(p) - bowlingSkill(p);
  if (p.fielding.keeping >= 13 && gap > -SPECIALIST_GAP) return 'batter';
  return gap >= SPECIALIST_GAP ? 'batter' : gap <= -SPECIALIST_GAP ? 'bowler' : 'both';
}

/**
 * The cost of a second string. A specialist's other discipline sits around
 * 3-6 and is nearly free; every point above that comes out of the same
 * ability budget, and the cost rises the better the second string gets, so a
 * player who is world class with bat and ball is rarer (and dearer) than one
 * who is world class at one.
 */
export const SECOND_STRING = { from: 4, rate: 0.6, power: 1.4 };
export function secondStringCost(p: Pick<Player, 'batting' | 'bowling' | 'bowlStyle'>): number {
  const second = Math.min(battingSkill(p), bowlingSkill(p));
  return SECOND_STRING.rate * Math.max(0, second - SECOND_STRING.from) ** SECOND_STRING.power;
}

/**
 * From a position's weighted mean (1-20) to ability points. Bowlers and
 * batters are levelled so that a CA means the same for either. Above `from`
 * each point of an attribute costs more and more, so the best in the world
 * have some 20s in what they do, not all of them.
 */
export const CA_SCALE = { batter: -9.5, bowler: -3.5, from: 130, steep: 0.017 };
const abilityPoints = (mean: number, k: 'batter' | 'bowler'): number => {
  const x = 10 * mean + CA_SCALE[k];
  return x + CA_SCALE.steep * Math.max(0, x - CA_SCALE.from) ** 2;
};
/** How much more CA an attribute point costs at this CA than it does an ordinary player (1 up to CA 130). */
export const caSteepness = (ca: number): number => Math.sqrt(1 + 4 * CA_SCALE.steep * Math.max(0, ca - CA_SCALE.from));

/**
 * Current ability (1-200), weighted to the position as in Football Manager:
 * a batter is weighed on batting (and keeping, for a keeper), a bowler on
 * bowling, everyone on their mental, physical and fielding attributes. The
 * other discipline doesn't count towards it, except as a second string that
 * has to be paid for (see secondStringCost), which is what all-rounders do.
 *
 * `kind` is accepted for older callers; it is read from the attributes.
 */
export function currentAbility(p: Pick<Player, 'batting' | 'bowling' | 'bowlStyle' | 'mental' | 'physical' | 'fielding'>, _kind?: PlayerRole['kind']): number {
  const main = Math.max(abilityPoints(positionMean(p, 'batter'), 'batter'), abilityPoints(positionMean(p, 'bowler'), 'bowler'));
  return clamp(Math.round(main + secondStringCost(p)), 1, 200);
}

/** The weighted mean of the attributes (1-20) that a batter or a bowler is judged on. */
function positionMean(p: Pick<Player, 'batting' | 'bowling' | 'bowlStyle' | 'mental' | 'physical' | 'fielding'>, k: 'batter' | 'bowler'): number {
  const parts: [number, number][] = [];
  if (k === 'batter') {
    parts.push([p.batting.technique, BAT_SKILL_W.technique], [p.batting.footwork, BAT_SKILL_W.footwork]);
    for (const v of allSkills(p.batting.shots)) parts.push([v, BAT_SKILL_W.shot]);
  } else {
    for (const key of bowlingAttrsFor(p.bowlStyle)) parts.push([p.bowling[key], key === 'control' || key === 'pace' || key === 'spin' ? 1.1 : 0.55]);
  }
  const mw: Record<keyof MentalAttributes, number> = { decisions: 0.9, anticipation: 0.9, composure: 0.7, teamwork: 0.2, leadership: 0.15, aggression: 0.2, determination: 0.5, flair: 0.15, concentration: 0.5,
    // Judgement, not ability: it costs nothing, so older saves keep every player's CA.
    tactical: 0 };
  // Fielding counts a little for everyone; keeping counts a lot for a keeper.
  const keeper = p.fielding.keeping >= 13;
  parts.push([p.fielding.catching, 0.35], [p.fielding.throwing, 0.2], [p.fielding.agility, 0.3], [p.fielding.keeping, keeper ? 1.4 : 0.05]);
  for (const key of Object.keys(mw) as (keyof MentalAttributes)[]) parts.push([p.mental[key], mw[key]]);
  parts.push([p.physical.runningSpeed, 0.3], [p.physical.strength, 0.4], [p.physical.stamina, 0.4]);
  const w = parts.reduce((s, [, x]) => s + x, 0);
  return parts.reduce((s, [a, x]) => s + a * x, 0) / w;
}
