import type { BatRole, BowlRole } from './roles.ts';
import { clamp } from '../physics/math.ts';
import { type FrontFootSkills, type BackFootSkills, FRONT_FOOT_KEYS, BACK_FOOT_KEYS } from '../batting/skills.ts';
import { type Rng, createRng, deriveSeed } from '../physics/rng.ts';
import type { Stance } from '../batting/shots.ts';
import type { BowlerStyle, TechnicalAttributes } from '../bowling/bowler.ts';
import type { PhysicalAttributes } from '../bowling/stamina.ts';
import { type MentalAttributes, MENTAL_KEYS } from './mental.ts';
import { captaincy, drawTactical } from './tactical.ts';
import { type FieldingAttributes, type BattingAttributes, type Player, currentAbility, readRole } from './player.ts';

/**
 * Random players built around an archetype, Football Manager style: pick a
 * target Current Ability, give the archetype's key attributes a lift and the
 * irrelevant ones a drop, add noise, then scale the whole set until the
 * weighted CA lands on the target (a specialist's other discipline stays
 * where it is, see otherLevel). The role is then READ from the result,
 * so two "openers" can come out as a defensive-minded batsman and a nimble
 * accumulator.
 */
export type BatterArchetype = 'opener' | 'topOrder' | 'middleOrder' | 'lowerOrder' | 'anchor' | 'strokeMaker' | 'hitter' | 'keeper';
export type Archetype = BatterArchetype | BowlerStyle;

/** Extra leanings on top of the archetype's (a country's style): attribute names, and "f.sweep" / "b.pull" for shots. */
export type Lean = Record<string, number>;

type Offsets = Partial<Record<keyof BattingAttributes | keyof TechnicalAttributes | keyof MentalAttributes | keyof PhysicalAttributes | keyof FieldingAttributes, number>>;

const BATTER: Record<BatterArchetype, Offsets> = {
  opener: { technique: 4, footwork: 2, anticipation: 2, composure: 3, determination: 2, decisions: 1, aggression: -3, flair: -3 },
  anchor: { technique: 3, footwork: 1, decisions: 3, composure: 3, determination: 2, aggression: -2, flair: -2 },
  strokeMaker: { technique: 2, footwork: 3, anticipation: 3, decisions: 1, aggression: 2, flair: 1, strength: 1 },
  hitter: { technique: -1, footwork: 1, anticipation: 2, strength: 4, aggression: 5, flair: 4, composure: -1, throwing: 1 },
  /** Top order (3 and 4): the best all-round technique, against pace and spin alike. */
  topOrder: { technique: 3, footwork: 2, anticipation: 2, decisions: 2, composure: 2, concentration: 1, aggression: -1 },
  /** Middle order (5 and 6): good against spin and the older ball, quicker to move the score on. */
  middleOrder: { technique: 1, footwork: 3, anticipation: 2, decisions: 1, aggression: 1, flair: 1, strength: 1 },
  /** Lower order (7 and 8): bats with the tail, gritty or a hitter, less technique. */
  lowerOrder: { technique: -1, footwork: -1, determination: 3, strength: 2, aggression: 2, flair: 1, composure: 1 },
  /** Wicket-keeper-batsman: keeps first, bats in the middle order. */
  keeper: { technique: 1, footwork: 1, anticipation: 2, concentration: 3, catching: 4, agility: 3, decisions: 1, keeping: 6 },
};

const BOWLER: Record<BowlerStyle, Offsets> = {
  fast: { bounce: 3, bouncer: 3, yorker: 2, seam: 1, control: -1, aggression: 3, strength: 2, runningSpeed: 1, stamina: -1 },
  fastMedium: { seam: 4, outswing: 3, inswing: 2, control: 3, legCutter: 1, offCutter: 1, stamina: 2 },
  medium: { control: 5, seam: 3, legCutter: 3, offCutter: 3, slowerBall: 2, stamina: 3, bouncer: -3 },
  offSpin: { spin: 3, flight: 3, control: 4, offBreak: 5, armBall: 2, topSpinner: 1, doosra: -5, stamina: 3, aggression: -2 },
  legSpin: { spin: 5, flight: 3, control: 1, legBreak: 5, wrongUn: 3, topSpinner: 2, slider: 1, stamina: 2, flair: 2 },
};

