/**
 * The second XI: each state's grade side, where first-class players come from.
 *
 * - Eleven players a state, there when a game starts and topped back up to
 *   eleven every off-season. Most are 17 to 23 and well short of the first
 *   squad. Only a handful (PROSPECTS) have the potential to get past 100; the
 *   rest never will, and a few are older club players who stay under
 *   SENIOR_CEILING.
 * - They play the other states' second XIs in every league round. Those matches
 *   aren't bowled ball by ball: scores and wickets are drawn from the players'
 *   ratings, so the better ones stand out over a season, not every week.
 * - Playing there is worth more to a youngster than sitting on the first
 *   squad's bench, and less than a first-class match (SECOND_XI_PLAYED).
 * - A promoted player joins the first squad on a rookie deal, outside the salary
 *   cap. Nobody replaces them until the next intake.
 * - Youth contracts end with the season in which a player is LAST_YOUTH_AGE.
 *   They sign a professional deal, here or elsewhere (contracts.ts), or are let
 *   go, unless they're ordinary enough to settle in as one of the older players.
 * - First-squad players the manager isn't using can be sent down to play here
 *   (`sendDown`). They stay on their contracts and can be called back any time.
 * - Nothing else fills a squad. AI clubs promote when they need to (and when a
 *   youngster is ready); the manager has to do it themselves.
 */
import { type BowlerStyle, isSpin } from '../bowling/bowler.ts';
import { clamp } from '../physics/math.ts';
import { type Rng, createRng, deriveSeed } from '../physics/rng.ts';
import { type Archetype, type Lean, generatePlayer } from '../players/generate.ts';
import { type Player, battingRating, bowlingRating } from '../players/player.ts';
import { ageOneYear, developBlock, retires, roleForm, withDevelopment } from '../players/development.ts';
import { type Absence, outOf, seasonDate, unavailableFor } from './calendar.ts';
import { MAX_SQUAD, ROOKIE_SALARY } from './contracts.ts';
import { type YouthLean, homeSurface, youthLean } from './homepitch.ts';
import { prospect } from './international.ts';
import { AUS_TEAM, nationOf } from './nations.ts';
import { australianName } from './names.ts';
import { type Fixture, type Season, STATES, involves } from './shield.ts';
import { defaultOrder } from './squads.ts';

export const SECOND_SIZE = 11;
/** Youth contracts end with the season in which a player is this old. */
export const LAST_YOUTH_AGE = 23;
/** The older players never get past this. */
export const SENIOR_CEILING = 80;
/** Second XI cricket as a share of a first-class match, for development. */
export const SECOND_XI_PLAYED = 0.6;
/** Fewest and most players with a future (PA over 100) in a side after an intake. */
export const PROSPECTS: [number, number] = [3, 5];
/** New faces every off-season, at least: the least promising make way. */
export const MIN_INTAKE = 3;
/** Most first-squad players in the second XI at once. */
export const MAX_SENT_DOWN = 5;
/** Everyone knows how good the older players are: their potential is hardly a guess. */
const KNOWN_SEASONS = 4;
/** AI clubs start a season with at least this many players, if their second XI can supply them. */
const AI_SQUAD = 19;

/** A player's season in the second XI competition. */
export interface SecondStats { matches: number; inns: number; notOuts: number; runs: number; hs: number; hsNotOut: boolean; fifties: number; hundreds: number; balls: number; conceded: number; wickets: number; bestW: number; bestR: number; fiveW: number }
export interface SecondSide {
  players: Player[];
  /** This season's figures, by player id. */
  stats: Record<string, SecondStats>;
  /** Last season's, for the off-season when there's nothing else to go on. */
  last: Record<string, SecondStats>;
}
export interface SecondInnings { /** 0 home, 1 away. */ side: 0 | 1; runs: number; wickets: number; declared?: boolean }
export interface SecondResult { round: number; home: number; away: number; /** 0 home, 1 away, -1 draw. */ winner: number; text: string; innings: SecondInnings[]; /** The best performances, home then away. */ best: [string[], string[]] }
export interface SecondXI { sides: SecondSide[]; results: SecondResult[] }

