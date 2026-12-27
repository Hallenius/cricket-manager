import { clamp, lerp } from '../physics/math.ts';
import { type Rng, createRng, deriveSeed } from '../physics/rng.ts';
import { type MentalAttributes, DEFAULT_MENTAL, mu } from '../players/mental.ts';
import { type CaptainMind, captainNous } from '../players/tactical.ts';
import { type BatterView, cleverBall, readChance } from '../match/tactics.ts';
import {
  type Bowler, type BowlerStyle, type DeliveryType, bowlerStyle, deliverySkill, bowlerTopSpeedKph, isSpin, unit,
} from './bowler.ts';

/**
 * Test match bowling strategies for the bowler AI.
 *
 * Each strategy is a menu of balls (delivery type, length, line, weight), an
 * optional scripted sequence (a "set-up"), which side of the wicket to bowl
 * from, and the field that goes with it. The AI picks one ball at a time,
 * weighting each option by how good the bowler is at it, and adapts a little
 * to what happened earlier in the over.
 *
 * Lengths are written for a ~135 km/h bowler and scaled for pace: a good
 * length is a little shorter for a quick and fuller for a medium-pacer.
 * Lines are metres toward the batter's OFF side from middle stump at pitching.
 */
export interface PlanBall {
  label: string;
  type: DeliveryType;
  lengthM: number;
  lineOffM: number;
  weight: number;
  /** Aim at the footmarks instead of a fixed line. */
  rough?: boolean;
  /** A maverick spinner gives it everything: more revs, less control. */
  rip?: boolean;
}

export type FieldName = keyof typeof FIELDS;

export interface BowlingStrategy {
  name: string;
  /** One line for the UI and commentary. */
  summary: string;
  /** Which bowlers it's for. */
  styles: BowlerStyle[];
  /** How attacking the plan is: a captain without a tailored field picks a generic one to match. */
  mood: 'attacking' | 'balanced' | 'defensive';
  /** When to bowl around the wicket: never, to batters of the opposite hand to the bowling arm, or always. */
  around: 'never' | 'oppositeHand' | 'always';
  field: FieldName;
  /** A field of the captain's own making instead (the Tactician trait, match/gambits.ts). */
  spots?: FielderSpot[];
  options: PlanBall[];
  /** A scripted over: ball i of the over uses sequence[i % length]. Overrides options. */
  sequence?: PlanBall[];
  aimSpreadLengthM: number;
  aimSpreadLineM: number;
  /** Strategy only makes sense with an older ball (reverse swing). */
  minBallOvers?: number;
  /** A holding job: the bowler shifts their line toward the side the field protects, and seldom strays from the plan to chase a wicket. */
  toField?: boolean;
}

const b = (label: string, type: DeliveryType, lengthM: number, lineOffM: number, weight = 1): PlanBall => ({ label, type, lengthM, lineOffM, weight });

/** Fielding positions: azimuth from the striker (0 = straight back past the bowler, + = off side, 180 = behind) and distance (m). */
export interface FielderSpot { name: string; az: number; d: number }

const K: FielderSpot = { name: 'the keeper', az: 179, d: 17 };
const BOWLER: FielderSpot = { name: 'the bowler', az: -4, d: 19 };
const slip = (n: 1 | 2 | 3): FielderSpot => ({ name: ['first slip', 'second slip', 'third slip'][n - 1], az: 180 - 7 * n, d: 18.5 + 0.4 * n });
const S = (name: string, az: number, d: number): FielderSpot => ({ name, az, d });

