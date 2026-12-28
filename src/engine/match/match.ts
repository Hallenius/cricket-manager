import { type BallTrack, addToTrack } from './track.ts';
import type { Rope } from './rope.ts';
import { clamp } from '../physics/math.ts';
import { bowlLift, liftAt } from '../players/positions.ts';
import { type CaptainMind, captainNous } from '../players/tactical.ts';
import { gambitFor, isSet } from './gambits.ts';
import { matchUp, planAgainst, readChance, viewBatter } from './tactics.ts';
import { type TeamTalk, talkLift } from './teamtalk.ts';
import { type CoachEye, type CoachNote, type GoalResult, type SentShout, type ShoutId, type StandGoal, coachWatch, settleStand } from './dressingroom.ts';
import { REVIEWS, type Umpire, type Umpiring } from './umpires.ts';
import type { Tempo, Stance, BattingPlan } from '../batting/shots.ts';
import type { TargetArea, WicketSide } from '../bowling/strategies.ts';
import { skillFor } from '../batting/skills.ts';
import { bowlerStyle, deliveryAttr, isSpin } from '../bowling/bowler.ts';
import { type PlayerCondition, heatDrainFactor, recover } from '../bowling/stamina.ts';
import { BOWLING_STRATEGIES, type FieldChoice, suggestStrategy } from '../bowling/strategies.ts';
import { type BallBrand, DEFAULT_WEAR, ballAfterOvers } from '../physics/ball.ts';
import { OVERS_PER_DAY, type PitchConditions, type PitchWear, type Pitch, createPitch, newWear } from '../physics/pitch.ts';
import { BATTER_STUMPS_X } from '../physics/constants.ts';
const X_HALF = BATTER_STUMPS_X / 2;
import { createRng, deriveSeed } from '../physics/rng.ts';
import type { Light, Weather } from '../physics/weather.ts';
import { type Team, keeperOf } from '../players/generate.ts';
import { type Player, asBatter, asBowler, asFielder, battingRating, bowlingRating } from '../players/player.ts';
import { BAT_ROLES, roleScore } from '../players/roles.ts';
import { type PreMatchPlans, withPrePlans } from './prematch.ts';
import { type HurtPlayer, type InjuryId, type InjuryRisk, INJURIES, NO_RISK, type SubstituteRule, injuryInOver, likeForLike, withoutPlayer } from './injury.ts';
import { type BallRecord, type BatterCard, type InningsState, NEW_BALL_OVERS, type OverResult, type SwingSeen, simulateOver, squareAbrasion } from './over.ts';

/**
 * A match between two sides: one innings each (the quick five-a-side) or two
 * each over a set number of days (first-class: follow-on, declarations, a
 * draw when time runs out). The captain picks the bowlers unless the manager
 * names the next one, and sessions, breaks, the new ball, pitch wear and the
 * weather all run through the match.
 */
export const SESSION_OVERS = 30;

/** A day-night match: when play starts and the sun sets, in hours local time (14.5 = 2.30 pm). */
export interface DayNight {
  start: number;
  sunset: number;
  /** How much the light troubles batters, against a Test (1). */
  glare?: number;
}
/** Hours from the start of play to each session: two hours' play, forty minutes for tea, two hours, twenty minutes for dinner. */
const NIGHT_SESSIONS = [0, 2 + 2 / 3, 5];
/** The time of day when an over begins (by over of the match). */
export function clockAt(dn: DayNight, matchOvers: number): number {
  const inDay = matchOvers % OVERS_PER_DAY;
  return dn.start + NIGHT_SESSIONS[Math.floor(inDay / SESSION_OVERS)] + (2 * (inDay % SESSION_OVERS)) / SESSION_OVERS;
}
/** Twilight runs from about 35 minutes before sunset to half an hour after. */
export function lightAt(dn: DayNight, matchOvers: number): Light {
  const t = clockAt(dn, matchOvers) - dn.sunset;
  return t < -0.6 ? 'day' : t < 0.5 ? 'twilight' : 'night';
}
/** The light now, or undefined in a day match. */
export const lightNow = (s: Pick<MatchState, 'dayNight' | 'matchOvers'>): Light | undefined => s.dayNight && lightAt(s.dayNight, s.matchOvers);
/** Overs until twilight today (0 once it has come), or undefined in a day match. */
export function oversToTwilight(s: Pick<MatchState, 'dayNight' | 'matchOvers'>): number | undefined {
  if (!s.dayNight) return undefined;
  const left = OVERS_PER_DAY - (s.matchOvers % OVERS_PER_DAY);
  for (let k = 0; k < left; k++) if (lightAt(s.dayNight, s.matchOvers + k) !== 'day') return k;
  return 0;
}
/** What the break at the end of each session is called. */
export const breakNames = (s: Pick<MatchState, 'dayNight'>): [string, string, string] => (s.dayNight ? ['tea', 'dinner', 'stumps'] : ['lunch', 'tea', 'stumps']);

export interface MatchFormat {
  name: string;
  inningsPerSide: 1 | 2;
  /** Days of play (90 overs each); unset = play to a finish. */
  days?: number;
  /** Lead needed to enforce the follow-on. */
  followOn?: number;
}
export const FIVE_ASIDE: MatchFormat = { name: 'Five-a-side', inningsPerSide: 1 };
export const FOUR_DAY: MatchFormat = { name: 'Four-day', inningsPerSide: 2, days: 4, followOn: 150 };
export const FIVE_DAY: MatchFormat = { name: 'Five-day', inningsPerSide: 2, days: 5, followOn: 200 };

export interface BowlingFigures {
  balls: number;
  maidens: number;
  runs: number;
  wickets: number;
}

export interface InningsSummary {
  battingTeam: number;
  runs: number;
  wickets: number;
  overs: number;
  balls: number;
  card: Record<string, BatterCard>;
  /** Batting order (names). */
  order: string[];
  figures: Record<string, BowlingFigures>;
  /** Bowlers in the order they came on. */
  bowlingOrder: string[];
  fallOfWickets: string[];
  /** Byes and leg byes: in the total but not charged to a bowler. */
  byes?: number;
  legByes?: number;
  declared?: boolean;
  /** Score after 100 overs (or at the close if sooner): for first-innings bonus points. */
  at100?: { runs: number; wickets: number };
  followingOn?: boolean;
}

/** The manager's instructions for the side batting. */
/** Key for a pair of players, the same whichever way round. */
export const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
export interface Together { balls?: number; runs?: number; overs?: number }
/** Above this, a pair work so well together that both get a small lift in the mind. */
export const RAPPORT_BOOST_AT = 0.8;
/** Mental lift for a pair at a given rapport: +1 at 80%, up to +2 at 100%. */
export function rapportBoost(r: number | undefined): number {
  return r !== undefined && r >= RAPPORT_BOOST_AT ? 1 + (r - RAPPORT_BOOST_AT) * 5 : 0;
}
export function boostMental<T extends { composure?: number; concentration?: number; determination?: number }>(m: T, by: number): T {
  if (!by) return m;
  const up = (v: number | undefined) => Math.min(20, (v ?? 10) + by);
  return { ...m, composure: up(m.composure), concentration: up(m.concentration), determination: up(m.determination) };
}

/**
 * An AI captain goes for the kill against the tail: quicks bowl "Bowling to
 * the tail", spinners attack the stumps, at batters from No. 8 down.
 */
function aiTailPlans(s: MatchState, bowlerP: Player): Record<string, string> {
  if (1 - battingIndex(s) === s.managed) return {};
  const order = s.summaries[s.inningsNo]?.order ?? [];
  const plan = isSpin(bowlerP.bowlStyle) ? 'Spin: flight it, attack the stumps' : 'Bowling to the tail';
  const out: Record<string, string> = {};
  for (const b of s.innings.atCrease) if (order.indexOf(b.name) >= 7) out[`${bowlerP.name}|${b.name}`] = plan;
  return out;
}

/** A side's captain, as their calls are judged. */
const captainOf = (t: Team): Player => t.players.find((p) => p.id === t.captainId) ?? t.players[0];
const mindOf = (p: Player): CaptainMind => ({ leadership: p.mental.leadership, decisions: p.mental.decisions, tactical: p.mental.tactical ?? 10 });
/** Does this captain see it? Rolled afresh for each question and each stretch of the match. */
const captainSees = (s: MatchState, cap: Player, question: string): boolean => createRng(deriveSeed(s.seed, `captain-${question}`)).next() < readChance(cap.mental.tactical ?? 10);

/** Overs a captain sticks with a plan for a batter before thinking again. */
const PLAN_OVERS = 5;
/**
 * The captain's own plan for each batter in, when the manager has left this
 * bowler to him: a tactically aware captain finds one that suits (dry him up,
 * tempt him, crowd him); otherwise the bowler sticks to his usual plan.
 */
export function captainCalls(s: MatchState, bowlerP: Player, ownField: (batter: string) => boolean = () => true): { batter: string; plan: string; why: string; gambit?: boolean }[] {
  const cap = captainOf(bowlingSide(s));
  const bowler = asBowler(bowlerP);
  const order = s.summaries[s.inningsNo]?.order ?? [];
  const { ballAge } = phase(s);
  return s.innings.atCrease.flatMap((b) => {
    const question = `plan-${s.inningsNo}-${b.name}-${bowlerP.id}-${Math.floor(s.matchOvers / PLAN_OVERS)}`;
    const c = s.innings.card?.[b.name];
    // A Tactician gets creative against a set batter, as long as the field is his to set.
    if (cap.dev?.traits.includes('tactician') && isSet(c?.balls ?? 0, c?.runs ?? 0) && order.indexOf(b.name) < 7 && ownField(b.name)) {
      const idea = gambitFor(bowler, viewBatter(b, c?.balls ?? 0, s.innings.aerial?.[b.name] ?? 0), cap.mental.tactical ?? 10, deriveSeed(s.seed, question));
      if (idea) return [{ batter: b.name, ...idea, gambit: true }];
    }
    if (!captainSees(s, cap, question)) return [];
    const call = planAgainst(bowler, viewBatter(b, c?.balls ?? 0, s.innings.aerial?.[b.name] ?? 0), { runs: c?.runs ?? 0, tail: order.indexOf(b.name) >= 7 && b.skill < 10, ballAge });
    return call && BOWLING_STRATEGIES[call.plan]?.styles.includes(bowlerP.bowlStyle) ? [{ batter: b.name, ...call }] : [];
  });
}
/** Balls faced before a captain thinks of a new angle, and overs before he thinks again. */
const ANGLE_AFTER = 36, ANGLE_OVERS = 12;
/**
 * A batter is set: a captain who sees it sometimes sends the bowler round the wicket
 * to change the angle. Only the manager's opponents do it, and the assistant coach points it out.
 */
