import { coachRespect } from '../match/dressingroom.ts';
import { type Umpire, pickUmpires } from '../match/umpires.ts';
import { isSpin } from '../bowling/bowler.ts';
import { clamp } from '../physics/math.ts';
import { type Rng, createRng, deriveSeed } from '../physics/rng.ts';
import { OVERS_PER_DAY, type PitchConditions } from '../physics/pitch.ts';
import type { Weather } from '../physics/weather.ts';
import type { Team } from '../players/generate.ts';
import { FIVE_DAY, FOUR_DAY, type InningsSummary, type Together, pairKey, type DayNight, type MatchFormat, type MatchState, type Milestone, type PlayerFeats, type SkillUse, type UmpireLog, matchFeats, matchSkills, newMatch, playNextOver } from '../match/match.ts';
import { type Ground, dayNightAt, PINK_TEST_GRASS, preparePitch, weatherPlan } from './grounds.ts';
import { type Squad, generateSquad, pickReserves, pickXI } from './squads.ts';
import type { MatchInjury } from '../match/injury.ts';
import { matchInjuries, matchRisks, recordInjuries } from './injuries.ts';
import { type Lineup, type Lineups, SIDE } from './lineups.ts';
import type { Coach, CoachingStaff } from './coaches.ts';
import type { StaffTalk } from './staff.ts';
import { groundFor } from './homepitch.ts';
import { BASE_DAY, crowdLift, homeCrowd } from './crowds.ts';
import { type Absence, type CalendarEvent, FIRST_SEASON_YEAR, FULL_ROUNDS, datesOf, daysBetween, finalDates, matchDates, monthOf, seasonEvents, unavailableFor } from './calendar.ts';
import { type International, ensureInternational, isTestId, recordTest, refreshCallUps, rolloverInternational, seedNationalPlayers, squadOf } from './international.ts';
import { isNation, nationOf } from './nations.ts';
import type { Market } from './contracts.ts';
import type { Finance } from './finances.ts';
import type { Scouting } from './scouting.ts';
import { type SecondXI, coverShortages } from './second.ts';
import { type Media, mediaAfterResult, mediaOf, moraleConfidence, moraleForm, moraleOf, rolloverMedia } from './media.ts';
import { type SavedBook, closeBook } from './records.ts';
import { type BatLog, closeBatLog } from './batlog.ts';
import { clubAfterResult, ensureClub } from './club.ts';
import { type SeasonReview, afterResult, closeWindow, endSeason, ensureSeasonDev } from './growth.ts';

/**
 * A Sheffield Shield style season, in two lengths. Short: six states play
 * each other once over four days (five rounds of three matches). Full: they
 * play each other home and away (ten rounds) on a dated calendar from October
 * to March (calendar.ts). Either way the top two then play a five-day final at
 * the top side's home ground, where a draw goes to the side that finished first.
 *
 * Points as in the Shield: 6 for a win, 1 for a draw, 3 for a tie, plus
 * bonus points from each side's first innings, counted over its first 100
 * overs: 0.01 a run past 200 (batting) and 0.1 a wicket (bowling).
 */
export interface StateSide {
  id: string;
  name: string;
  short: string;
  ground: string;
  colour: string;
}

export const STATES: StateSide[] = [
  { id: 'nsw', name: 'New South Wales', short: 'NSW', ground: 'scg', colour: '#5fa8e8' },
  { id: 'vic', name: 'Victoria', short: 'VIC', ground: 'junction', colour: '#1f3f8f' },
  { id: 'qld', name: 'Queensland', short: 'QLD', ground: 'gabba', colour: '#8a1538' },
  { id: 'sa', name: 'South Australia', short: 'SA', ground: 'adelaide', colour: '#e03a3e' },
  { id: 'wa', name: 'Western Australia', short: 'WA', ground: 'waca', colour: '#f2b705' },
  { id: 'tas', name: 'Tasmania', short: 'TAS', ground: 'bellerive', colour: '#2e8b57' },
];

export interface Fixture {
  id: string;
  round: number;
  /** Month it is played (for the climate). */
  month: number;
  /** First and last day (ISO dates), in a full-length season. */
  start?: string;
  end?: string;
  home: number;
  away: number;
  ground: string;
  final?: boolean;
  /** A Test: which series, and where in it ("2nd of 4"). */
  test?: { series: string; no: number; of: number };
  /** Played into the night with a pink ball. */
  dayNight?: boolean;
  result?: FixtureResult;
}

