/**
 * Test cricket in the full-length season: eight nations with a reputation that
 * rises and falls with results, the players each produces, Australia's Tests
 * and call-ups, and the job of managing Australia.
 *
 * Only Australia has domestic cricket. Its Test side is picked from the six
 * Shield squads, so the same players play for both. The other nations keep a
 * squad of sixteen that ages, retires and refills by itself, as good as the
 * country's reputation (`classLevel`). Australia's Tests are played ball by
 * ball; Tests between the others are settled from the strength of the sides.
 */
import { captaincy } from '../players/tactical.ts';
import { isSpin } from '../bowling/bowler.ts';
import { clamp } from '../physics/math.ts';
import { type Rng, createRng, deriveSeed } from '../physics/rng.ts';
import { type Archetype, generatePlayer } from '../players/generate.ts';
import { type Player, battingRating } from '../players/player.ts';
import { BLOCKS_PER_SEASON, ageOneYear, developBlock, recordMatch, retires, roleForm, withDevelopment } from '../players/development.ts';
import { addFeats } from '../players/nicknames.ts';
import { recordSpots } from '../players/positions.ts';
import { outOf, absenceFor, type DateRange, addAbsences, addDays, overlaps, seasonDate } from './calendar.ts';
import { recordInjuries } from './injuries.ts';
import { buildRapport, matchLine, matchSpots } from './growth.ts';
import { KEEPER_FROM, openingRating } from './lineups.ts';
import { AUS_TEAM, NATIONS, NATION_BASE, type Nation, SQUAD_SLOTS, isNation, nationOf } from './nations.ts';
import type { Fixture, FixtureResult, Season } from './shield.ts';
import { type Squad, pickXI } from './squads.ts';
import { type WorldTest, ausTests, worldTests } from './tours.ts';

export interface NationState {
  /** 0-1,000. */
  reputation: number;
  /** Where it stood when the season began. */
  start: number;
  /** This season's Tests. */
  played: number;
  won: number;
  lost: number;
  drawn: number;
  /** Reputation at the end of past seasons. */
  history: { year: number; reputation: number }[];
}
/** A touring party. `places` says which of the sixteen places each player fills. */
export interface NationalSquad extends Squad { places: Record<string, number> }

/** A finished Test, for the rankings page. */
export interface TestNote { id: string; end: string; home: number; away: number; /** 0 home, 1 away, -1 drawn. */ winner: number; text: string; /** How far each side's reputation moved. */ change: [number, number] }
/** A player's Test record for Australia. */
export interface TestRecord { caps: number; inns: number; outs: number; runs: number; high: number; hundreds: number; balls: number; conceded: number; wickets: number }

export interface International {
  /** In the order of NATIONS. */
  nations: NationState[];
  /** Squads of every nation but Australia, in the same order (from index 1). */
  squads: NationalSquad[];
  /** Australia's squad: ids of Shield players. */
  callUps: string[];
  captainId?: string;
  /** Australia's Tests this season, in date order. */
  tests: Fixture[];
  /** Tests between the others still to come. */
  world: WorldTest[];
  /** Tests played this season. */
  results: TestNote[];
  records: Record<string, TestRecord>;
  /** Australia's past series. */
  series: { year: number; name: string; text: string }[];
  /** The manager has won the Shield, so the Australia job is open to them. */
  unlocked?: boolean;
  /** Which version of the tours this season's Tests come from (TOURS). Missing in older saves. */
  tours?: number;
}
/** Goes up when the tours change, so that saves pick up the new ones (`updateTours`). */
const TOURS = 3;

// ---------------------------------------------------------------- reputation and the players it brings
export const MAX_REPUTATION = 1000;
/** From here up a country's system turns out better players still, stars among them. */
export const ELITE_REPUTATION = 850;
/** From here up is the second tier. */
export const SECOND_TIER = 650;
export const tierOf = (reputation: number): 1 | 2 | 3 => (reputation >= ELITE_REPUTATION ? 1 : reputation >= SECOND_TIER ? 2 : 3);

/** The usual Current Ability of a new international from a country of this reputation. */
export const classLevel = (reputation: number): number =>
  128 + 0.022 * reputation + 0.05 * Math.max(0, reputation - ELITE_REPUTATION);