/** Field settings. Every field has 11 players including the bowler and keeper. */
export const FIELDS = {
  'Three slips and a gully': [K, BOWLER, slip(1), slip(2), slip(3), S('gully', 138, 17), S('point', 95, 24), S('cover', 58, 26), S('mid-off', 14, 28), S('mid-on', -14, 28), S('fine leg', -155, 58)],
  'Two slips, stumps attack': [K, BOWLER, slip(1), slip(2), S('cover', 60, 25), S('point', 96, 23), S('mid-off', 10, 26), S('mid-on', -10, 26), S('midwicket', -60, 24), S('square leg', -95, 24), S('fine leg', -152, 58)],
  'Defensive ring': [K, BOWLER, slip(1), S('point', 95, 23), S('cover', 55, 25), S('mid-off', 12, 30), S('mid-on', -12, 30), S('midwicket', -55, 26), S('square leg', -95, 26), S('fine leg', -150, 58), S('third man', 150, 58)],
  'Leg-side trap': [K, BOWLER, slip(1), S('gully', 138, 17), S('short leg', -88, 5.5), S('leg gully', -140, 13), S('deep square leg', -100, 64), S('long leg', -160, 64), S('mid-on', -14, 28), S('mid-off', 14, 28), S('point', 95, 24)],
  'Drive trap': [K, BOWLER, slip(1), slip(2), slip(3), S('gully', 138, 17), S('short cover', 52, 13), S('deep cover', 58, 62), S('mid-off', 14, 28), S('mid-on', -14, 28), S('fine leg', -155, 58)],
  'Around-the-wicket cordon': [K, BOWLER, slip(1), slip(2), slip(3), S('gully', 138, 17), S('short leg', -95, 5.5), S('point', 95, 24), S('mid-off', 14, 28), S('mid-on', -14, 28), S('fine leg', -155, 58)],
  // For the last session, with the batting side hanging on for the draw: nobody saving runs. Suits pace and spin.
  'Everyone around the bat': [K, BOWLER, slip(1), slip(2), slip(3), S('fourth slip', 152, 20.5), S('gully', 138, 17), S('silly point', 85, 4), S('silly mid-off', 20, 6), S('silly mid-on', -20, 6), S('short leg', -88, 5.5)],
  // For a bowler holding an end: a slip, then a ring saving the single.
  'Tie up an end': [K, BOWLER, slip(1), S('backward point', 112, 25), S('cover point', 75, 27), S('extra cover', 42, 28), S('mid-off', 14, 30), S('mid-on', -14, 30), S('midwicket', -52, 27), S('square leg', -92, 27), S('fine leg', -152, 58)],
  'Spin: tie up an end': [K, BOWLER, slip(1), S('point', 95, 26), S('cover', 62, 28), S('extra cover', 36, 29), S('mid-off', 12, 30), S('mid-on', -14, 30), S('midwicket', -52, 28), S('square leg', -90, 27), S('deep midwicket', -62, 63)],
  // Generic Test presets for the field editor.
  'Pace: attacking': [K, BOWLER, slip(1), slip(2), slip(3), S('fourth slip', 152, 20.5), S('gully', 138, 17), S('short leg', -88, 5.5), S('cover', 58, 26), S('mid-on', -14, 28), S('fine leg', -155, 58)],
  'Pace: balanced': [K, BOWLER, slip(1), slip(2), S('gully', 138, 17), S('point', 95, 24), S('cover', 58, 26), S('mid-off', 14, 28), S('mid-on', -14, 28), S('square leg', -95, 25), S('fine leg', -155, 58)],
  'Pace: defensive': [K, BOWLER, slip(1), S('deep point', 100, 62), S('cover', 58, 26), S('mid-off', 14, 30), S('mid-on', -14, 30), S('midwicket', -55, 26), S('deep square leg', -100, 64), S('fine leg', -155, 58), S('third man', 150, 58)],
  'Spin: attacking': [K, BOWLER, slip(1), S('silly point', 85, 4), S('short leg', -88, 5.5), S('leg slip', -165, 15), S('cover', 58, 25), S('mid-off', 14, 27), S('mid-on', -14, 27), S('midwicket', -55, 25), S('deep square leg', -100, 64)],
  'Spin: balanced': [K, BOWLER, slip(1), S('short leg', -88, 5.5), S('point', 95, 23), S('cover', 58, 25), S('mid-off', 14, 27), S('mid-on', -14, 27), S('midwicket', -55, 25), S('deep square leg', -100, 64), S('long on', -12, 64)],
  'Spin: bat-pad': [K, BOWLER, slip(1), S('short leg', -88, 5.5), S('leg slip', -165, 15), S('silly point', 85, 4), S('midwicket', -55, 25), S('mid-on', -14, 27), S('mid-off', 14, 27), S('cover', 58, 25), S('deep square leg', -100, 64)],
  'Spin: leg-side block': [K, BOWLER, S('short fine leg', -150, 20), S('deep square leg', -95, 64), S('short midwicket', -60, 12), S('midwicket', -55, 25), S('deep midwicket', -55, 63), S('mid-on', -14, 27), S('long on', -12, 64), S('mid-off', 14, 27), S('cover', 58, 25)],
  'Spin: buy a wicket': [K, BOWLER, slip(1), S('short leg', -88, 5.5), S('point', 95, 23), S('cover', 58, 25), S('mid-on', -14, 27), S('long off', 12, 64), S('long on', -12, 64), S('deep midwicket', -55, 63), S('deep square leg', -100, 64)],
  'Spin: defensive': [K, BOWLER, S('point', 95, 23), S('cover', 58, 25), S('deep cover', 58, 62), S('mid-off', 14, 27), S('long off', 12, 64), S('long on', -12, 64), S('midwicket', -55, 25), S('deep square leg', -100, 64), S('deep midwicket', -55, 63)],
} satisfies Record<string, FielderSpot[]>;

/** Named positions, for the field editor (a dragged fielder takes the nearest name). */
export const POSITIONS: FielderSpot[] = [
  S('first slip', 173, 19), S('second slip', 166, 19.5), S('third slip', 159, 20), S('fourth slip', 152, 20.5), S('gully', 138, 17),
  S('fly slip', 165, 35), S('short third man', 145, 30), S('third man', 150, 58), S('backward point', 115, 22), S('point', 95, 24),
  S('silly point', 85, 4), S('cover point', 75, 25), S('cover', 58, 26), S('extra cover', 40, 27), S('short cover', 52, 13),
  S('deep point', 100, 62), S('deep cover', 58, 62), S('deep extra cover', 40, 64), S('mid-off', 14, 28), S('silly mid-off', 20, 6),
  S('long off', 12, 64), S('long on', -12, 64), S('mid-on', -14, 28), S('silly mid-on', -20, 6), S('short midwicket', -50, 13),
  S('midwicket', -55, 25), S('deep midwicket', -55, 63), S('forward short leg', -70, 5), S('short leg', -88, 5.5), S('square leg', -95, 24),
  S('backward square leg', -115, 24), S('deep square leg', -100, 64), S('deep backward square', -120, 64), S('short fine leg', -150, 25),
  S('fine leg', -155, 58), S('long leg', -160, 64), S('leg gully', -140, 13), S('leg slip', -165, 15),
];

const toXY = (s: { az: number; d: number }) => [s.d * Math.cos((s.az * Math.PI) / 180), s.d * Math.sin((s.az * Math.PI) / 180)];

/** The conventional name for a spot on the field. */
export function positionName(az: number, d: number): string {
  const [x, y] = toXY({ az, d });
  let best = POSITIONS[0];
  let bd = Infinity;
  for (const p of POSITIONS) {
    const [px, py] = toXY(p);
    // Distance matters relative to how deep: a few metres is a lot close in.
    const dist = Math.hypot(px - x, py - y) / Math.max(4, Math.min(d, p.d) * 0.35);
    if (dist < bd) { bd = dist; best = p; }
  }
  return best.name;
}

/** Laws of Cricket (28.4): no more than two fielders behind square on the leg side. */
export function fieldWarnings(spots: FielderSpot[]): string[] {
  const out: string[] = [];
  const behindSquareLeg = spots.filter((s) => s.name !== 'the keeper' && s.az < -90).length;
  if (behindSquareLeg > 2) out.push(`${behindSquareLeg} fielders behind square on the leg side: the Laws allow two.`);
  if (spots.length !== 11) out.push(`${spots.length} players on the field.`);
  return out;
}

/** How the field is set: by the captain, from a preset, or position by position. */
export type FieldChoice = { mode: 'captain' } | { mode: 'preset'; name: FieldName } | { mode: 'custom'; spots: FielderSpot[] };

export interface CaptainField {
  spots: FielderSpot[];
  name: string;
  note: string;
}

/**
 * The captain sets the field when the manager hasn't. A tactically aware one
 * (with good Decisions) sets the field the plan was built around; an average one
 * picks a generic field of the right mood; a weak one sets a vaguely
 * balanced field with fielders a little out of position.
 */