/** Shot-skill leanings by archetype (front foot / back foot). */
type ShotOffsets = Partial<Record<`f.${keyof FrontFootSkills}` | `b.${keyof BackFootSkills}`, number>>;
const SHOT_LEAN: Record<BatterArchetype | 'bowler', ShotOffsets> = {
  keeper: { 'f.defence': 1, 'b.defence': 1, 'b.cut': 1, 'f.sweep': 1 },
  opener: { 'f.defence': 3, 'b.defence': 3, 'f.drive': 1, 'b.cut': 1, 'b.glance': 1, 'f.loftedDrive': -3, 'f.sweep': -2 },
  topOrder: { 'f.defence': 2, 'b.defence': 2, 'f.drive': 2, 'b.drive': 1, 'b.cut': 1, 'b.pull': 1, 'f.flick': 1, 'f.loftedDrive': -1 },
  middleOrder: { 'f.sweep': 3, 'f.flick': 1, 'b.cut': 1, 'b.pull': 1, 'f.loftedDrive': 1, 'b.drive': 1, 'b.glance': 1 },
  lowerOrder: { 'f.loftedDrive': 3, 'b.pull': 2, 'f.defence': 1, 'f.sweep': 1, 'f.drive': -1, 'b.glance': -1, 'b.drive': -1 },
  anchor: { 'f.defence': 3, 'b.defence': 2, 'f.flick': 1, 'b.glance': 2, 'b.drive': 1, 'f.loftedDrive': -2 },
  strokeMaker: { 'f.drive': 3, 'b.drive': 2, 'b.cut': 2, 'b.pull': 2, 'f.flick': 1, 'f.loftedDrive': 1, 'f.defence': -1 },
  hitter: { 'f.loftedDrive': 5, 'b.pull': 3, 'f.sweep': 2, 'f.drive': 1, 'f.defence': -3, 'b.defence': -3, 'b.glance': -2 },
  bowler: { 'f.defence': 1, 'f.loftedDrive': 1 },
};

/** Pace is absolute (it is a speed), not relative to ability. */
const PACE_RANGE: Record<BowlerStyle, [number, number]> = {
  fast: [15, 19], fastMedium: [11, 15], medium: [7, 11], offSpin: [1, 4], legSpin: [1, 4],
};

const TECH_KEYS: (keyof TechnicalAttributes)[] = [
  'control', 'pace', 'bounce', 'seam', 'yorker', 'bouncer', 'outswing', 'inswing', 'legCutter', 'offCutter', 'slowerBall',
  'spin', 'flight', 'legBreak', 'wrongUn', 'slider', 'offBreak', 'doosra', 'armBall', 'topSpinner',
];
const PACE_KEYS = new Set<keyof TechnicalAttributes>(['seam', 'yorker', 'bouncer', 'outswing', 'inswing', 'legCutter', 'offCutter', 'slowerBall', 'bounce']);
const SPIN_KEYS = new Set<keyof TechnicalAttributes>(['spin', 'flight', 'legBreak', 'wrongUn', 'slider', 'offBreak', 'doosra', 'armBall', 'topSpinner']);

const FIRST = ['Alex', 'Ben', 'Callum', 'Dev', 'Eli', 'Finn', 'Gus', 'Harry', 'Imran', 'Jack', 'Kieran', 'Liam', 'Matt', 'Nathan', 'Ollie', 'Pete', 'Raj', 'Sam', 'Tom', 'Will', 'Zak', 'Josh', 'Rory', 'Cam', 'Dan', 'Ed', 'Hamish', 'Kofi', 'Luke', 'Mo'];
const LAST = ['Ashby', 'Barlow', 'Carrick', 'Dunmore', 'Ellwood', 'Fairley', 'Garside', 'Hollins', 'Iredale', 'Jessop', 'Kenward', 'Lister', 'Marsh', 'Northcott', 'Oakley', 'Penrose', 'Quayle', 'Radford', 'Sowerby', 'Thwaite', 'Underhill', 'Varley', 'Whitlock', 'Yeadon', 'Brightwell', 'Coverdale', 'Hartigan', 'Merriman', 'Pendle', 'Staveley'];

/** Anyone generated as a keeper can keep: from here up they count as a Wicket-keeper. */
const KEEPER_LEAST = 13;