/** The ability of one new international: around the country's level, now and then a star, the youngest still learning. */
function drawClass(rng: Rng, reputation: number, age: number): number {
  let ca = classLevel(reputation) + rng.gauss() * 10;
  if (rng.next() < (reputation >= ELITE_REPUTATION ? 0.1 : 0.03)) ca += 14 + rng.next() * 16;
  if (ca > 180) ca = 180 + (ca - 180) * 0.6;
  if (age < 22) ca -= (22 - age) * 7;
  return Math.round(clamp(ca, 95, 196));
}

/** The chance that a youngster coming into the Shield is one the national selectors will hear about. */
const PROSPECT_CHANCE = 0.16;
/** Australia's reputation at work: some of each year's second XI intake can grow into internationals. */
export function prospect(p: Player, reputation: number, rng: Rng): Player {
  if (!p.dev || rng.next() >= PROSPECT_CHANCE) return p;
  return { ...p, dev: { ...p.dev, pa: Math.max(p.dev.pa, drawClass(rng, reputation, 25)) } };
}

/** Rating points at home are worth this much of an edge. */
const HOME_EDGE = 40;
/** How far a Test between equals moves the winner. */
const K = 20;

/**
 * What a Test does to both reputations, Elo style: what happened against what
 * was expected. Beating a much bigger side is worth more again, so an underdog
 * that wins a series against the best in the world climbs fast.
 */
export function reputationChange(home: number, away: number, winner: number): [number, number] {
  const expected = 1 / (1 + 10 ** ((away - home - HOME_EDGE) / 400));
  const score = winner === -1 ? 0.5 : winner === 0 ? 1 : 0;
  const gap = winner === 0 ? away - home : winner === 1 ? home - away : 0;
  const move = K * (score - expected) * (1 + Math.max(0, gap) / 200);
  const to = (r: number, by: number) => Math.round(clamp(r + by, 0, MAX_REPUTATION) * 10) / 10 - r;
  return [to(home, move), to(away, -move)];
}

/** Every nation by reputation, best first. */
export function rankings(intl: International): { team: number; rank: number; nation: Nation; state: NationState }[] {
  return intl.nations.map((state, i) => ({ team: NATION_BASE + i, rank: 0, nation: NATIONS[i], state }))
    .sort((a, b) => b.state.reputation - a.state.reputation).map((x, i) => ({ ...x, rank: i + 1 }));
}

/** Settle a Test: the results list, both records and both reputations. */
function settle(intl: International, t: WorldTest, winner: number, text: string): International {
  const h = t.home - NATION_BASE, a = t.away - NATION_BASE;
  const change = reputationChange(intl.nations[h].reputation, intl.nations[a].reputation, winner);
  const nations = intl.nations.map((n, i) => {
    if (i !== h && i !== a) return n;
    const side = i === h ? 0 : 1;
    return {
      ...n, reputation: Math.round((n.reputation + change[side]) * 10) / 10, played: n.played + 1,
      won: n.won + Number(winner === side), lost: n.lost + Number(winner === 1 - side), drawn: n.drawn + Number(winner === -1),
    };
  });
  return { ...intl, nations, results: [...intl.results, { id: t.id, end: t.end, home: t.home, away: t.away, winner, text, change }] };
}

// ---------------------------------------------------------------- squads
/** The squad of any team, state or nation. Australia's is made of the called-up Shield players. */
export function squadOf(season: Season, team: number): Squad {
  if (!isNation(team)) return season.squads[team];
  const intl = season.intl!;
  if (team !== AUS_TEAM) return intl.squads[team - NATION_BASE - 1];
  const all = new Map(season.squads.flatMap((q) => q.players.map((p) => [p.id, p] as const)));
  const players = intl.callUps.map((id) => all.get(id)).filter((p): p is Player => !!p);
  const { name, short } = nationOf(AUS_TEAM);
  return { name, short, players, captainId: leaderOf(players, intl.captainId) };
}
const leaderOf = (players: Player[], want?: string): string =>
  players.find((p) => p.id === want)?.id ?? [...players].sort((a, b) => captaincy(b) + b.ca / 20 - (captaincy(a) + a.ca / 20))[0]?.id ?? '';

/** The state a Shield player belongs to, or -1. */
export const stateOf = (season: Season, playerId: string): number => season.squads.findIndex((q) => q.players.some((p) => p.id === playerId));

function newName(rng: Rng, n: Nation, used: Set<string>): string {
  let nm = n.names(rng);
  for (let k = 0; used.has(nm) && k < 40; k++) nm = n.names(rng);
  used.add(nm);
  return nm;
}