export function captainField(strategy: BowlingStrategy, captain: CaptainMind, style: BowlerStyle, seed = 1): CaptainField {
  if (strategy.spots) return { spots: strategy.spots, name: strategy.name, note: strategy.summary };
  const nous = captainNous(captain);
  const group = isSpin(style) ? 'Spin' : 'Pace';
  if (nous >= 0.6) return { spots: FIELDS[strategy.field], name: strategy.field, note: `The captain sets the field built for "${strategy.name}".` };
  if (nous >= 0.35) {
    const name = `${group}: ${strategy.mood}` as FieldName;
    return { spots: FIELDS[name], name, note: `The captain sets a generic ${strategy.mood} field rather than one built for the plan.` };
  }
  const name = `${group}: balanced` as FieldName;
  const rng = createRng(deriveSeed(seed, 'captain-field'));
  const spots = FIELDS[name].map((s) => (s.name === 'the keeper' || s.name === 'the bowler' ? s : { ...s, az: s.az + rng.gauss() * 10, d: s.d * (1 + rng.gauss() * 0.12) }));
  return { spots, name: `${name} (loosely set)`, note: 'A weak captain: a vaguely balanced field with fielders a little out of position.' };
}

/** Resolve a field choice for a bowler and plan. */
export function resolveField(choice: FieldChoice | undefined, strategy: BowlingStrategy, captain: CaptainMind, style: BowlerStyle, seed = 1): CaptainField {
  if (!choice || choice.mode === 'captain') return captainField(strategy, captain, style, seed);
  if (choice.mode === 'preset') return { spots: FIELDS[choice.name], name: choice.name, note: 'Field set by the manager.' };
  return { spots: choice.spots, name: 'Custom field', note: 'Field set position by position by the manager.' };
}

const PACE: BowlerStyle[] = ['fast', 'fastMedium', 'medium'];
const SPIN: BowlerStyle[] = ['offSpin', 'legSpin'];
const WRIST: BowlerStyle[] = ['legSpin'];
const FINGER: BowlerStyle[] = ['offSpin'];