export function newAngle(s: MatchState, bowlerP: Player): string[] {
  if (s.managed !== battingIndex(s)) return [];
  const cap = captainOf(bowlingSide(s));
  return s.innings.atCrease.map((b) => b.name).filter((n) => {
    const q = `angle-${s.inningsNo}-${bowlerP.id}-${n}-${Math.floor(s.matchOvers / ANGLE_OVERS)}`;
    return (s.innings.card?.[n]?.balls ?? 0) >= ANGLE_AFTER && captainSees(s, cap, q) && createRng(deriveSeed(s.seed, `try-${q}`)).next() < 0.3;
  });
}
/** Has the manager left the field to the captain, for this bowler to each batter? */
export const fieldIsCaptains = (o: { field?: FieldChoice; fieldByPair?: Record<string, FieldChoice> } | undefined, bowlerId: string) => (batter: string): boolean => {
  const f = o?.fieldByPair?.[`${bowlerId}|${batter}`] ?? o?.fieldByPair?.[`*|${batter}`] ?? o?.field;
  return !f || f.mode === 'captain';
};
const captainPlans = (s: MatchState, bowlerP: Player, o: NextOverOptions): Record<string, string> =>
  o.bowling?.strategyById?.[bowlerP.id] || o.bowling?.areaById?.[bowlerP.id] ? {} : Object.fromEntries(captainCalls(s, bowlerP, fieldIsCaptains(o.bowling, bowlerP.id)).map((c) => [`${bowlerP.name}|${c.batter}`, c.plan]));

/** Send this batter in at the next wicket (they move to the front of those still to come). */
export function setNextIn(s: MatchState, name: string): MatchState {
  const i = s.innings.toCome.findIndex((b) => b.name === name);
  if (i <= 0) return s;
  const toCome = [...s.innings.toCome];
  const [b] = toCome.splice(i, 1);
  return reorderToCome(s, [b.name, ...toCome.map((x) => x.name)]);
}
/** Put the batters still to come in a new order (names; any left out keep their place at the end). */
export function reorderToCome(s: MatchState, names: string[]): MatchState {
  const left = [...s.innings.toCome];
  const toCome = [...names.map((n) => left.find((b) => b.name === n)).filter((b): b is NonNullable<typeof b> => !!b)];
  for (const b of left) if (!toCome.includes(b)) toCome.push(b);
  const summaries = s.summaries.map((x, i) => {
    if (i !== s.inningsNo) return x;
    const batted = x.order.filter((n) => !left.some((b) => b.name === n));
    return { ...x, order: [...batted, ...toCome.map((b) => b.name)] };
  });
  return { ...s, innings: { ...s.innings, toCome }, summaries };
}

/**
 * An AI captain's nightwatchman: with a few overs left in the day and a
 * top-order batter due in, a lower-order player with a solid defence goes in instead.
 */
export function nightwatchCandidate(s: MatchState): string | undefined {
  const order = s.summaries[s.inningsNo]?.order ?? [];
  const next = s.innings.toCome[0];
  if (!next || order.indexOf(next.name) >= 7 || s.innings.toCome.length < 3) return undefined;
  const side = battingSide(s);
  const score = (name: string) => {
    const p = side.players.find((q) => q.name === name);
    if (!p) return -1;
    return p.batting.technique + p.mental.concentration + (p.batting.shots?.frontFoot.defence ?? 8) + (p.batting.shots?.backFoot.defence ?? 8);
  };
  const tail = s.innings.toCome.filter((b) => order.indexOf(b.name) >= 7);
  const best = tail.sort((a, b) => score(b.name) - score(a.name))[0];
  return best?.name;
}
/** Overs left before stumps today (Infinity in a one-day game). */
export const oversToStumps = (s: MatchState) => (s.format.days ? OVERS_PER_DAY - (s.matchOvers % OVERS_PER_DAY) : Infinity);

export interface BattingOrders {
  /** Send this batter in at the next wicket if it falls late in the day. */
  nightwatch?: string;
  tempo?: Tempo;
  tempoByBowler?: Record<string, Tempo>;
  /** One batter against one bowler, key "batter|bowler" (names). */
  tempoByPair?: Record<string, Tempo>;
  /** A batter's approach locked against every bowler (by name). */
  tempoByBatter?: Record<string, Tempo>;
  /** Farm the strike when a set batter is in with the tail. */
  farmStrike?: boolean;
  stance?: Stance | 'own';
  /** A scoring plan: attack the short ball, or score through the leg or off side. */
  plan?: BattingPlan;
  /** The message from the dressing room each batter has taken in (by name). */
  shouts?: Record<string, ShoutId>;
}

/** The manager's instructions for the side bowling. */
export interface BowlingOrders {
  /** Bowl this player next (by id) instead of the captain's choice. */
  nextBowlerId?: string;
  /** Hold off taking the new ball when it's due (the captain takes it straight away otherwise). */
  delayNewBall?: boolean;
  /** A strategy for a bowler (by id); otherwise one suits the conditions. */
  strategyById?: Record<string, string>;
  /** A plan for one bowler against one batter on strike, key "bowlerId|batterName". */
  strategyByPair?: Record<string, string>;
  /** A field for one bowler against one batter on strike, key "bowlerId|batterName". */
  fieldByPair?: Record<string, FieldChoice>;
  /** A target area for one bowler against one batter, key "bowlerId|batterName" (with the Standard Test plan). */
  areaByPair?: Record<string, TargetArea>;
  /** Over or around the wicket for a bowler (by id); otherwise the plan decides. */
  sideById?: Record<string, WicketSide>;
  /** Over or around the wicket for one bowler against one batter, key "bowlerId|batterName". */
  sideByPair?: Record<string, WicketSide>;
  /** Optional rough target area per bowler (by id), used with the Standard Test plan. */
  areaById?: Record<string, TargetArea>;
  field?: FieldChoice;
}

/** Plans for this bowler against particular batters, keyed by names for the over. */
export function pairPlans<T>(byPair: Record<string, T> | undefined, id: string, name: string): Record<string, T> | undefined {
  if (!byPair) return undefined;
  const out: Record<string, T> = {};
  // "*|batter" is one plan for that batter whichever bowler is on; it wins over a bowler's own.
  for (const [k, v] of Object.entries(byPair)) { const [bid, batter] = k.split('|'); if (bid === id && v) out[`${name}|${batter}`] = v; }
  for (const [k, v] of Object.entries(byPair)) { const [bid, batter] = k.split('|'); if (bid === '*' && v) out[`${name}|${batter}`] = v; }
  return Object.keys(out).length ? out : undefined;
}

export interface MatchState {
  /** People in on an average day, for the replay's stands (Shield matches). */
  crowd?: number;
  /** The ground's boundary (a round 65 m one if missing). */
  rope?: Rope;
  teams: [Team, Team];
  /** A final (or another big match). */
  bigMatch?: boolean;
  format: MatchFormat;
  /** Index of the side batting first. */
  battingFirst: 0 | 1;
  /** Innings of the match so far, from 0. */
  inningsNo: number;
  /** Which side bats in each innings (filled in as the match goes). */
  inningsTeams: number[];
  /** The side managed by the player (AI captains run the other; -1 = neither). */
  managed: number;
  /** The manager's pre-match plans for the opposition batters (used when the managed side bowls). */
  prePlans?: PreMatchPlans;
  /** A follow-on decision the manager must make before play goes on. */
  awaiting?: 'followOn';
  /** Weather for each session of the match (from the ground's climate). Unset = fixed. */
  weatherPlan?: Weather[];
  /** Wicket balls in full, for replays (only when keepReplays). */
  replays?: { innings: number; ball: BallRecord }[];
  keepReplays?: boolean;
  /** Every ball in a few numbers, for the replay graphics (only when keepReplays). */
  track?: BallTrack;
  venue?: string;
  innings: InningsState;
  summaries: InningsSummary[];
  /** Energy of every player, by id. */
  condition: Record<string, PlayerCondition>;
  lastBowlerId?: string;
  /** Who bowled the over before last: the bowler from the end the next over is bowled from. */
  endBowlerId?: string;
  /** How well pairs of batters know each other's game (0..1), key from pairKey (names). */
  rapport?: Record<string, number>;
  /** How well pairs of bowlers work in tandem (0..1), key from pairKey (names). */
  bowlRapport?: Record<string, number>;
  /** Time together this match: balls and runs batting as a pair, overs bowling in tandem. */
  together?: Record<string, Together>;
  /** Current spell for each bowler: overs in it and the match over of their last over. */
  spells?: Record<string, { overs: number; last: number }>;
  /** Tiredness from time in the field (0..1), by player id: caps their energy until a break. */
  fieldFatigue?: Record<string, number>;
  pitch: PitchConditions;
  weather: Weather;
  brand: BallBrand;
  /** A day-night match, with a pink ball. */
  dayNight?: DayNight;
  seed: number;
  /** Over number within the match (for seeds and sessions). */
  matchOvers: number;
  /** Set when the match is over. */
  result?: string;
  /** Winning side's index, -1 for a draw or tie (set with result). */
  winner?: number;
  /** Every ball so far, newest last (commentary and a little data, not the physics). */
  log: BallLog[];
  /** The manager's standing with the players (0..1): how readily they take in a message. */
  respect?: number;
  /** The last message sent out to the batters, and the overs of the match any were sent in. */
  shout?: SentShout;
  shoutsAt?: number[];
  /** The last team talk at stumps, and what all of the match's talks have added up to for each player (by id). */
  talk?: TeamTalk;
  talked?: Record<string, number>;
  /** The goal set for the stand (or the session), and how earlier ones went. */
  goal?: StandGoal;
  goals?: GoalResult[];
  /** Score and balls when the current stand began. */
  stand?: { innings: number; runs: number; balls: number };
  /** What the assistant coach has said about the bowling side, and what he's keeping an eye on (only while the manager's side bats). */
  coachNotes?: CoachNote[];
  coachEye?: CoachEye;
  /** The last over in full (for watching it). */
  lastOver?: OverResult;
  /** Fifties, hundreds, five-fors, ten in a match and hat-tricks, in the order they came. */
  milestones?: Milestone[];
  /** Each bowler's run of wicket-taking legal deliveries (for hat-tricks; it carries across overs and innings). */
  wicketStreak?: Record<string, number>;
  /** Feats toward a nickname this match, key "team|name" (see PlayerFeats). */
  feats?: Record<string, PlayerFeats>;
  /** Shots played and balls bowled so far, by the attribute they draw on (see matchSkills). */
  used?: SkillUse;
  /** The low point of a run chase: most runs needed per wicket left, and each batter's score then. */
  chaseLow?: ChaseLow;
  /** The two umpires. Unset = no mistakes (older saves). */
  umpires?: [Umpire, Umpire];
  /** The Decision Review System is in use (Tests). */
  drs?: boolean;
  /** Every umpiring mistake and review so far. */
  decisions?: UmpireLog[];
  /** Players can get hurt, and who may be replaced. Unset = nobody does (the quick match). `teams` holds only those fit to play. */
  injuries?: SubstituteRule;
  /** What each player carries into the match, by id. */
  risk?: Record<string, InjuryRisk>;
  /** Players injured so far, in order. */
  hurt?: HurtPlayer[];
}