/**
 * One new international for a place in the squad. The founding players are the
 * age they are and as good as their country's level; a later newcomer has that
 * level as their potential, and is short of it by a point or two for each
 * year they are under 28.
 */
function newInternational(n: Nation, reputation: number, place: number, age: number, seed: number, used: Set<string>, newcomer = false): Player {
  const rng = createRng(seed);
  const { archetype, allRounder } = n.places?.[place] ?? SQUAD_SLOTS[place];
  const bowls = place >= 8;
  const strong = (n.strong as Archetype[]).includes(archetype);
  // The pick of a whole country, a little above its usual level; more so for the kind of player it is known for.
  const level = Math.min(197, drawClass(rng, reputation, newcomer ? 28 : age) + (strong ? 9 : 3));
  const ca = Math.round(newcomer ? level - 1.5 * Math.max(0, 28 - age) : level);
  const p = generatePlayer(archetype, seed, { ca, age, allRounder, name: newName(rng, n, used), lean: bowls ? n.bowl : n.bat });
  const q = withDevelopment(p, seed % 100000);
  // Founders are already the best their country has: less headroom than a state player of the same age.
  const pa = newcomer ? Math.max(q.ca, level) : Math.round(q.ca + 0.4 * (q.dev!.pa - q.ca));
  return { ...q, dev: { ...q.dev!, pa } };
}

function newSquad(n: Nation, reputation: number, seed: number, used: Set<string>): NationalSquad {
  const rng = createRng(deriveSeed(seed, `nation-${n.id}`));
  const places: Record<string, number> = {};
  const players = SQUAD_SLOTS.map((_, i) => {
    const p = newInternational(n, reputation, i, Math.round(clamp(27.5 + rng.gauss() * 3.8, 19, 36)), deriveSeed(seed, `${n.id}-${i}`), used);
    places[p.id] = i;
    return p;
  });
  return { name: n.name, short: n.short, players, captainId: leaderOf(players), places };
}

/**
 * A year in another country's cricket: everyone plays, trains and gets a year
 * older; some retire, those well short of the standard are dropped, and new
 * players as good as the country's reputation take their places.
 */
function nextYear(sq: NationalSquad, n: Nation, reputation: number, year: number, seed: number, used: Set<string>): NationalSquad {
  const places: Record<string, number> = {};
  const kept: Player[] = [];
  for (const p0 of sq.players) {
    const rng = createRng(deriveSeed(seed, `year-${year}-${p0.id}`));
    let p = p0;
    for (let b = 0; b < BLOCKS_PER_SEASON; b++) p = developBlock(p, { played: 0.8, season: year }, rng);
    p = { ...p, dev: { ...p.dev!, apps: 6 } };
    if (retires(p, rng)) continue;
    p = ageOneYear(p, rng);
    const short = classLevel(reputation) - 10 - p.ca;
    if (p.age > 23 && short > 0 && rng.next() < 0.25 + short / 40) continue;
    kept.push(p);
    places[p.id] = sq.places[p.id];
  }
  const rng = createRng(deriveSeed(seed, `caps-${year}-${n.id}`));
  SQUAD_SLOTS.forEach((_, i) => {
    if (kept.some((p) => places[p.id] === i)) return;
    const p = newInternational(n, reputation, i, 20 + Math.floor(rng.next() * 8), deriveSeed(seed, `caps-${year}-${n.id}-${i}`), used, true);
    kept.push(p);
    places[p.id] = i;
  });
  kept.sort((a, b) => places[a.id] - places[b.id]);
  return { ...sq, players: kept, captainId: leaderOf(kept, sq.captainId), places };
}

/** Which places in each state's squad go to players of international class at the start of a game (indexes into its 21). */
const CLASS_PLACES: { place: number; archetype: Archetype; allRounder?: boolean }[][] = [
  [{ place: 0, archetype: 'keeper' }, { place: 7, archetype: 'fast' }, { place: 4, archetype: 'topOrder' }],
  [{ place: 2, archetype: 'opener' }, { place: 9, archetype: 'fastMedium' }, { place: 12, archetype: 'offSpin' }],
  [{ place: 3, archetype: 'opener' }, { place: 7, archetype: 'fast' }, { place: 17, archetype: 'offSpin', allRounder: true }],
  [{ place: 5, archetype: 'strokeMaker' }, { place: 14, archetype: 'fastMedium', allRounder: true }, { place: 9, archetype: 'fastMedium' }],
  [{ place: 1, archetype: 'keeper' }, { place: 2, archetype: 'opener' }, { place: 8, archetype: 'fast' }],
  [{ place: 6, archetype: 'middleOrder' }, { place: 13, archetype: 'legSpin' }, { place: 4, archetype: 'strokeMaker' }],
];