export interface GenerateOptions {
  /** Target Current Ability (1-200). */
  ca: number;
  /** For batters: chance they bowl a bit (part-time). Default 0.4. */
  partTimeChance?: number;
  name?: string;
  /** Good at both: bats and bowls at close to the same level. */
  allRounder?: boolean;
  /** For batters: the bowling they bowl. */
  bowlStyle?: BowlerStyle;
  age?: number;
  /** Where this player's cricket was learnt: tilts the shape, not the ability. */
  lean?: Lean;
  /** For keepers: the least their Wicket-keeping can be. */
  minKeeping?: number;
}

/** Attributes above this are harder to come by: a lean towards the position lifts them less. */
const SOFT_TOP = 15;
const softTop = (x: number, k = 0.85) => (x > SOFT_TOP ? SOFT_TOP + (x - SOFT_TOP) * k : x);
/** A spinner's leans are the biggest (+5 on the stock ball and the spin on it), so theirs are held back more. */
const SPIN_SOFT = 0.5;
/**
 * The level a specialist's other discipline is built from. It follows the player's own up to an
 * ordinary professional's, then all but stops: the best batter in the world bowls no better for it.
 */
export const otherLevel = (level: number) => (level <= 11 ? level : 11 + 0.15 * (level - 11));

const pick = <T>(rng: Rng, xs: T[]): T => xs[Math.floor(rng.next() * xs.length) % xs.length];