export interface FixtureResult {
  text: string;
  /** -1 draw / tie. */
  winner: number;
  tie?: boolean;
  /** Innings summaries (team index = 0 home, 1 away), without the ball-by-ball. */
  innings: InningsSummary[];
  bonus: [{ bat: number; bowl: number }, { bat: number; bowl: number }];
  teams: [string[], string[]];
  /** Time pairs spent together (batting partners, bowlers in tandem), key from pairKey (names). */
  together?: Record<string, Together>;
  /** Fifties, hundreds, five-fors, ten-fors and hat-tricks (team index 0 home, 1 away). */
  milestones?: Milestone[];
  /** Feats toward nicknames, key "team|name" (team index 0 home, 1 away). */
  feats?: Record<string, PlayerFeats>;
  /** The skills each player used most, key "team|name" (team index 0 home, 1 away). */
  skills?: SkillUse;
  /** Who stood in the match, and their mistakes and reviews. */
  umpires?: [Umpire, Umpire];
  decisions?: UmpireLog[];
  /** Who got hurt, and for how long. */
  injuries?: MatchInjury[];
  /** What the manager's team talks at stumps added up to for each player (by id). */
  talked?: Record<string, number>;
}

/** Every match with a result, or still to come, in the season: the Shield and Australia's Tests. */
export const findFixture = (s: Season, id: string): Fixture | undefined => s.fixtures.find((f) => f.id === id) ?? s.intl?.tests.find((f) => f.id === id);

/** A side by team number: the states are 0-5, the Test nations follow (nations.ts). */
export const sideOf = (team: number): StateSide => (isNation(team) ? nationOf(team) : STATES[team]);

/** Short: everyone once, no dates. Full: home and away on a dated calendar. */
export type SeasonMode = 'short' | 'full';

export interface Season {
  /** Missing in saves from before the full-length season: short. */
  mode?: SeasonMode;
  /** The year a full-length season starts in (2026 for 2026-27). */
  startYear?: number;
  /** Breaks and tours on the calendar, in date order (full-length season). */
  events?: CalendarEvent[];
  /** Players who can't play: with Australia (full-length season), or injured. */
  absences?: Absence[];
  /** Test cricket: the nations, their reputations and squads, and Australia's Tests (full-length season). */
  intl?: International;
  seed: number;
  /** The manager's team: a state (0-5), or Australia (AUS_TEAM). */
  managed: number;
  squads: Squad[];
  fixtures: Fixture[];
  /** Index into fixtures of the next match to play. */
  current: number;
  champion?: number;
  /** Batting partnerships: how well pairs of team-mates bat together (0..1), key from pairKey (player ids). */
  rapport?: Record<string, number>;
  /** Bowling partnerships: how well pairs of team-mates bowl in tandem (0..1), key from pairKey (player ids). */
  bowlRapport?: Record<string, number>;
  /** The manager's captain and keeper last match (ids): the default next time. */
  roles?: { captainId?: string; keeperId?: string };
  /** The manager's planned line-ups (squad page). */
  lineups?: Lineups;
  /** The side the manager last sent out: the default for the next match. */
  lastXI?: Lineup;
  /** Season number (1 = the first). */
  year?: number;
  /** Past champions. */
  history?: { year: number; champion?: number }[];
  /** The review of the season just finished. */
  review?: SeasonReview;
  /** Rounds whose development block has run (the final is two past the last league round). */
  developed?: number[];
  /** CA is weighted to the position (players from older saves have been refitted to it). */
  caPosition?: boolean;
  /** Players' figures from last season are kept with them (`dev.last`). Missing in saves from before they were. */
  lastKept?: boolean;
  /** The manager's coaching staff and this off-season's candidates (from the second season). */
  coaching?: CoachingStaff;
  /** Contracts, offers and the off-season window. */
  market?: Market;
  /** The manager's club: money and facilities (a state only). */
  finance?: Finance;
  /** The manager's scouts, shortlist and what they know of other players (a state only). */
  scouting?: Scouting;
  /** Coaches at the other states, for the manager to approach. */
  rivalStaff?: Coach[];
  /** This season's contract talks with coaches and scouts, by id. */
  talks?: Record<string, StaffTalk>;
  /** The states' second XIs and their matches. */
  second?: SecondXI;
  /** All-time records from the seasons before this one (read them with recordBook). */
  book?: SavedBook;
  /** Press conferences, and the morale of the manager's squad (media.ts). */
  media?: Media;
  /** How each batter has got out in earlier seasons (read it with batRecord). */
  batLog?: BatLog;
}