/** Put Australia's internationals into the state squads of a new game, three to a state. Changes `squads`. */
export function seedNationalPlayers(squads: Squad[], seed: number, used: Set<string>): void {
  const n = NATIONS[0];
  const rng = createRng(seed);
  const order = [...CLASS_PLACES].map((x) => ({ x, r: rng.next() })).sort((a, b) => a.r - b.r).map((o) => o.x);
  // One of them is a kid: not there yet, but expected to be very good.
  const kid = Math.floor(rng.next() * 6);
  order.forEach((places, t) => {
    const players = [...squads[t].players];
    places.forEach(({ place, archetype, allRounder }, i) => {
      const young = t === kid && i === 2;
      const age = young ? 19 : Math.round(clamp(27.5 + rng.gauss() * 3.4, 22, 34));
      const ca = drawClass(rng, n.reputation, age) + (n.strong.includes(archetype as never) ? 6 : 0);
      used.delete(players[place].name);
      const p = withDevelopment(generatePlayer(archetype, deriveSeed(seed, `aus-${t}-${i}`), { ca, age, allRounder, name: newName(rng, n, used), lean: place >= 7 ? n.bowl : n.bat }), seed % 100000);
      if (young) p.dev!.pa = Math.max(p.dev!.pa, 172 + Math.floor(rng.next() * 16));
      players[place] = p;
    });
    squads[t] = { ...squads[t], players, captainId: leaderOf(players) };
  });
}

// ---------------------------------------------------------------- the calendar
/** The dates a player picked for a series is away: the length of a home series, and with a week to prepare for a tour. */
export function seriesWindow(tests: Fixture[], name: string): DateRange {
  const ts = tests.filter((f) => f.test?.series === name);
  return { from: addDays(ts[0].start!, ts[0].home === AUS_TEAM ? 0 : -6), to: ts[ts.length - 1].end! };
}
/** Australia's series this season, in order. */
export const seriesNames = (intl: International): string[] => [...new Set(intl.tests.map((f) => f.test!.series))];
export const nextTest = (season: Season): Fixture | undefined => season.intl?.tests.find((f) => !f.result);
export const isTestId = (season: Season, id: string): boolean => !!season.intl?.tests.some((f) => f.id === id);

/** "Australia won 3-1", "India lead 2-1", "Level at 1-1", or '' before the first Test. */
export function seriesScore(tests: Fixture[], name: string): string {
  const ts = tests.filter((f) => f.test?.series === name);
  const played = ts.filter((f) => f.result);
  if (!played.length) return '';
  const wins = (team: number) => played.filter((f) => f.result!.winner >= 0 && [f.home, f.away][f.result!.winner] === team).length;
  const [a, b] = [ts[0].home, ts[0].away];
  const [wa, wb] = [wins(a), wins(b)];
  const over = played.length === ts.length;
  if (wa === wb) return over ? `Series drawn ${wa}-${wb}` : `Level at ${wa}-${wb}`;
  const [lead, x, y] = wa > wb ? [a, wa, wb] : [b, wb, wa];
  return `${nationOf(lead).name} ${over ? 'won' : 'lead'} ${x}-${y}`;
}

// ---------------------------------------------------------------- picking Australia
export const SQUAD_MIN = 11;
export const SQUAD_MAX = 16;

/** How keen the selectors are on a player: ability, form, and a little for a youngster with a big future. */
const selectorScore = (p: Player) => p.ca + 0.8 * (roleForm(p) - 10) + (p.age <= 23 ? Math.min(6, 0.15 * Math.max(0, (p.dev?.pa ?? p.ca) - p.ca)) : 0);