const newStats = (): SecondStats => ({ matches: 0, inns: 0, notOuts: 0, runs: 0, hs: 0, hsNotOut: false, fifties: 0, hundreds: 0, balls: 0, conceded: 0, wickets: 0, bestW: 0, bestR: 0, fiveW: 0 });
export const secondBatAvg = (s: SecondStats): number | null => (s.inns > s.notOuts ? s.runs / (s.inns - s.notOuts) : null);
export const secondBowlAvg = (s: SecondStats): number | null => (s.wickets ? s.conceded / s.wickets : null);

// ---------------------------------------------------------------- who is in it
type Place = 'keeper' | 'batter' | 'allRounder' | 'pace' | 'spin';
const PLACES: [Place, number][] = [['keeper', 1], ['batter', 4], ['pace', 3], ['spin', 1], ['allRounder', 2]];
const placeOf = (p: Player): Place => (p.fielding.keeping >= 13 ? 'keeper' : p.role.kind === 'batter' ? 'batter' : p.role.kind === 'allRounder' ? 'allRounder' : isSpin(p.bowlStyle) ? 'spin' : 'pace');
const ARCHETYPES: Record<Place, Archetype[]> = {
  keeper: ['keeper'],
  batter: ['opener', 'opener', 'topOrder', 'middleOrder', 'anchor', 'strokeMaker', 'hitter'],
  allRounder: ['fastMedium', 'medium', 'offSpin', 'strokeMaker', 'middleOrder'],
  pace: ['fast', 'fastMedium', 'fastMedium', 'medium'],
  spin: ['offSpin', 'offSpin', 'legSpin'],
};
type Kind = 'prospect' | 'youngster' | 'senior';
const hasFuture = (p: Player) => (p.dev?.pa ?? p.ca) > 100;
const isSenior = (p: Player) => p.age > LAST_YOUTH_AGE;

interface Intake { season: Season; used: Set<string>; /** What the home pitch brings through. */ lean?: YouthLean; seed: number }

const mergeLean = (a: Lean = {}, b: Lean = {}): Lean => { const out = { ...a }; for (const [k, v] of Object.entries(b)) out[k] = (out[k] ?? 0) + v; return out; };
/** One new second XI player. */
function newcomer(kind: Kind, place: Place, age: number, rng: Rng, seed: number, x: Intake): Player {
  const from = ARCHETYPES[place];
  const pickAt = rng.next();
  const archetype = place === 'pace' && x.lean ? (pickAt < x.lean.fast ? 'fast' : from[1 + Math.floor(((pickAt - x.lean.fast) / (1 - x.lean.fast)) * (from.length - 1)) % (from.length - 1)]) : from[Math.floor(pickAt * from.length) % from.length];
  const years = age - 17;
  const allRounder = place === 'allRounder';
  const bowlStyle = allRounder ? (['medium', 'fastMedium', 'offSpin'] as BowlerStyle[])[Math.floor(rng.next() * 3) % 3] : undefined;
  const bowls = allRounder ? bowlStyle! : place === 'pace' || place === 'spin' ? archetype as BowlerStyle : undefined;
  const by = x.lean?.boost;
  const boost = !by || kind === 'senior' ? 0 : bowls ? (isSpin(bowls) ? by.spin : by.pace) * (allRounder ? 0.5 : 1) + (allRounder ? 0.5 * by.batter : 0) : by.batter;
  const ca = Math.round(kind === 'senior' ? 62 + rng.next() * (SENIOR_CEILING - 64)
    : clamp((kind === 'prospect' ? 60 + 7 * years : 52 + 5 * years) + rng.gauss() * 6, 45, 95) + 0.6 * boost);
  let name = australianName(rng);
  for (let k = 0; x.used.has(name) && k < 40; k++) name = australianName(rng);
  x.used.add(name);
  const intl = x.season.intl;
  const country = nationOf(AUS_TEAM);
  let p = generatePlayer(archetype, seed, { ca, name, age, allRounder, bowlStyle, lean: mergeLean(intl && (place === 'pace' || place === 'spin' ? country.bowl : country.bat), bowls && !isSpin(bowls) ? x.lean?.quick : undefined) });
  p = withDevelopment(p, x.seed);
  const dev = p.dev!;
  if (kind === 'senior') return { ...p, dev: { ...dev, pa: Math.max(p.ca, Math.min(SENIOR_CEILING, p.ca + Math.floor(rng.next() * 4))), seasons: KNOWN_SEASONS } };
  if (kind === 'youngster') return { ...p, dev: { ...dev, pa: Math.max(p.ca, Math.round(74 + rng.next() * 22 + boost)) } };
  // Most of them become solid first-class players; now and then there's a gem.
  let pa = 118 + rng.gauss() * 15;
  if (rng.next() < 0.09) pa += 20 + rng.next() * 20;
  p = { ...p, dev: { ...dev, pa: Math.round(clamp(pa, 101, 180)) } };
  // With Test cricket on, the country's reputation decides how good its best youngsters can become.
  if (intl) p = prospect(p, intl.nations[0].reputation, rng);
  return { ...p, dev: { ...p.dev!, pa: Math.round(clamp(p.dev!.pa + boost, 101, 195)) } };
}