export interface TableRow {
  team: number;
  played: number;
  won: number;
  lost: number;
  drawn: number;
  batBonus: number;
  bowlBonus: number;
  points: number;
  /** Runs per wicket scored / runs per wicket conceded. */
  quotient: number;
}

const ROUND_MONTHS = [10, 11, 12, 2, 3];

/** Six sides, each plays the others once: the circle method. */
function roundRobin(n: number): [number, number][][] {
  const ids = [...Array(n).keys()];
  const rounds: [number, number][][] = [];
  for (let r = 0; r < n - 1; r++) {
    const pairs: [number, number][] = [];
    for (let i = 0; i < n / 2; i++) {
      const a = ids[i];
      const b = ids[n - 1 - i];
      pairs.push((r + i) % 2 === 0 ? [a, b] : [b, a]);
    }
    rounds.push(pairs);
    ids.splice(1, 0, ids.pop()!);
  }
  return rounds;
}

/** In a single round robin, share the home matches out: everyone hosts two or three of their five. */
const evenHomes = (once: [number, number][][]): [number, number][][] =>
  once.map((pairs, r) => pairs.map(([a, b], i) => (((r + i) % 2 === 0) === ((i ? i : r) % 2 === 0) ? [a, b] : [b, a])));

/**
 * A home-and-away draw: who hosts first in each pairing is drawn at random
 * until nobody has more than two home or away matches in a row (or the fairest
 * draw found), then the second half repeats the first with the venues swapped.
 */
function homeAndAway(once: [number, number][][], rng: Rng): [number, number][][] {
  const swap = ([a, b]: [number, number]): [number, number] => [b, a];
  let best: [number, number][][] = [];
  let bestRun = Infinity;
  for (let i = 0; i < 500 && bestRun > 2; i++) {
    const half = once.map((pairs) => pairs.map((p) => (rng.next() < 0.5 ? p : swap(p))));
    const all = [...half, ...half.map((pairs) => pairs.map(swap))];
    let longest = 0;
    for (let t = 0; t < once.length + 1; t++) {
      let run = 0, last = false;
      all.forEach((pairs, r) => {
        const home = pairs.some(([h]) => h === t);
        run = r > 0 && home === last ? run + 1 : 1;
        last = home;
        longest = Math.max(longest, run);
      });
    }
    if (longest < bestRun) { best = all; bestRun = longest; }
  }
  return best;
}

export const modeOf = (s: Season): SeasonMode => s.mode ?? 'short';
/** League rounds before the final (also how many league matches each side plays). */
export const leagueRounds = (s: Season): number => (modeOf(s) === 'full' ? FULL_ROUNDS : 5);

/** The Shield's pink-ball round: the first after the Big Bash break, as in 2026-27. */
export const PINK_ROUND = 7;
/**
 * Make the pink-ball round of a full season day-night. Victoria play theirs at
 * the MCG, as in real life. In an older save the round stays as it was once
 * any of it has been played; `live` is a match tossed for or in progress.
 */
export function ensurePinkRound(season: Season, live?: string): Season {
  if (season.mode !== 'full') return season;
  const round = season.fixtures.filter((f) => f.round === PINK_ROUND && !f.final);
  if (round.every((f) => f.dayNight) || round.some((f) => f.result || f.id === live)) return season;
  return { ...season, fixtures: season.fixtures.map((f) => (round.includes(f) ? { ...f, dayNight: true, ground: f.ground === 'junction' ? 'mcg' : f.ground } : f)) };
}

