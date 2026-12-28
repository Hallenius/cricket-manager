import { clamp, lerp } from '../physics/math.ts';
import { type Positions, naturalBatSpot } from './positions.ts';
import { type Rng, createRng, deriveSeed } from '../physics/rng.ts';
import { FRONT_FOOT_KEYS, BACK_FOOT_KEYS } from '../batting/skills.ts';
import { isSpin } from '../bowling/bowler.ts';
import { MENTAL_KEYS } from './mental.ts';
import { type Player, bowlingAttrsFor, currentAbility, readRole, battingRating, bowlingRating, battingSkill, bowlingSkill, caSteepness, gameOf } from './player.ts';
import { otherLevel } from './generate.ts';
import type { FeatTotals, NicknameId } from './nicknames.ts';

/**
 * Player development, Football Manager style.
 *
 * - Potential ability (PA, 1-200) caps Current Ability. Shown as a range that
 *   narrows the longer a player is at the club.
 * - Age sets how fast they grow: fastest to 22, slowing 23-25, mostly done by
 *   28. The curves are shifted per player so bowlers aim to reach
 *   PA at 25-28 and batters at 26-30, and the bigger the gap to PA the faster
 *   they grow (potentialPace). Mentals keep growing slowly to about 32. Physicals fade from 31
 *   (pace first). Retirement is possible from 33, certain by 40.
 * - Training steers where the growth goes: a discipline (its attributes grow)
 *   and one individual focus attribute (about double).
 * - Playing time and performance speed it up, and a good part of the growth
 *   goes to the skills they used in the match: the shots they played, the balls
 *   they bowled.
 * - No two attributes grow in step: each has easier and harder seasons, and
 *   good and bad weeks (growthLuck).
 * - Hidden personality: Professionalism scales growth (and slows decline),
 *   Versatility helps attributes below 10, Consistency, Pressure and Big
 *   moments act in matches. Ambition, Loyalty and Injury proneness wait in the
 *   background for transfers and injuries.
 *
 * A season is split into blocks: one after each round (6 with the final) and
 * four in the off-season. The full-length season spreads the same 6 blocks over
 * its 11 rounds (`BlockContext.weight`), so players grow as much in a year.
 */
export const BLOCKS_PER_SEASON = 10;
export const IN_SEASON_BLOCKS = 6;

export interface Personality {
  professionalism: number;
  ambition: number;
  loyalty: number;
  /** Handling stressful moments: with Composure and Leadership, how much pressure gets to them. */
  pressure: number;
  /** How often they turn up at their level: low Consistency means good days and bad days. */
  consistency: number;
  /** Rising to the big moment: the nineties, breaking a big stand, a final. */
  bigMoments: number;
  injuryProneness: number;
  /** How quickly attributes outside their game grow: a boost to trained attributes below 10. */
  versatility: number;
}
export const PERSONALITY_KEYS: (keyof Personality)[] = ['professionalism', 'ambition', 'loyalty', 'pressure', 'consistency', 'bigMoments', 'injuryProneness', 'versatility'];
export const PERSONALITY_LABELS: Record<keyof Personality, string> = {
  professionalism: 'Professionalism', ambition: 'Ambition', loyalty: 'Loyalty', pressure: 'Pressure', consistency: 'Consistency',
  bigMoments: 'Big moments', injuryProneness: 'Injury proneness', versatility: 'Versatility',
};

export type Discipline = 'auto' | 'opener' | 'topOrder' | 'middleOrder' | 'lowerOrder' | 'strokePlay' | 'backFoot' | 'frontFoot' | 'strokeMaker' | 'defensive' | 'aggressive' | 'seam' | 'spin' | 'workhorse' | 'channel' | 'swing' | 'enforcer' | 'controlledSpin' | 'attackingSpin' | 'allRound' | 'paceAllRound' | 'spinAllRound' | 'keeping' | 'fielding' | 'fitness' | 'mental';
export const DISCIPLINE_LABELS: Record<Discipline, string> = {
  auto: 'General (suits their role)', opener: 'Opening batsman', topOrder: 'Top-order batsman', middleOrder: 'Middle-order batsman', lowerOrder: 'Lower-order batsman', strokePlay: 'Stroke play and power',
  backFoot: 'Back-foot technician', frontFoot: 'Front-foot technician', strokeMaker: 'Strokemaker', defensive: 'Defensive-minded', aggressive: 'Aggressive strokemaker',
  seam: 'Seam bowling', spin: 'Spin bowling',
  workhorse: 'Workhorse', channel: 'Channel bowler', swing: 'Swing bowler', enforcer: 'Enforcer', controlledSpin: 'Controlled spin', attackingSpin: 'Attacking spinner',
  allRound: 'All-round', paceAllRound: 'Pace-bowling all-rounder', spinAllRound: 'Spin-bowling all-rounder', keeping: 'Wicket-keeping', fielding: 'Fielding', fitness: 'Fitness', mental: 'Mental game',
};

export interface Training { discipline: Discipline; focus?: string }