/** The selectors' sixteen: two keepers, openers and middle order, all-rounders, four or five quicks and two spinners. */
export function selectorsSquad(season: Season): string[] {
  // Nobody who is injured for the next Test, and never so many from one state that it can't raise a side.
  const next = nextTest(season);
  const hurt = new Set((season.absences ?? []).filter((a) => a.reason === 'injury' && next && outOf(a, next)).map((a) => a.playerId));
  const spare = new Map(season.squads.flatMap((q) => { const left = { n: q.players.filter((p) => !hurt.has(p.id)).length - 12 }; return q.players.map((p) => [p.id, left] as const); }));
  const pool = season.squads.flatMap((q) => q.players).filter((p) => !hurt.has(p.id)).sort((a, b) => selectorScore(b) - selectorScore(a));
  const out: Player[] = [];
  const take = (n: number, fits: (p: Player) => boolean, by?: (p: Player) => number) => {
    const c = pool.filter((p) => !out.includes(p) && fits(p));
    if (by) c.sort((a, b) => by(b) - by(a));
    for (const p of c) { const left = spare.get(p.id)!; if (n <= 0) break; if (left.n <= 0) continue; left.n--; n--; out.push(p); }
  };
  const keeps = (p: Player) => p.fielding.keeping >= KEEPER_FROM;
  const kind = (k: Player['role']['kind']) => (p: Player) => p.role.kind === k && !keeps(p);
  take(2, keeps);
  take(2, kind('batter'), (p) => selectorScore(p) + 3 * (openingRating(p) - battingRating(p)));
  take(3, kind('batter'));
  take(4, (p) => kind('bowler')(p) && !isSpin(p.bowlStyle));
  take(2, (p) => kind('bowler')(p) && isSpin(p.bowlStyle));
  take(1, kind('allRounder'));
  // One for the future, if there is somebody worth backing.
  take(1, (p) => p.age <= 21 && p.ca >= 118 && (p.dev?.pa ?? 0) >= 165, (p) => p.dev!.pa);
  take(SQUAD_MAX - out.length, () => true);
  return out.map((p) => p.id);
}

/** The selectors send for someone of the same kind when one of their squad is hurt during a series. */
function replaceInjured(season: Season, next: Fixture): Season {
  const intl = season.intl!;
  const out = intl.callUps.filter((id) => absenceFor(season, next, id)?.reason === 'injury');
  if (!out.length) return season;
  const wanted = selectorsSquad(season);
  const all = season.squads.flatMap((q) => q.players);
  const callUps = intl.callUps.filter((id) => !out.includes(id));
  for (const id of out) {
    const gone = all.find((p) => p.id === id);
    const type = (p: Player) => (p.fielding.keeping >= KEEPER_FROM ? 'keeper' : p.role.kind === 'batter' ? 'batter' : isSpin(p.bowlStyle) ? 'spin' : 'pace');
    const free = all.filter((p) => !callUps.includes(p.id) && !absenceFor(season, next, p.id)).sort((a, b) => Number(wanted.includes(b.id)) - Number(wanted.includes(a.id)) || selectorScore(b) - selectorScore(a));
    const pick = (gone && free.find((p) => type(p) === type(gone))) ?? free[0];
    if (pick) callUps.push(pick.id);
  }
  return { ...season, intl: { ...intl, callUps } };
}

/**
 * Keep the absences in step with the squad: everyone picked is away from their
 * state for the dates of the series coming up (or under way). Selectors name a
 * fresh squad until the players leave for it; a manager's squad is their own.
 */
export function refreshCallUps(season0: Season): Season {
  let season = playWorld(season0);
  const intl = season.intl!;
  const today = seasonDate(season)!;
  const next = nextTest(season);
  const past = (season.absences ?? []).flatMap((a) => (a.reason !== 'international' || a.to < today ? [a] : a.from < today ? [{ ...a, to: addDays(today, -1) }] : []));
  season = { ...season, absences: past };
  if (!next) return season;
  const name = next.test!.series;
  const window = seriesWindow(intl.tests, name);
  if (season.managed !== AUS_TEAM && next.test!.no === 1 && today <= window.from) season = { ...season, intl: { ...intl, callUps: selectorsSquad(season) } };
  else if (season.managed !== AUS_TEAM) season = replaceInjured(season, next);
  const from = window.from > today ? window.from : today;
  if (from > window.to) return season;
  return addAbsences(season, season.intl!.callUps.map((playerId) => ({ playerId, reason: 'international' as const, note: name, from, to: window.to })));
}

/** Name Australia's squad (the manager's choice, at most sixteen). */
export function setCallUps(season: Season, ids: string[]): Season {
  if (!season.intl) return season;
  return refreshCallUps({ ...season, intl: { ...season.intl, callUps: [...new Set(ids)].slice(0, SQUAD_MAX) } });
}
export const setNationalCaptain = (season: Season, captainId: string): Season => (season.intl ? { ...season, intl: { ...season.intl, captainId } } : season);