export function newSeason(seed: number, managed: number, opts: { mode?: SeasonMode; startYear?: number } = {}): Season {
  const full = opts.mode === 'full';
  const startYear = opts.startYear ?? FIRST_SEASON_YEAR;
  const rng = createRng(deriveSeed(seed, 'season'));
  const used = new Set<string>();
  const squads = STATES.map((st) => generateSquad(st.name, st.short, deriveSeed(seed, st.id), used, Math.round(rng.gauss() * 5)));
  const order = [...STATES.keys()].sort(() => rng.next() - 0.5);
  const fixtures: Fixture[] = [];
  const once = roundRobin(6);
  // Full length: the second half repeats the first with home and away swapped.
  const rounds = full ? homeAndAway(once, rng) : evenHomes(once);
  rounds.forEach((pairs, r) => pairs.forEach(([a, b], i) => {
    const home = order[a];
    const away = order[b];
    const base = { id: `r${r + 1}m${i + 1}`, round: r + 1, home, away, ground: STATES[home].ground };
    if (full) {
      const d = matchDates(startYear, r + 1, rng);
      fixtures.push({ ...base, month: monthOf(d.from), start: d.from, end: d.to });
    } else fixtures.push({ ...base, month: ROUND_MONTHS[r] });
  }));
  // The manager's match first in each round.
  fixtures.sort((x, y) => x.round - y.round || Number(involves(y, managed)) - Number(involves(x, managed)));
  if (full) seedNationalPlayers(squads, deriveSeed(seed, 'national'), used);
  const season = ensureSeasonDev({ ...(full ? { mode: 'full' as const, startYear, events: seasonEvents(startYear) } : {}), seed, managed, squads, fixtures, current: 0, year: 1, caPosition: true });
  return ensureClub(full ? ensureInternational(ensurePinkRound(season)) : season);
}

export const involves = (f: Fixture, team: number) => f.home === team || f.away === team;

export function formatOf(f: Fixture): MatchFormat {
  return f.final || f.test ? FIVE_DAY : FOUR_DAY;
}

export interface MatchSetup {
  ground: Ground;
  pitch: PitchConditions;
  weather: Weather[];
  format: MatchFormat;
  /** Start and sunset, if it's a day-night match. */
  dayNight?: DayNight;
}

/**
 * How much the pink ball in poor light troubles Shield batters, against a Test.
 * Fitted, not measured: at the Test setting they made far too few runs.
 */
const SHIELD_GLARE = 0.3;

/** Pitch and weather for a fixture (fixed by the season seed). */
export function setupFor(season: Season, f: Fixture): MatchSetup {
  const ground = groundFor(season, f);
  const seed = deriveSeed(season.seed, f.id);
  const format = formatOf(f);
  const light = f.dayNight ? dayNightAt(ground, f.month) : undefined;
  const dayNight = light && !f.test ? { ...light, glare: SHIELD_GLARE } : light;
  return { ground, pitch: preparePitch(ground, f.month, seed, dayNight && f.test ? PINK_TEST_GRASS : 0), weather: weatherPlan(ground, f.month, format.days ?? 4, seed, !!dayNight), format, ...(dayNight ? { dayNight } : {}) };
}

/** Spinners worth picking for this pitch. */
export const spinnersFor = (p: PitchConditions) => (p.dustiness > 0.35 ? 2 : p.grassCover > 0.75 ? 0 : 1);

/** The toss: the captain who wins bats first unless it's green and overcast. In a day-night match they want to bowl, not bat, under lights: it takes more to make them bowl first. */
export function tossDecision(setup: MatchSetup): 'bat' | 'bowl' {
  const p = setup.pitch;
  const w = setup.weather[0];
  const bowlFirst = p.grassCover + p.moisture * 0.8 + w.cloudCover * 0.5 + (w.humidity - 0.5) * 0.5;
  return bowlFirst > (setup.dayNight ? 1.45 : 1.25) ? 'bowl' : 'bat';
}

/** How the manager's matches have gone, oldest first: 1 won, 0 drawn, -1 lost. Each past title counts as two wins. */
export function managerResults(season: Season): number[] {
  const titles = (season.history ?? []).flatMap((h) => (h.champion === season.managed ? [1, 1] : []));
  return [...titles, ...season.fixtures.filter((f) => f.result && involves(f, season.managed)).map((f) => (f.result!.winner < 0 ? 0 : (f.result!.winner === 0 ? f.home : f.away) === season.managed ? 1 : -1))];
}

/**
 * Start a match. `teams` are [home XI, away XI]; `tossWinner` 0 or 1 and
 * their choice decide who bats first.
 */