/** Bring a side up to eleven. A brand new one has a few older players; later intakes are nearly all youngsters. */
function fillSide(players0: Player[], rng: Rng, x: Intake, fresh: boolean): Player[] {
  const players = [...players0];
  // Every intake has somebody worth watching.
  const already = fresh ? 0 : players.filter(hasFuture).length + 1;
  const target = Math.max(already, PROSPECTS[0] + Math.floor(rng.next() * (PROSPECTS[1] - PROSPECTS[0] + 1)));
  const seniors = 2 + Math.floor(rng.next() * 2);
  for (let i = 0; players.length < SECOND_SIZE; i++) {
    const place = PLACES.find(([k, n]) => players.filter((p) => placeOf(p) === k).length < n)?.[0] ?? 'batter';
    const kind: Kind = players.filter(hasFuture).length < target ? 'prospect' : players.filter(isSenior).length < seniors ? 'senior' : 'youngster';
    const age = kind === 'senior' ? 24 + Math.floor(rng.next() * 8) : 17 + Math.floor(rng.next() * (fresh ? 6 : 3));
    players.push(newcomer(kind, place, age, rng, deriveSeed(x.seed, `second-${i}-${Math.floor(rng.next() * 1e9)}`), x));
  }
  return players;
}

/** Every name in the game: results go by name, so nobody can share one. */
const namesIn = (s: Season): Set<string> => new Set([
  ...s.squads.flatMap((q) => q.players), ...(s.intl?.squads ?? []).flatMap((q) => q.players), ...(s.market?.freeAgents ?? []).map((f) => f.player), ...(s.second?.sides ?? []).flatMap((q) => q.players),
].map((p) => p.name));
/** What a state's home pitch does for the youngsters it brings through. */
const leanOf = (s: Season, t: number): YouthLean => youthLean(homeSurface(s, t));

/** Second XIs for a new game, or a save from before there were any. */
export function ensureSecond(s: Season): Season {
  if (s.second) return s;
  const used = namesIn(s);
  const sides = STATES.map((st, t): SecondSide => {
    const seed = deriveSeed(s.seed, `second-${s.year ?? 1}-${st.id}`);
    return { players: fillSide([], createRng(seed), { season: s, used, lean: leanOf(s, t), seed }, true), stats: {}, last: {} };
  });
  return { ...s, second: { sides, results: [] } };
}

type Boost = (t: number, p: Player) => ((key: string, trained: boolean) => number) | undefined;
export interface AgedSecond {
  /** Still in each second XI. */
  stay: Player[][];
  left: Player[][];
  /** Signed as professionals, by their own club or another. */
  signed: { player: Player; to: number }[];
  /** Good enough to interest somebody, but without a deal. */
  released: { player: Player; from: number }[];
}
/**
 * The off-season for the second XIs of the season just finished: the rest of
 * their training and a year older. `deals` says where those whose youth
 * contracts are up have signed (-1: nowhere).
 */