/** Generate one player of an archetype at about the target CA. */
export function generatePlayer(archetype: Archetype, seed: number, opts: GenerateOptions): Player {
  const rng = createRng(deriveSeed(seed, `player-${archetype}`));
  const isBatter = archetype in BATTER;
  const off: Offsets = isBatter ? BATTER[archetype as BatterArchetype] : BOWLER[archetype as BowlerStyle];
  // Batters bowl a style too: usually something gentle, sometimes spin.
  const styleRoll: BowlerStyle = pick(rng, ['medium', 'medium', 'offSpin', 'offSpin', 'legSpin', 'fastMedium']);
  const bowlStyle: BowlerStyle = isBatter ? (opts.bowlStyle ?? styleRoll) : (archetype as BowlerStyle);
  const partTime = isBatter && (opts.allRounder || rng.next() < (opts.partTimeChance ?? 0.4));
  const spinner = bowlStyle === 'offSpin' || bowlStyle === 'legSpin';
  const bowlArm: 'right' | 'left' = rng.next() < (bowlStyle === 'offSpin' ? 0.3 : 0.18) ? 'left' : 'right';
  const batHand: 'right' | 'left' = rng.next() < 0.3 ? 'left' : 'right';

  // Fixed noise per attribute, so scaling the level keeps the same "shape" of player.
  const noise = new Map<string, number>();
  const n = (k: string, sd = 2.2) => {
    if (!noise.has(k)) noise.set(k, rng.gauss() * sd);
    return noise.get(k)!;
  };
  // Everyone has a favourite shot and one they'd rather not play.
  const shotKeys = [...FRONT_FOOT_KEYS.map((k) => `f.${k}`), ...BACK_FOOT_KEYS.map((k) => `b.${k}`)];
  const fav = shotKeys[Math.floor(rng.next() * shotKeys.length)];
  const weak = shotKeys.filter((k) => k !== fav)[Math.floor(rng.next() * (shotKeys.length - 1))];
  const favourite = (k: string) => (k === fav ? 3 : k === weak ? -3 : 0);
  const paceRange = PACE_RANGE[bowlStyle];
  const paceVal = Math.min(20, Math.round(paceRange[0] + rng.next() * (paceRange[1] - paceRange[0]) + (spinner || isBatter ? 0 : opts.lean?.pace ?? 0)));

  // The other side of their game: specialists are weak at it.
  const ar = !!opts.allRounder;
  // All-rounders are usually better at one (by 1-5 points); now and then a freak is as good at both.
  // (Drawn from their own stream, so the rest of a seeded player stays as it was.)
  const shape = createRng(deriveSeed(seed, `shape-${archetype}`));
  const arGap = Math.max(-1.5, 0.6 + 1.5 * shape.gauss());
  // Bowlers bat anywhere from hopeless to handy: a few real rabbits, most ordinary tail-enders,
  // some who can hold a bat. (Batting they can do is paid for out of the same CA, see secondStringCost.)
  const tailRoll = shape.next();
  const tail = tailRoll < 0.3 ? -9.5 : tailRoll < 0.8 ? -6 : -3.5;
  const batShift = isBatter ? 0 : ar ? -arGap : clamp(tail + shape.gauss() * 1.2, -12, -2);
  const bowlShift = isBatter ? (ar ? -arGap : partTime ? -5 : -9) : 0;

  const build = (level: number): Omit<Player, 'id' | 'name' | 'age' | 'ca' | 'role' | 'stance' | 'form'> => {
    const a = (k: string, extra = 0, sd?: number) => clamp(Math.round(softTop(level + (off[k as keyof Offsets] ?? 0) + (opts.lean?.[k] ?? 0) + extra + n(k, sd), spinner && SPIN_KEYS.has(k as keyof TechnicalAttributes) ? SPIN_SOFT : undefined)), 1, 20);
    // A specialist's other discipline doesn't rise with their level; an all-rounder's does.
    const other = ar ? 0 : otherLevel(level) - level;
    const batExtra = batShift + (isBatter ? 0 : other), bowlExtra = bowlShift + (isBatter ? other : 0);
    const lean = SHOT_LEAN[isBatter ? (archetype as BatterArchetype) : 'bowler'];
    const shot = (k: keyof ShotOffsets) => a(`shot-${k}`, batExtra + (lean[k] ?? 0) + (opts.lean?.[k] ?? 0) + favourite(k), 2.3);
    const frontFoot = Object.fromEntries(FRONT_FOOT_KEYS.map((k) => [k, shot(`f.${k}`)])) as unknown as FrontFootSkills;
    const backFoot = Object.fromEntries(BACK_FOOT_KEYS.map((k) => [k, shot(`b.${k}`)])) as unknown as BackFootSkills;
    const batting: BattingAttributes = { technique: a('technique', batExtra), footwork: a('footwork', batExtra), shots: { frontFoot, backFoot } };
    const bowling = {} as TechnicalAttributes;
    for (const k of TECH_KEYS) {
      if (k === 'pace') { bowling.pace = paceVal; continue; }
      // Pace skills mean little to spinners and vice versa.
      const wrongKind = (spinner && PACE_KEYS.has(k)) || (!spinner && SPIN_KEYS.has(k));
      const otherSpin = (bowlStyle === 'offSpin' && (k === 'legBreak' || k === 'wrongUn' || k === 'slider'))
        || (bowlStyle === 'legSpin' && (k === 'offBreak' || k === 'doosra' || k === 'armBall'));
      bowling[k] = a(k, bowlExtra + (wrongKind || otherSpin ? -9 : 0));
    }
    const mental = {} as MentalAttributes;
    // Tactical awareness is drawn at the end, from their id and age.
    for (const k of MENTAL_KEYS) mental[k] = k === 'tactical' ? 10 : a(k, k === 'aggression' || k === 'flair' || k === 'teamwork' || k === 'leadership' ? 10 - level : 0, 3);
    const physical: PhysicalAttributes = { runningSpeed: a('runningSpeed', 0, 3), strength: a('strength', 0, 2.5), stamina: a('stamina', 0, 2.5) };
    // Fielding: catching is generally good in professional cricket; keeping is
    // experience of the role, so only keepers have much of it.
    const isKeeper = archetype === 'keeper';
    const fielding: FieldingAttributes = {
      catching: a('catching', 1, 2.5), throwing: a('throwing', 0, 2.8), agility: a('agility', 0, 2.8),
      keeping: isKeeper ? Math.max(opts.minKeeping ?? KEEPER_LEAST, a('keeping', 0, 1.5)) : clamp(Math.round(3 + 0.25 * (a('agility', 0, 2.8) - 10) + n('keeping', 2)), 1, 11),
    };
    const heightM = Math.round((archetype === 'fast' ? 1.86 + rng.next() * 0.14 : 1.7 + rng.next() * 0.2) * 100) / 100;
    return { batHand, bowlArm, heightM, bowlStyle, batting, bowling, fielding, mental, physical };
  };

  // Find the level that lands on the target CA (CA only goes up with level).
  let lo = 0, hi = 26, body = build(opts.ca / 10), miss = Math.abs(currentAbility(body) - opts.ca);
  for (let i = 0; i < 14 && miss > 0; i++) {
    const mid = (lo + hi) / 2, b = build(mid), ca = currentAbility(b);
    if (Math.abs(ca - opts.ca) < miss) { miss = Math.abs(ca - opts.ca); body = b; }
    if (ca < opts.ca) lo = mid; else hi = mid;
  }
  const role = readRole(body);
  const name = opts.name ?? `${pick(rng, FIRST)} ${pick(rng, LAST)}`;
  const stance: Stance = archetype === 'hitter' && rng.next() < 0.5 ? 'forward' : archetype === 'opener' && rng.next() < 0.4 ? 'deep' : 'balanced';
  const id = `p${deriveSeed(seed, name) >>> 0}`;
  const age = opts.age ?? 20 + Math.floor(rng.next() * 15);
  body.mental.tactical = drawTactical({ id, age, mental: body.mental });
  return {
    id, name, age, stance, form: 6 + Math.floor(rng.next() * 9),
    ...body,
    ca: currentAbility(body),
    role,
  };
}