export function startFixture(season: Season, f: Fixture, teams0: [Team, Team], toss: { winner: 0 | 1; choice: 'bat' | 'bowl' }, opts: { managedIndex?: number; keepReplays?: boolean } = {}): MatchState {
  const setup = setupFor(season, f);
  // On the day: Consistency decides how far a player strays from their form, good day or bad.
  const dayRng = createRng(deriveSeed(season.seed, `day-${season.year ?? 1}-${f.id}`));
  const swing = (p: Team['players'][number]) => (20 - (p.dev?.personality.consistency ?? 10)) / 19;
  // A good home crowd gets behind the side: up to a point of form, and bowlers a touch surer of themselves.
  const crowd = f.test ? undefined : homeCrowd(season, f);
  const lift = crowd === undefined ? 0 : crowdLift(crowd, modeOf(season));
  // What the manager has said in the press, as the players feel it.
  const morale = (i: number, p: Team['players'][number]) => ((i ? f.away : f.home) === season.managed ? moraleOf(season, p.id) : 0);
  const teams = teams0.map((t, i) => ({ ...t, players: t.players.map((p) => ({ ...p, form: Math.max(1, Math.min(20, Math.round(p.form + (i ? 0 : lift) + moraleForm(morale(i, p)) + dayRng.gauss() * 3 * swing(p)))) })) })) as [Team, Team];
  const battingFirst = (toss.choice === 'bat' ? toss.winner : 1 - toss.winner) as 0 | 1;
  const m = newMatch(teams, setup.pitch, setup.weather[0], deriveSeed(season.seed, `match-${f.id}`), {
    brand: f.test ? nationOf(f.home).ball : 'Kookaburra', battingFirst, format: setup.format, dayNight: setup.dayNight, rope: setup.ground.rope, crowd: f.test ? undefined : crowd ?? BASE_DAY, managed: opts.managedIndex ?? -1, weatherPlan: setup.weather,
    keepReplays: opts.keepReplays, venue: `${setup.ground.name}, ${setup.ground.city}`, bigMatch: !!f.final,
    umpires: pickUmpires(deriveSeed(season.seed, `umpires-${season.year ?? 1}-${f.id}`), !!f.test, f.test ? [nationOf(f.home).id, nationOf(f.away).id] : []), drs: !!f.test,
    injuries: { untilOver: f.test ? 0 : (f.final ? 3 : 2) * OVERS_PER_DAY }, risk: matchRisks(season, f, teams.flatMap((t) => [...t.players, ...(t.reserves ?? [])])),
  });
  // Partnerships built up over earlier matches (by name for the engine).
  const byName = (from: Record<string, number> | undefined) => {
    const out: Record<string, number> = {};
    for (const t of teams.map((x) => [...x.players, ...(x.reserves ?? [])])) for (const a of t) for (const b of t) {
      const r = from?.[pairKey(a.id, b.id)];
      if (a.id < b.id && r) out[pairKey(a.name, b.name)] = r;
    }
    return out;
  };
  m.rapport = byName(season.rapport);
  m.bowlRapport = byName(season.bowlRapport);
  if (opts.managedIndex !== undefined) m.respect = clamp(coachRespect(managerResults(season)) + mediaOf(season).standing, 0.1, 0.97);
  // Bowlers in form come in with their tails up (and Consistency again on the day).
  for (const t of teams) for (const p of t.players) {
    const bf = p.dev?.bowlForm ?? 10;
    const c = 0.5 + 0.022 * (bf - 10) + dayRng.gauss() * 0.06 * swing(p) + (t === teams[0] ? 0.03 * lift : 0) + moraleConfidence(morale(t === teams[0] ? 0 : 1, p));
    m.condition[p.id] = { ...(m.condition[p.id] ?? { energy: 1 }), confidence: Math.max(0.2, Math.min(0.8, c)) };
  }
  // Workload: a bowler who sent down a lot of overs in their last match starts this one short of a gallop.
  // With a calendar, a longer gap between matches means fresher legs (fully fresh after a fortnight off).
  const last = datesOf(f) ? lastOversByDate(season, f) : lastOversByRound(season, f);
  for (const t of teams) for (const p of t.players) {
    const { overs, tired } = last(p.name);
    if (overs > 35) m.condition[p.id] = { ...(m.condition[p.id] ?? { energy: 1 }), energy: 1 - tired * Math.min(0.25, (overs - 35) * 0.012 * (1.4 - p.physical.stamina / 20)) };
  }
  return m;
}