export interface SquadCheck { ok: boolean; text: string }
/** Is the touring party balanced? */
export function squadChecks(players: Player[]): SquadCheck[] {
  const specialist = (p: Player) => p.role.kind !== 'batter';
  const count = (f: (p: Player) => boolean) => players.filter(f).length;
  const keepers = count((p) => p.fielding.keeping >= KEEPER_FROM);
  const openers = count((p) => p.role.kind !== 'bowler' && openingRating(p) >= 13);
  const bats = count((p) => p.role.kind !== 'bowler');
  const quicks = count((p) => specialist(p) && !isSpin(p.bowlStyle));
  const spinners = count((p) => specialist(p) && isSpin(p.bowlStyle));
  const line = (n: number, want: number, one: string, many: string): SquadCheck => ({ ok: n >= want, text: `${n} ${n === 1 ? one : many}${n >= want ? '' : ` (${want} or more is safer)`}` });
  return [
    { ok: players.length >= 13, text: players.length < SQUAD_MIN ? `${players.length} picked: you need at least ${SQUAD_MIN}` : `${players.length} of ${SQUAD_MAX} places filled` },
    line(bats, 7, 'batter or all-rounder', 'batters and all-rounders'),
    line(openers, 2, 'who can face the new ball', 'who can face the new ball'),
    line(keepers, 1, 'wicket-keeper', 'wicket-keepers'),
    line(quicks, 4, 'pace bowler', 'pace bowlers'),
    line(spinners, 1, 'spinner', 'spinners'),
  ];
}

// ---------------------------------------------------------------- results
/** Ability of a side on paper, as its best eleven. */
export const sideStrength = (sq: Squad): number => pickXI(sq).players.reduce((s, p) => s + p.ca, 0) / 11;

/** How a Test between two sides is likely to go, from the difference in average ability (home less away). Fitted to simulated Tests. */
export function testOdds(diff: number): { home: number; draw: number; away: number } {
  const draw = 0.17 * Math.exp(-((diff / 18) ** 2));
  const p = 1 / (1 + Math.exp(-(diff + 1) / 6.5));
  return { home: (1 - draw) * p, draw, away: (1 - draw) * (1 - p) };
}

/** Settle the other nations' Tests up to today (or all of them, at the end of the season). */
export function playWorld(season: Season, until = seasonDate(season)!): Season {
  let intl = season.intl!;
  const due = intl.world.filter((t) => t.end <= until);
  if (!due.length) return season;
  const strength = new Map<number, number>();
  const of = (t: number) => { if (!strength.has(t)) strength.set(t, sideStrength(squadOf(season, t))); return strength.get(t)!; };
  for (const t of due) {
    const o = testOdds(of(t.home) - of(t.away));
    const r = createRng(deriveSeed(season.seed, `world-${t.id}`)).next();
    const winner = r < o.home ? 0 : r < o.home + o.draw ? -1 : 1;
    intl = settle(intl, t, winner, winner < 0 ? 'Match drawn' : `${nationOf(winner ? t.away : t.home).name} won`);
  }
  return { ...season, intl: { ...intl, world: intl.world.filter((t) => t.end > until) } };
}

function addToRecord(old: TestRecord | undefined, line: ReturnType<typeof matchLine>): TestRecord {
  const r = { ...(old ?? { caps: 0, inns: 0, outs: 0, runs: 0, high: 0, hundreds: 0, balls: 0, conceded: 0, wickets: 0 }) };
  r.caps++;
  for (const b of line.bat) { r.inns++; r.runs += b.runs; r.outs += Number(b.out); r.high = Math.max(r.high, b.runs); r.hundreds += Number(b.runs >= 100); }
  if (line.bowl) { r.balls += line.bowl.balls; r.conceded += line.bowl.runs; r.wickets += line.bowl.wickets; }
  return r;
}