export type TraitId = 'sweepsSpin' | 'leavesWell' | 'attacksShort' | 'usesFeet' | 'accumulator' | 'counterPuncher' | 'frontFoot' | 'backFoot' | 'spinBackFoot' | 'slogger' | 'heavyBall' | 'attacksStumps' | 'maverick' | 'tactician' | 'tailGuide' | StyleTraitId | 'alongGround' | 'deepCrease' | 'forwardCrease' | FieldTraitId;
export type StyleTraitId = 'targetsSpin' | 'targetsPace' | 'slowStarter' | 'fastStarter' | 'batOnBall' | 'metronome' | 'offStump';
export type FieldTraitId = 'velcroHands' | 'acrobat' | 'bulletArm' | 'deadeye';
export const TRAITS: Record<TraitId, { label: string; detail: string; kind: 'bat' | 'bowl' | 'field' | 'any'; born?: boolean }> = {
  sweepsSpin: { label: 'Sweeps spinners', detail: 'Sweeps the spinners far more often, from a wider range of lengths.', kind: 'bat' },
  leavesWell: { label: 'Leaves well outside off', detail: 'Rarely chases the wide one; leaves more of the good balls outside off.', kind: 'bat' },
  attacksShort: { label: 'Attacks the short ball', detail: 'Pulls and hooks the short ball rather than getting out of the way.', kind: 'bat' },
  usesFeet: { label: 'Uses feet to spinners', detail: 'Comes down the pitch to the spinners much more often.', kind: 'bat' },
  accumulator: { label: 'Accumulator', detail: 'Gathers runs in ones, twos and threes: works the ball into gaps, runs hard and rarely goes over the top.', kind: 'bat' },
  counterPuncher: { label: 'Counter puncher', detail: 'Comes in after a wicket and looks to score quickly, especially with the side in trouble.', kind: 'bat' },
  frontFoot: { label: 'Prefers front foot', detail: 'Gets forward whenever they can: drives more of the good-length balls, but can be caught on the front foot by the one back of a length. A natural style: it can\u2019t be taught.', kind: 'bat', born: true },
  backFoot: { label: 'Prefers back foot', detail: 'Hangs back in the crease: cuts, pulls and punches more of the good-length balls, but can be stuck on the crease to the full one. A natural style: it can\u2019t be taught.', kind: 'bat', born: true },
  spinBackFoot: { label: 'Plays spin off the back foot', detail: 'Goes deep in the crease to the spinners to watch the turn off the pitch: cuts and pulls anything short, rarely comes down the pitch or sweeps.', kind: 'bat' },
  slogger: { label: 'Slogger', detail: 'Doesn\u2019t bother defending: swings for the boundary at almost every ball, whatever the plan, and goes over the top whenever there\u2019s a chance. Fast runs or a quick end, and a poor block on the rare ball they do defend. Born with it: it can\u2019t be taught.', kind: 'bat', born: true },
  tailGuide: { label: 'Good at batting with the tail', detail: 'Talks the tail through it: tail-enders bat a little better in every way (technique, footwork, shots and nerve) while they\u2019re in together. Mostly found in lower-order batters. Born with it: it can\u2019t be taught.', kind: 'bat', born: true },
  targetsSpin: { label: 'Likes to target spin', detail: 'Sees the spinners as the ones to score off: looks to attack them, with the risk that brings.', kind: 'bat' },
  targetsPace: { label: 'Likes to target pace', detail: 'Enjoys the ball coming on to the bat: looks to attack the quicks, with the risk that brings.', kind: 'bat' },
  slowStarter: { label: 'Slow starter', detail: 'Takes their time to get going: defends tightly, scores slowly and struggles to attack for the first 60 balls or so, but is more likely to bat long. A natural style: it can\u2019t be taught.', kind: 'bat', born: true },
  fastStarter: { label: 'Fast starter', detail: 'Comes out looking to score: quick runs over the first 40 balls can push the field back, but it\u2019s a risk before the eye is in. A natural style: it can\u2019t be taught.', kind: 'bat', born: true },
  batOnBall: { label: 'Likes to feel bat on ball', detail: 'Reluctant to leave: plays at more balls outside off, so channel bowling brings more runs but more edges too. A natural style: it can\u2019t be taught.', kind: 'bat', born: true },
  offStump: { label: 'Prefers to bat on off stump', detail: 'Takes an off-stump guard, set up in front of the stumps. A skilled batter scores more easily off bowling at the stumps, but the pads are in the way: more LBWs, above all with slow reflexes (Anticipation and Technique). A natural style: it can\u2019t be taught.', kind: 'bat', born: true },
  alongGround: { label: 'Likes to keep shots along the ground', detail: 'Rolls the wrists and drives rather than lofts: far fewer balls in the air and fewer catches in the deep, but few sixes, and the ring fielders see more of the ball.', kind: 'bat' },
  deepCrease: { label: 'Prefers batting deep in crease', detail: 'Stands back towards the stumps for more time: better against the short ball and off the back foot, but late to get forward to the full one, so more risk of bowled, LBW and edges when it\u2019s pitched up.', kind: 'bat' },
  forwardCrease: { label: 'Prefers batting forward of crease', detail: 'Stands out in front of the crease to meet the ball before it moves: better against full and good-length bowling and harder to get LBW, but rushed by the quick short ball and at risk of a stumping.', kind: 'bat' },
  metronome: { label: 'Metronome', detail: 'As a bowler, lands it on the same spot over after over with few loose balls. As a batter, keeps turning the strike over with nudges and quick singles.', kind: 'any' },
  heavyBall: { label: 'Bowls a heavy ball', detail: 'Hits the deck hard: the ball gets up and thuds into the bat.', kind: 'bowl' },
  attacksStumps: { label: 'Attacks the stumps', detail: 'Bowls straighter: makes the batter play, brings in bowled and LBW.', kind: 'bowl' },
  maverick: { label: 'Maverick', detail: 'Takes big risks for a big result: goes over the top even with a fielder out to hit a spinner out of the attack; as a spinner, rips it extra hard out of the rough at the cost of some loose balls. Born with it: it can\u2019t be taught.', kind: 'any', born: true },
  tactician: { label: 'Tactician', detail: 'Only matters when captaining: once a batter is set, tries unorthodox fields and creative plans to get them out. Tactical awareness decides how well the idea suits the batter. Born with it: it can\u2019t be taught.', kind: 'any', born: true },
  velcroHands: { label: 'Velcro Hands', detail: 'The difficult catches stick: one-handed, at full stretch or off a fierce edge.', kind: 'field' },
  acrobat: { label: 'Acrobat', detail: 'Outstanding on the ground: dives to stop balls that would beat anyone else, and rarely fumbles.', kind: 'field' },
  bulletArm: { label: 'Bullet Arm', detail: 'Throws as fast as anyone in the game, whatever their Strength, so batters think twice about the extra run. A natural gift: it can\u2019t be taught.', kind: 'field', born: true },
  deadeye: { label: 'Deadeye', detail: 'Hits the stumps when there\u2019s a run-out on, and wins more of the close calls.', kind: 'field' },
};
/** The batting or bowling traits a coach can teach this player (not the born ones, or any that clash with what they have). */
export function teachableTraits(p: Player): TraitId[] {
  const kind = p.role.kind === 'bowler' ? 'bowl' : 'bat';
  return (Object.keys(TRAITS) as TraitId[]).filter((t) => !TRAITS[t].born && (TRAITS[t].kind === kind || TRAITS[t].kind === 'any') && !clashes(p, t));
}
/** Traits that pull in opposite directions: nobody has both. */
const CLASHES: [TraitId, TraitId][] = [
  ['slowStarter', 'fastStarter'], ['slowStarter', 'slogger'], ['slowStarter', 'counterPuncher'], ['batOnBall', 'leavesWell'], ['targetsSpin', 'targetsPace'], ['metronome', 'slogger'], ['alongGround', 'slogger'], ['alongGround', 'maverick'], ['deepCrease', 'forwardCrease'], ['forwardCrease', 'spinBackFoot'],
];
/** Would this trait contradict one the player already has? */
export const clashes = (p: Pick<Player, 'dev'>, t: TraitId): boolean =>
  CLASHES.some(([a, b]) => (t === a && !!p.dev?.traits.includes(b)) || (t === b && !!p.dev?.traits.includes(a)));
/** Blocks it takes to learn a trait (a season has 10). */
const TRAIT_BLOCKS = 4;

export interface CareerTotals {
  matches: number; inns: number; notOuts: number; runs: number; balls: number; hs: number; hsNotOut: boolean; hundreds: number; fifties: number;
  bowlBalls: number; conceded: number; wickets: number; bestW: number; bestR: number; fiveW: number;
}
const NEW_CAREER = (): CareerTotals => ({ matches: 0, inns: 0, notOuts: 0, runs: 0, balls: 0, hs: 0, hsNotOut: false, hundreds: 0, fifties: 0, bowlBalls: 0, conceded: 0, wickets: 0, bestW: 0, bestR: 0, fiveW: 0 });

/** One match, for the last-5 form guide. Innings are listed in order. */
export interface RecentMatch {
  bat: { runs: number; out: boolean }[];
  bowl: { balls: number; runs: number; wickets: number } | null;
}

/** A player's Shield figures from the season before, whoever they played for. */
export interface LastSeason { matches: number; runs: number; outs: number; balls: number; conceded: number; wickets: number }

export interface Development {
  pa: number;
  personality: Personality;
  traits: TraitId[];
  learning?: { trait: TraitId; blocks: number; season: number };
  /** The season number a trait was last taught (one a season). */
  taughtSeason?: number;
  training: Training;
  /** Fractional progress toward the next point, per attribute key. */
  progress: Record<string, number>;
  career: CareerTotals;
  recent: RecentMatch[];
  /** Last season in the Shield. Missing if they didn't play in it. */
  last?: LastSeason;
  /** Bowling form (1-20, 10 average): a bowler in form starts a match with more confidence. */
  bowlForm: number;
  /** Seasons at the club: the PA range narrows as the coaches get to know them. */
  seasons: number;
  /** CA at the start of the season, to show progress. */
  caStart: number;
  /** Matches played this season. */
  apps: number;
  /** Change in each attribute this season (from training and age), by key. */
  changes?: Record<string, number>;
  /** How the last trait lesson went. */
  lastLesson?: { trait: TraitId; learned: boolean };
  /** The foot traits (front foot, back foot, spin off the back foot) have been rolled. */
  footRolled?: boolean;
  /** The Slogger trait has been rolled. */
  slogRolled?: boolean;
  /** The Tactician trait has been rolled. */
  tacticianRolled?: boolean;
  /** The Good at batting with the tail trait has been rolled. */
  tailRolled?: boolean;
  /** Progress has been spread out, so attributes don't all reach the next point together. */
  staggered?: boolean;
  /** The fielding traits have been rolled. */
  fieldRolled?: boolean;
  /** The batting-style traits and Metronome have been rolled. */
  styleRolled?: boolean;
  /** Likes to keep shots along the ground has been rolled. */
  groundRolled?: boolean;
  /** Prefers batting deep in / forward of the crease has been rolled. */
  creaseRolled?: boolean;
  /** How at home they are in each batting and bowling position (see positions.ts). */
  positions?: Positions;
  /** Career feats toward a nickname (see nicknames.ts). */
  feats?: FeatTotals;
  /** A nickname earned by a feat: shown between first and last name. */
  nickname?: NicknameId;
}