export const BOWLING_STRATEGIES: Record<string, BowlingStrategy> = {
  'Standard Test plan': {
    name: 'Standard Test plan',
    styles: PACE, mood: 'balanced',
    summary: 'Mostly good length around off stump, exploring fuller and back of a length now and then.',
    around: 'never', field: 'Three slips and a gully',
    options: [
      b('good length', 'stock', 6.5, 0.18, 0.5), b('good length, swinging away', 'outswinger', 6.0, 0.2, 0.12),
      b('fuller', 'stock', 4.6, 0.15, 0.15), b('back of a length', 'stock', 8.6, 0.15, 0.17), b('short ball', 'bouncer', 13.5, -0.05, 0.06),
    ],
    aimSpreadLengthM: 0.35, aimSpreadLineM: 0.06,
  },
  'Fourth-stump channel': {
    name: 'Fourth-stump channel',
    styles: PACE, mood: 'attacking',
    summary: 'The "corridor of uncertainty": relentless good length just outside off, so the batter can\'t decide whether to play or leave.',
    around: 'never', field: 'Three slips and a gully',
    options: [
      b('good length, 4th stump', 'stock', 6.8, 0.23, 0.6), b('good length, nipping away', 'outswinger', 6.6, 0.2, 0.15),
      b('fuller, 4th stump', 'stock', 5.0, 0.23, 0.15), b('back of a length, 4th stump', 'stock', 8.4, 0.22, 0.1),
    ],
    aimSpreadLengthM: 0.3, aimSpreadLineM: 0.05,
  },
  'Swing set-up (away, away, in)': {
    name: 'Swing set-up (away, away, in)',
    styles: PACE, mood: 'attacking',
    summary: 'A run of outswingers that the batter learns to leave, then one that swings back in at the stumps for bowled or LBW.',
    around: 'never', field: 'Three slips and a gully',
    sequence: [
      b('outswinger, wide of off', 'outswinger', 5.6, 0.32), b('outswinger, 4th stump', 'outswinger', 5.6, 0.26),
      b('outswinger, wide of off', 'outswinger', 5.4, 0.34), b('the set-up ball: inswinger at the stumps', 'inswinger', 5.0, 0.12),
      b('outswinger, 4th stump', 'outswinger', 5.8, 0.25), b('stock ball, off stump', 'stock', 6.5, 0.15),
    ],
    options: [],
    aimSpreadLengthM: 0.3, aimSpreadLineM: 0.05,
  },
  'Attack the stumps': {
    name: 'Attack the stumps',
    styles: PACE, mood: 'attacking',
    summary: 'Full and straight: make the batter play every ball and bring bowled and LBW into it.',
    around: 'never', field: 'Two slips, stumps attack',
    options: [
      b('full at the stumps', 'stock', 4.5, 0.03, 0.4), b('inswinger at the stumps', 'inswinger', 4.6, 0.12, 0.2),
      b('off cutter into the stumps', 'offCutter', 5.5, 0.18, 0.15), b('good length at the stumps', 'stock', 6.0, 0.05, 0.15), b('yorker', 'yorker', 0.6, 0, 0.1),
    ],
    aimSpreadLengthM: 0.35, aimSpreadLineM: 0.05,
  },
  'Bowling to the tail': {
    name: 'Bowling to the tail',
    styles: PACE, mood: 'attacking',
    summary: 'Go for the kill: yorkers, bouncers and full balls at the stumps, with the top of off stump still challenged often. Little time wasted outside off.',
    around: 'never', field: 'Two slips, stumps attack',
    options: [
      b('yorker', 'yorker', 0.6, 0.02, 0.22), b('bouncer at the body', 'bouncer', 13.0, -0.12, 0.18),
      b('full at the stumps', 'stock', 4.4, 0.03, 0.22), b('top of off stump', 'stock', 6.2, 0.11, 0.25),
      b('inswinger at the stumps', 'inswinger', 4.8, 0.12, 0.08), b('good length, nipping away', 'outswinger', 6.4, 0.18, 0.05),
    ],
    aimSpreadLengthM: 0.35, aimSpreadLineM: 0.06,
  },
  'Short-ball barrage': {
    name: 'Short-ball barrage',
    styles: PACE, mood: 'attacking',
    summary: 'Bouncers and back-of-a-length balls at the body from around the wicket with a leg-side trap: the batter has to hook, fend or get out of the way.',
    around: 'oppositeHand', field: 'Leg-side trap',
    options: [
      b('bouncer at the body', 'bouncer', 13.5, -0.15, 0.45), b('back of a length into the ribs', 'stock', 9.5, -0.1, 0.35),
      b('bouncer over off stump', 'bouncer', 13.0, 0.1, 0.1), b('surprise full ball', 'stock', 4.5, 0.08, 0.1),
    ],
    aimSpreadLengthM: 0.5, aimSpreadLineM: 0.08,
  },
  'Push back, then pitch up': {
    name: 'Push back, then pitch up',
    styles: PACE, mood: 'balanced',
    summary: 'Short balls to push the batter onto the back foot, then a full one, a yorker or swinging half-volley, while their weight is going back.',
    around: 'never', field: 'Two slips, stumps attack',
    sequence: [
      b('back of a length', 'stock', 9.0, 0.1), b('bouncer', 'bouncer', 13.5, -0.05), b('back of a length at the body', 'stock', 9.5, -0.05),
      b('the full one: yorker', 'yorker', 0.6, 0.02), b('good length', 'stock', 6.5, 0.18), b('full and swinging in', 'inswinger', 4.2, 0.1),
    ],
    options: [],
    aimSpreadLengthM: 0.4, aimSpreadLineM: 0.06,
  },
  'Dry up runs': {
    name: 'Dry up runs',
    styles: PACE, mood: 'defensive',
    summary: 'Build pressure with dot balls: a tight good length on 5th stump, no width, cutters and slower balls to stop the batter scoring.',
    around: 'never', field: 'Defensive ring',
    options: [
      b('tight good length, 5th stump', 'stock', 6.6, 0.32, 0.6), b('off cutter, cramping', 'offCutter', 7.0, 0.25, 0.15),
      b('leg cutter, 5th stump', 'legCutter', 7.0, 0.3, 0.12), b('slower ball', 'slowerBall', 6.0, 0.3, 0.08), b('back of a length, 5th stump', 'stock', 8.5, 0.3, 0.05),
    ],
    aimSpreadLengthM: 0.3, aimSpreadLineM: 0.05,
  },
  'Tie up an end': {
    name: 'Tie up an end',
    styles: PACE, mood: 'defensive',
    summary: 'A holding job: a nagging good length on the side the field protects, no freebies and no chasing wickets, so the bowler at the other end can attack.',
    around: 'never', field: 'Tie up an end', toField: true,
    options: [
      b('nagging good length', 'stock', 6.9, 0.2, 0.7), b('back of a length, no room', 'stock', 8.0, 0.18, 0.2), b('off cutter into the pitch', 'offCutter', 7.2, 0.18, 0.1),
    ],
    aimSpreadLengthM: 0.25, aimSpreadLineM: 0.04,
  },
  'Bait the drive': {
    name: 'Bait the drive',
    styles: PACE, mood: 'attacking',
    summary: 'Full and wide outswingers that look driveable, with a packed slip cordon and short cover waiting for the edge or the uppish drive.',
    around: 'never', field: 'Drive trap',
    options: [
      b('full and wide, swinging away', 'outswinger', 4.0, 0.42, 0.5), b('full, 5th stump', 'stock', 4.2, 0.35, 0.25),
      b('good length, 4th stump', 'stock', 6.5, 0.28, 0.15), b('the straighter one', 'inswinger', 4.6, 0.12, 0.1),
    ],
    aimSpreadLengthM: 0.35, aimSpreadLineM: 0.06,
  },
  'Around the wicket, angle in': {
    name: 'Around the wicket, angle in',
    styles: PACE, mood: 'attacking',
    summary: 'From around the wicket to an opposite-handed batter: angle in at the stumps so they have to play, and let the odd one straighten for the edge.',
    around: 'oppositeHand', field: 'Around-the-wicket cordon',
    options: [
      b('good length, angled at off stump', 'stock', 6.6, 0.08, 0.5), b('straightening away', 'outswinger', 6.4, 0.06, 0.25),
      b('fuller at the stumps', 'stock', 5.0, 0.02, 0.15), b('back of a length into the body', 'stock', 9.0, -0.12, 0.1),
    ],
    aimSpreadLengthM: 0.3, aimSpreadLineM: 0.05,
  },
  'Reverse swing, full and straight': {
    name: 'Reverse swing, full and straight',
    styles: PACE, mood: 'attacking',
    summary: 'With an old, scuffed ball: full and straight at the stumps and toes, using reverse swing late, plus the yorker.',
    around: 'never', field: 'Two slips, stumps attack', minBallOvers: 40,
    options: [
      // With an old ball at pace an outswinger's seam position reverses into the batter.
      b('reversing in, full and straight', 'outswinger', 3.8, 0.12, 0.45), b('reversing away, full', 'inswinger', 4.0, 0.1, 0.15),
      b('yorker', 'yorker', 0.6, 0.0, 0.25), b('good length, stumps', 'stock', 6.0, 0.06, 0.15),
    ],
    aimSpreadLengthM: 0.35, aimSpreadLineM: 0.05,
  },
  'Hit the deck, wobble seam': {
    name: 'Hit the deck, wobble seam',
    styles: PACE, mood: 'balanced',
    summary: 'Hard back-of-a-length wobble seam: nobody (bowler included) knows which way it will nip, so the batter can\'t trust either edge.',
    around: 'never', field: 'Three slips and a gully',
    options: [
      b('wobble seam, back of a length', 'wobbleSeam', 8.0, 0.2, 0.55), b('cross seam, hit the deck', 'crossSeam', 8.5, 0.15, 0.2),
      b('seam up, good length', 'stock', 6.8, 0.2, 0.15), b('short ball', 'bouncer', 13.0, -0.05, 0.1),
    ],
    aimSpreadLengthM: 0.4, aimSpreadLineM: 0.06,
  },
  'Spin: flight it, attack the stumps': {
    name: 'Spin: flight it, attack the stumps',
    styles: SPIN, mood: 'attacking',
    summary: 'Tossed up on off stump to draw the drive, with the top spinner and the quicker arm ball or slider at the stumps for bowled and LBW.',
    around: 'never', field: 'Spin: attacking',
    options: [
      b('flighted, off stump', 'stockSpin', 4.4, 0.15, 0.45), b('tossed up wider, inviting the drive', 'stockSpin', 3.8, 0.3, 0.15),
      b('top spinner, dipping', 'topSpinner', 4.6, 0.05, 0.15), b('quicker one at the stumps', 'armBall', 4.2, 0.04, 0.15), b('the wrong \'un', 'wrongUn', 4.4, 0.12, 0.1),
    ],
    aimSpreadLengthM: 0.3, aimSpreadLineM: 0.05,
  },
  'Spin: outside off, turning away': {
    name: 'Spin: outside off, turning away',
    styles: SPIN, mood: 'attacking',
    summary: 'For a ball that turns away from the batter: outside off, drawing them into the drive for the edge to slip or the stumping, with a straighter one to keep them honest.',
    around: 'never', field: 'Spin: attacking',
    options: [
      b('turning away outside off', 'stockSpin', 4.4, 0.3, 0.6), b('wider, tossed up', 'stockSpin', 3.9, 0.42, 0.15),
      b('the straighter one', 'armBall', 4.3, 0.06, 0.15), b('top spinner', 'topSpinner', 4.6, 0.12, 0.1),
    ],
    aimSpreadLengthM: 0.3, aimSpreadLineM: 0.05,
  },
  'Spin: into the rough': {
    name: 'Spin: into the rough',
    styles: SPIN, mood: 'attacking',
    summary: 'Aim at the footmarks: the ball grips, turns and bounces unpredictably. Best late in the match.',
    around: 'never', field: 'Spin: attacking',
    options: [
      { label: 'into the rough', type: 'stockSpin', lengthM: 4.6, lineOffM: 0.4, weight: 0.65, rough: true },
      { label: 'into the rough, fuller', type: 'stockSpin', lengthM: 3.9, lineOffM: 0.4, weight: 0.15, rough: true },
      b('the arm ball, straight', 'armBall', 4.3, 0.05, 0.2),
    ],
    aimSpreadLengthM: 0.35, aimSpreadLineM: 0.08,
  },
  'Spin: dry, flat and quick': {
    name: 'Spin: dry, flat and quick',
    styles: SPIN, mood: 'defensive',
    summary: 'Flatter and quicker at the stumps with a defensive field: no room to cut, nothing to drive, just dot balls.',
    around: 'never', field: 'Spin: defensive',
    options: [
      b('flat, middle and off', 'stockSpin', 4.9, 0.05, 0.55), b('quicker, at the stumps', 'armBall', 4.8, 0.02, 0.3), b('top spinner', 'topSpinner', 5.0, 0.04, 0.15),
    ],
    aimSpreadLengthM: 0.25, aimSpreadLineM: 0.04,
  },
  'Spin: tie up an end': {
    name: 'Spin: tie up an end',
    styles: SPIN, mood: 'defensive',
    summary: 'A holding job: over after over on the same length, on the side the field protects, giving up nothing while the bowler at the other end attacks.',
    around: 'never', field: 'Spin: tie up an end', toField: true,
    options: [
      b('on the spot, outside off', 'stockSpin', 4.8, 0.22, 0.8), b('a touch quicker, same spot', 'armBall', 4.8, 0.2, 0.12), b('top spinner, same spot', 'topSpinner', 4.9, 0.2, 0.08),
    ],
    aimSpreadLengthM: 0.22, aimSpreadLineM: 0.035,
  },
  'Spin: bat-pad trap': {
    name: 'Spin: bat-pad trap',
    styles: SPIN, mood: 'attacking',
    summary: 'Short leg, leg slip and silly point in close; attack the stumps and pads so the ball that turns or bounces takes the inside edge onto the pad and lobs to a close fielder, or traps them LBW.',
    around: 'never', field: 'Spin: bat-pad',
    options: [
      b('at the stumps', 'stockSpin', 4.6, 0.12, 0.55), b('fuller, drifting in', 'stockSpin', 4.1, 0.18, 0.15),
      b('top spinner, bouncing at the gloves', 'topSpinner', 5.1, 0.05, 0.15), b('quicker one at the pads', 'armBall', 4.4, 0.02, 0.15),
    ],
    aimSpreadLengthM: 0.3, aimSpreadLineM: 0.05,
  },
  "Spin: the wrong'un set-up": {
    name: "Spin: the wrong'un set-up",
    styles: WRIST, mood: 'attacking',
    summary: "Leg breaks spinning away outside off to get the batter playing for turn, then the wrong'un at the stumps and a top spinner to finish the over.",
    around: 'never', field: 'Spin: attacking',
    options: [],
    sequence: [
      b('leg break, outside off', 'stockSpin', 4.5, 0.25), b('leg break, wider and tossed up', 'stockSpin', 4.0, 0.38), b('leg break, ripping away', 'stockSpin', 4.5, 0.22),
      b("the wrong'un, at the stumps", 'wrongUn', 4.5, 0.18), b('leg break', 'stockSpin', 4.5, 0.25), b('top spinner, dipping', 'topSpinner', 4.7, 0.05),
    ],
    aimSpreadLengthM: 0.3, aimSpreadLineM: 0.05,
  },
  'Spin: drift and the arm ball': {
    name: 'Spin: drift and the arm ball',
    styles: FINGER, mood: 'attacking',
    summary: 'Finger spin with drift and turn so the batter plays for the spin, then the arm ball goes straight on with the angle for an edge or LBW.',
    around: 'never', field: 'Spin: attacking',
    options: [],
    sequence: [
      b('flighted, drifting, turning', 'stockSpin', 4.5, 0.2), b('flighted, turning', 'stockSpin', 4.4, 0.22), b('the arm ball, straight on', 'armBall', 4.3, 0.12),
      b('flighted, turning', 'stockSpin', 4.5, 0.2), b('top spin, dipping', 'topSpinner', 4.7, 0.08), b('the arm ball, at the stumps', 'armBall', 4.4, 0.06),
    ],
    aimSpreadLengthM: 0.3, aimSpreadLineM: 0.05,
  },
  'Spin: negative line outside leg': {
    name: 'Spin: negative line outside leg',
    styles: SPIN, mood: 'defensive',
    summary: 'Into the pads and outside leg stump with a packed leg-side field: hard to score from, and it frustrates batters into the sweep or a false shot.',
    around: 'never', field: 'Spin: leg-side block',
    options: [
      b('outside leg, into the pads', 'stockSpin', 4.7, -0.25, 0.6), b('flat, on leg stump', 'stockSpin', 4.9, -0.1, 0.25), b('quicker, at the pads', 'armBall', 4.8, -0.12, 0.15),
    ],
    aimSpreadLengthM: 0.25, aimSpreadLineM: 0.05,
  },
  'Spin: buy a wicket': {
    name: 'Spin: buy a wicket',
    styles: SPIN, mood: 'balanced',
    summary: 'Toss it up and invite the big shot, with men out at long on, long off and deep midwicket for the mistimed hit. Good against the tail or an impatient batter.',
    around: 'never', field: 'Spin: buy a wicket',
    options: [
      b('tossed right up', 'stockSpin', 3.7, 0.15, 0.5), b('flighted, wider', 'stockSpin', 3.9, 0.32, 0.2),
      b('top spinner, dipping short of the drive', 'topSpinner', 4.4, 0.08, 0.15), b('the variation', 'wrongUn', 4.2, 0.12, 0.15),
    ],
    aimSpreadLengthM: 0.35, aimSpreadLineM: 0.06,
  }
};