/** A mistake or a review, for the match report. `team` is the side batting. */
export interface UmpireLog extends Umpiring { innings: number; label: string; team: number; batter: string; bowler: string }

export interface BallLog {
  innings: number;
  label: string;
  text: string;
  runs: number;
  extras: number;
  wicket: boolean;
  boundary: number;
  /** A player going off injured. */
  injury?: boolean;
  /** A decision that went to a review. */
  review?: boolean;
  /** End-of-over line, on the last ball of an over. */
  endOfOver?: string;
}

const battingIndex = (s: Pick<MatchState, 'inningsTeams' | 'inningsNo'>) => s.inningsTeams[s.inningsNo];
const battingSide = (s: MatchState) => s.teams[battingIndex(s)];
const bowlingSide = (s: MatchState) => s.teams[1 - battingIndex(s)];
export { battingSide, bowlingSide, battingIndex };

/** Batting order: the manager's order if set, otherwise the best batters first. */
export const battingOrder = (t: Team): Player[] => {
  if (t.order?.length) {
    const byId = new Map(t.players.map((p) => [p.id, p]));
    const set = t.order.map((id) => byId.get(id)).filter((p): p is Player => !!p);
    const rest = t.players.filter((p) => !t.order!.includes(p.id)).sort((a, b) => battingRating(b) - battingRating(a));
    return [...set, ...rest];
  }
  return [...t.players].sort((a, b) => battingRating(b) - battingRating(a));
};

/** Total for a side across its innings so far. */
export const teamTotal = (s: MatchState, team: number) => s.summaries.filter((x) => x.battingTeam === team).reduce((a, x) => a + x.runs, 0);
/** Overs left in the match (Infinity when timeless). */
export const oversLeft = (s: MatchState) => (s.format.days ? s.format.days * OVERS_PER_DAY - s.matchOvers : Infinity);
/** Lead of the side batting now over the other (negative = behind). */
export const battingLead = (s: MatchState) => teamTotal(s, battingIndex(s)) - teamTotal(s, 1 - battingIndex(s));
/** Runs needed to win in the last innings (null before it). */
export function target(s: MatchState): number | null {
  const last = s.format.inningsPerSide * 2 - 1;
  if (s.inningsNo !== last) return null;
  return teamTotal(s, 1 - battingIndex(s)) - (teamTotal(s, battingIndex(s)) - s.summaries[s.inningsNo].runs) + 1;
}

function startInnings(s: Omit<MatchState, 'innings'>, wear: PitchWear, _overs: number): InningsState {
  const team = battingSide(s as MatchState);
  // An injured player who can still hold a bat goes in last; the rest are absent hurt.
  const limping = (s.hurt ?? []).filter((h) => s.teams[h.team] === team && !h.replacedBy && INJURIES[h.injury].bats).map((h) => ({ ...asBatter(h.player), runningSpeed: Math.max(1, h.player.physical.runningSpeed - 5) }));
  const order = [...battingOrder(team).map((p) => asBatter(p, p.id === team.captainId)), ...limping];
  return {
    bowler: asBowler(bowlingSide(s as MatchState).players[0]), bowlerCondition: { energy: 1 }, strategy: 'Standard Test plan',
    atCrease: [order[0], order[1]], toCome: order.slice(2), intent: 'balanced', runs: 0, wickets: 0, overs: 0, brand: s.brand, ...(s.dayNight ? { pink: true } : {}),
    wear: { ...wear, overs: (s as MatchState).matchOvers }, card: {}, battingCaptainLeadership: team.players.find((p) => p.id === team.captainId)?.mental.leadership,
    umpires: s.umpires, reviews: s.drs ? { batting: REVIEWS, fielding: REVIEWS } : undefined,
  };
}

export interface NewMatchOptions {
  brand?: BallBrand;
  dayNight?: DayNight;
  /** People in on an average day. */
  crowd?: number;
  /** The ground's boundary (a round 65 m one if left out). */
  rope?: Rope;
  battingFirst?: 0 | 1;
  format?: MatchFormat;
  managed?: number;
  weatherPlan?: Weather[];
  keepReplays?: boolean;
  venue?: string;
  bigMatch?: boolean;
  injuries?: SubstituteRule;
  risk?: Record<string, InjuryRisk>;
  umpires?: [Umpire, Umpire];
  drs?: boolean;
}

export function newMatch(teams: [Team, Team], pitch: PitchConditions, weather: Weather, seed: number, brandOrOpts: BallBrand | NewMatchOptions = 'Dukes', battingFirst: 0 | 1 = 0): MatchState {
  const o: NewMatchOptions = typeof brandOrOpts === 'string' ? { brand: brandOrOpts, battingFirst } : brandOrOpts;
  const condition: Record<string, PlayerCondition> = {};
  for (const t of teams) for (const p of t.players) condition[p.id] = { energy: 1 };
  const bf = o.battingFirst ?? 0;
  const base = {
    teams, battingFirst: bf, inningsNo: 0, inningsTeams: [bf, 1 - bf], format: o.format ?? FIVE_ASIDE, managed: o.managed ?? -1,
    summaries: [], condition, pitch, weather: o.weatherPlan?.[0] ?? weather, weatherPlan: o.weatherPlan, brand: o.brand ?? ('Dukes' as BallBrand), seed, matchOvers: 0, log: [],
    keepReplays: o.keepReplays, replays: o.keepReplays ? [] : undefined, venue: o.venue, bigMatch: o.bigMatch,
    ...(o.dayNight ? { dayNight: o.dayNight } : {}), ...(o.rope ? { rope: o.rope } : {}), ...(o.crowd !== undefined ? { crowd: o.crowd } : {}),
    ...(o.umpires ? { umpires: o.umpires, drs: !!o.drs } : {}),
    ...(o.injuries ? { injuries: o.injuries, risk: o.risk } : {}),
  };
  const innings = startInnings(base, newWear(), 0);
  return { ...base, innings, summaries: [emptySummary(teams, bf, innings)] };
}

function emptySummary(teams: [Team, Team], team: number, innings: InningsState): InningsSummary {
  return {
    battingTeam: team, runs: 0, wickets: 0, overs: 0, balls: 0, card: {},
    order: [...innings.atCrease, ...innings.toCome].map((b) => b.name), figures: {}, bowlingOrder: [], fallOfWickets: [],
  };
}

export type MilestoneKind = 'fifty' | 'hundred' | 'fiveFor' | 'tenFor' | 'hatTrick';
/** A personal milestone: `value` is the score (50, 100, 150...) or the wickets (5, 10, 3). */
export interface Milestone { kind: MilestoneKind; name: string; team: number; innings: number; label: string; value: number }
/** Feats in one match that can earn a nickname (see nicknames.ts). */
export interface PlayerFeats {
  /** Wickets with a ball the bowler bowled off the plan. */
  offPlanWkts?: number;
  /** Wickets with a bouncer. */
  bouncerWkts?: number;
  /** Wickets with a ball spinning the other way to their stock ball (googly, doosra). */
  wrongUnWkts?: number;
  /** Catches taken (keeper included). */
  catches?: number;
  /** Run-outs they had a hand in (the fielder who got to the ball). */
  runOuts?: number;
  /** Saw the side home in an unlikely chase (see finisherNames). */
  finish?: boolean;
}
/** How much of each skill a player used, by attribute key ("ff.drive", "bowl.seam"), key "team|name". */
export type SkillUse = Record<string, Record<string, number>>;
/** The skills a player used most in a match that are kept, and how many uses are about two-thirds of the full effect. */
const SKILLS_KEPT = 6, SKILL_USES = 30;
/** What each player's cricket was made of: their most-used shots and deliveries, 0-1 for how much. */
export function matchSkills(m: Pick<MatchState, 'used'>): SkillUse | undefined {
  if (!m.used) return undefined;
  return Object.fromEntries(Object.entries(m.used).map(([who, by]) => [who, Object.fromEntries(Object.entries(by)
    .sort((a, b) => b[1] - a[1]).slice(0, SKILLS_KEPT).map(([key, n]) => [key, Math.round(100 * (1 - Math.exp(-n / SKILL_USES))) / 100]))]));
}
export interface ChaseLow { innings: number; ratio: number; needed: number; scores: Record<string, number> }

/** A chase is unlikely once it needs this many runs per wicket left (and at least FINISH_MIN_NEEDED). */
export const FINISH_RATIO = 20;
export const FINISH_MIN_NEEDED = 40;

/**
 * The finishers of a won chase that once looked lost (at its low point it needed
 * FINISH_RATIO runs per wicket left): the batters not out at the end who made at
 * least 30 (or a third of what was needed, if less) after that point.
 */
export function finisherNames(m: Pick<MatchState, 'chaseLow' | 'summaries' | 'winner'>): string[] {
  const low = m.chaseLow;
  if (!low || low.ratio < FINISH_RATIO || low.needed < FINISH_MIN_NEEDED) return [];
  const sum = m.summaries[low.innings];
  if (!sum || m.winner !== sum.battingTeam) return [];
  return Object.entries(sum.card ?? {})
    .filter(([n, c]) => !c.out && c.balls > 0 && c.runs - (low.scores[n] ?? 0) >= Math.min(30, low.needed / 3))
    .map(([n]) => n);
}