export interface Team {
  name: string;
  players: Player[];
  /** Captain (by id): the best leader. */
  captainId: string;
  /** Batting order (ids), if the manager set one. */
  order?: string[];
  /** Wicket-keeper (by id); the best gloveman in the side if not set. Keepers don't bowl. */
  keeperId?: string;
  /** Batting and bowling roles the manager gave players (by id). */
  batRoles?: Record<string, BatRole>;
  bowlRoles?: Record<string, BowlRole>;
  /** The 12th man and another reserve: they field for, or replace, an injured player. */
  reserves?: Player[];
}

/** The side's wicket-keeper: the one named, or the best gloveman. */
export function keeperOf(t: Team): Player | undefined {
  return t.players.find((p) => p.id === t.keeperId) ?? [...t.players].sort((a, b) => b.fielding.keeping - a.fielding.keeping)[0];
}

const TEAM_NAMES = ['Harbourside', 'Ridgeway', 'Fenmoor', 'Copperfield', 'Westmarsh', 'Ashgrove', 'Kingsholt', 'Larkhill'];

function makeTeam(name: string, archetypes: Archetype[], seed: number, caRange: [number, number]): Team {
  const rng = createRng(deriveSeed(seed, `team-${name}`));
  const used = new Set<string>();
  const players = archetypes.map((a, i) => {
    let p = generatePlayer(a, deriveSeed(seed, `${name}-${i}`), { ca: Math.round(caRange[0] + rng.next() * (caRange[1] - caRange[0])) });
    // Unique names within the match.
    for (let k = 1; used.has(p.name) && k < 20; k++) p = generatePlayer(a, deriveSeed(seed, `${name}-${i}-${k}`), { ca: p.ca });
    used.add(p.name);
    return p;
  });
  const captain = players.reduce((a, b) => (captaincy(b) > captaincy(a) ? b : a), players[0]);
  return { name, players, captainId: captain.id };
}

/**
 * The 5 v 5 test match: five batters against five bowlers (three quicks, a
 * finger spinner and a wrist spinner), everyone between CA 100 and 140.
 * The batters' side has a few part-time bowlers for when it's their turn to bowl.
 */
export function generateFiveAside(seed: number, caRange: [number, number] = [100, 140]): [Team, Team] {
  const rng = createRng(deriveSeed(seed, 'five-aside'));
  const names = [...TEAM_NAMES].sort(() => rng.next() - 0.5);
  // Each side: at least two specialist batters (an opener and one more) and two
  // specialist bowlers (a quick and a spinner), plus one more of either.
  const side = (spinner: Archetype): Archetype[] => [
    // Most sides pick a specialist keeper who bats; otherwise the best gloveman keeps.
    'opener', rng.next() < 0.65 ? 'keeper' : pick(rng, ['anchor', 'strokeMaker'] as Archetype[]),
    pick(rng, ['fast', 'fastMedium'] as Archetype[]), spinner,
    pick(rng, ['strokeMaker', 'hitter', 'anchor', 'fast', 'fastMedium', 'medium'] as Archetype[]),
  ];
  const firstSpin: Archetype = rng.next() < 0.5 ? 'offSpin' : 'legSpin';
  return [makeTeam(names[0], side(firstSpin), seed, caRange), makeTeam(names[1], side(firstSpin === 'offSpin' ? 'legSpin' : 'offSpin'), seed + 1, caRange)];
}