// ---------------------------------------------------------------- attribute keys
/** Every attribute, as a key: "bat.technique", "ff.drive", "bowl.control", "field.catching", "mental.composure", "phys.stamina". */
export function allAttrKeys(p: Player): string[] {
  return [
    'bat.technique', 'bat.footwork',
    ...FRONT_FOOT_KEYS.map((k) => `ff.${k}`), ...BACK_FOOT_KEYS.map((k) => `bf.${k}`),
    ...bowlingAttrsFor(p.bowlStyle).map((k) => `bowl.${k}`),
    'field.catching', 'field.throwing', 'field.agility', 'field.keeping',
    ...MENTAL_KEYS.map((k) => `mental.${k}`),
    'phys.runningSpeed', 'phys.strength', 'phys.stamina',
  ];
}

export function getAttr(p: Player, key: string): number {
  const [g, k] = key.split('.');
  const o = attrGroup(p, g) as Record<string, number> | undefined;
  return o?.[k] ?? 0;
}
function attrGroup(p: Player, g: string): unknown {
  return g === 'bat' ? p.batting : g === 'ff' ? p.batting.shots.frontFoot : g === 'bf' ? p.batting.shots.backFoot : g === 'bowl' ? p.bowling
    : g === 'field' ? p.fielding : g === 'mental' ? p.mental : g === 'phys' ? p.physical : undefined;
}
function setAttr(p: Player, key: string, v: number) {
  const [g, k] = key.split('.');
  const o = attrGroup(p, g) as Record<string, number> | undefined;
  if (o) o[k] = clamp(Math.round(v), 1, 20);
}

const clone = (p: Player): Player => JSON.parse(JSON.stringify(p)) as Player;

/** The attributes a discipline trains (for this player), with weights. */
export function disciplineAttrs(p: Player, d: Discipline): Record<string, number> {
  const out: Record<string, number> = {};
  const add = (keys: string[], w = 1) => { for (const k of keys) out[k] = Math.max(out[k] ?? 0, w); };
  const shots = [...FRONT_FOOT_KEYS.map((k) => `ff.${k}`), ...BACK_FOOT_KEYS.map((k) => `bf.${k}`)];
  const bowl = bowlingAttrsFor(p.bowlStyle).filter((k) => k !== 'pace').map((k) => `bowl.${k}`);
  const own = new Set(bowlingAttrsFor(p.bowlStyle).map((k) => `bowl.${k}`));
  // Bowling keys outside this player's style (a spinner has no outswing) are dropped.
  const addB = (keys: string[], w = 1) => add(keys.filter((k) => !k.startsWith('bowl.') || own.has(k)), w);
  const variations = isSpin(p.bowlStyle) ? ['bowl.legBreak', 'bowl.wrongUn', 'bowl.topSpinner', 'bowl.slider', 'bowl.offBreak', 'bowl.doosra', 'bowl.armBall'] : [];
  const disc = d === 'auto' ? autoDiscipline(p) : d;
  switch (disc) {
    // Seeing off the new ball: leaving, defence, patience.
    case 'opener': add(['bat.technique', 'ff.defence', 'bf.defence', 'ff.drive', 'bf.cut', 'bf.glance', 'mental.concentration', 'mental.composure', 'mental.decisions', 'mental.determination']); break;
    // Rotating the strike against spin and the older ball, and moving the score on.
    case 'middleOrder': add(['bat.footwork', 'ff.sweep', 'ff.flick', 'ff.drive', 'bf.cut', 'bf.pull', 'bf.drive', 'ff.loftedDrive', 'mental.anticipation', 'mental.decisions', 'phys.runningSpeed']); break;
    // Batting with the tail: hang in there or hit out.
    case 'lowerOrder': add(['ff.defence', 'bf.defence', 'ff.loftedDrive', 'bf.pull', 'ff.sweep', 'phys.strength', 'mental.determination', 'mental.composure']); break;
    case 'topOrder': add(['bat.technique', 'bat.footwork', 'ff.defence', 'bf.defence', 'ff.drive', 'bf.drive', 'bf.cut', 'ff.flick', 'bf.glance', 'mental.concentration', 'mental.anticipation', 'mental.decisions', 'mental.composure']); break;
    case 'backFoot': add(['bat.footwork', ...BACK_FOOT_KEYS.map((k) => `bf.${k}`), 'bat.technique', 'mental.anticipation']); break;
    case 'frontFoot': add(['bat.footwork', ...FRONT_FOOT_KEYS.map((k) => `ff.${k}`), 'bat.technique', 'mental.anticipation']); break;
    // Full-face shots: drives, flicks and punches, timed rather than hit.
    case 'strokeMaker': add(['bat.technique', 'ff.drive', 'bf.drive', 'ff.flick', 'bf.glance', 'ff.loftedDrive', 'mental.anticipation', 'mental.decisions']); break;
    case 'defensive': add(['bat.technique', 'ff.defence', 'bf.defence', 'bat.footwork', 'mental.concentration', 'mental.composure', 'mental.determination', 'mental.decisions', 'phys.stamina']); break;
    case 'aggressive': add(['ff.loftedDrive', 'bf.pull', 'bf.cut', 'ff.sweep', 'ff.drive', 'phys.strength', 'mental.flair', 'mental.anticipation']); break;
    case 'strokePlay': add(['bat.technique', 'bat.footwork', 'ff.drive', 'bf.drive', 'ff.loftedDrive', 'bf.pull', 'bf.cut', 'ff.sweep', 'ff.flick', 'phys.strength', 'mental.anticipation']); break;
    case 'seam': add([...bowl, 'phys.stamina', 'mental.decisions']); out['bowl.pace'] = 0.35; break;
    case 'spin': add([...bowl, 'phys.stamina', 'mental.decisions']); break;
    // Consistency, control and stamina: bowls all day on the spot.
    case 'workhorse': addB(['bowl.control', 'bowl.seam', 'bowl.flight', 'phys.stamina', 'mental.concentration', 'mental.composure', 'mental.determination']); break;
    case 'channel': addB(['bowl.seam', 'bowl.control', 'bowl.bounce', 'bowl.legCutter', 'bowl.offCutter', 'mental.concentration', 'mental.decisions']); break;
    case 'swing': addB(['bowl.outswing', 'bowl.inswing', 'bowl.slowerBall', 'bowl.yorker', 'bowl.seam', 'bowl.control', 'mental.decisions']); break;
    case 'enforcer': addB(['bowl.bouncer', 'bowl.yorker', 'bowl.bounce', 'phys.strength', 'phys.stamina', 'mental.aggression']); out['bowl.pace'] = 0.6; break;
    case 'controlledSpin': addB(['bowl.control', 'bowl.flight', 'bowl.offBreak', 'bowl.legBreak', 'mental.concentration', 'mental.decisions', 'mental.composure']); break;
    case 'attackingSpin': addB(['bowl.spin', 'bowl.flight', ...variations, 'mental.decisions', 'mental.flair']); break;
    // Bat and bowl seam: the quick's skills plus the batting that goes with batting at six or seven.
    case 'paceAllRound':
      add(['bat.technique', 'bat.footwork', 'ff.defence', 'bf.defence', 'ff.drive', 'bf.pull', 'bf.cut'], 0.8);
      addB(['bowl.control', 'bowl.seam', 'bowl.outswing', 'bowl.inswing', 'bowl.bounce', 'bowl.yorker', 'bowl.slowerBall', 'bowl.bouncer'], 0.8);
      add(['phys.stamina', 'phys.strength', 'mental.decisions'], 0.6); out['bowl.pace'] = 0.3; break;
    // Bat and bowl spin: footwork against spin, the sweep, and flight, turn and control.
    case 'spinAllRound':
      add(['bat.technique', 'bat.footwork', 'ff.defence', 'bf.defence', 'ff.drive', 'ff.sweep', 'bf.cut'], 0.8);
      addB(['bowl.spin', 'bowl.flight', 'bowl.control', ...variations], 0.8);
      add(['mental.decisions', 'mental.concentration', 'phys.stamina'], 0.6); break;
    case 'allRound': add(['bat.technique', 'bat.footwork', ...shots.slice(0, 4)], 0.6); add([...bowl], 0.6); break;
    case 'keeping': add(['field.keeping', 'field.catching', 'field.agility', 'mental.anticipation', 'mental.concentration', 'bat.technique']); break;
    case 'fielding': add(['field.catching', 'field.throwing', 'field.agility', 'phys.runningSpeed', 'mental.anticipation']); break;
    case 'fitness': add(['phys.stamina', 'phys.strength', 'phys.runningSpeed', 'field.agility']); break;
    case 'mental': add(['mental.decisions', 'mental.anticipation', 'mental.composure', 'mental.concentration', 'mental.determination', 'mental.teamwork', 'mental.tactical']); break;
    default: break;
  }
  return out;
}