/** Every feat of the match, key "team|name", with the finishers added. */
export function matchFeats(m: Pick<MatchState, 'chaseLow' | 'summaries' | 'winner' | 'feats'>): Record<string, PlayerFeats> | undefined {
  const out: Record<string, PlayerFeats> = Object.fromEntries(Object.entries(m.feats ?? {}).map(([k, v]) => [k, { ...v }]));
  const low = m.chaseLow;
  if (low) for (const n of finisherNames(m)) { const k = `${m.summaries[low.innings].battingTeam}|${n}`; out[k] = { ...out[k], finish: true }; }
  return Object.keys(out).length ? out : undefined;
}

export const MILESTONE_LABELS: Record<MilestoneKind, string> = { fifty: 'Fifty', hundred: 'Hundred', fiveFor: 'Five-wicket haul', tenFor: 'Ten in the match', hatTrick: 'Hat-trick' };

/** Ball age in overs, and whether the pitch is turning: what the captain looks at. */
function phase(s: MatchState) {
  const ballAge = s.innings.overs - (s.innings.newBallAt ?? 0);
  const day = s.pitch.day + s.matchOvers / OVERS_PER_DAY;
  return { ballAge, day };
}

/**
 * How the captain reads the pitch: `pace` above 0 for a hard, quick, bouncy or
 * grassy surface (WACA, Gabba), below 0 for a slow, dry one; `turn` for a dusty,
 * wearing pitch, growing from day 3.
 */
export function pitchRead(s: MatchState): { pace: number; turn: number } {
  const p = s.pitch;
  const { day } = phase(s);
  const pace = clamp(1.6 * (p.hardness - 0.6) + 0.8 * (p.grassCover - 0.35) + 0.4 * (p.moisture - 0.3) - 1.2 * (p.dustiness - 0.15), -0.6, 0.8);
  const turn = clamp(1.4 * (p.dustiness - 0.15) + (day >= 3 ? 0.25 * p.cracking + 0.12 * (day - 2.5) : 0), -0.3, 1);
  return { pace, turn };
}

/** What the pitch is doing now: for the match centre's pitch report. */
export interface PitchReport {
  /** Match day, fractional (2.5 = halfway through day 2). */
  day: number;
  /** Surface properties (0..1) at the start of the match and now. */
  start: { grass: number; moisture: number; hardness: number; dust: number; cracks: number; unevenness: number };
  now: { grass: number; moisture: number; hardness: number; dust: number; cracks: number; unevenness: number };
  /** How much it bounces, 0 (low and slow) to 1 (steep), from the surface's restitution (0.40-0.65). */
  bounce: number;
  /** Rough at each end (0..1): [the end bowled to this over, the other end]. Outside a right-hander's and a left-hander's off stump, and general scuffing on a length. */
  ends: [{ rhOff: number; lhOff: number; scuff: number }, { rhOff: number; lhOff: number; scuff: number }];
  /** For a top-down drawing, in the frame of the end bowled to this over (its stumps at x = 22.56 m, +y outside a right-hander's off stump): the cracks, and the rough in front of each end's stumps. */
  map: { cracks: { x0: number; y0: number; x1: number; y1: number; width: number }[]; rough: [{ cx: number; cy: number; rx: number; ry: number; intensity: number }[], { cx: number; cy: number; rx: number; ry: number; intensity: number }[]] };
  helps: string;
  summary: string;
}

export function pitchReport(s: MatchState): PitchReport {
  const wear = s.innings?.wear ?? newWear();
  const overs = s.matchOvers;
  const nextEnd = ((s.innings?.overs ?? 0) % 2) as 0 | 1;
  const at = (end: 0 | 1) => createPitch(s.pitch, { end: wear.ends[end], overs });
  const p0 = createPitch(s.pitch);
  const pn = at(nextEnd);
  const pick = (a: Pitch['aged']) => ({ grass: a.grass, moisture: a.moisture, hardness: a.hardness, dust: a.dust, cracks: a.cracks, unevenness: a.unevenness });
  const nearMarks = (end: 0 | 1) => at(end).footmarks.filter((f) => f.cx > X_HALF).map((f) => ({ cx: f.cx, cy: f.cy, rx: f.rx, ry: f.ry, intensity: f.intensity }));
  const endOf = (end: 0 | 1) => {
    const p = at(end);
    const near = p.footmarks.filter((f) => f.cx > X_HALF);
    const side = (sg: number) => Math.max(0, ...near.filter((f) => Math.sign(f.cy) === sg).map((f) => f.intensity));
    return { rhOff: clamp(side(1), 0, 1), lhOff: clamp(side(-1), 0, 1), scuff: clamp(wear.ends[end].length / 1500, 0, 1) };
  };
  const now = pick(pn.aged), start = pick(p0.aged);
  const read = pitchRead(s);
  const day = s.pitch.day + overs / OVERS_PER_DAY;
  const helps = read.turn > 0.35 && read.turn > read.pace ? 'spin, and plenty of it' : read.turn > 0.15 && read.pace < 0.2 ? 'spin more than pace' : read.pace > 0.35 ? 'the quicks: pace, bounce and carry' : read.pace > 0.1 ? 'seam a little' : 'batting: a good surface';
  const bits: string[] = [];
  bits.push(now.grass > 0.6 ? 'green' : now.grass > 0.35 ? 'a tinge of grass' : 'little grass left');
  bits.push(now.moisture > 0.45 ? 'damp' : now.moisture > 0.2 ? 'drying' : 'dry');
  if (now.cracks > 0.5) bits.push('cracks opening up'); else if (now.cracks > 0.3) bits.push('a few cracks');
  const ends = [endOf(nextEnd), endOf((1 - nextEnd) as 0 | 1)] as PitchReport['ends'];
  const roughest = Math.max(...ends.flatMap((e) => [e.rhOff, e.lhOff]));
  if (roughest > 0.5) bits.push('rough building in the footmarks');
  return { day, start, now, bounce: clamp((pn.aged.baseCor - 0.4) / 0.25, 0, 1), ends,
    map: { cracks: pn.cracks.map((c) => ({ x0: c.x0, y0: c.y0, x1: c.x1, y1: c.y1, width: c.width })), rough: [nearMarks(nextEnd), nearMarks((1 - nextEnd) as 0 | 1)] },
    helps, summary: `${bits.join(', ')}. Helps ${helps}.` };
}

/**
 * The captain's pick for the next over: the best bowler for the conditions
 * who is fresh enough, never the one who bowled the last over. Quicks with
 * the new ball, spin as the ball softens and the pitch wears; tired bowlers
 * are rested. A captain with Tactical awareness reads it better, and looks
 * for match-ups with the two batters in: spin turning away from the bat, a
 * quick at a batter who hates the short ball.
 */
export function captainsBowler(s: MatchState): Player {
  const side = bowlingSide(s);
  const { ballAge, day } = phase(s);
  const cap = side.players.find((p) => p.id === side.captainId);
  const sum = s.summaries[s.inningsNo];
  const nous = cap ? captainNous(mindOf(cap)) : 0.5;
  const batters = (s.innings.atCrease ?? []).map((b) => ({ ...viewBatter(b, s.innings.card?.[b.name]?.balls ?? 0, s.innings.aerial?.[b.name] ?? 0), hand: b.hand }));
  const read = pitchRead(s);
  const light = lightNow(s);
  // A pace-friendly pitch: the captain leans on his quicks and only brings spin on for a breather.
  const paceTilt = read.pace * (0.6 + 0.4 * nous);
  const newBallNamed = Object.values(side.bowlRoles ?? {}).includes('newBall');
  let best: Player = side.players[0];
  let bestScore = -Infinity;
  for (const p of side.players) {
    if (p.id === s.lastBowlerId || p.id === keeperOf(side)?.id) continue;
    const spin = isSpin(p.bowlStyle);
    const energy = s.condition[p.id]?.energy ?? 1;
    const role = side.bowlRoles?.[p.id];
    let score = bowlingRating(p);
    if (ballAge < 12) score *= spin ? 0.65 : 1.2;
    // The old, soft ball suits spin, but not when the pitch still has pace and bounce in it.
    else if (ballAge > 35) score *= spin ? 1 + (0.1 + 0.05 * Math.max(0, day - 2)) * (1 - Math.max(0, read.pace)) : 0.95 + 0.05 * Math.max(0, read.pace);
    if (spin && day >= 3) score *= 1 + 0.1 * (1 - Math.max(0, read.pace));
    score *= spin ? 1 - 0.4 * paceTilt + 0.3 * read.turn : 1 + 0.35 * paceTilt;
    // Australian first-class captains lean on their quicks: spin mostly holds an end until the pitch wears.
    if (spin) score *= 0.8;
    // Under lights the pink ball is for the quicks: it swings, and skids on for the spinners.
    if (light === 'twilight' || light === 'night') score *= spin ? 0.85 : 1.08;
    // Match-ups: worth up to about an eighth either way to a sharp captain, nothing to one who doesn't see them.
    if (batters.length) { const bw = asBowler(p); score *= 1 + 0.13 * nous * batters.reduce((a, b) => a + matchUp(bw, b), 0) / batters.length; }
    // Rest the tired: below about 60% energy they come off.
    score *= energy < 0.45 ? 0.25 : energy < 0.6 ? 0.6 : 1;
    // Ride the hot hand; give a struggling bowler a breather.
    score *= 0.85 + 0.3 * (s.condition[p.id]?.confidence ?? 0.5);
    // Spells: quicks bowl 5-8 overs at a time (Stamina), spinners longer; a fresh spell needs a rest first.
    // A new ball: the strike quicks come straight back if they've anything left, unless it's a raging turner.
    const freshBall = (s.innings.newBallAt ?? 0) > 0 && ballAge < 6;
    const spinHeaven = s.pitch.dustiness > 0.55 && day >= 3;
    const strike = freshBall && !spin && !spinHeaven && energy >= 0.6;
    if (strike) score *= 1.5;
    const sp = s.spells?.[p.id];
    if (sp) {
      const cap = (spin ? 14 + p.physical.stamina * 0.3 : 4 + p.physical.stamina * 0.2) + (role === 'stock' ? 3 : 0);
      const onNow = sp.last >= s.matchOvers - 2;
      if (onNow && sp.overs >= cap) score *= 0.3;
      // Keep a bowler on through his spell rather than chopping and changing.
      else if (onNow && energy >= 0.55) score *= 1.4;
      if (!onNow && !strike && s.matchOvers - sp.last < (spin ? 6 : 10)) score *= 0.6;
    }
    // A quick starting a new spell wants his legs back first.
    if (!spin && !strike && !(sp && sp.last >= s.matchOvers - 2) && energy < 0.75) score *= 0.75;
    // Share the load: nobody bowls much more than a third of the innings.
    const mine = sum.figures[p.name]?.balls ?? 0;
    const total = s.innings.overs * 6;
    if (total > 120 && mine / total > (role === 'stock' ? 0.38 : 0.3)) score *= 0.6;
    if (side.bowlRoles) score = roleScore(score, role, { ballAge, energy, spell: sp && sp.last >= s.matchOvers - 2 ? sp.overs : 0, newBallNamed });
    // A weaker captain's judgement is noisier.
    score += (1 - nous) * 3 * Math.sin(deriveSeed(s.seed, `${p.id}-${s.matchOvers}`) % 1000);
    if (score > bestScore) { bestScore = score; best = p; }
  }
  return best;
}