export function ageSecond(old: Season, deals: Map<string, number>, offBlocks: number, boost: Boost): AgedSecond {
  const year = old.year ?? 1;
  const out: AgedSecond = { stay: [], left: [], signed: [], released: [] };
  old.second!.sides.forEach((side, t) => {
    const left: Player[] = [], stay: Player[] = [];
    for (const p0 of side.players) {
      const rng = createRng(deriveSeed(old.seed, `second-off-${year}-${p0.id}`));
      let p: Player = { ...p0, dev: { ...p0.dev!, changes: {} } };
      if (!isSenior(p)) for (let b = 0; b < offBlocks; b++) p = developBlock(p, { played: SECOND_XI_PLAYED, season: year, coachBoost: boost(t, p) }, rng);
      const was = isSenior(p);
      if (retires(p, rng)) { left.push(p); continue; }
      p = ageOneYear(p, rng);
      const to = deals.get(p.id);
      if (to !== undefined) { if (to < 0) out.released.push({ player: firstClass(p), from: t }); else out.signed.push({ player: firstClass(p), to }); continue; }
      const r = rng.next();
      // Older players drift away; a youngster whose time is up settles in with them only if they're no better.
      const go = was ? r < 0.3 : isSenior(p) ? p.ca > SENIOR_CEILING || r < 0.6 : !hasFuture(p) && r < 0.25;
      if (go) { left.push(p); continue; }
      stay.push(isSenior(p) ? { ...p, dev: { ...p.dev!, pa: Math.max(p.ca, Math.min(p.dev!.pa, SENIOR_CEILING)), seasons: Math.max(p.dev!.seasons, KNOWN_SEASONS) } } : p);
    }
    // Room for the new intake.
    while (stay.length > SECOND_SIZE - MIN_INTAKE) {
      const out1 = [...stay].sort((x, y) => x.dev!.pa - y.dev!.pa)[0];
      stay.splice(stay.indexOf(out1), 1);
      left.push(out1);
    }
    out.stay.push(stay);
    out.left.push(left);
  });
  return out;
}
/** This year's intake, into the season that `next0` is. */
export function intakeSecond(old: Season, next0: Season, aged: AgedSecond): { second: SecondXI; arrivals: Player[][] } {
  const next: Season = { ...next0, intl: old.intl };
  const used = namesIn({ ...next, second: old.second });
  const arrivals: Player[][] = [];
  const sides = old.second!.sides.map((side, t): SecondSide => {
    const stay = aged.stay[t];
    const seed = deriveSeed(old.seed, `intake-${old.year ?? 1}-${t}`);
    const players = fillSide(stay, createRng(seed), { season: next, used, lean: leanOf(old, t), seed }, false);
    arrivals.push(players.slice(stay.length));
    return { players, stats: {}, last: Object.fromEntries(stay.flatMap((p) => (side.stats[p.id] ? [[p.id, side.stats[p.id]]] : []))) };
  });
  return { second: { sides, results: [] }, arrivals };
}
/** Into the first-class game: they bring their form, but the last-five guide is for first-class matches. */
const firstClass = (p: Player): Player => ({ ...p, dev: { ...p.dev!, recent: [], apps: 0 } });

// ---------------------------------------------------------------- promotion
/** Players of a squad who can play in a fixture. */
export const fitFor = (s: Season, t: number, f: Fixture | undefined): number => {
  const out = new Set(f ? unavailableFor(s, f) : []);
  return s.squads[t].players.filter((p) => !out.has(p.id)).length;
};
const nextOf = (s: Season, t: number) => s.fixtures.find((f) => !f.result && involves(f, t));

/** Why a player can't be promoted now, if they can't. A full squad can still go over when it can't raise eleven. */
export const promoteBlock = (s: Season, t: number): string | undefined =>
  (s.squads[t].players.length >= MAX_SQUAD && fitFor(s, t, nextOf(s, t)) >= 11 ? `Your squad already has ${MAX_SQUAD} players.` : undefined);