/** Which disciplines suit a player: pace focuses for quicks, spin focuses for spinners. */
export const PACE_DISCIPLINES: Discipline[] = ['seam', 'workhorse', 'channel', 'swing', 'enforcer', 'paceAllRound'];
export const SPIN_DISCIPLINES: Discipline[] = ['spin', 'workhorse', 'controlledSpin', 'attackingSpin', 'spinAllRound'];
export function disciplinesFor(p: Player): Discipline[] {
  const all = Object.keys(DISCIPLINE_LABELS) as Discipline[];
  const other = isSpin(p.bowlStyle) ? PACE_DISCIPLINES.filter((d) => !SPIN_DISCIPLINES.includes(d)) : SPIN_DISCIPLINES.filter((d) => !PACE_DISCIPLINES.includes(d));
  return all.filter((d) => !other.includes(d));
}

/** What "General" training means for this player. */
export function autoDiscipline(p: Player): Discipline {
  if (p.fielding.keeping >= 13) return 'keeping';
  if (p.role.kind === 'allRounder') return isSpin(p.bowlStyle) ? 'spinAllRound' : 'paceAllRound';
  if (p.role.kind === 'bowler') return isSpin(p.bowlStyle) ? 'spin' : 'seam';
  return p.mental.aggression >= 13 ? 'strokePlay' : 'topOrder';
}

// ---------------------------------------------------------------- creation
const u = (a: number) => clamp((a - 1) / 19, 0, 1);

export function drawPersonality(rng: Rng): Personality {
  const a = (mean = 11, sd = 3.6) => clamp(Math.round(mean + rng.gauss() * sd), 1, 20);
  return {
    professionalism: a(11, 4), ambition: a(), loyalty: a(), pressure: a(), consistency: a(11, 3.4), bigMoments: a(10.5, 3.8), injuryProneness: a(8, 3.5), versatility: a(10, 3.6),
  };
}

/** Potential: plenty of headroom for teenagers, little for players at their peak. */
export function drawPa(ca: number, age: number, rng: Rng): number {
  const room = age <= 18 ? 45 : age <= 20 ? 38 : age <= 22 ? 26 : age <= 24 ? 16 : age <= 26 ? 9 : age <= 28 ? 5 : age <= 30 ? 2 : 0;
  let pa = ca + Math.max(0, room + rng.gauss() * room * 0.5);
  // A rare gem.
  if (age <= 21 && rng.next() < 0.04) pa += 20 + rng.next() * 20;
  if (pa > 170) pa = 170 + (pa - 170) * 0.5;
  return Math.round(clamp(pa, ca, 195));
}

/** Fill in development for a player that hasn't got it (new players, old saves). */
export function withDevelopment(p: Player, seedExtra = 0): Player {
  if (p.dev) {
    if (p.dev.footRolled && p.dev.slogRolled && p.dev.tacticianRolled && p.dev.tailRolled && p.dev.fieldRolled && p.dev.styleRolled && p.dev.groundRolled && p.dev.creaseRolled) return p;
    // A save from before the foot traits: give its players theirs.
    const dev: Development = { ...p.dev, traits: [...p.dev.traits] };
    if (!dev.footRolled) rollFootTraits(p, dev);
    if (!dev.slogRolled) rollSlogger(p, dev);
    if (!dev.tacticianRolled) rollTactician(p, dev);
    if (!dev.tailRolled) rollTailGuide(p, dev);
    if (!dev.fieldRolled) rollFieldTraits(p, dev);
    if (!dev.styleRolled) rollStyleTraits(p, dev);
    if (!dev.groundRolled) rollAlongGround(p, dev);
    if (!dev.creaseRolled) rollCrease(p, dev);
    return { ...p, dev };
  }
  const rng = createRng(deriveSeed(Number(p.id.slice(1)) || 7, `dev-${seedExtra}`));
  const personality = drawPersonality(rng);
  const dev: Development = {
    pa: drawPa(p.ca, p.age, rng), personality, traits: [], training: { discipline: 'auto' }, progress: {}, career: NEW_CAREER(), recent: [],
    bowlForm: 10, seasons: 0, caStart: p.ca, apps: 0,
  };
  // Experienced players may already have a trait.
  if (p.age >= 24 && rng.next() < 0.25) {
    const fits = teachableTraits(p).filter((t) => !STYLE_TRAITS.has(t)); // those are rolled from the attributes below
    dev.traits.push(fits[Math.floor(rng.next() * fits.length) % fits.length]);
  }
  // A few are born mavericks (more among those with Flair).
  const mavRng = createRng(deriveSeed(Number(p.id.slice(1)) || 7, 'maverick'));
  if (mavRng.next() < 0.03 + 0.05 * u(p.mental.flair)) dev.traits.push('maverick');
  rollFootTraits(p, dev);
  rollSlogger(p, dev);
  rollTactician(p, dev);
  rollTailGuide(p, dev);
  rollFieldTraits(p, dev);
  rollStyleTraits(p, dev);
  rollAlongGround(p, dev);
  rollCrease(p, dev);
  return { ...p, dev };
}

/**
 * The chance a player is a born Slogger: Strength, Aggression and the big
 * shots (lofted drive, pull) well ahead of their defence and Technique. Most
 * are tail-enders who never learned to block; the odd top-order hitter.
 */
export function sloggerChance(p: Player): number {
  const ff = p.batting.shots.frontFoot, bf = p.batting.shots.backFoot;
  const hitting = (ff.loftedDrive + bf.pull) / 2 - (ff.defence + bf.defence) / 2;
  const score = (p.physical.strength - 10) / 5 + (p.mental.aggression - 10) / 5 + hitting / 4 - (p.batting.technique - 10) / 5;
  return clamp(0.04 + 0.035 * score, 0.005, 0.4);
}

/** Roll the Slogger trait once (new players, and older saves the first time they load). */
function rollSlogger(p: Player, dev: Development): void {
  dev.slogRolled = true;
  if (dev.traits.includes('slogger') || dev.traits.includes('accumulator') || dev.traits.includes('leavesWell')) return;
  const rng = createRng(deriveSeed(Number(p.id.slice(1)) || 7, 'slogger'));
  if (rng.next() < sloggerChance(p)) dev.traits.push('slogger');
}

/** The chance a player is a natural Tactician: sharp readers of the game, more so with some Flair. */
export const tacticianChance = (p: Pick<Player, 'mental'>): number =>
  clamp(0.03 + 0.045 * ((p.mental.tactical ?? 10) - 11) + 0.012 * (p.mental.flair - 10), 0.01, 0.45);