/** Record one of Australia's Tests: careers and form on both sides, caps, partnerships and reputations. */
export function recordTest(season: Season, fixtureId: string, r: FixtureResult): Season {
  const f = season.intl!.tests.find((x) => x.id === fixtureId)!;
  if (f.result) return season;
  const records = { ...season.intl!.records };
  const played = (p: Player, team: number): Player => {
    const side = team === f.home ? 0 : 1;
    if (!r.teams[side].includes(p.name)) return p;
    const line = matchLine(r, side, p.name);
    if (team === AUS_TEAM) records[p.id] = addToRecord(records[p.id], line);
    return addFeats(recordSpots(recordMatch(p, line), matchSpots(r, side, p.name)), r.feats?.[`${side}|${p.name}`], createRng(deriveSeed(season.seed, `nick-${f.id}-${p.id}`)), { played: true, batted: line.bat.length > 0, bowled: !!line.bowl });
  };
  const called = new Set(squadOf(season, AUS_TEAM).players.map((p) => p.id));
  const opp = f.home === AUS_TEAM ? f.away : f.home;
  const tests = season.intl!.tests.map((x) => (x === f ? { ...x, result: { ...r, skills: undefined } } : x));
  let intl: International = {
    ...season.intl!, tests,
    squads: season.intl!.squads.map((sq, i) => (i === opp - AUS_TEAM - 1 ? { ...sq, players: sq.players.map((p) => played(p, opp)) } : sq)),
  };
  const squads = season.squads.map((sq) => ({ ...sq, players: sq.players.map((p) => (called.has(p.id) ? played(p, AUS_TEAM) : p)) }));
  intl = settle({ ...intl, records }, { id: f.id, end: f.end!, home: f.home, away: f.away }, r.winner, r.text);
  if (f.test!.no === f.test!.of) intl = { ...intl, series: [...intl.series, { year: season.year ?? 1, name: f.test!.series, text: seriesScore(tests, f.test!.series) }] };
  return refreshCallUps(recordInjuries({ ...season, squads, intl, ...buildRapport(season, f, r) }, f, r));
}

// ---------------------------------------------------------------- seasons and jobs
/**
 * Bring a save up to the current tours. A series that has begun stays as it
 * was, and so does one whose new dates have already gone by; the rest of the
 * year is swapped for the new list. `live` is a match being played.
 */
function updateTours(season: Season, live?: string): Season {
  const intl = season.intl!;
  if (intl.tours === TOURS || season.startYear === undefined) return season;
  const today = seasonDate(season)!;
  const of = (tests: Fixture[], name: string) => tests.filter((f) => f.test!.series === name);
  const names = (tests: Fixture[]) => [...new Set(tests.map((f) => f.test!.series))];
  const fresh = ausTests(season.startYear);
  const missed = names(fresh).filter((n) => of(fresh, n)[0].start! <= today);
  const kept = names(intl.tests).filter((n) => {
    const ts = of(intl.tests, n);
    return ts[0].start! <= today || missed.includes(n) || ts.some((f) => f.result || f.id === live);
  }).flatMap((n) => of(intl.tests, n));
  const span = (ts: Fixture[]): DateRange => ({ from: ts[0].start!, to: ts[ts.length - 1].end! });
  const added = names(fresh).filter((n) => !missed.includes(n)).map((n) => of(fresh, n))
    .filter((ts) => !names(kept).some((n) => n === ts[0].test!.series || overlaps(span(of(kept, n)), span(ts))) && !kept.some((k) => ts.some((f) => f.id === k.id))).flat();
  const tests = [...kept, ...added].sort((a, b) => a.start!.localeCompare(b.start!));
  // The other nations' Tests that Australia's opponents can no longer be at.
  const world = intl.world.filter((t) => !added.some((f) => [f.home, f.away].some((x) => x === t.home || x === t.away) && overlaps({ from: f.start!, to: f.end! }, { from: addDays(t.end, -4), to: t.end })));
  return refreshCallUps({ ...season, intl: { ...intl, tests, world, tours: TOURS } });
}

/**
 * Test cricket for a full-length season that hasn't got it: a new game, or a
 * save from before. An old save keeps its players, and joins the calendar at
 * the next series that hasn't started. One that has it gets the current tours.
 */
export function ensureInternational(season: Season, live?: string): Season {
  if (season.mode !== 'full' || season.startYear === undefined) return season;
  if (season.intl) return updateTours(season, live);
  const used = new Set(season.squads.flatMap((q) => q.players.map((p) => p.name)));
  const all = ausTests(season.startYear);
  const today = seasonDate(season)!;
  const tests = all.filter((f) => all.find((x) => x.test!.series === f.test!.series)!.start! > today);
  const s: Season = {
    ...season,
    intl: {
      nations: NATIONS.map((n) => ({ reputation: n.reputation, start: n.reputation, played: 0, won: 0, lost: 0, drawn: 0, history: [] })),
      squads: NATIONS.slice(1).map((n) => newSquad(n, n.reputation, season.seed, used)),
      callUps: selectorsSquad(season), tests, world: worldTests(season.startYear).filter((t) => t.end > today), results: [], records: {}, series: [], tours: TOURS,
      unlocked: season.managed < NATION_BASE && (season.champion === season.managed || !!season.history?.some((h) => h.champion === season.managed)),
    },
  };
  return s;
}