/** What happened to an earlier ball in the over, as the bowler AI sees it. */
export interface BallMemory {
  label: string;
  type: DeliveryType;
  runs: number;
  boundary: boolean;
  beatBat: boolean;
  wicket: boolean;
}

export interface AiContext {
  ballInOver: number;
  history: BallMemory[];
  batterHand: 'right' | 'left';
  ballOvers: number;
  /** The bowler's mental attributes after the captain's lift and the match situation. */
  mental?: MentalAttributes;
  /** How rattled the bowler is (0..1). */
  rattled?: number;
  /**
   * Where this batter is in a set-up sequence (balls of it already bowled to them).
   * Leave out to follow the over's ball count. A single that turns the strike over
   * pauses it: the new batter starts their own set-up and the first one picks up
   * where they left off when they're back on strike.
   */
  setupStep?: number;
  /** The set-up was paused by a single and this batter is back on strike. */
  setupResumed?: boolean;
  /** Set-ups broken by the strike being turned over this spell: frustration. */
  brokenSetUps?: number;
  /** Footmarks on the pitch (world frame), for plans that aim at the rough. */
  footmarks?: { cx: number; cy: number; intensity: number }[];
  /** What there is to notice about the batter on strike: a tactically aware bowler goes off-plan for a reason. */
  batter?: BatterView;
  /** The field that's set, for plans that bowl to it. */
  field?: FielderSpot[];
}