/** Roll the Tactician trait once (new players, and older saves the first time they load). */
function rollTactician(p: Player, dev: Development): void {
  dev.tacticianRolled = true;
  if (dev.traits.includes('tactician')) return;
  const rng = createRng(deriveSeed(Number(p.id.slice(1)) || 7, 'tactician'));
  if (rng.next() < tacticianChance(p)) dev.traits.push('tactician');
}

/** How often each kind of batter is good at batting with the tail: those at six to nine spend their careers doing it. */
const TAIL_GUIDE_BASE = { opener: 0.01, three: 0.01, middle: 0.03, lowerMiddle: 0.14, lower: 0.2, tail: 0.02 };
/** The chance a player is good at batting with the tail: by where they bat, more so for good team-mates with a cool head. */
export function tailGuideChance(p: Player): number {
  const m = p.mental;
  return clamp(TAIL_GUIDE_BASE[naturalBatSpot(p)] * (1 + 0.08 * ((m.teamwork + m.composure + m.leadership) / 3 - 10)), 0.005, 0.4);
}

/** Roll the tail trait once (new players, and older saves the first time they load). */
function rollTailGuide(p: Player, dev: Development): void {
  dev.tailRolled = true;
  if (dev.traits.includes('tailGuide')) return;
  const rng = createRng(deriveSeed(Number(p.id.slice(1)) || 7, 'tail-guide'));
  if (rng.next() < tailGuideChance(p)) dev.traits.push('tailGuide');
}

/** The chance of each fielding trait, from the attributes behind it: well above the average fielder's to have much of one. */
export function fieldTraitChances(p: Pick<Player, 'fielding' | 'mental' | 'physical'>): Record<FieldTraitId, number> {
  const f = p.fielding;
  const from = (rating: number) => clamp(0.03 + 0.035 * (rating - 12), 0.005, 0.3);
  return {
    velcroHands: from(0.5 * Math.max(f.catching, f.keeping) + 0.25 * f.agility + 0.25 * p.mental.anticipation),
    acrobat: from(0.7 * f.agility + 0.3 * p.physical.runningSpeed),
    bulletArm: from(0.6 * p.physical.strength + 0.4 * f.throwing),
    deadeye: from(0.8 * f.throwing + 0.2 * p.mental.composure),
  };
}

/** Roll the fielding traits once (new players, and older saves the first time they load): two at most. */
function rollFieldTraits(p: Player, dev: Development): void {
  dev.fieldRolled = true;
  const rng = createRng(deriveSeed(Number(p.id.slice(1)) || 7, 'field-traits'));
  const c = fieldTraitChances(p);
  const got = (Object.keys(c) as FieldTraitId[]).filter((t) => rng.next() < c[t] && !dev.traits.includes(t));
  dev.traits.push(...got.sort((a, b) => c[b] - c[a]).slice(0, 2));
}

const STYLE_TRAITS = new Set<TraitId>(['targetsSpin', 'targetsPace', 'slowStarter', 'fastStarter', 'batOnBall', 'metronome', 'offStump', 'alongGround', 'deepCrease', 'forwardCrease']);
/**
 * The chance of each batting-style trait and Metronome, from the attributes
 * behind it. The batting ones are for those who can bat: a tail-ender rarely
 * gets one. A bowler's Metronome comes from Control and the hidden Consistency.
 */
export function styleTraitChances(p: Player, consistency = p.dev?.personality.consistency ?? 10): Record<StyleTraitId, number> {
  const m = p.mental, ff = p.batting.shots.frontFoot, bf = p.batting.shots.backFoot;
  const bats = p.role.kind === 'bowler' ? 0.3 : 1;
  const patient = (m.concentration + m.composure + m.determination) / 3;
  const chance = (base: number, slope: number, score: number, max = 0.35) => clamp(base + slope * score, 0.005, max) * bats;
  // Better at spin's shots (sweep, lofted drive, quick feet) or at pace's (cut, pull, back-foot drive).
  const spinLean = avg([ff.sweep, ff.loftedDrive, p.batting.footwork]) - avg([bf.cut, bf.pull, bf.drive]);
  const bold = (m.aggression - 10) * 0.6;
  const steady = p.role.kind === 'bowler' ? null : (m.teamwork + m.decisions + p.physical.runningSpeed) / 3;
  const accurate = clamp(0.05 + 0.03 * (0.6 * p.bowling.control + 0.4 * consistency - 11), 0.005, 0.4);
  const rotates = steady === null ? 0 : clamp(0.05 + 0.025 * (steady - 11) - 0.008 * (m.aggression - 10), 0.005, 0.25);
  return {
    targetsSpin: chance(0.07, 0.016, spinLean + bold),
    targetsPace: chance(0.07, 0.016, bold - spinLean),
    slowStarter: chance(0.08, 0.018, patient - 10 - (m.aggression - 10)),
    fastStarter: chance(0.08, 0.018, m.aggression - 10 + 0.5 * (m.flair - 10) - 0.5 * (patient - 10)),
    batOnBall: chance(0.1, 0.02, m.aggression - 10 - 0.5 * (m.decisions - 10)),
    // Mostly those who like it on their legs.
    offStump: chance(0.07, 0.012, (ff.flick + bf.glance) / 2 - (ff.drive + bf.cut) / 2),
    metronome: p.role.kind === 'bowler' ? accurate : p.role.kind === 'batter' ? rotates : Math.max(accurate, rotates),
  };
}

/** The chance a player likes to keep shots along the ground: better drivers than lofters, with patience and Technique. Rare in a tail-ender. */
export function alongGroundChance(p: Player): number {
  const ff = p.batting.shots.frontFoot, m = p.mental;
  const score = (ff.drive - ff.loftedDrive) * 0.5 + (p.batting.technique - 10) * 0.4 + (m.concentration - 10) * 0.3 - (m.aggression - 10) * 0.6;
  return clamp(0.07 + 0.02 * score, 0.005, 0.35) * (p.role.kind === 'bowler' ? 0.3 : 1);
}

/** Roll Likes to keep shots along the ground once (new players, and older saves the first time they load). */
function rollAlongGround(p: Player, dev: Development): void {
  dev.groundRolled = true;
  if (dev.traits.includes('alongGround') || clashes({ dev }, 'alongGround')) return;
  const rng = createRng(deriveSeed(Number(p.id.slice(1)) || 7, 'along-ground'));
  if (rng.next() < alongGroundChance(p)) dev.traits.push('alongGround');
}

/**
 * The chance a player prefers batting deep in the crease or forward of it.
 * Those who already stand there have the trait; for the rest it comes from
 * being better off the back foot or the front foot, and Aggression to go out.
 */
export function creaseChances(p: Player): { deepCrease: number; forwardCrease: number } {
  const ff = p.batting.shots.frontFoot, bf = p.batting.shots.backFoot;
  const back = avg([bf.defence, bf.cut, bf.pull]) - avg([ff.defence, ff.drive, ff.flick]);
  const bats = p.role.kind === 'bowler' ? 0.4 : 1;
  return {
    deepCrease: p.stance === 'deep' ? 1 : p.stance === 'forward' ? 0 : clamp(0.05 + 0.025 * back, 0.005, 0.25) * bats,
    forwardCrease: p.stance === 'forward' ? 1 : p.stance === 'deep' ? 0 : clamp(0.06 - 0.02 * back + 0.008 * (p.mental.aggression - 10), 0.005, 0.25) * bats,
  };
}

/** Roll the crease traits once (new players, and older saves the first time they load): one at most. */
function rollCrease(p: Player, dev: Development): void {
  dev.creaseRolled = true;
  const rng = createRng(deriveSeed(Number(p.id.slice(1)) || 7, 'crease'));
  const c = creaseChances(p);
  const r = rng.next();
  const t: TraitId | null = r < c.deepCrease ? 'deepCrease' : r < c.deepCrease + c.forwardCrease ? 'forwardCrease' : null;
  if (t && !dev.traits.includes(t) && !clashes({ dev }, t)) dev.traits.push(t);
}