/** How each batter with a role goes about it, by name. */
function roleTempos(t: Team): Record<string, Tempo> | undefined {
  if (!t.batRoles) return undefined;
  const out: Record<string, Tempo> = {};
  for (const p of t.players) {
    const approach = BAT_ROLES[t.batRoles[p.id] ?? 'natural']?.approach;
    if (approach) out[p.name] = { approach };
  }
  return out;
}

export interface NextOverOptions {
  batting?: BattingOrders;
  bowling?: BowlingOrders;
}

/**
 * How an AI-run side bats, from the match situation: build a first innings,
 * push on to set up a declaration, chase a gettable target and shut up shop
 * to save the match when it can't be won.
 */
export function aiTempo(s: MatchState): Tempo {
  if (s.format.inningsPerSide === 1) return { approach: 'natural' };
  const left = oversLeft(s);
  const lead = battingLead(s);
  const t = target(s);
  const wkts = s.innings.wickets;
  if (t !== null) {
    const need = t - s.innings.runs;
    const req = left > 0 ? need / left : Infinity;
    if (req <= 2.6) return { approach: 'natural' };
    if (req <= 4 && wkts <= 5) return { approach: 'attacking' };
    if (req <= 5.5 && wkts <= 3) return { approach: 'attacking' };
    return { approach: wkts >= 6 || req > 5.5 ? 'survive' : 'defensive' };
  }
  if (s.inningsNo === 2 || (s.inningsNo === 1 && left < 120)) {
    // Ahead: get the runs for a declaration. Behind with little time: bat it out.
    if (lead > 120 && left < 200) return { approach: 'attacking' };
    if (lead < 0 && left < 100) return { approach: 'survive' };
    if (lead < 0 && left < 180) return { approach: 'defensive' };
  }
  return { approach: 'natural' };
}

/** Would an AI captain declare now? */
export function aiShouldDeclare(s: MatchState): boolean {
  if (s.format.inningsPerSide === 1 || !s.format.days) return false;
  const left = oversLeft(s);
  // Timing is Tactical awareness: a captain without it goes too early or hangs on too long (the same way all match).
  const cap = captainOf(battingSide(s));
  const lean = createRng(deriveSeed(s.seed, `declare-${cap.id}`)).gauss() * 0.22 * (1 - captainNous(mindOf(cap)));
  const lead = battingLead(s) / (1 + clamp(lean, -0.3, 0.3));
  const runs = s.innings.runs;
  // Day-night: with the lights on and an hour or more left tonight, a captain who sees it gives his quicks the new pink ball at the hardest time to bat.
  const light = lightNow(s);
  if (light && light !== 'day' && oversToStumps(s) >= 14 && left > 60 && captainSees(s, cap, `lights-${s.inningsNo}-${Math.floor(s.matchOvers / OVERS_PER_DAY)}`)) {
    if (s.inningsNo === 0 && (runs >= 430 || (runs >= 330 && s.innings.wickets >= 8))) return true;
    if (s.inningsNo === 1 && lead >= 80 && runs >= 330 && s.innings.wickets >= 7) return true;
    if (s.inningsNo === 2 && lead >= 380) return true;
  }
  if (s.inningsNo === 0) return runs >= 600 || (runs >= 480 && s.innings.overs >= 140);
  if (s.inningsNo === 1) return lead >= 200 && runs >= 450 && left < 170;
  if (s.inningsNo === 2) {
    if (left < 20) return false;
    return lead >= 480 || (lead >= 180 && lead >= 4.0 * left);
  }
  return false;
}

/** Energy a batter spends: per ball faced, and per run run (both batters). */
const BAT_COST = { perBall: 0.0006, perRun: 0.0035 };

/** Bowl the next over of the match. */
/**
 * Play the next over. `changes` are orders the manager gave between balls:
 * from delivery `fromBall` on, those orders apply (the bowler stays the same).
 * The balls before it come out exactly as they did under the earlier orders.
 */