export interface AiChoice {
  ball: PlanBall;
  wicket: 'over' | 'around';
  lengthM: number;
  lineOffM: number;
  /** Why the AI chose this ball (for commentary and the readout). */
  reason: string;
  /** The bowler went off the plan this ball. */
  offPlan: boolean;
  /** Which ball of a set-up sequence this was (0-based), when one was bowled. */
  setupStep?: number;
}

/** Plans that have been renamed, old name to new, so older saves keep the plans they were given. */
const RENAMED_STRATEGIES: Record<string, string> = { 'Bowl dry': 'Dry up runs' };
/** For JSON.parse on a save: swaps any old plan name for the current one. */
export const renameOldPlans = (_key: string, value: unknown): unknown => (typeof value === 'string' && Object.hasOwn(RENAMED_STRATEGIES, value) ? RENAMED_STRATEGIES[value] : value);

/** Strategies that suit a bowler. */
export const strategiesFor = (bowler: Bowler) => Object.values(BOWLING_STRATEGIES).filter((s) => s.styles.includes(bowlerStyle(bowler)));

/** Over the wicket (bowling arm next to the stumps) or around it. */
export type WicketSide = 'over' | 'around';

/** Which side of the wicket a strategy wants for this batter. */
export function wicketFor(s: BowlingStrategy, bowler: Bowler, batterHand: 'right' | 'left'): WicketSide {
  if (s.around === 'always') return 'around';
  if (s.around === 'oppositeHand' && bowler.arm !== batterHand) return 'around';
  return 'over';
}

/** Scale an option's length for the bowler's pace (written for ~135 km/h; spin plans are written for spin). */
export function lengthForPace(lengthM: number, topKph: number): number {
  if (lengthM < 2.5 || lengthM > 11 || topKph < 110) return lengthM; // yorkers, bouncers and spin have their own targets
  return lengthM * clamp(1 + ((topKph - 135) / 100) * 0.8, 0.8, 1.15);
}

const skillW = (o: { type: DeliveryType }, bowler: Bowler) =>
  o.type === 'stock' || o.type === 'stockSpin' ? 1 : lerp(0.15, 1.1, unit(deliverySkill(bowler, o.type)));

function weighted(options: PlanBall[], bowler: Bowler, rng: Rng): PlanBall {
  // A bowler leans on what they're good at: an 18 at a skill uses it fully, a 5 rarely tries it.
  const w = options.map((o) => o.weight * skillW(o, bowler));
  const total = w.reduce((a, x) => a + x, 0);
  let pick = rng.next() * total;
  for (let i = 0; i < options.length; i++) {
    pick -= w[i];
    if (pick <= 0) return options[i];
  }
  return options[options.length - 1];
}

/** The bowler's favourite weapon: their best skill among their delivery types. */
function bestBall(bowler: Bowler): DeliveryType {
  const types: DeliveryType[] = isSpin(bowlerStyle(bowler))
    ? ['stockSpin', 'topSpinner', 'armBall', 'wrongUn']
    : ['outswinger', 'inswinger', 'legCutter', 'offCutter', 'yorker', 'bouncer', 'slowerBall'];
  return types.reduce((a, t) => (deliverySkill(bowler, t) > deliverySkill(bowler, a) ? t : a), types[0]);
}