/** Bring a second XI player into the first squad, on a rookie deal for this season and next, or to the end of their youth contract if that's sooner. */
export function promote(s: Season, t: number, id: string): Season {
  const side = s.second?.sides[t];
  const p0 = side?.players.find((p) => p.id === id);
  if (!side || !p0 || promoteBlock(s, t)) return s;
  const year = s.year ?? 1;
  const p = firstClass(p0);
  const until = year + (isSenior(p) ? 1 : Math.min(1, LAST_YOUTH_AGE - p.age));
  let players = side.players.filter((q) => q !== p0);
  if (!players.length) {
    // The last of them gone: a few club cricketers make up the numbers, so a side can always be raised.
    const seed = deriveSeed(s.seed, `clubmen-${year}-${id}`), rng = createRng(seed);
    const x: Intake = { season: s, used: namesIn(s), seed };
    players = (['batter', 'pace', 'allRounder'] as Place[]).map((place, i) => newcomer('senior', place, 25 + Math.floor(rng.next() * 7), rng, deriveSeed(seed, `${i}`), x));
  }
  return {
    ...s,
    squads: s.squads.map((q, i) => (i === t ? { ...q, players: [...q.players, p], ...(q.players.length ? {} : { captainId: p.id }) } : q)),
    second: { ...s.second!, sides: s.second!.sides.map((q, i) => (i === t ? { ...q, players } : q)) },
    ...(s.market ? { market: { ...s.market, contracts: { ...s.market.contracts, [id]: { salary: ROOKIE_SALARY, until, since: year, rookie: true } } } } : {}),
  };
}

// ---------------------------------------------------------------- sent down
/** The first-squad players a state has in its second XI. */
export const sentDown = (s: Season, t: number): Player[] => {
  const down = new Set((s.absences ?? []).filter((a) => a.reason === 'second').map((a) => a.playerId));
  return down.size ? s.squads[t].players.filter((p) => down.has(p.id)) : [];
};
/** Why a first-squad player can't be sent down now, if they can't. */
export function sendBlock(s: Season, t: number, id: string): string | undefined {
  const down = sentDown(s, t), f = nextOf(s, t);
  if (down.some((p) => p.id === id)) return 'Already with the second XI.';
  if (down.length >= MAX_SENT_DOWN) return `You already have ${MAX_SENT_DOWN} players down there.`;
  const fit = !f || !unavailableFor(s, f).includes(id);
  return fitFor(s, t, f) - Number(fit) < 11 ? 'You need eleven for your next match.' : undefined;
}
/** Send a first-squad player to play for the second XI until they're brought back, or the season ends. */
export function sendDown(s: Season, t: number, id: string): Season {
  if (!s.squads[t].players.some((p) => p.id === id) || sendBlock(s, t, id)) return s;
  const from = seasonDate(s);
  const round = s.fixtures.find((f) => !f.result)?.round ?? 1;
  const a: Absence = from ? { playerId: id, reason: 'second', from, to: '9999-12-31' } : { playerId: id, reason: 'second', from: '', to: '', rounds: [round, 99] };
  return { ...s, absences: [...(s.absences ?? []), a] };
}
export const bringBack = (s: Season, id: string): Season => ({ ...s, absences: (s.absences ?? []).filter((a) => a.reason !== 'second' || a.playerId !== id) });

const worth = (p: Player) => p.ca + (p.age <= LAST_YOUTH_AGE ? 0.4 * Math.max(0, p.dev!.pa - p.ca) : 0);
/** AI clubs before a season: a keeper if they have none, enough players to get through it, and anyone who is ready. */
export function promoteForSeason(s0: Season): Season {
  let s = s0;
  STATES.forEach((_, t) => {
    if (t === s.managed || !s.second) return;
    const pool = () => [...s.second!.sides[t].players].sort((a, b) => worth(b) - worth(a));
    const squad = () => s.squads[t].players;
    if (!squad().some((p) => p.fielding.keeping >= 13)) { const k = pool().filter((p) => p.fielding.keeping >= 13)[0]; if (k) s = promote(s, t, k.id); }
    while (squad().length < AI_SQUAD && pool().length) s = promote(s, t, pool()[0].id);
    // No waiting for a youngster who would already be in the frame.
    const cas = squad().map((p) => p.ca).sort((a, b) => a - b);
    const middle = cas[cas.length >> 1];
    for (const p of pool()) if (squad().length < MAX_SQUAD - 2 && hasFuture(p) && p.ca >= middle - 12) s = promote(s, t, p.id);
  });
  return s;
}
/** AI clubs during a season: call someone up when injuries and Tests leave them without a twelfth man. */
export function coverShortages(s0: Season): Season {
  let s = s0;
  STATES.forEach((_, t) => {
    const f = nextOf(s, t);
    if (t === s.managed || !s.second || !f) return;
    for (let i = 0; i < SECOND_SIZE && fitFor(s, t, f) < 12; i++) {
      const best = [...s.second!.sides[t].players].sort((a, b) => b.ca - a.ca)[0];
      if (!best) return;
      s = promote(s, t, best.id);
    }
  });
  return s;
}