export function playNextOver(s0: MatchState, opts: NextOverOptions = {}, changes: { fromBall: number; opts: NextOverOptions }[] = []): MatchState {
  if (s0.result) return s0;
  // An AI captain makes any pending decision itself.
  if (s0.awaiting === 'followOn') s0 = chooseFollowOn(s0, true);
  // The manager's pre-match plans fill in whatever the orders leave open.
  opts = withPrePlans(s0, opts);
  changes = changes.map((c) => ({ ...c, opts: withPrePlans(s0, c.opts) }));
  const s: MatchState = { ...s0, condition: { ...s0.condition }, summaries: s0.summaries.map((x) => ({ ...x })), log: [...s0.log] };
  const side = bowlingSide(s);
  const bi = battingIndex(s);
  const ordered = opts.bowling?.nextBowlerId ? side.players.find((p) => p.id === opts.bowling!.nextBowlerId && p.id !== s.lastBowlerId && p.id !== keeperOf(side)?.id) : undefined;
  const bowlerP = ordered ?? captainsBowler(s);
  // Bowling in tandem with a close partner at the other end steadies the mind.
  const otherEndP = side.players.find((p) => p.id === s.lastBowlerId);
  const bowler0 = asBowler(bowlerP);
  const tandem = otherEndP ? rapportBoost(s.bowlRapport?.[pairKey(bowlerP.name, otherEndP.name)]) : 0;
  const bowler = tandem ? { ...bowler0, mental: boostMental(bowler0.mental ?? {}, tandem) } : bowler0;
  const { ballAge } = phase(s);
  const cap = side.players.find((p) => p.id === side.captainId) ?? side.players[0];
  const strategyOf = (o: NextOverOptions) => o.bowling?.strategyById?.[bowlerP.id] ?? suggestStrategy(ballAge, bowler);
  const strategy = strategyOf(opts);
  const keeperId = keeperOf(side)?.id;
  const fieldingSide = side.players.map((p) => asFielder(p, p.id === keeperId));
  // A substitute fields for each injured player who wasn't replaced.
  for (const p of substituteFielders(s, 1 - bi)) fieldingSide.push({ ...asFielder(p), name: `sub (${p.name})` });
  const managedBats = s.managed === bi;
  const tempo = opts.batting?.tempo ?? (managedBats ? undefined : aiTempo(s));
  // The orders-dependent part of the over's state, for a change between balls.
  const ordersPatch = (o: NextOverOptions): Partial<InningsState> => ({
    strategy: strategyOf(o), targetArea: o.bowling?.areaById?.[bowlerP.id], field: o.bowling?.field,
    tempo: o.batting?.tempo ?? (managedBats ? undefined : aiTempo(s)), tempoByBowler: o.batting?.tempoByBowler, tempoByPair: o.batting?.tempoByPair, tempoByBatter: o.batting?.tempoByBatter,
    farmStrike: o.batting?.farmStrike ?? !managedBats, stance: o.batting?.stance, battingPlan: o.batting?.plan, shouts: o.batting?.shouts,
    strategyByPair: { ...captainPlans(s, bowlerP, o), ...aiTailPlans(s, bowlerP), ...pairPlans(o.bowling?.strategyByPair, bowlerP.id, bowler.name) },
    fieldByPair: pairPlans(o.bowling?.fieldByPair, bowlerP.id, bowler.name),
    areaByPair: pairPlans(o.bowling?.areaByPair, bowlerP.id, bowler.name),
    side: o.bowling?.sideById?.[bowlerP.id], sideByPair: pairPlans(o.bowling?.sideByPair, bowlerP.id, bowler.name),
  });
  // Brought on for the first time this innings in the spot they like best: a little extra confidence.
  const used = s.summaries[s.inningsNo].bowlingOrder;
  if (!used.includes(bowlerP.name)) {
    const lift = liftAt(bowlLift(bowlerP), used.length + 1);
    const c = s.condition[bowlerP.id] ?? { energy: 1 };
    if (lift) s.condition[bowlerP.id] = { ...c, confidence: Math.min(1, (c.confidence ?? 0.5) + lift) };
  }
  // How the bowling side sees the game: ahead on runs, or chasing the game.
  const lead = -battingLead(s);
  const situation = s.format.inningsPerSide === 2 && s.inningsNo > 0 ? Math.max(-1, Math.min(1, lead / 250)) : 0;
  const state: InningsState = {
    ...s.innings,
    fieldingSide, situation, bigMatch: s.bigMatch,
    bowler, bowlerCondition: s.condition[bowlerP.id] ?? { energy: 1 }, strategy,
    captain: { ...mindOf(cap), name: cap.name },
    ...(s.format.days ? { toBreak: SESSION_OVERS - (s.matchOvers % SESSION_OVERS), breakName: breakNames(s)[Math.floor((s.matchOvers % OVERS_PER_DAY) / SESSION_OVERS)] } : {}),
    targetArea: opts.bowling?.areaById?.[bowlerP.id], field: opts.bowling?.field, tempo, tempoByBowler: opts.batting?.tempoByBowler, tempoByPair: opts.batting?.tempoByPair, tempoByBatter: opts.batting?.tempoByBatter, farmStrike: opts.batting?.farmStrike ?? !managedBats, stance: opts.batting?.stance, battingPlan: opts.batting?.plan, shouts: opts.batting?.shouts, sessionOvers: s.matchOvers % SESSION_OVERS,
    strategyByPair: { ...captainPlans(s, bowlerP, opts), ...aiTailPlans(s, bowlerP), ...pairPlans(opts.bowling?.strategyByPair, bowlerP.id, bowler.name) },
    fieldByPair: pairPlans(opts.bowling?.fieldByPair, bowlerP.id, bowler.name),
    areaByPair: pairPlans(opts.bowling?.areaByPair, bowlerP.id, bowler.name),
    side: opts.bowling?.sideById?.[bowlerP.id], sideByPair: pairPlans(opts.bowling?.sideByPair, bowlerP.id, bowler.name),
    otherEnd: undefined,
    roundTo: newAngle(s, bowlerP),
    tempoByRole: roleTempos(battingSide(s)),
    rapport: s.rapport, talk: managedBats ? talkLift(s) : undefined,
    nightwatch: oversToStumps(s) <= 8 && s.format.inningsPerSide === 2
      ? (managedBats ? opts.batting?.nightwatch : captainNous(mindOf(captainOf(battingSide(s)))) > 0.25 ? nightwatchCandidate(s) : undefined)
      : undefined,
    // The manager decides on the new ball; an AI captain keeps an old ball that's reversing or helping the spinners.
    autoNewBall: s.managed === 1 - bi ? !opts.bowling?.delayNewBall : !(ballReport(s).keepOld && captainSees(s, cap, `ball-${s.inningsNo}`)),
    batterEnergy: Object.fromEntries(battingSide(s).players.map((p) => [p.name, s.condition[p.id]?.energy ?? 1])),
    changes: changes.length ? changes.map((c) => ({ fromBall: c.fromBall, patch: ordersPatch(c.opts) })) : undefined,
  };
  const ballWas = s.innings.newBallAt ?? 0;
  const over = simulateOver(state, deriveSeed(s.seed, `over-${s.inningsNo}-${s.matchOvers}`), {
    conditions: { pitch: createPitch(s.pitch), weather: s.dayNight ? { ...s.weather, light: lightNow(s) } : s.weather },
    glare: s.dayNight?.glare, rope: s.rope,
  });
  const after = over.after;
  // Energy: the bowler's comes from the over; everyone else in the attack rests. The bowler at the
  // other end is still mid-spell: his breather at fine leg is already in the over ('betweenOvers').
  s.condition[bowlerP.id] = after.bowlerCondition;
  const heat = heatDrainFactor(s.weather);
  for (const p of side.players) if (p.id !== bowlerP.id && p.id !== s.lastBowlerId) s.condition[p.id] = recover(s.condition[p.id] ?? { energy: 1 }, p.physical, 'overOutOfAttack', heat);
  // Time together: batting partners and bowlers working in tandem get to know each other's game.
  const tog = { ...(s.together ?? {}) };
  for (const b of over.balls) {
    if (!b.nonStriker) continue;
    const k = pairKey(b.striker, b.nonStriker);
    const t = { ...(tog[k] ?? {}) };
    if (b.outcome.legal) t.balls = (t.balls ?? 0) + 1;
    t.runs = (t.runs ?? 0) + b.outcome.runs;
    tog[k] = t;
  }
  if (otherEndP) {
    const k = pairKey(bowlerP.name, otherEndP.name);
    tog[k] = { ...(tog[k] ?? {}), overs: (tog[k]?.overs ?? 0) + 1 };
  }
  s.together = tog;
  // Batting tires too: time at the crease, and every run run between the wickets (both batters).
  const batSide = battingSide(s);
  const spend: Record<string, number> = {};
  for (const b of over.balls) {
    spend[b.striker] = (spend[b.striker] ?? 0) + BAT_COST.perBall;
    const runRun = b.outcome.boundary ? 0 : b.outcome.runs;
    if (runRun) {
      spend[b.striker] += BAT_COST.perRun * runRun;
      const partner = b.nonStriker;
      if (partner) spend[partner] = (spend[partner] ?? 0) + BAT_COST.perRun * runRun;
    }
  }
  for (const [name, cost] of Object.entries(spend)) {
    const p = batSide.players.find((q) => q.name === name);
    if (!p) continue;
    const c = s.condition[p.id] ?? { energy: 1 };
    s.condition[p.id] = { ...c, energy: Math.max(0, c.energy - cost * (1.6 - 1.0 * (p.physical.stamina - 1) / 19)) };
  }
  // Time in the field: everyone loses 1-2% an hour (about 15 overs), less with Stamina, back at the breaks.
  const ff = { ...(s.fieldFatigue ?? {}) };
  for (const p of side.players) {
    ff[p.id] = Math.min(0.3, (ff[p.id] ?? 0) + (0.02 - 0.01 * (p.physical.stamina - 1) / 19) / 15);
    const c = s.condition[p.id] ?? { energy: 1 };
    s.condition[p.id] = { ...c, energy: Math.min(c.energy, 1 - ff[p.id]) };
  }
  s.fieldFatigue = ff;
  s.endBowlerId = s.lastBowlerId;
  s.lastBowlerId = bowlerP.id;
  const prevSpell = s.spells?.[bowlerP.id];
  s.spells = { ...s.spells, [bowlerP.id]: { overs: prevSpell && prevSpell.last >= s.matchOvers - 2 ? prevSpell.overs + 1 : 1, last: s.matchOvers } };
  s.matchOvers += 1;
  // Breaks: lunch, tea, close of play. The weather moves on each session.
  const inDay = s.matchOvers % OVERS_PER_DAY;
  const brk = inDay === 0 ? 'overnight' : inDay === SESSION_OVERS ? 'lunch' : inDay === 2 * SESSION_OVERS ? 'tea' : null;
  if (brk) for (const t of s.teams) for (const p of t.players) s.condition[p.id] = recover(s.condition[p.id] ?? { energy: 1 }, p.physical, brk);
  if (brk && s.fieldFatigue) s.fieldFatigue = Object.fromEntries(Object.entries(s.fieldFatigue).map(([k, v]) => [k, brk === 'overnight' ? 0 : v * 0.6]));
  if (brk && s.weatherPlan) s.weather = s.weatherPlan[Math.min(s.weatherPlan.length - 1, Math.floor(s.matchOvers / SESSION_OVERS))];

  // Figures and log.
  const sum = s.summaries[s.inningsNo];
  const fig = { ...(sum.figures[bowler.name] ?? { balls: 0, maidens: 0, runs: 0, wickets: 0 }) };
  if (!sum.bowlingOrder.includes(bowler.name)) sum.bowlingOrder = [...sum.bowlingOrder, bowler.name];
  let runningRuns = s.innings.runs;
  let runningWkts = s.innings.wickets;
  // Milestones: scores passing 50, 100, 150...; a fifth wicket in the innings, a tenth in the match; three in three balls.
  const bowlSide = 1 - bi;
  const scoreNow: Record<string, number> = Object.fromEntries(Object.entries(sum.card ?? {}).map(([n, c]) => [n, c.runs]));
  const streak = { ...(s.wicketStreak ?? {}) };
  const ms: Milestone[] = [...(s.milestones ?? [])];
  const feats = { ...(s.feats ?? {}) };
  const skillUse: SkillUse = { ...(s.used ?? {}) };
  const use = (who: string, key: string, n: number) => { skillUse[who] = { ...skillUse[who], [key]: (skillUse[who]?.[key] ?? 0) + n }; };
  // In a chase, the low point: the most runs needed per wicket left.
  const tgt = target(s);
  let chaseLow = s.chaseLow;
  const matchWkts = (name: string) => s.summaries.reduce((t, x, k) => t + (k !== s.inningsNo && x.battingTeam !== bowlSide ? x.figures[name]?.wickets ?? 0 : 0), 0);
  over.balls.forEach((b: BallRecord, i) => {
    const o = b.outcome;
    if (o.legal) fig.balls++;
    fig.runs += o.runs + o.extras - (o.byes ?? 0);
    if (o.byes) { if (o.byeKind === 'leg bye') sum.legByes = (sum.legByes ?? 0) + o.byes; else sum.byes = (sum.byes ?? 0) + o.byes; }
    const was = scoreNow[b.striker] ?? 0;
    const now = was + o.runs;
    scoreNow[b.striker] = now;
    for (let m = 50; m <= 400; m += 50) if (was < m && now >= m) ms.push({ kind: m === 50 ? 'fifty' : 'hundred', name: b.striker, team: bi, innings: s.inningsNo, label: b.label, value: m });
    const credited = !!o.wicket && o.wicket.kind !== 'run out';
    // Skills used: a shot that came off (more for the runs it made), a ball bowled (much more for a wicket).
    const ref = b.shot.shot && !credited && b.shot.contact !== 'missed' ? skillFor(b.shot.shot) : null;
    if (ref) use(`${bi}|${b.striker}`, `${ref[0] === 'frontFoot' ? 'ff' : 'bf'}.${ref[1]}`, 1 + 0.5 * o.runs);
    use(`${bowlSide}|${bowler.name}`, `bowl.${deliveryAttr(b.choice.ball.type, bowlerP.bowlStyle === 'legSpin')}`, credited ? 10 : 1);
    if (credited) {
      streak[bowler.name] = (streak[bowler.name] ?? 0) + 1;
      if (streak[bowler.name] === 3) ms.push({ kind: 'hatTrick', name: bowler.name, team: bowlSide, innings: s.inningsNo, label: b.label, value: 3 });
    } else if (o.legal) streak[bowler.name] = 0;
    if (o.wicket) {
      if (o.wicket.kind !== 'run out') {
        fig.wickets++; // run-outs aren't the bowler's
        if (fig.wickets === 5) ms.push({ kind: 'fiveFor', name: bowler.name, team: bowlSide, innings: s.inningsNo, label: b.label, value: 5 });
        if (matchWkts(bowler.name) + fig.wickets === 10) ms.push({ kind: 'tenFor', name: bowler.name, team: bowlSide, innings: s.inningsNo, label: b.label, value: 10 });
        // Feats toward a nickname: off-plan, bouncer and wrong'un wickets.
        const type = b.choice.ball.type;
        if (b.choice.offPlan || type === 'bouncer' || type === 'wrongUn') {
          const fk = `${bowlSide}|${bowler.name}`;
          const ft = { ...feats[fk] };
          if (b.choice.offPlan) ft.offPlanWkts = (ft.offPlanWkts ?? 0) + 1;
          if (type === 'bouncer') ft.bouncerWkts = (ft.bouncerWkts ?? 0) + 1;
          if (type === 'wrongUn') ft.wrongUnWkts = (ft.wrongUnWkts ?? 0) + 1;
          feats[fk] = ft;
        }
      }
      // Feats in the field: catches and run-outs.
      const fp = o.wicket.player;
      const fieldFeat = o.wicket.kind === 'caught' || o.wicket.kind === 'caught behind' ? 'catches' : o.wicket.kind === 'run out' ? 'runOuts' : null;
      if (fp && fieldFeat) { const fk = `${bowlSide}|${fp}`; feats[fk] = { ...feats[fk], [fieldFeat]: (feats[fk]?.[fieldFeat] ?? 0) + 1 }; }
      runningWkts++;
    }
    if (o.wicket || o.umpiring?.review) {
      if (s.keepReplays) s.replays = [...(s.replays ?? []).slice(-39), { innings: s.inningsNo, ball: b }];
    }
    runningRuns += o.runs + o.extras;
    if (tgt !== null) {
      const needed = tgt - runningRuns;
      const ratio = needed / Math.max(1, 10 - runningWkts);
      if (needed > 0 && (!chaseLow || chaseLow.innings !== s.inningsNo || ratio > chaseLow.ratio)) chaseLow = { innings: s.inningsNo, ratio, needed, scores: { ...scoreNow } };
    }
    if (o.umpiring) s.decisions = [...(s.decisions ?? []), { ...o.umpiring, innings: s.inningsNo, label: b.label, team: bi, batter: b.striker, bowler: b.bowler }];
    if (o.wicket) sum.fallOfWickets = [...sum.fallOfWickets, `${runningRuns}-${runningWkts} (${o.wicket.batter ?? b.striker}, ${b.label})`];
    const last = i === over.balls.length - 1;
    s.log.push({
      innings: s.inningsNo, label: b.label, text: b.commentary, runs: o.runs, extras: o.extras, wicket: !!o.wicket, boundary: o.boundary, ...(o.umpiring?.review ? { review: true } : {}),
      endOfOver: last ? `End of over ${after.overs}: ${over.runs} run${over.runs === 1 ? '' : 's'}${over.wickets ? `, ${over.wickets} wicket${over.wickets > 1 ? 's' : ''}` : ''}${over.maiden ? ' (maiden)' : ''}. ${battingSide(s).name} ${after.runs}/${after.wickets}. ${bowler.name} ${Math.floor(fig.balls / 6)}${fig.balls % 6 ? `.${fig.balls % 6}` : ''}-${fig.maidens + (over.maiden ? 1 : 0)}-${fig.runs}-${fig.wickets}.` : undefined,
    });
  });
  if (s.keepReplays) s.track = addToTrack(s.track, s.inningsNo, over.balls);
  if (over.maiden) fig.maidens++;
  s.wicketStreak = streak;
  s.milestones = ms;
  if (Object.keys(feats).length) s.feats = feats;
  s.used = skillUse;
  if (chaseLow) s.chaseLow = chaseLow;
  sum.figures = { ...sum.figures, [bowler.name]: fig };
  sum.runs = after.runs;
  sum.wickets = after.wickets;
  sum.overs = after.overs;
  sum.balls = after.overs * 6;
  sum.card = after.card ?? {};
  if (!sum.at100 && after.overs >= 100) sum.at100 = { runs: after.runs, wickets: after.wickets };
  s.innings = { ...after, otherEnd: undefined };
  // What the ball did in the air this over (quicks only): the evidence for "it's reversing".
  {
    const seen: SwingSeen = { over: after.overs, paceBalls: 0, conventional: 0, convBalls: 0, reverse: 0, revBalls: 0 };
    for (const b of over.balls) {
      if (b.delivery.release.speedKph < 118) continue;
      seen.paceBalls++;
      const cm = Math.abs(b.delivery.air.swingM) * 100, r = b.delivery.air.regimeAtRelease;
      if (r < -0.05) { seen.reverse += cm; seen.revBalls++; } else if (r > 0.05) { seen.conventional += cm; seen.convBalls++; }
    }
    const fresh = (s.innings.newBallAt ?? 0) !== ballWas;
    s.innings.swingSeen = [...(fresh ? [] : s0.innings.swingSeen ?? []), seen].slice(-8);
  }
  // The stand and any goal for it, and what the assistant coach noticed.
  settleStand(s, s0.innings, over);
  if (managedBats) coachWatch(s, over, bowler, ballReport(s).state === 'Reversing');
  // Keep the batting order in step (a nightwatchman goes in ahead of those still to come).
  const sm = s.summaries[s.inningsNo];
  if (sm && after.toCome) {
    const still = after.toCome.map((b) => b.name);
    const batted = sm.order.filter((n) => !still.includes(n));
    if ([...batted, ...still].join() !== sm.order.join()) s.summaries[s.inningsNo] = { ...sm, order: [...batted, ...still] };
  }
  if ((s.innings.newBallAt ?? 0) !== ballWas) {
    s.log.push({ innings: s.inningsNo, label: '', text: `${side.name} take the new ball after ${s.innings.newBallAt} overs.`, runs: 0, extras: 0, wicket: false, boundary: 0 });
  }
  s.lastOver = over;
  const nobodyLeft = hurtInOver(s, over, bowlerP, bi);

  // Innings over? All out, the chase done, or (AI) a declaration.
  const t = target(s);
  if (t !== null && after.runs >= t) {
    const left = sideSize(s, bi) - 1 - after.wickets;
    s.result = `${battingSide(s).name} win by ${left} wicket${left === 1 ? '' : 's'}`;
    s.winner = bi;
    return s;
  }
  if (over.allOut || nobodyLeft) return endInnings(s, false);
  if (!managedBats && aiShouldDeclare(s)) return endInnings(s, true);
  if (oversLeft(s) <= 0) return drawn(s);
  return s;
}