function anyBall(bowler: Bowler, rng: Rng): DeliveryType {
  const types: DeliveryType[] = isSpin(bowlerStyle(bowler)) ? ['topSpinner', 'armBall', 'wrongUn'] : ['outswinger', 'inswinger', 'legCutter', 'offCutter', 'yorker', 'bouncer', 'slowerBall'];
  return types[Math.floor(rng.next() * types.length)];
}

const DEFAULT_TARGET: Partial<Record<DeliveryType, [number, number]>> = {
  yorker: [0.6, 0], bouncer: [13.5, -0.1], stockSpin: [4.5, 0.15], topSpinner: [4.7, 0.05], armBall: [4.3, 0.04], wrongUn: [4.5, 0.1],
};

/**
 * Chance a bowler goes off the plan on a given ball: Teamwork (mostly) and
 * Leadership keep them on it; being rattled with little Composure pushes them off.
 */
export function offPlanChance(m: MentalAttributes, rattled = 0): number {
  return clamp(0.22 * (1 - 0.75 * mu(m.teamwork) - 0.25 * mu(m.leadership)) + 0.15 * rattled * (1 - mu(m.composure)), 0, 0.5);
}

/** How much less often a bowler on a holding job leaves the plan. */
const HOLDING_OFF_PLAN = 0.35;

/**
 * Bowling to the field: how far to move the line (m, + toward off) for the
 * side with more men saving runs. Close catchers don't count, so an even field leaves the line alone.
 */
export function lineToField(spots: FielderSpot[]): number {
  let balance = 0;
  for (const f of spots) if (f.name !== 'the keeper' && f.name !== 'the bowler' && f.d >= 20) balance += Math.sign(f.az);
  return clamp(0.05 * balance, -0.2, 0.15);
}

/**
 * The bowler AI: choose the next ball from a strategy.
 * - Adapts within the over: after a boundary it goes back to the plan's tightest
 *   ball; after beating the bat it tends to bowl the same again (more so with good Decisions).
 * - Mental: low Teamwork and Leadership mean going off-plan now and then. With good
 *   Decisions that's their best ball at the stumps (the maverick's moment of magic);
 *   with poor Decisions it's often a wasted ball. Tactical awareness (when the batter is
 *   known) finds the ball for this batter instead (cleverBall), or keeps them on the plan. Aggressive quicks can't resist the bouncer.
 */
export function chooseBall(s: BowlingStrategy, bowler: Bowler, ctx: AiContext, seed: number): AiChoice {
  const rng = createRng(deriveSeed(seed, 'bowler-ai'));
  const m = ctx.mental ?? { ...DEFAULT_MENTAL, ...bowler.mental };
  const spin = isSpin(bowlerStyle(bowler));
  const off = ctx.batterHand === 'right' ? 1 : -1;
  const last = ctx.history[ctx.history.length - 1];
  const top = bowlerTopSpeedKph(bowler);
  const fallback = spin ? 'stockSpin' : 'stock';
  let ball: PlanBall;
  let reason: string;
  let offPlan = false;
  let setupStep: number | undefined;
  const options = s.options.length ? s.options : (s.sequence ?? []);
  // Tactical awareness: a sharp bowler sees what might work against this batter. With an idea they're a
  // little likelier to leave the plan; without one they mostly stay on it.
  const tRng = createRng(deriveSeed(seed, 'bowler-tactics'));
  const reads = !!ctx.batter && tRng.next() < readChance(m.tactical ?? 10);
  const idea = reads ? cleverBall(bowler, ctx.batter!) : null;
  const wanders = rng.next() < (offPlanChance(m, ctx.rattled) + (idea ? 0.06 * idea.value * mu(m.tactical ?? 10) * (1 - 0.6 * mu(m.teamwork)) : 0)) * (s.toField ? HOLDING_OFF_PLAN : 1);
  if (wanders && idea) {
    offPlan = true;
    ball = idea.ball;
    reason = idea.reason;
  } else if (wanders && !(reads && tRng.next() < 0.6)) {
    offPlan = true;
    const aggr = mu(m.aggression);
    if (!spin && rng.next() < 0.6 * aggr) {
      ball = { label: 'off-plan: bangs one in short', type: 'bouncer', lengthM: 13.5, lineOffM: -0.1, weight: 1 };
      reason = 'goes off-plan and bangs one in';
    } else {
      // Their best ball, unless they've no feel for the moment: then it's anything.
      const t = ctx.batter && !reads && tRng.next() < 0.6 * (1 - mu(m.tactical ?? 10)) ? anyBall(bowler, tRng) : bestBall(bowler);
      const [len, line] = DEFAULT_TARGET[t] ?? [5, 0.08];
      // Good Decisions aim it well; poor ones drift into a hittable area.
      const dec = mu(m.decisions);
      const drift = (1 - dec) * (rng.next() < 0.5 ? 1 : -1);
      ball = { label: `off-plan: tries the ${t}`, type: t, lengthM: len + drift * 1.6, lineOffM: line + Math.abs(drift) * 0.25, weight: 1 };
      reason = dec > 0.6 ? 'ignores the plan and goes for the wicket with their best ball' : 'freelances away from the plan';
    }
  } else if (s.sequence?.length) {
    const step = (ctx.setupStep ?? ctx.ballInOver) % s.sequence.length;
    ball = s.sequence[step];
    reason = `set-up ball ${step + 1} of ${s.sequence.length}`;
    if (ctx.setupResumed && step > 0) reason += ', picking up the set-up where the single interrupted it';
    // The trap ball: the first ball in the sequence that isn't its stock pattern (the inswinger after the outswingers).
    const trap = setupTrapIndex(s);
    if (last?.boundary && rng.next() < 0.5) { ball = s.sequence[0]; reason = 'went for runs, so restarts the set-up'; }
    else if (trap > step && (ctx.brokenSetUps ?? 0) >= 1.5 && rng.next() < 0.35 * (1 - mu(m.decisions)) * Math.min(1, (ctx.brokenSetUps ?? 0) / 3)) {
      // Fed up with the singles spoiling it, an impatient bowler skips the build-up and goes straight for the trap ball.
      ball = s.sequence[trap];
      reason = 'frustrated by the singles breaking up the plan, goes straight for the trap ball';
    }
    setupStep = s.sequence.indexOf(ball);
  } else if (last?.boundary && rng.next() < 0.6) {
    ball = s.options[0];
    reason = 'went for runs, so back to the stock ball';
  } else if (last?.beatBat && rng.next() < lerp(0.3, 0.7, mu(m.decisions))) {
    ball = s.options.find((o) => o.label === last.label) ?? weighted(s.options, bowler, rng);
    reason = 'beat the bat, so the same again';
  } else if (!spin && !s.toField && rng.next() < 0.1 * Math.max(0, mu(m.aggression) - 0.5) * 2 && !options.some((o) => o.type === 'bouncer' && o.weight > 0.3)) {
    ball = { label: 'a bouncer (can\'t resist)', type: 'bouncer', lengthM: 13.5, lineOffM: -0.1, weight: 1 };
    reason = 'aggressive: can\'t resist the short ball';
  } else {
    ball = weighted(s.options, bowler, rng);
    reason = 'from the plan';
  }
  // Spinners' types on a pace plan (or the reverse) fall back to the stock ball.
  if (spin !== (['stockSpin', 'topSpinner', 'armBall', 'wrongUn'] as DeliveryType[]).includes(ball.type)) ball = { ...ball, type: fallback };
  // Maverick spinner: now and then tries to rip one square out of the rough, whatever the plan says.
  if (spin && !offPlan && bowler.traits?.includes('maverick')) {
    const rough = !!ctx.footmarks?.some((f) => off * f.cy > 0 && f.intensity > 0.2);
    if (rng.next() < (rough ? 0.25 : 0.1)) {
      ball = { label: rough ? 'maverick: tries to rip it out of the rough' : 'maverick: gives it a rip', type: 'stockSpin', lengthM: 4.6, lineOffM: rough ? 0.4 : ball.lineOffM, weight: 1, rough, rip: true };
      reason = rough ? 'a maverick: goes for the big turn out of the footmarks' : 'a maverick: gives it everything for extra turn';
    }
  }
  let lineOffM = ball.lineOffM;
  if (ball.rough && ctx.footmarks?.length) {
    // The footmark on the batter's off side nearest a good length.
    const marks = ctx.footmarks.filter((f) => off * f.cy > 0).sort((a, b) => b.intensity - a.intensity);
    if (marks.length) lineOffM = off * marks[0].cy;
  }
  if (s.toField && !offPlan && ctx.field) lineOffM += lineToField(ctx.field);
  // Trait: attacks the stumps (straighter outside off: makes them play).
  if (bowler.traits?.includes('attacksStumps') && !ball.rough && ball.type !== 'bouncer' && lineOffM > 0.04) lineOffM = 0.04 + (lineOffM - 0.04) * 0.7;
  return {
    ball,
    wicket: wicketFor(s, bowler, ctx.batterHand),
    lengthM: lengthForPace(ball.lengthM, top) + rng.gauss() * s.aimSpreadLengthM,
    lineOffM: lineOffM + rng.gauss() * s.aimSpreadLineM,
    reason,
    offPlan,
    ...(setupStep !== undefined && setupStep >= 0 ? { setupStep } : {}),
  };
}