type LastOvers = (name: string) => { overs: number; tired: number };
const oversIn = (f: Fixture, name: string) => (f.result?.innings ?? []).reduce((n, inn) => n + (inn.figures[name]?.balls ?? 0) / 6, 0);

/** Overs a player bowled in their side's previous match of a season without dates. */
function lastOversByRound(season: Season, f: Fixture): LastOvers {
  const prev = [f.home, f.away].map((t) => season.fixtures.filter((x) => x.result && x.round < f.round && involves(x, t)).sort((a, b) => b.round - a.round)[0]).filter(Boolean);
  return (name) => ({ overs: Math.max(0, ...prev.map((x) => oversIn(x, name))), tired: 1 });
}

/** Overs a player bowled in their own last match, for state or country, and how much of that is still in their legs (0-1). */
function lastOversByDate(season: Season, f: Fixture): LastOvers {
  const now = f.start!;
  const recent = [...season.fixtures, ...(season.intl?.tests ?? [])].filter((x) => x.result && x.end && x.end < now && daysBetween(x.end, now) - 1 < 14).sort((a, b) => b.end!.localeCompare(a.end!));
  return (name) => {
    const x = recent.find((r) => r.result!.teams.some((t) => t.includes(name)) || oversIn(r, name) > 0);
    return x ? { overs: oversIn(x, name), tired: Math.min(1, (14 - (daysBetween(x.end!, now) - 1)) / 8) } : { overs: 0, tired: 0 };
  };
}

export type CoinFace = 'heads' | 'tails';

/** How the coin lands for a fixture. The home captain tosses and the away captain calls. */
export function tossCoin(season: Season, f: Fixture): CoinFace {
  return createRng(deriveSeed(season.seed, `toss-${f.id}`)).next() < 0.5 ? 'heads' : 'tails';
}

/** What an AI away captain calls. */
export function aiTossCall(season: Season, f: Fixture): CoinFace {
  return createRng(deriveSeed(season.seed, `toss-call-${f.id}`)).next() < 0.5 ? 'heads' : 'tails';
}

/** The toss with the away captain's call: who won it (0 home, 1 away) and how the coin fell. */
export function callToss(season: Season, f: Fixture, call: CoinFace): { coin: CoinFace; call: CoinFace; winner: 0 | 1 } {
  const coin = tossCoin(season, f);
  return { coin, call, winner: call === coin ? 1 : 0 };
}

/** The whole toss for a match between AI captains: the away captain calls, the winner chooses. */
export function tossFor(season: Season, f: Fixture): { winner: 0 | 1; choice: 'bat' | 'bowl' } {
  return { winner: callToss(season, f, aiTossCall(season, f)).winner, choice: tossDecision(setupFor(season, f)) };
}

/** The manager's side from their last match, in batting order. */
export function lastSide(season: Season): Lineup | undefined {
  if (season.lastXI) return season.lastXI;
  // Saves from before it was kept: from the last scorecard (`roles` says the manager picked that side).
  if (!season.roles) return undefined;
  const mine = (season.intl && isNation(season.managed) ? season.intl.tests : season.fixtures).filter((f) => f.result && involves(f, season.managed));
  const f = mine[mine.length - 1];
  if (!f) return undefined;
  const side = f.home === season.managed ? 0 : 1;
  // The eleven who finished it (anyone replaced through injury is listed after them), as they batted.
  const eleven = f.result!.teams[side].slice(0, SIDE);
  const batted = (f.result!.innings.find((n) => n.battingTeam === side)?.order ?? []).filter((n) => eleven.includes(n));
  const names = [...new Set([...batted, ...eleven])];
  const ids = names.map((n) => squadOf(season, season.managed).players.find((p) => p.name === n)?.id).filter((x): x is string => !!x);
  return ids.length ? { id: 'last', name: 'Last match', slots: Array.from({ length: SIDE }, (_, i) => ids[i] ?? null), ...season.roles } : undefined;
}

/** The side match day starts from: last match's, unless the starred line-up has been changed since. Undefined = the selectors pick. */
export function matchDayLineup(season: Season): Lineup | undefined {
  const starred = season.lineups?.list.find((l) => l.id === season.lineups!.first);
  return (season.lineups?.changed ? starred : undefined) ?? lastSide(season) ?? starred;
}