/** Carry Test cricket over to the next season: reputations stay, squads age and refill, and a new year of Tests is drawn up. */
export function rolloverInternational(old0: Season, next: Season): Season {
  const old = playWorld(old0, '9999').intl!;
  const year = old0.year ?? 1;
  const here = new Set([...next.squads.flatMap((q) => q.players.map((p) => p.id)), ...(next.market?.freeAgents ?? []).map((f) => f.player.id)]);
  const used = new Set([...[...next.squads, ...old.squads, ...(next.second?.sides ?? [])].flatMap((q) => q.players.map((p) => p.name)), ...(next.market?.freeAgents ?? []).map((f) => f.player.name)]);
  const s: Season = {
    ...next,
    intl: {
      nations: old.nations.map((n) => ({ reputation: n.reputation, start: n.reputation, played: 0, won: 0, lost: 0, drawn: 0, history: [...n.history, { year, reputation: n.reputation }] })),
      squads: old.squads.map((sq, i) => nextYear(sq, NATIONS[i + 1], old.nations[i + 1].reputation, year, old0.seed, used)),
      callUps: old.callUps.filter((id) => here.has(id)),
      ...(old.captainId && here.has(old.captainId) ? { captainId: old.captainId } : {}),
      tests: ausTests(next.startYear!), world: worldTests(next.startYear!), results: [],
      records: Object.fromEntries(Object.entries(old.records).filter(([id]) => here.has(id))),
      series: old.series, unlocked: old.unlocked, tours: TOURS,
    },
  };
  return next.managed === AUS_TEAM ? s : { ...s, intl: { ...s.intl!, callUps: selectorsSquad(s) } };
}

/** Is the Australia job open to this manager (they have won the Shield with their state)? */
export const canTakeAustralia = (s: Season): boolean => !!s.intl?.unlocked && s.managed !== AUS_TEAM;

/** Leave the state for the Australia job. The state's coaches, line-ups, money, scouts and armband stay behind. */
export function takeAustraliaJob(season: Season): Season {
  if (!canTakeAustralia(season)) return season;
  const { lineups: _l, lastXI: _x, roles: _r, coaching: _c, finance: _f, scouting: _s, rivalStaff: _rs, talks: _t, ...rest } = season;
  // The new selectors at the state start with everyone available.
  return { ...rest, managed: AUS_TEAM, ...(rest.absences ? { absences: rest.absences.filter((a) => a.reason !== 'second') } : {}) };
}

export type NextStep = { kind: 'test'; fixture: Fixture } | { kind: 'shield'; round: number; final: boolean; fixtures: Fixture[] };
/** What comes next on the calendar for Australia's manager: a round of the Shield or a Test. */
export function nextStep(season: Season): NextStep | undefined {
  const test = nextTest(season);
  const shield = season.fixtures.find((f) => !f.result);
  if (!shield) return test && { kind: 'test', fixture: test };
  const fixtures = season.fixtures.filter((f) => !f.result && f.round === shield.round);
  const from = fixtures.map((f) => f.start!).sort()[0];
  if (test && test.start! < from) return { kind: 'test', fixture: test };
  return { kind: 'shield', round: shield.round, final: !!shield.final, fixtures };
}

/** For a state's manager: Australia's Tests that finish before their next match, to be played in the background. */
export function testsDue(season: Season): Fixture[] {
  if (!season.intl || season.managed === AUS_TEAM) return [];
  const next = season.fixtures.find((f) => !f.result && (f.home === season.managed || f.away === season.managed)) ?? season.fixtures.find((f) => !f.result);
  return season.intl.tests.filter((f) => !f.result && (next ? f.end! < next.start! : season.champion !== undefined));
}

/** The season as the stats pages see it, with Australia's Tests in place of the Shield. */
export const testView = (s: Season): Season => ({
  ...s, fixtures: s.intl!.tests,
  squads: [...s.squads.map((q) => ({ ...q, players: [] })), ...NATIONS.map((_, i) => squadOf(s, NATION_BASE + i))],
});