/** Roll the style traits once (new players, and older saves the first time they load): two at most, none that clash. */
function rollStyleTraits(p: Player, dev: Development): void {
  dev.styleRolled = true;
  const rng = createRng(deriveSeed(Number(p.id.slice(1)) || 7, 'style-traits'));
  const c = styleTraitChances(p, dev.personality.consistency);
  const got = (Object.keys(c) as StyleTraitId[]).filter((t) => rng.next() < c[t]).sort((a, b) => c[b] - c[a]);
  let n = 0;
  for (const t of got) if (n < 2 && !dev.traits.includes(t) && !clashes({ dev }, t)) { dev.traits.push(t); n++; }
}

const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

/**
 * The chance of each foot trait, from the player's attributes. A batter whose
 * front-foot shots are clearly better than their back-foot ones is likely to
 * be a front-foot player, and vice versa; good Footwork evens the two out (they
 * move well either way). Playing spin off the back foot comes from strong
 * back-foot defence, cut and pull, more so for back-foot players.
 */
export function footTraitChances(p: Player): { frontFoot: number; backFoot: number; spinBackFoot: number } {
  const ff = p.batting.shots.frontFoot, bf = p.batting.shots.backFoot;
  const diff = avg(FRONT_FOOT_KEYS.map((k) => ff[k])) - avg(BACK_FOOT_KEYS.map((k) => bf[k]));
  const fw = u(p.batting.footwork);
  const lean = diff * lerp(1.2, 0.7, fw);
  const frontFoot = clamp(0.1 + 0.075 * lean, 0.02, 0.6);
  const backFoot = clamp(0.1 - 0.075 * lean, 0.02, 0.6);
  const spinBack = avg([bf.defence, bf.cut, bf.pull]) - avg([ff.defence, ff.drive, ff.sweep]);
  const spinBackFoot = clamp(0.05 + 0.04 * spinBack, 0.01, 0.35);
  return { frontFoot, backFoot, spinBackFoot };
}

/** Roll the foot traits once (new players, and older saves the first time they load). */
function rollFootTraits(p: Player, dev: Development): void {
  dev.footRolled = true;
  if (dev.traits.some((t) => t === 'frontFoot' || t === 'backFoot' || t === 'spinBackFoot')) return;
  const rng = createRng(deriveSeed(Number(p.id.slice(1)) || 7, 'foot'));
  const c = footTraitChances(p);
  const r = rng.next();
  if (r < c.frontFoot) dev.traits.push('frontFoot');
  else if (r < c.frontFoot + c.backFoot) dev.traits.push('backFoot');
  const spin = c.spinBackFoot * (dev.traits.includes('backFoot') ? 1.8 : dev.traits.includes('frontFoot') ? 0.6 : 1) * (dev.traits.includes('usesFeet') ? 0.3 : 1);
  if (rng.next() < spin) dev.traits.push('spinBackFoot');
}

/** The PA range the club sees: wide for new arrivals, narrowing season by season. */
export function paRange(p: Player): [number, number] {
  const d = p.dev;
  if (!d) return [p.ca, p.ca];
  const w = Math.max(4, 24 - 6 * d.seasons);
  const rng = createRng(deriveSeed(Number(p.id.slice(1)) || 3, `pa-${d.seasons}`));
  const lo = Math.round(d.pa - w * rng.next());
  return [Math.max(p.ca, lo), Math.min(200, lo + w)];
}

/** A short read on their personality, like FM's: from the hidden attributes. */
export function personalityLabel(p: Personality): string {
  if (p.professionalism >= 17 && p.consistency >= 14) return 'Model professional';
  if (p.professionalism >= 15) return 'Professional';
  if (p.bigMoments >= 16 && p.pressure >= 14) return 'Big-game player';
  if (p.pressure >= 16) return 'Unflappable';
  if (p.consistency >= 16) return 'Reliable';
  if (p.ambition >= 16) return 'Driven';
  if (p.loyalty >= 16) return 'Loyal';
  if (p.professionalism <= 6) return 'Casual';
  if (p.pressure <= 6) return 'Nervy';
  if (p.consistency <= 6) return 'Mercurial';
  return 'Balanced';
}

// ---------------------------------------------------------------- growth
/** Points a season for trained technical attributes, by age (Professionalism 10, full playing time). */
export function techRate(age: number): number {
  const t: [number, number][] = [[18, 2.1], [19, 1.9], [20, 1.75], [21, 1.5], [22, 1.25], [23, 1.0], [24, 0.85], [25, 0.65], [26, 0.5], [27, 0.35], [28, 0.2], [30, 0.1]];
  for (const [a, r] of t) if (age <= a) return r;
  return 0;
}
/**
 * The age a player is aiming to reach their potential by: bowlers 25-28,
 * batters 26-30, all-rounders in between. Hidden, fixed per player.
 */
export function peakAge(p: Pick<Player, 'id' | 'role'>): number {
  const [lo, hi] = p.role.kind === 'bowler' ? [25, 28] : p.role.kind === 'allRounder' ? [25.5, 29] : [26, 30];
  const r = createRng(deriveSeed(Number(p.id.slice(1)) || 7, 'peak-age')).next();
  return lo + (hi - lo) * r;
}
/** Shift the age curves so late developers keep growing into their peak window (the curves assume about 26.5). */
const growthAge = (p: Pick<Player, 'id' | 'role' | 'age'>) => p.age - (peakAge(p) - 26.5);
/** What the age curve alone gives in CA a season, per point of techRate (measured from the sim). */
const NATURAL_CA_PER_TECH = 4.6;
/**
 * High-potential players grow faster: the further they are from PA, and the
 * less time to their peak age, the harder they push (up to 5x). A small
 * gap on a youngster slows them down, so they still peak in the window.
 */
export function potentialPace(p: Pick<Player, 'id' | 'role' | 'age' | 'ca'> & { dev?: { pa: number } }): number {
  const room = (p.dev?.pa ?? p.ca) - p.ca;
  if (room <= 0) return 1;
  const yearsLeft = Math.max(0.75, peakAge(p) - p.age);
  const want = room / yearsLeft;
  const natural = NATURAL_CA_PER_TECH * caSteepness(p.ca) * Math.max(0.15, techRate(growthAge(p)));
  return clamp(want / natural, 0.25, 5);
}
const mentalRate = (age: number) => (age <= 22 ? 0.9 : age <= 27 ? 0.7 : age <= 32 ? 0.4 : 0.15);
const physRate = (age: number) => (age <= 21 ? 1.2 : age <= 24 ? 0.7 : age <= 27 ? 0.25 : 0);

export interface BlockContext {
  /** Played in the XI during this block (off-season: share of the season's matches played, 0-1). */
  played: number;
  /** How well they did, -1 .. 1. */
  perf?: number;
  /** The attributes they used in the match, and how much (0-1): a bigger share of the growth goes here. */
  used?: Record<string, number>;
  /** Milestones in the match (a fifty 0.5, a hundred 1, a five-for 1, a hat-trick 1...): a little extra growth. */
  milestones?: number;
  /** How much of a block this is (default 1). */
  weight?: number;
  season: number;
  /** The club's coaching staff: a growth multiplier per attribute (trained = in their discipline or their focus). See tournament/coaches.ts. */
  coachBoost?: (key: string, trained: boolean) => number;
}

const OTHER_RATE = 0.04;
/** How far an attribute's growth swings either way: over a whole season, and from block to block. */
export const GROWTH_LUCK = { season: 0.5, block: 0.6, focus: 0.2 };
/**
 * How well an attribute is coming along this season (1 on average): some
 * things click one year and not the next. The individual focus varies less,
 * so extra work on something always shows.
 */
export function growthLuck(p: Pick<Player, 'id'>, key: string, season: number, focus = false): number {
  const r = createRng(deriveSeed(Number(p.id.slice(1)) || 7, `luck-${season}-${key}`)).next();
  return 1 + (focus ? GROWTH_LUCK.focus : GROWTH_LUCK.season) * (2 * r - 1);
}

/**
 * Spread out the progress toward the next point, once. Everything used to
 * start from nothing, so attributes trained together reached their next point
 * together. Nobody gains or loses by it on average, and nothing goes up on the
 * spot: what has been earned so far stays between 0 and 1.
 */