/** Remember the side the manager is sending out, for next time. */
export function keepSide(season: Season, team: Team): Season {
  const order = team.order ?? team.players.map((p) => p.id);
  const lastXI: Lineup = {
    id: 'last', name: 'Last match', slots: Array.from({ length: SIDE }, (_, i) => order[i] ?? null), captainId: team.captainId, keeperId: team.keeperId,
    batRoles: team.batRoles, bowlRoles: team.bowlRoles, reserves: team.reserves?.map((p) => p.id),
  };
  return { ...season, lastXI, ...(season.lineups ? { lineups: { ...season.lineups, changed: undefined } } : {}) };
}

/** The AI selectors' XI for a fixture. */
export function aiXI(season: Season, f: Fixture, team: number): Team {
  const squad = squadOf(season, team), unavailable = unavailableFor(season, f);
  const xi = pickXI(squad, { spinners: spinnersFor(setupFor(season, f).pitch), unavailable });
  return { ...xi, reserves: pickReserves(squad, xi.players.map((p) => p.id), unavailable) };
}

/** Bonus points from a side's first innings (batting) and the other side's (bowling). */
export function bonusPoints(innings: InningsSummary[], team: number) {
  const own = innings.find((x) => x.battingTeam === team);
  const theirs = innings.find((x) => x.battingTeam !== team);
  const bat = own?.at100 ? Math.max(0, own.at100.runs - 200) * 0.01 : 0;
  const bowl = theirs?.at100 ? theirs.at100.wickets * 0.1 : 0;
  return { bat: Math.round(bat * 100) / 100, bowl: Math.round(bowl * 10) / 10 };
}

/** Record a finished match against its fixture. */
export function resultFrom(m: MatchState): FixtureResult {
  const innings = m.summaries.map((s) => ({ ...s }));
  const injuries = matchInjuries(m);
  return {
    text: m.result ?? 'Match drawn', winner: m.winner ?? -1, tie: m.result === 'Match tied', innings,
    bonus: [bonusPoints(innings, 0), bonusPoints(innings, 1)],
    // Everyone who played, those who went off injured included.
    teams: [0, 1].map((t) => [...m.teams[t].players, ...(m.hurt ?? []).filter((h) => h.team === t)].map((p) => p.name)) as [string[], string[]],
    together: m.together,
    milestones: m.milestones,
    feats: matchFeats(m),
    skills: matchSkills(m),
    ...(m.umpires ? { umpires: m.umpires, decisions: m.decisions ?? [] } : {}),
    ...(injuries ? { injuries } : {}),
    ...(m.talked ? { talked: m.talked } : {}),
  };
}

/** Play a whole match between two AI sides. `onOver` can yield (for a worker or UI). */
export function simulateFixture(season: Season, f: Fixture): FixtureResult {
  const teams: [Team, Team] = [aiXI(season, f, f.home), aiXI(season, f, f.away)];
  let m = startFixture(season, f, teams, tossFor(season, f));
  for (let i = 0; i < 700 && !m.result; i++) m = playNextOver(m, {});
  return resultFrom(m);
}

/** The points table, sorted: points, then quotient. */
export function table(season: Season): TableRow[] {
  const rows: TableRow[] = STATES.map((_, i) => ({ team: i, played: 0, won: 0, lost: 0, drawn: 0, batBonus: 0, bowlBonus: 0, points: 0, quotient: 0 }));
  const forAgainst = STATES.map(() => ({ rf: 0, wf: 0, ra: 0, wa: 0 }));
  for (const f of season.fixtures) {
    if (f.final || !f.result) continue;
    const r = f.result;
    const sides = [f.home, f.away];
    sides.forEach((team, k) => {
      const row = rows[team];
      row.played++;
      const b = r.bonus[k];
      row.batBonus += b.bat;
      row.bowlBonus += b.bowl;
      if (r.tie) { row.drawn++; row.points += 3; } else if (r.winner === -1) { row.drawn++; row.points += 1; } else if (r.winner === k) { row.won++; row.points += 6; } else row.lost++;
      row.points += b.bat + b.bowl;
      for (const inn of r.innings) {
        if (inn.battingTeam === k) { forAgainst[team].rf += inn.runs; forAgainst[team].wf += inn.wickets; } else { forAgainst[team].ra += inn.runs; forAgainst[team].wa += inn.wickets; }
      }
    });
  }
  rows.forEach((row, i) => {
    const fa = forAgainst[i];
    const rpwFor = fa.rf / Math.max(1, fa.wf);
    const rpwAg = fa.ra / Math.max(1, fa.wa);
    row.quotient = rpwAg > 0 ? rpwFor / rpwAg : 0;
    row.points = Math.round(row.points * 100) / 100;
    row.batBonus = Math.round(row.batBonus * 100) / 100;
    row.bowlBonus = Math.round(row.bowlBonus * 10) / 10;
  });
  return rows.sort((a, b) => b.points - a.points || b.quotient - a.quotient);
}