/** The ball a set-up builds to: the first in the sequence that breaks its opening pattern (-1 if none). */
export const setupTrapIndex = (s: BowlingStrategy): number =>
  s.sequence?.length ? s.sequence.findIndex((o, i) => i > 0 && (o.type !== s.sequence![0].type)) : -1;

/** A sensible default strategy for the conditions (until captaincy and plans exist). */
export function suggestStrategy(ballOvers: number, bowler: Bowler): string {
  if (isSpin(bowlerStyle(bowler))) return 'Spin: flight it, attack the stumps';
  if (ballOvers >= 40 && bowlerTopSpeedKph(bowler) >= 135) return 'Reverse swing, full and straight';
  if (ballOvers < 15 && bowler.technical.outswing >= 14) return 'Swing set-up (away, away, in)';
  return 'Standard Test plan';
}

/**
 * The manager's rough target area for the Standard Test plan: a length, a
 * line, or both. The bowler aims most balls there and keeps a little of the
 * plan's natural variety. Lines are at the batter's crease, + toward off.
 */
export type TargetLength = 'full' | 'good' | 'short';
export type TargetLine = 'wide' | 'channel' | 'straight' | 'leg';
export interface TargetArea { length?: TargetLength; line?: TargetLine }
export const TARGET_LENGTHS: Record<TargetLength, [string, number]> = { full: ['full', 4.4], good: ['good length', 6.6], short: ['back of a length', 9.2] };
export const TARGET_LINES: Record<TargetLine, [string, number]> = { wide: ['wide outside off', 0.42], channel: ['in the channel', 0.24], straight: ['straight', 0.03], leg: ['at the pads and body', -0.18] };

export function withTargetArea(s: BowlingStrategy, area?: TargetArea): BowlingStrategy {
  if (!area || (!area.length && !area.line) || s.sequence?.length) return s;
  const [lenLabel, len] = area.length ? TARGET_LENGTHS[area.length] : [undefined, undefined];
  const [lineLabel, line] = area.line ? TARGET_LINES[area.line] : [undefined, undefined];
  const label = [lenLabel, lineLabel].filter(Boolean).join(', ');
  const total = s.options.reduce((a, o) => a + o.weight, 0) || 1;
  // Most balls go to the area; the plan's own variations keep a quarter.
  const aimed = s.options.map((o) => ({ ...o, label: `${label} (${o.label})`, lengthM: len ?? o.lengthM, lineOffM: line ?? o.lineOffM, weight: (0.75 * o.weight) / total }));
  const varied = s.options.map((o) => ({ ...o, weight: (0.25 * o.weight) / total }));
  // A short-ball area keeps its bouncers short; a full one drops them.
  // A line the manager asked for stays where they put it, whatever the field.
  const toField = s.toField && !area.line;
  const keep = aimed.filter((o) => !(o.type === 'bouncer' && area.length === 'full'));
  return { ...s, toField, options: [...keep, ...varied], summary: `${s.summary} The manager wants it ${label}.` };
}