// ---------------------------------------------------------------- their matches
interface Man { id?: string; name: string; bat: number; bowl: number }
interface Line { bat: { runs: number; out: boolean }[]; balls: number; runs: number; wickets: number; /** Best innings with the ball. */ spells: { w: number; r: number }[] }
/** Balls in a four-day match. */
const MATCH_BALLS = 4 * 90 * 6;

/** Who plays: anyone sent down, then the youngsters by potential and the older players last, with a keeper. */
function pickSecond(side: SecondSide, down: Player[]): Player[] {
  const rest = [...side.players].sort((a, b) => Number(isSenior(a)) - Number(isSenior(b)) || b.dev!.pa - a.dev!.pa);
  const all = [...down, ...rest], xi = all.slice(0, SECOND_SIZE);
  const keeps = (p: Player) => p.fielding.keeping >= 13;
  const keeper = all.find(keeps);
  if (keeper && !xi.some(keeps)) xi[xi.length - 1] = keeper;
  return xi;
}
/** The side in batting order, with unnamed club players in for anyone promoted. */
function eleven(players: Player[]): Man[] {
  const by = new Map(players.map((p) => [p.id, p]));
  // A player in form does a little better than their ratings.
  const men: Man[] = (players.length ? defaultOrder(players) : []).map((id) => { const p = by.get(id)!; const f = (roleForm(p) - 10) * 0.05; return { id, name: p.name, bat: battingRating(p) + f, bowl: bowlingRating(p) + f }; });
  while (men.length < SECOND_SIZE) men.push({ name: 'a club player', bat: 5.5, bowl: 6 });
  return men;
}

/** One innings, wicket by wicket: scores from each batter's rating against the attack, wickets shared by the bowlers'. */
function playInnings(bat: Man[], bowl: Man[], lines: Map<Man, Line>, rng: Rng, balls: number, target?: number, declareAt?: number): { runs: number; wickets: number; balls: number; declared: boolean } {
  const attack = [...bowl].sort((a, b) => b.bowl - a.bowl).slice(0, 6);
  const strength = attack.slice(0, 4).reduce((n, m) => n + m.bowl, 0) / 4;
  const weights = attack.map((m) => Math.exp((m.bowl - strength) * 0.18));
  const total = weights.reduce((a, b) => a + b, 0);
  const spells = attack.map(() => ({ w: 0, r: 0, b: 0 }));
  const limit = Math.min(target ?? Infinity, declareAt ?? Infinity);
  // The pitch and the day: some innings are easier than others.
  const day = Math.exp(rng.gauss() * 0.2);
  let runs = 0, wickets = 0, used = 0;
  let over = false;
  bat.forEach((m, i) => {
    if (over) return;
    const mean = 30 * day * Math.exp((m.bat - strength) * 0.14);
    let score = Math.floor(-Math.log(1 - rng.next()) * mean);
    // The last two are in together: one of them is out when the other has nobody left to bat with.
    let out = i < bat.length - 2;
    const room = Math.floor((balls - used) / 1.95);
    if (score >= room) { score = Math.max(0, room); out = false; over = true; }
    if (runs + score >= limit) { score = limit - runs; out = false; over = true; }
    runs += score;
    used += Math.round(score * 1.95) + 4;
    lines.get(m)!.bat.push({ runs: score, out });
    if (i === bat.length - 1 && !over) { out = true; if (rng.next() < 0.5) { const l = lines.get(bat[i - 1])!.bat, b = lines.get(m)!.bat; l[l.length - 1].out = true; b[b.length - 1].out = false; } else { const b = lines.get(m)!.bat; b[b.length - 1].out = true; } }
    if (!out) return;
    wickets++;
    if (rng.next() < 0.05) return;
    let r = rng.next() * total, k = 0;
    while (k < weights.length - 1 && (r -= weights[k]) > 0) k++;
    spells[k].w++;
  });
  used = Math.min(used, balls);
  // Runs off each bowler: their share of the overs, dearer if they're not as good.
  const cost = attack.map((m, k) => weights[k] ** 0.5 * Math.exp((strength - m.bowl) * 0.06) * (0.85 + 0.3 * rng.next()));
  const costs = cost.reduce((a, b) => a + b, 0), shares = weights.reduce((n, w) => n + w ** 0.5, 0);
  attack.forEach((m, k) => {
    const l = lines.get(m)!, sp = spells[k];
    sp.r = Math.round((runs * 0.95 * cost[k]) / costs); sp.b = Math.round((used * weights[k] ** 0.5) / shares);
    l.balls += sp.b; l.runs += sp.r; l.wickets += sp.w; l.spells.push({ w: sp.w, r: sp.r });
  });
  return { runs, wickets, balls: used, declared: declareAt !== undefined && runs >= declareAt };
}