function stagger(p: Player, d: Development): void {
  d.staggered = true;
  const rng = createRng(deriveSeed(Number(p.id.slice(1)) || 7, 'stagger'));
  for (const key of allAttrKeys(p)) {
    const r = 2 * rng.next() - 1, was = d.progress[key];
    d.progress[key] = was === undefined ? 0.5 * r : was + r * clamp(Math.min(was, 1 - was), 0, 0.5);
  }
}

/** Extra growth for a skill used to the full in a match: a share of its own rate, and of the age curve's (less for the side of the game they aren't picked for). */
const USED = { own: 1, base: 0.35, idle: 0.08 };
/** Experience can take a player this far past their potential. */
const MENTAL_PAST_PA = 3;
/** One block of development (a tenth of a season). */
export function developBlock(p0: Player, ctx: BlockContext, rng: Rng): Player {
  const p = clone(withDevelopment(p0));
  const d = p.dev!;
  const pe = d.personality;
  if (!d.staggered) stagger(p, d);
  const disc = disciplineAttrs(p, d.training.discipline);
  const room = d.pa - p.ca;
  const roomF = room <= 0 ? 0 : Math.pow(clamp(room / 12, 0, 1), 0.7);
  const prof = lerp(0.6, 1.4, u(pe.professionalism)) * lerp(0.92, 1.08, u(p.mental.determination));
  const playF = lerp(0.65, 1.3, clamp(ctx.played, 0, 1)) + 0.15 * clamp(ctx.perf ?? 0, -1, 1) + 0.1 * Math.min(3, ctx.milestones ?? 0);
  const weight = ctx.weight ?? 1;
  const k = weight * prof * playF * potentialPace(p) / BLOCKS_PER_SEASON;
  const ga = growthAge(p);
  // What a specialist picks up at the other discipline without training for it: next to nothing.
  const game = gameOf(p);
  const idle = (g: string) => (game === 'both' || (g === 'bowl') !== (game === 'batter') || g === 'field' ? 0.2 : OTHER_RATE);
  const gains: Record<string, number> = {};
  // Skills used in the match take growth from the rest, rather than adding to it: `plain` is the total without them.
  let plain = 0, total = 0;
  for (const key of allAttrKeys(p)) {
    const [g] = key.split('.');
    let r: number;
    if (g === 'mental') r = (key === 'mental.aggression' || key === 'mental.flair') && !disc[key] ? 0.1 : Math.max(mentalRate(ga), disc[key] ? techRate(ga) : 0);
    else if (g === 'phys') r = Math.max(physRate(ga) * 0.5, disc[key] ? physRate(ga) : 0);
    else if (key === 'bowl.pace') r = (disc[key] ?? 0) * techRate(ga) * 0.5;
    else if (key === 'field.keeping') r = disc[key] ? techRate(ga) * 1.1 : 0.02;
    else r = (disc[key] ?? idle(g)) * techRate(ga);
    // Versatility: trained attributes below 10 catch up faster.
    if (disc[key] && getAttr(p, key) < 10) r *= lerp(0.8, 1.6, u(pe.versatility));
    if (d.training.focus === key) r = r * 2 + 0.3 * techRate(ga);
    const boost = ctx.coachBoost ? ctx.coachBoost(key, !!disc[key] || d.training.focus === key) : 1;
    plain += r * boost;
    const used = clamp(ctx.used?.[key] ?? 0, 0, 1);
    if (used) r += used * (USED.own * r + (idle(g) === OTHER_RATE ? USED.idle : USED.base) * techRate(ga));
    r *= boost;
    total += r;
    // Drawn for every attribute, so what one of them does never changes another's luck.
    const luck = growthLuck(p, key, ctx.season, d.training.focus === key) * (1 + GROWTH_LUCK.block * (2 * rng.next() - 1));
    if (r > 0) gains[key] = r * luck * k * (g === 'mental' ? Math.max(roomF, 0.5 / caSteepness(p.ca) ** 2) : roomF);
  }
  // Grow, without passing PA (mentals can still edge up a little past it late on).
  const share = total > 0 ? plain / total : 1;
  for (const [key, gain0] of Object.entries(gains)) {
    const gain = gain0 * share;
    const [g] = key.split('.');
    d.progress[key] = (d.progress[key] ?? 0) + gain;
    while (d.progress[key] >= 1) {
      const v = getAttr(p, key);
      if (v >= 20) { d.progress[key] = 0.99; break; }
      setAttr(p, key, v + 1);
      const ca = currentAbility(p, p.role.kind);
      if (ca > d.pa + (g === 'mental' ? MENTAL_PAST_PA : 0)) { setAttr(p, key, v); d.progress[key] = 0.99; break; }
      d.progress[key] -= 1;
      d.changes = { ...(d.changes ?? {}), [key]: (d.changes?.[key] ?? 0) + 1 };
    }
  }
  // Learning a trait.
  if (d.learning) {
    d.learning.blocks += weight;
    if (d.learning.blocks >= TRAIT_BLOCKS) {
      const chance = clamp(0.45 + 0.03 * (pe.professionalism - 10) + 0.025 * (p.mental.determination - 10) + (p.age <= 24 ? 0.15 : p.age >= 30 ? -0.15 : 0), 0.15, 0.95);
      if (rng.next() < chance && !d.traits.includes(d.learning.trait) && !clashes(p, d.learning.trait)) d.traits.push(d.learning.trait);
      d.lastLesson = { trait: d.learning.trait, learned: d.traits.includes(d.learning.trait) };
      d.learning = undefined;
    }
  }
  return refresh(p);
}

/**
 * Saves from before CA was weighted to the position: the best specialists had
 * been given bowling (or batting) they had no business having, and 20s almost
 * everywhere, to make up their CA. Bring the other discipline down to what a
 * new player of their kind has, then move their main attributes until they
 * come to the same CA. Some move more than others, so they keep a few
 * standout strengths. CA, potential, age, traits and record stay as they were.
 */
export function refitToPosition(p0: Player): Player {
  const batKeys = ['bat.technique', 'bat.footwork', ...FRONT_FOOT_KEYS.map((k) => `ff.${k}`), ...BACK_FOOT_KEYS.map((k) => `bf.${k}`)];
  const bowlKeys = bowlingAttrsFor(p0.bowlStyle).filter((k) => k !== 'pace').map((k) => `bowl.${k}`);
  // The very best had both skills pressed up against 20, so a smaller gap already marks a specialist.
  const gap = battingSkill(p0) - bowlingSkill(p0);
  const game = gameOf(p0) !== 'both' || p0.ca <= 160 || Math.abs(gap) < 3.2 ? gameOf(p0) : gap > 0 ? 'batter' : 'bowler';
  const base = clone(p0);
  if (game !== 'both') {
    // The level they were built from ran ahead of CA once their main attributes were full.
    const level = p0.ca / 10 + 0.055 * Math.max(0, p0.ca - 150);
    const drop = otherLevel(level) - level;
    for (const key of game === 'batter' ? bowlKeys : batKeys) setAttr(base, key, getAttr(p0, key) + drop);
  }
  const main = game === 'both' ? [...batKeys, ...bowlKeys] : game === 'batter' ? batKeys : bowlKeys;
  if (p0.fielding.keeping >= 13) main.push('field.keeping');
  // About three in ten of their main attributes are left alone: what they are known for.
  const share1 = (rng: Rng) => (rng.next() < 0.3 ? 0 : 0.6 + 1.2 * rng.next());
  const share = Object.fromEntries(main.map((key) => [key, share1(createRng(deriveSeed(Number(p0.id.slice(1)) || 7, `refit-${key}`)))]));
  const moved = (d: number) => {
    const p = clone(base);
    for (const key of main) setAttr(p, key, getAttr(base, key) + d * share[key]);
    // Judgement and nerve count towards every position: they take a smaller part.
    for (const key of ['mental.decisions', 'mental.anticipation', 'mental.composure', 'mental.concentration', 'mental.determination']) setAttr(p, key, getAttr(base, key) + 0.4 * d);
    return p;
  };
  let lo = -14, hi = 14, best = base, miss = Math.abs(currentAbility(base) - p0.ca);
  for (let i = 0; i < 16 && miss > 0; i++) {
    const mid = (lo + hi) / 2, p = moved(mid), ca = currentAbility(p);
    if (Math.abs(ca - p0.ca) < miss) { miss = Math.abs(ca - p0.ca); best = p; }
    if (ca < p0.ca) lo = mid; else hi = mid;
  }
  // Then a point here and there to land on it.
  for (const key of main) {
    if (!miss) break;
    const p = clone(best);
    setAttr(p, key, getAttr(best, key) + Math.sign(p0.ca - currentAbility(best)));
    const left = Math.abs(currentAbility(p) - p0.ca);
    if (left < miss) { miss = left; best = p; }
  }
  const p = refresh(best);
  // A point either way from rounding must not pass their potential.
  return p.dev && p.ca > p.dev.pa ? { ...p, dev: { ...p.dev, pa: p.ca } } : p;
}