/** How many the side started with, injured or not. */
const sideSize = (s: MatchState, team: number) => s.teams[team].players.length + (s.hurt ?? []).filter((h) => h.team === team && !h.replacedBy).length;

/** The reserves on the field for a side: one for each injured player nobody replaced. */
export function substituteFielders(s: MatchState, team: number): Player[] {
  const n = (s.hurt ?? []).filter((h) => h.team === team && !h.replacedBy).length;
  return n ? (s.teams[team].reserves ?? []).slice(0, n) : [];
}

/** A player by name, injured or fit. */
export const playerIn = (s: MatchState, team: number, name: string): Player | undefined =>
  s.teams[team]?.players.find((p) => p.name === name) ?? s.hurt?.find((h) => h.team === team && h.name === name)?.player;

/** No side loses more than this many in a match. */
const MAX_HURT = 2;

/** Anyone hurt in the over just bowled leaves the field. True if that leaves the batting side with nobody to come in. */
function hurtInOver(s: MatchState, over: OverResult, bowler: Player, bi: number): boolean {
  if (!s.injuries) return false;
  const full = (t: number) => (s.hurt ?? []).filter((h) => h.team === t).length >= MAX_HURT;
  const side = s.teams[1 - bi];
  const balls = s.summaries.reduce((n, x) => n + (x.battingTeam === bi ? x.figures[bowler.name]?.balls ?? 0 : 0), 0);
  const batters = over.allOut ? [] : s.innings.atCrease.map((b) => s.teams[bi].players.find((p) => p.name === b.name)).filter((p): p is Player => !!p)
    .map((player) => ({ player, hits: over.balls.flatMap((b) => (b.striker === player.name && b.outcome.hitBody ? [b.outcome.hitBody as string] : [])) }));
  const found = injuryInOver({
    bowler, bowlerOvers: balls / 6, energy: s.condition[bowler.id]?.energy ?? 1, fielders: side.players.filter((p) => p.id !== bowler.id), keeperId: keeperOf(side)?.id,
    batters, risk: (id) => s.risk?.[id] ?? NO_RISK,
  }, createRng(deriveSeed(s.seed, `injury-${s.inningsNo}-${s.matchOvers}`)));
  if (!found) return false;
  const team = (s.teams[bi].players.includes(found.player) ? bi : 1 - bi) as 0 | 1;
  return full(team) ? false : injure(s, team, found.player, found.injury, found.days);
}

/**
 * A player goes off injured. If the rules allow it and there is a like-for-like
 * reserve, he takes over completely; otherwise a substitute can only field, so
 * the side is a bowler or a batter short. Changes `s`; true if the innings is over for want of batters.
 */
export function injure(s: MatchState, team: 0 | 1, out: Player, injury: InjuryId, days: number): boolean {
  const type = INJURIES[injury];
  const side = s.teams[team];
  const used = (s.hurt ?? []).some((h) => h.team === team && h.replacedBy && h.injury !== 'concussion');
  const allowed = injury === 'concussion' || (!used && s.matchOvers <= (s.injuries?.untilOver ?? 0));
  const subs = (side.reserves ?? []).map((player) => ({ player, like: likeForLike(out, player) })).filter((x) => x.like);
  // Without his gloves the side needs the best gloveman it can find.
  if (out.id === keeperOf(side)?.id) subs.sort((a, b) => b.player.fielding.keeping - a.player.fielding.keeping);
  const sub = allowed && subs[0] ? { player: subs[0].player, noBowl: subs[0].like!.noBowl } : undefined;
  const teams = [...s.teams] as [Team, Team];
  teams[team] = withoutPlayer(side, out, sub);
  s.teams = teams;
  if (sub) s.condition[sub.player.id] ??= { energy: 1 };
  // A replaced player stands down for twelve days from day two, which is ten from the end of a four-day match.
  const hurt: HurtPlayer = { team, playerId: out.id, name: out.name, injury, days: sub ? Math.max(days, 10) : days, innings: s.inningsNo, over: s.innings.overs, player: out, ...(sub ? { replacedBy: sub.player.name } : {}) };
  s.hurt = [...(s.hurt ?? []), hurt];
  if (!sub) hurt.fielder = substituteFielders(s, team).at(-1)?.name;

  const batting = battingIndex(s) === team;
  const at = batting ? s.innings.atCrease.findIndex((b) => b.name === out.name) : -1;
  const cover = sub ? `${sub.player.name} replaces him for the rest of the match${sub.noBowl ? ', but may not bowl' : ''}.`
    : `${batting ? '' : hurt.fielder ? `${hurt.fielder} comes on as a substitute fielder. ` : 'A substitute comes on to field. '}${out.role.kind === 'batter' ? '' : `${side.name} are a bowler short.`}`;
  s.log.push({ innings: s.inningsNo, label: '', text: `Injury: ${out.name} ${type.text}. ${at >= 0 ? 'He retires hurt. ' : ''}${cover}`.trim(), runs: 0, extras: 0, wicket: false, boundary: 0, injury: true });
  if (at < 0) return false;

  // The next batter takes his place at the crease; a full replacement goes in first.
  const toCome = [...(sub ? [asBatter(sub.player)] : []), ...s.innings.toCome];
  const next = toCome.shift();
  const card = { ...(s.innings.card ?? {}) };
  card[out.name] = { ...(card[out.name] ?? { runs: 0, balls: 0, fours: 0, sixes: 0 }), retired: true };
  if (next) card[next.name] = card[next.name] ?? { runs: 0, balls: 0, fours: 0, sixes: 0 };
  const atCrease = [...s.innings.atCrease] as InningsState['atCrease'];
  if (next) atCrease[at] = next;
  s.innings = { ...s.innings, atCrease, toCome, card };
  const sum = s.summaries[s.inningsNo];
  const waiting = new Set(toCome.map((b) => b.name));
  const batted = [...sum.order.filter((n) => !waiting.has(n) && n !== next?.name), ...(next ? [next.name] : [])];
  s.summaries[s.inningsNo] = { ...sum, card, order: [...batted, ...toCome.map((b) => b.name)] };
  return !next;
}