/** A whole match between two second XIs. */
function playMatch(sides: [Man[], Man[]], rng: Rng): { innings: SecondInnings[]; winner: number; margin: string; lines: Map<Man, Line> } {
  const lines = new Map<Man, Line>();
  for (const m of [...sides[0], ...sides[1]]) lines.set(m, { bat: [], balls: 0, runs: 0, wickets: 0, spells: [] });
  const first = (rng.next() < 0.5 ? 0 : 1) as 0 | 1, second = (1 - first) as 0 | 1;
  const innings: SecondInnings[] = [];
  let left = MATCH_BALLS;
  const bat = (side: 0 | 1, target?: number, declareAt?: number) => {
    const r = playInnings(sides[side], sides[1 - side], lines, rng, left, target, declareAt);
    left -= r.balls;
    innings.push({ side, runs: r.runs, wickets: r.wickets, ...(r.declared ? { declared: true } : {}) });
    return r;
  };
  const end = (winner: number, margin: string) => ({ innings, winner, margin, lines });
  const a = bat(first, undefined, 420 + Math.floor(rng.next() * 80));
  if (left <= 60) return end(-1, '');
  const b = bat(second, undefined, a.runs + 150);
  if (left <= 60) return end(-1, '');
  const lead = b.runs - a.runs;
  const c = bat(first, undefined, Math.max(60, 300 + lead));
  if (c.wickets === 10 && c.runs < lead) return end(second, `an innings and ${lead - c.runs} run${lead - c.runs === 1 ? '' : 's'}`);
  if (left <= 60) return end(-1, '');
  const target = c.runs - lead + 1;
  if (target <= 0) return end(-1, '');
  const d = bat(second, target);
  if (d.runs >= target) return end(second, `${10 - d.wickets} wicket${d.wickets === 9 ? '' : 's'}`);
  return d.wickets === 10 && d.runs < target - 1 ? end(first, `${target - 1 - d.runs} run${target - 1 - d.runs === 1 ? '' : 's'}`) : end(-1, '');
}

function addLine(old: SecondStats | undefined, l: Line): SecondStats {
  const s = { ...(old ?? newStats()) };
  s.matches++;
  for (const b of l.bat) {
    s.inns++; s.runs += b.runs; if (!b.out) s.notOuts++;
    if (b.runs > s.hs || (b.runs === s.hs && !b.out)) { s.hs = b.runs; s.hsNotOut = !b.out; }
    if (b.runs >= 100) s.hundreds++; else if (b.runs >= 50) s.fifties++;
  }
  s.balls += l.balls; s.conceded += l.runs; s.wickets += l.wickets;
  for (const x of l.spells) { if (x.w >= 5) s.fiveW++; if (x.w > s.bestW || (x.w === s.bestW && (!s.bestR || x.r < s.bestR))) { s.bestW = x.w; s.bestR = x.r; } }
  return s;
}