/** Once the round robin is done, add the final (top two, at the top side's ground). */
export function addFinalIfDue(season: Season): Season {
  const league = season.fixtures.filter((f) => !f.final);
  if (league.some((f) => !f.result) || season.fixtures.some((f) => f.final)) return season;
  const t = table(season);
  const home = t[0].team;
  const away = t[1].team;
  const base = { id: 'final', round: leagueRounds(season) + 1, home, away, ground: STATES[home].ground, final: true };
  if (modeOf(season) !== 'full') return { ...season, fixtures: [...season.fixtures, { ...base, month: 3 }] };
  const d = finalDates(season.startYear ?? FIRST_SEASON_YEAR);
  return { ...season, fixtures: [...season.fixtures, { ...base, month: monthOf(d.from), start: d.from, end: d.to }] };
}

/** Record a result, move on, and crown the champion after the final (a draw goes to the home side). */
export function recordResult(season: Season, fixtureId: string, r: FixtureResult): Season {
  if (isTestId(season, fixtureId)) { const t = recordTest(season, fixtureId, r), f = findFixture(t, fixtureId); return f ? mediaAfterResult(t, f) : t; }
  const fixtures = season.fixtures.map((f) => (f.id === fixtureId ? { ...f, result: r } : f));
  let s: Season = { ...season, fixtures };
  const fx = fixtures.find((f) => f.id === fixtureId);
  if (fx) s = recordInjuries(afterResult(s, fx, r), fx, r);
  const fin = s.fixtures.find((f) => f.final && f.result);
  if (fin) s.champion = fin.result!.winner === 1 ? fin.away : fin.home;
  // Win the Shield with a state, and the Australia job is there whenever you want it.
  if (s.intl && s.champion === s.managed) s.intl = { ...s.intl, unlocked: true };
  s = addFinalIfDue(s);
  s.current = s.fixtures.findIndex((f) => !f.result);
  if (s.current < 0) s.current = s.fixtures.length;
  if (fx) s = mediaAfterResult(clubAfterResult(season, s, fx), fx);
  return coverShortages(s.intl ? refreshCallUps(s) : s);
}

/** Into the off-season: development, ageing, retirements, contracts that have run out and a new fixture list, with the window open for free agents. */
export function startOffSeason(season: Season): Season {
  const next = { ...endSeason(season, (seed) => newSeason(seed, season.managed, { mode: season.mode, startYear: (season.startYear ?? FIRST_SEASON_YEAR) + 1 })), book: closeBook(season), ...(season.media ? { media: rolloverMedia(season) } : {}) };
  const rolled = season.intl ? rolloverInternational(season, next) : next;
  return { ...rolled, batLog: closeBatLog(season, rolled) };
}
/** Straight to the next season, with the whole off-season played out. */
export const nextSeason = (season: Season): Season => closeWindow(startOffSeason(season));

/** Fixtures in the same round as the manager's next match, played by AI sides. */
export function otherMatchesInRound(season: Season, round: number): Fixture[] {
  return season.fixtures.filter((f) => f.round === round && !f.result && !involves(f, season.managed));
}

/** Short label for the bowling attack, e.g. "3 seam, 1 spin". */
export function attackLabel(t: Team): string {
  const spin = t.players.filter((p) => isSpin(p.bowlStyle) && p.role.bowling && !p.role.bowling.toLowerCase().includes('part-time')).length;
  return `${spin} spinner${spin === 1 ? '' : 's'}`;
}