function drawn(s: MatchState): MatchState {
  s.result = 'Match drawn';
  s.winner = -1;
  return s;
}

/** The manager (or an AI captain) declares the innings closed. */
export function declare(s0: MatchState): MatchState {
  if (s0.result || s0.awaiting) return s0;
  const s: MatchState = { ...s0, summaries: s0.summaries.map((x) => ({ ...x })), log: [...s0.log], condition: { ...s0.condition } };
  return endInnings(s, true);
}

/** Close the current innings and start the next, or finish the match. */
function endInnings(s: MatchState, declared: boolean): MatchState {
  const sum = s.summaries[s.inningsNo];
  sum.declared = declared;
  if (!sum.at100) sum.at100 = { runs: sum.runs, wickets: sum.wickets };
  const bi = battingIndex(s);
  const name = (i: number) => s.teams[i].name;
  s.log.push({ innings: s.inningsNo, label: '', text: `${name(bi)} ${declared ? 'declare' : 'are all out'} at ${sum.runs}/${sum.wickets}${declared ? ' (dec)' : ''}.`, runs: 0, extras: 0, wicket: false, boundary: 0 });
  const lastInnings = s.format.inningsPerSide * 2 - 1;
  if (s.inningsNo === lastInnings) {
    // The chase fell short (a successful chase ends in playNextOver).
    const margin = teamTotal(s, 1 - bi) - teamTotal(s, bi);
    s.result = margin === 0 ? 'Match tied' : `${name(1 - bi)} win by ${margin} run${margin === 1 ? '' : 's'}`;
    s.winner = margin === 0 ? -1 : 1 - bi;
    return s;
  }
  // Two-innings matches: an innings defeat once the side yet to bat again is already ahead.
  if (s.format.inningsPerSide === 2 && s.inningsNo === 2) {
    const nextBat = 1 - bi;
    const lead = teamTotal(s, nextBat) - teamTotal(s, bi);
    if (lead > 0 && !declared) {
      s.result = `${name(nextBat)} win by an innings and ${lead} run${lead === 1 ? '' : 's'}`;
      s.winner = nextBat;
      return s;
    }
  }
  if (oversLeft(s) <= 0) return drawn(s);
  // Follow-on: after the second innings, a big enough lead lets the side ahead make the other bat again.
  if (s.format.inningsPerSide === 2 && s.inningsNo === 1 && s.format.followOn) {
    const ahead = 1 - bi;
    const lead = teamTotal(s, ahead) - teamTotal(s, bi);
    if (lead >= s.format.followOn) {
      if (s.managed === ahead) { s.awaiting = 'followOn'; return s; }
      return chooseFollowOn(s, aiEnforces(s, lead));
    }
  }
  return nextInnings(s, s.inningsTeams[s.inningsNo + 1] ?? 1 - bi);
}

/** Captains usually enforce unless their bowlers are spent and there's plenty of time. */
function aiEnforces(s: MatchState, lead: number): boolean {
  const side = s.teams[1 - battingIndex(s)];
  const quick = side.players.filter((p) => !isSpin(p.bowlStyle)).sort((a, b) => bowlingRating(b) - bowlingRating(a)).slice(0, 3);
  const tired = quick.reduce((a, p) => a + (s.condition[p.id]?.energy ?? 1), 0) / Math.max(1, quick.length);
  // A captain who doesn't read the game just enforces it.
  return tired > 0.55 || lead > 300 || oversLeft(s) < 200 || !captainSees(s, captainOf(side), 'follow-on');
}

/** The side ahead decides: enforce the follow-on (true) or bat again. */
export function chooseFollowOn(s0: MatchState, enforce: boolean): MatchState {
  const s: MatchState = { ...s0, awaiting: undefined, summaries: s0.summaries.map((x) => ({ ...x })), log: [...s0.log], condition: { ...s0.condition } };
  const behind = battingIndex(s);
  const next = enforce ? behind : 1 - behind;
  s.log.push({ innings: s.inningsNo, label: '', text: enforce ? `${s.teams[1 - behind].name} enforce the follow-on. ${s.teams[behind].name} bat again.` : `${s.teams[1 - behind].name} decide to bat again rather than enforce the follow-on.`, runs: 0, extras: 0, wicket: false, boundary: 0 });
  const out = nextInnings(s, next);
  if (enforce) out.summaries[out.inningsNo].followingOn = true;
  return out;
}

function nextInnings(s: MatchState, team: number): MatchState {
  const after = s.innings;
  s.inningsNo += 1;
  s.inningsTeams = [...s.inningsTeams.slice(0, s.inningsNo), team];
  if (s.inningsNo + 1 < s.format.inningsPerSide * 2) s.inningsTeams.push(1 - team);
  s.lastBowlerId = undefined;
  s.endBowlerId = undefined;
  // Ten-minute change of innings: everyone gets a short rest.
  for (const t of s.teams) for (const p of t.players) s.condition[p.id] = recover(s.condition[p.id] ?? { energy: 1 }, p.physical, 'tea');
  s.innings = startInnings(s, after.wear ?? newWear(), s.matchOvers);
  s.summaries.push(emptySummary(s.teams, team, s.innings));
  return s;
}

export type BallState = 'New' | 'Swinging' | 'Reversing' | 'Soft' | 'Old';
export interface BallReport {
  overs: number;
  brand: BallBrand;
  /** 0..1: how scuffed the rough side is. */
  wear: number;
  /** 0..1: hardness (1 = new). */
  hardness: number;
  /** 0..1: lacquer left. */
  shine: number;
  state: BallState;
  /** Average swing from the quicks over the last few overs (cm), conventional and reverse, and how many balls that's from. */
  seen: { overs: number; paceBalls: number; conventionalCm: number; reverseCm: number; reverseShare: number };
  /** The new ball is available. */
  newBallDue: boolean;
  /** Keep the old ball (reversing, or helping the spinners), and why: the advice on the new ball. */
  keepOld: boolean;
  advice: string;
}

/** The ball: how worn it is, what it's doing for the quicks, and whether to take the new one. */
export function ballReport(s: MatchState): BallReport {
  const overs = s.innings.overs - (s.innings.newBallAt ?? 0);
  const pitch = createPitch(s.pitch, { end: (s.innings.wear ?? newWear()).ends[0], overs: s.matchOvers });
  const b = ballAfterOvers(overs, { ...DEFAULT_WEAR, pitchAbrasion: squareAbrasion(pitch.aged), brand: s.brand, pink: !!s.dayNight });
  const recent = (s.innings.swingSeen ?? []).slice(-5);
  const sum = (k: 'paceBalls' | 'conventional' | 'convBalls' | 'reverse' | 'revBalls') => recent.reduce((a, x) => a + x[k], 0);
  const pb = sum('paceBalls');
  const seen = {
    overs: recent.length, paceBalls: pb,
    conventionalCm: sum('convBalls') ? sum('conventional') / sum('convBalls') : 0,
    reverseCm: sum('revBalls') ? sum('reverse') / sum('revBalls') : 0,
    reverseShare: pb ? sum('revBalls') / pb : 0,
  };
  const reversing = pb >= 6 && seen.reverseShare >= 0.25 && seen.reverseCm >= 8;
  const swinging = pb >= 6 && !reversing && seen.conventionalCm >= 10;
  const state: BallState = reversing ? 'Reversing' : overs < 12 && b.lacquer > 0.08 ? 'New' : swinging || (pb < 6 && overs < 20) ? 'Swinging' : b.hardness < 0.72 ? 'Soft' : 'Old';
  const newBallDue = overs >= NEW_BALL_OVERS;
  const read = pitchRead(s);
  const side = bowlingSide(s);
  const quicks = side.players.filter((p) => p.role.bowling && !isSpin(p.bowlStyle)).length;
  let keepOld = false, advice: string;
  if (reversing && quicks >= 2) { keepOld = true; advice = `Keep the old ball: it's reversing for the quicks, about ${Math.round(seen.reverseCm)} cm on ${Math.round(seen.reverseShare * 100)}% of their balls lately.`; }
  else if (read.turn > 0.3 && read.turn > read.pace) { keepOld = true; advice = 'Keep the old ball for the spinners: the pitch is turning, and a new ball skids on and is harder to grip.'; }
  else if (lightNow(s) === 'twilight' || lightNow(s) === 'night') advice = 'Take the new ball: a hard, shiny pink ball under lights is the toughest time to bat.';
  else if (reversing) advice = `The old ball is reversing a little, but you've few quicks to use it. Take the new ball for its hardness and swing.`;
  else advice = `Take the new ball: the old one is ${b.hardness < 0.72 ? 'soft and ' : ''}doing little in the air (${Math.round(seen.conventionalCm)} cm of swing lately), and a new one brings bounce, carry and swing.`;
  return { overs, brand: s.brand, wear: b.roughSideRoughness, hardness: b.hardness, shine: b.lacquer, state, seen, newBallDue, keepOld, advice };
}

/** Where the match is: day, session and overs to the next break. */
export function matchClock(s: MatchState) {
  const day = Math.floor(s.matchOvers / OVERS_PER_DAY) + 1;
  const inDay = s.matchOvers % OVERS_PER_DAY;
  const session = Math.floor(inDay / SESSION_OVERS) + 1;
  const toBreak = SESSION_OVERS - (inDay % SESSION_OVERS);
  const ballAge = s.innings.overs - (s.innings.newBallAt ?? 0);
  return { day, session, toBreak, ballAge, newBallDue: ballAge >= NEW_BALL_OVERS };
}

/** Is the over just bowled the last of a session? */
export const atSessionEnd = (s: MatchState) => s.matchOvers > 0 && s.matchOvers % SESSION_OVERS === 0;