/** How well someone did against the usual second XI standard, -0.5 to 1. */
const perfOf = (l: Line): number => {
  const runs = l.bat.reduce((n, b) => n + b.runs, 0) / Math.max(1, l.bat.length);
  return clamp((runs - 24) / 50 + (l.balls >= 60 ? (l.wickets - 3) / 6 : 0), -0.5, 1);
};
const starLine = (m: Man, l: Line): { text: string; value: number }[] => [
  ...l.bat.filter((b) => b.runs >= 50).map((b) => ({ text: `${m.name} ${b.runs}${b.out ? '' : '*'}`, value: b.runs })),
  ...l.spells.filter((x) => x.w >= 4).map((x) => ({ text: `${m.name} ${x.w}/${x.r}`, value: x.w * 22 })),
];

/** How everyone who played for a second XI this round did, by player id. */
export type SecondPerf = Map<string, number>;
/** The second XIs play the same fixtures as the first sides (league rounds). */
export function secondMatches(s0: Season, round: number, fixtures: Fixture[]): { season: Season; perf: SecondPerf } {
  if (!s0.second) return { season: s0, perf: new Map() };
  const year = s0.year ?? 1;
  const results = [...s0.second.results];
  const perf: SecondPerf = new Map();
  const sides = s0.second.sides.map((x) => ({ ...x, stats: { ...x.stats } }));
  for (const f of fixtures) {
    if (f.final) continue;
    const teams = [f.home, f.away] as const;
    const men = teams.map((t) => eleven(pickSecond(sides[t], sentDown(s0, t).filter((p) => (s0.absences ?? []).every((a) => a.playerId !== p.id || a.reason === 'second' || !outOf(a, f)))))) as [Man[], Man[]];
    const m = playMatch(men, createRng(deriveSeed(s0.seed, `second-${year}-${f.id}`)));
    const best = teams.map((t, i) => {
      for (const x of men[i]) {
        if (!x.id) continue;
        const l = m.lines.get(x)!;
        sides[t].stats[x.id] = addLine(sides[t].stats[x.id], l);
        perf.set(x.id, perfOf(l));
      }
      return men[i].filter((x) => x.id).flatMap((x) => starLine(x, m.lines.get(x)!)).sort((a, b) => b.value - a.value).slice(0, 3).map((x) => x.text);
    }) as [string[], string[]];
    results.push({ round, home: f.home, away: f.away, winner: m.winner, text: m.winner < 0 ? 'Match drawn' : `${STATES[teams[m.winner]].name} won by ${m.margin}`, innings: m.innings, best });
  }
  return { season: { ...s0, second: { sides, results } }, perf };
}

/** Second XI form after a match, for the job they do: batting, bowling or both. */
export function secondForm(p: Player, x: number | undefined): Player {
  if (x === undefined) return p;
  const move = (old: number) => clamp(Math.round(old * 0.7 + 0.3 * (10 + 9 * x)), 4, 17);
  return { ...p, form: p.role.kind === 'bowler' ? p.form : move(p.form), dev: { ...p.dev!, bowlForm: p.role.kind === 'batter' ? p.dev!.bowlForm : move(p.dev!.bowlForm) } };
}
/** A block of training for everyone in the second XIs. */
export function trainSecond(s0: Season, round: number, perf: SecondPerf, weight: number, boost: Boost): Season {
  if (!s0.second) return s0;
  const year = s0.year ?? 1;
  const trained = s0.second.sides.map((side, t) => ({
    ...side,
    players: side.players.map((p) => {
      const x = perf.get(p.id);
      // The older players are as good as they'll get.
      if (isSenior(p)) return secondForm(p, x);
      // Left out for someone sent down: only training this week. (With no match on, everyone just trains as usual.)
      return secondForm(developBlock(p, { played: perf.size && x === undefined ? 0 : SECOND_XI_PLAYED, perf: x, weight, season: year, coachBoost: boost(t, p) }, createRng(deriveSeed(s0.seed, `second-dev-${year}-${round}-${p.id}`))), x);
    }),
  }));
  return { ...s0, second: { ...s0.second, sides: trained } };
}