/** Recompute role and CA after attributes change. */
export function refresh(p: Player): Player {
  const role = readRole(p);
  return { ...p, role, ca: currentAbility(p, role.kind) };
}

/** End-of-season ageing: a year older, and the body starts to go from 31. */
export function ageOneYear(p0: Player, rng: Rng): Player {
  const p = clone(withDevelopment(p0));
  p.age += 1;
  const d = p.dev!;
  d.seasons += 1;
  d.changes = { ...(d.changes ?? {}) };
  const slow = lerp(1.3, 0.6, u(d.personality.professionalism));
  const drop = (key: string, amount: number) => {
    d.progress[key] = (d.progress[key] ?? 0) - amount * slow * (0.7 + 0.6 * rng.next());
    while (d.progress[key] <= -1) {
      const v = getAttr(p, key);
      setAttr(p, key, v - 1);
      d.progress[key] += 1;
      if (v > 1) d.changes![key] = (d.changes![key] ?? 0) - 1;
    }
  };
  const over = (a: number) => Math.max(0, p.age - a);
  if (p.age >= 31) { drop('phys.runningSpeed', 0.7 + 0.15 * over(33)); drop('field.agility', 0.4 + 0.15 * over(33)); }
  if (p.age >= 32) { drop('phys.stamina', 0.6 + 0.15 * over(33)); if (!isSpin(p.bowlStyle)) drop('bowl.pace', p.age >= 35 ? 1.4 : 0.8); }
  if (p.age >= 33) { drop('phys.strength', 0.5); drop('field.catching', 0.3); }
  if (p.age >= 34) for (const key of ['bat.technique', 'mental.anticipation', 'bat.footwork', 'bowl.control', 'bowl.seam', 'bowl.spin', 'ff.drive', 'bf.pull']) drop(key, 0.35 + 0.15 * over(35));
  const out = refresh(p);
  // PA follows a declining player down (only when age took something): they can win back what
  // age takes, no more. A player still growing keeps their PA.
  if (out.ca < p0.ca) out.dev!.pa = Math.max(out.ca, Math.min(out.dev!.pa, p0.ca));
  out.dev!.caStart = out.ca;
  out.dev!.apps = 0;
  return out;
}

/** Retire? Possible from 33, more likely each year and with poor form or little cricket; certain at 40. */
export function retires(p: Player, rng: Rng): boolean {
  if (p.age >= 40) return true;
  if (p.age < 33) return false;
  const d = p.dev;
  const base = 0.07 + 0.1 * (p.age - 33);
  const unused = d ? (d.apps <= 1 ? 0.15 : 0) : 0;
  const weak = p.ca < 95 ? 0.08 : 0;
  return rng.next() < clamp(base + unused + weak, 0, 0.95);
}

// ---------------------------------------------------------------- after a match
/** Record a match for a player: career totals, the last-5 guide and form. */
export function recordMatch(p0: Player, m: RecentMatch): Player {
  const p = clone(withDevelopment(p0));
  const d = p.dev!;
  const c = d.career;
  c.matches++;
  d.apps++;
  for (const b of m.bat) {
    c.inns++; c.runs += b.runs; if (!b.out) c.notOuts++;
    if (b.runs > c.hs || (b.runs === c.hs && !b.out)) { c.hs = b.runs; c.hsNotOut = !b.out; }
    if (b.runs >= 100) c.hundreds++; else if (b.runs >= 50) c.fifties++;
  }
  if (m.bowl) {
    c.bowlBalls += m.bowl.balls; c.conceded += m.bowl.runs; c.wickets += m.bowl.wickets;
    if (m.bowl.wickets > c.bestW || (m.bowl.wickets === c.bestW && m.bowl.runs < c.bestR)) { c.bestW = m.bowl.wickets; c.bestR = m.bowl.runs; }
  }
  d.recent = [m, ...d.recent].slice(0, 5);
  // Form: the last five matches against what a player of their ability would expect.
  const inns = d.recent.flatMap((r) => r.bat);
  if (inns.length) {
    const exp = Math.max(6, (battingRating(p) - 5.5) * 4.2);
    const outs = Math.max(1, inns.filter((b) => b.out).length);
    const avg = inns.reduce((s, b) => s + b.runs, 0) / outs;
    p.form = clamp(Math.round(10 + 6 * Math.log2((avg + 4) / (exp + 4))), 1, 20);
  }
  const spells = d.recent.map((r) => r.bowl).filter((b): b is NonNullable<typeof b> => !!b && b.balls >= 36);
  if (spells.length) {
    const balls = spells.reduce((s, b) => s + b.balls, 0);
    const wkts = spells.reduce((s, b) => s + b.wickets, 0);
    const runs = spells.reduce((s, b) => s + b.runs, 0);
    const expSr = Math.max(45, 130 - 4.5 * bowlingRating(p));
    const sr = wkts ? balls / wkts : balls * 1.5;
    const econ = (runs / balls) * 6;
    d.bowlForm = clamp(Math.round(10 + 5 * Math.log2(expSr / sr) - 2 * (econ - 3)), 1, 20);
  }
  return p;
}

/** Form at the job they are picked for: a bowler's with the ball, an all-rounder's the average of both. */
export function roleForm(p: Player): number {
  const bowl = p.dev?.bowlForm ?? 10;
  return p.role.kind === 'bowler' ? bowl : p.role.kind === 'batter' ? p.form : (p.form + bowl) / 2;
}

/** Text for the last-5 guide: "34, 0 & 12*, 103". */
export function lastFiveBat(p: Player): string {
  const r = p.dev?.recent ?? [];
  const parts = r.filter((x) => x.bat.length).map((x) => x.bat.map((b) => `${b.runs}${b.out ? '' : '*'}`).join(' & '));
  return parts.length ? parts.join(', ') : '-';
}
export function lastFiveBowl(p: Player): string {
  const r = p.dev?.recent ?? [];
  const parts = r.filter((x) => x.bowl && x.bowl.balls > 0).map((x) => `${x.bowl!.wickets}/${x.bowl!.runs}`);
  return parts.length ? parts.join(', ') : '-';
}
export const careerBatAvg = (p: Player): number | null => {
  const c = p.dev?.career;
  if (!c || !c.inns) return null;
  const outs = c.inns - c.notOuts;
  return outs ? c.runs / outs : null;
};
export const careerBowlAvg = (p: Player): number | null => {
  const c = p.dev?.career;
  return c && c.wickets ? c.conceded / c.wickets : null;
};

/** Start teaching a trait (one a season). */
export function teachTrait(p0: Player, trait: TraitId, season: number): Player {
  const p = clone(withDevelopment(p0));
  const d = p.dev!;
  if (TRAITS[trait].born || d.traits.includes(trait) || clashes(p, trait) || d.learning || d.taughtSeason === season) return p0;
  d.learning = { trait, blocks: 0, season };
  d.taughtSeason = season;
  return p;
}
