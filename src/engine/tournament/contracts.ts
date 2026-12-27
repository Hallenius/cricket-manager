/**
 * Player movement: contracts, the salary cap, offers and the off-season window.
 *
 * - Every state has the same salary cap (SALARY_CAP), plus a small top-up bought
 *   with prize money (finances.ts). Contracts run one to three seasons. Rookie
 *   deals for players promoted from the second XI don't count towards the cap.
 * - In a player's final season any rival can put an offer on the table. The
 *   manager can do the same for other states' players (at most
 *   MAX_PRECONTRACTS at once), and offers new deals to their own. Every offer
 *   holds its money back from the cap, so nobody can promise more than they have.
 * - Nobody signs until the contract runs out, after the final. The player then
 *   weighs the money, how much they'd play, how the side is going, and their
 *   loyalty to the club they're at. Their club can match a rival, but someone
 *   who has been on the bench may go anyway.
 * - Players nobody signs are free agents in the off-season window: WINDOW_WEEKS
 *   weeks in which clubs bid and asking prices drift down. Nobody fills the
 *   places left over: that's what the second XI is for (second.ts).
 *
 * - Second XI youngsters are on youth contracts, which end with the season in
 *   which they're LAST_YOUTH_AGE. Then they are signed to a professional deal,
 *   by their own club or another, or let go. They'd rather stay at home, their
 *   club fights for the talented ones, and now and then other clubs start a
 *   bidding war (WAR_CHANCE).
 *
 * Money is in thousands of dollars. AI clubs follow the same rules as the manager.
 */
import { clamp } from '../physics/math.ts';
import { type Rng, createRng, deriveSeed } from '../physics/rng.ts';
import { type Player } from '../players/player.ts';
import { paRange } from '../players/development.ts';
import { pickXI, type Squad } from './squads.ts';
import { type Season, type Fixture, STATES, leagueRounds, table } from './shield.ts';
import { absenceFor } from './calendar.ts';
import { LAST_YOUTH_AGE, SENIOR_CEILING } from './second.ts';

export const SALARY_CAP = 3000;
/** The most prize money that can go on wages in one season, for any club. */
export const MAX_TOP_UP = 150;
export const MIN_SALARY = 60;
export const ROOKIE_SALARY = 45;
export const MAX_PRECONTRACTS = 3;
export const MAX_SQUAD = 25;
export const MAX_YEARS = 3;
export const WINDOW_WEEKS = 4;
/** The chance that other AI clubs go after a promising youngster whose youth contract is ending. */
export const WAR_CHANCE = 0.2;
/** How much a youngster would rather stay where they came up (on the scale of `appealOf`: 0.2 is a fifth of their asking price). */
export const HOME_PULL = 0.3;
/** A player won't look at an offer below this share of what they're asking. */
export const LOWEST_OFFER = 0.8;

export interface Contract {
  salary: number;
  /** The last season it covers (season number). */
  until: number;
  /** Season they signed. */
  since: number;
  /** A youngster's first deal: outside the cap. */
  rookie?: boolean;
}
export interface Offer { playerId: string; team: number; salary: number; years: number }
export interface FreeAgent { player: Player; from: number }
export type MoveKind = 'moved' | 'stayed' | 'released' | 'signed' | 'gone';
/** What happened to a player whose contract ran out. */
export interface Move { playerId: string; name: string; age: number; ca: number; from: number; to?: number; salary?: number; years?: number; kind: MoveKind; why: string; /** A first professional deal, straight from a second XI. */ youth?: boolean; /** Had the manager offered them a deal? */ yours?: boolean }
export interface MarketNews { text: string; tone: 'good' | 'bad' | 'info'; playerId?: string }
export interface TransferWindow { week: number }
export interface Market {
  contracts: Record<string, Contract>;
  offers: Offer[];
  /** Keeps asking prices in line with the cap as the league gets stronger or weaker. */
  index: number;
  /** Extra room under the cap this season, and next season, by state. */
  topUp: number[];
  nextTopUp: number[];
  /** Where each state finished last season (1-6), by state. */
  places: number[];
  /** Rounds after which clubs have done their business. */
  ticked: number[];
  /** The latest news, since the last round or week. */
  news: MarketNews[];
  freeAgents: FreeAgent[];
  /** Open between seasons. */
  window?: TransferWindow;
  /** The season whose prize money has been paid. */
  paidYear?: number;
  /** How last off-season went. */
  moves: Move[];
}

const round5 = (n: number) => Math.round(n / 5) * 5;
const yearOf = (s: Season) => s.year ?? 1;
/** "$185k", "$3.05m" */
export const money = (k: number): string => (Math.abs(k) >= 1000 ? `$${(k / 1000).toFixed(2)}m` : `$${Math.round(k)}k`);

// ---------------------------------------------------------------- what players are worth
/** A player's market value before the league-wide index: rises faster the better they are. */
export function playerValue(p: Player): number {
  const [lo, hi] = paRange(p);
  const promise = p.age <= 24 ? Math.min(30, 0.5 * Math.max(0, (lo + hi) / 2 - p.ca - 10)) : 0;
  const late = p.age >= 33 ? 0.85 : 1;
  return Math.max(MIN_SALARY, (55 + 0.92 * Math.max(0, p.ca - 80) ** 1.25 + promise) * late);
}
function indexFor(squads: Squad[]): number {
  const total = squads.reduce((n, q) => n + q.players.map(playerValue).sort((a, b) => b - a).slice(0, 21).reduce((a, b) => a + b, 0), 0);
  return clamp((SALARY_CAP * squads.length * 0.93) / Math.max(1, total), 0.5, 1.6);
}
/** What a player wants a season. Free agents come down a little each week. */
export function askingSalary(s: Season, p: Player): number {
  const m = s.market!;
  const pe = p.dev?.personality;
  const greed = 1 + ((pe?.ambition ?? 10) - 10) * 0.008;
  const free = m.window && m.freeAgents.some((f) => f.player.id === p.id) ? 1 - 0.07 * (m.window.week - 1) : 1;
  return Math.max(MIN_SALARY, round5(playerValue(p) * m.index * greed * free));
}

// ---------------------------------------------------------------- setting up
/** Contracts for everyone who hasn't got one (a new game, or a save from before contracts). */
export function ensureMarket(s: Season): Season {
  if (s.market) return s;
  const year = yearOf(s);
  const rng = createRng(deriveSeed(s.seed, `contracts-${year}`));
  const index = indexFor(s.squads);
  const contracts: Record<string, Contract> = {};
  for (const sq of s.squads) {
    const pay = sq.players.map((p) => Math.max(MIN_SALARY, playerValue(p) * index * (0.9 + 0.2 * rng.next())));
    const total = pay.reduce((a, b) => a + b, 0);
    // A strong side signed some of its players before they made their names.
    const fit = Math.min(1, (SALARY_CAP * 0.97) / total);
    // About a third run out each season, spread evenly.
    const terms = sq.players.map((_, i) => i % 3).map((v) => ({ v, r: rng.next() })).sort((a, b) => a.r - b.r).map((x) => x.v);
    sq.players.forEach((p, i) => { contracts[p.id] = { salary: Math.floor((pay[i] * fit) / 5) * 5, until: year + terms[i], since: year }; });
  }
  const strength = s.squads.map((sq) => pickXI(sq).players.reduce((n, p) => n + p.ca, 0));
  const places = strength.map((x) => 1 + strength.filter((y) => y > x).length);
  const flat = () => STATES.map(() => 0);
  return { ...s, market: { contracts, offers: [], index, topUp: flat(), nextTopUp: flat(), places, ticked: [], news: [], freeAgents: [], moves: [] } };
}

// ---------------------------------------------------------------- the cap
export const windowOpen = (s: Season): boolean => !!s.market?.window;
/** The season that offers made now are for: the next one, or this one while the window is open. */
export const planYear = (s: Season): number => yearOf(s) + (windowOpen(s) ? 0 : 1);
export const contractOf = (s: Season, id: string): Contract | undefined => s.market?.contracts[id];
/** A second XI player and their state. */
export function youthOf(s: Season, id: string): { player: Player; team: number } | undefined {
  for (const [team, q] of (s.second?.sides ?? []).entries()) { const player = q.players.find((p) => p.id === id); if (player) return { player, team }; }
  return undefined;
}
/** The state a player is with, in the first squad or the second XI (-1: none). */
export const teamOf = (s: Season, id: string): number => { const t = s.squads.findIndex((q) => q.players.some((p) => p.id === id)); return t >= 0 ? t : youthOf(s, id)?.team ?? -1; };
/** Is this a youngster in the last season of a youth contract? */
const youthEnds = (p: Player) => p.age === LAST_YOUTH_AGE;
/** A state's second XI players whose youth contracts end this season, best first. */
export const youthEnding = (s: Season, team: number): Player[] => (windowOpen(s) ? [] : [...(s.second?.sides[team]?.players ?? [])].filter(youthEnds).sort((a, b) => keepScore(b) - keepScore(a)));
export const isFinalYear = (s: Season, id: string): boolean => { if (windowOpen(s)) return false; const c = contractOf(s, id); if (c) return c.until === yearOf(s); const y = youthOf(s, id); return !!y && youthEnds(y.player); };
const wages = (s: Season, team: number, year: number) => s.squads[team].players.reduce((n, p) => { const c = contractOf(s, p.id); return n + (c && !c.rookie && c.until >= year ? c.salary : 0); }, 0);
export const topUpFor = (s: Season, team: number): number => (windowOpen(s) ? s.market!.topUp : s.market!.nextTopUp)[team] ?? 0;

export interface CapSheet { cap: number; topUp: number; /** Contracts already signed. */ signed: number; /** Offers out. */ offered: number; room: number; players: number }
/** This season's wages (all contracts). */
export const wagesNow = (s: Season, team: number): number => wages(s, team, yearOf(s));
/** The cap for the season being planned: what's signed, what's on offer and what's left. */
export function capSheet(s: Season, team: number): CapSheet {
  const year = planYear(s);
  const mine = s.market!.offers.filter((o) => o.team === team);
  const topUp = topUpFor(s, team);
  const signed = wages(s, team, year);
  const offered = mine.reduce((n, o) => n + o.salary, 0);
  const players = s.squads[team].players.filter((p) => (contractOf(s, p.id)?.until ?? 0) >= year).length + mine.length;
  return { cap: SALARY_CAP, topUp, signed, offered, room: SALARY_CAP + topUp - signed - offered, players };
}
/** The manager's offers to players at other states. */
export const preContracts = (s: Season): Offer[] => s.market!.offers.filter((o) => o.team === s.managed && !windowOpen(s) && teamOf(s, o.playerId) !== s.managed);

// ---------------------------------------------------------------- how much they'd play, and what they think
/** Roughly how much of a season a player would play in a squad, if picked on ability: first XI, next in line, or fringe. */
export function expectedShare(squad: Squad, p: Player): number {
  const all = squad.players.some((q) => q.id === p.id) ? squad.players : [...squad.players, p];
  if (all.length < 11) return 0.9;
  const first = pickXI({ ...squad, players: all }).players;
  if (first.some((q) => q.id === p.id)) return 0.9;
  const rest = all.filter((q) => !first.includes(q));
  const better = rest.filter((q) => q.role.kind === p.role.kind && q.ca > p.ca).length;
  return better < 2 ? 0.4 : 0.1;
}
/** Share of their side's league matches a player has had this season (matches missed through injury or for Australia don't count against the club; ones spent in the second XI do). */
export function playedShare(s: Season, team: number, p: Player): number | null {
  if (!s.squads[team].players.some((q) => q.id === p.id)) return null;
  const games = s.fixtures.filter((f) => f.result && !f.final && (f.home === team || f.away === team) && [undefined, 'second'].includes(absenceFor(s, f, p.id)?.reason));
  if (games.length < 2) return null;
  return games.filter((f) => f.result!.teams[f.home === team ? 0 : 1].includes(p.name)).length / games.length;
}
const squadNext = (s: Season, team: number): Squad => {
  const year = planYear(s);
  const q = s.squads[team];
  return { ...q, players: q.players.filter((p) => (contractOf(s, p.id)?.until ?? 0) >= year || s.market!.offers.some((o) => o.team === team && o.playerId === p.id)) };
};
const successOf = (s: Season, team: number): number => {
  const played = s.fixtures.filter((f) => f.result && !f.final && (f.home === team || f.away === team)).length;
  const last = s.market!.places[team] ?? 3.5;
  const now = played >= 2 ? table(s).findIndex((r) => r.team === team) + 1 : last;
  return 1 - ((last + now) / 2 - 1) / 5;
};

export interface Appeal { total: number; money: number; games: number; success: number; loyalty: number; share: number }
/** How an offer looks to a player. */
export function appealOf(s: Season, p: Player, o: Offer): Appeal {
  const pe = p.dev?.personality;
  const amb = pe?.ambition ?? 10, loy = pe?.loyalty ?? 10;
  const at = teamOf(s, p.id);
  const own = o.team === at;
  const onPaper = expectedShare(own ? s.squads[at] : squadNext(s, o.team), p);
  const actual = own ? playedShare(s, at, p) : null;
  const share = actual === null ? onPaper : 0.75 * actual + 0.25 * onPaper;
  const money = clamp(o.salary / askingSalary(s, p), 0.5, 1.4);
  const games = share * (0.55 + 0.02 * (amb - 10));
  const success = successOf(s, o.team) * 0.25 * (0.5 + amb / 20);
  // A youngster would sooner stay where they came up.
  const loyalty = own ? Math.max(0, 0.1 + 0.02 * (loy - 10)) + (youthOf(s, p.id) ? HOME_PULL : 0) : 0;
  const term = p.age >= 30 ? 0.03 * (o.years - 1) : 0;
  return { total: money + games + success + loyalty + term, money, games, success, loyalty, share };
}
/** The main reason a player prefers one offer to another. */
function reason(a: Appeal, b: Appeal | undefined, stays: boolean): string {
  if (!b) return stays ? 'happy with the offer' : 'the only offer';
  const d: [number, string][] = [[a.money - b.money, 'better money'], [a.games - b.games, 'more game time'], [a.success - b.success, 'a better chance of winning'], [a.loyalty - b.loyalty, 'loyal to the club']];
  return d.sort((x, y) => y[0] - x[0])[0][1];
}

export interface Leaning { /** The side in front (undefined: nothing they'd take yet). */ team?: number; close: boolean; notes: string[] }
/** How a player with offers is leaning, as far as anyone can tell. Their own club is assumed to match for someone it wants. */
export function leaning(s: Season, p: Player): Leaning {
  const at = teamOf(s, p.id);
  const offers = s.market!.offers.filter((o) => o.playerId === p.id);
  if (at >= 0 && at !== s.managed && !offers.some((o) => o.team === at) && wants(s, at, p) > 0) offers.push({ playerId: p.id, team: at, salary: askingSalary(s, p), years: 2 });
  const notes: string[] = [];
  const share = at >= 0 ? playedShare(s, at, p) : null;
  if (share !== null && share < 0.35) notes.push('Unhappy with a lack of games.');
  else if (share !== null && share >= 0.8) notes.push('Playing every week.');
  if (youthOf(s, p.id)) notes.push('Would rather stay where they came up.');
  if ((p.dev?.personality.loyalty ?? 10) >= 15 && at >= 0) notes.push('Very loyal to the club.');
  if (!offers.length) return { close: false, notes };
  const ranked = offers.map((o) => ({ o, a: appealOf(s, p, o) })).sort((x, y) => y.a.total - x.a.total);
  const mine = ranked.find((x) => x.o.team === s.managed);
  if (mine && mine.a.share < 0.35 && at !== s.managed) notes.push('Doesn\u2019t think they\u2019d play much for you.');
  if (mine && mine.a.money < 0.97) notes.push('Wants more money.');
  return { team: ranked[0].o.team, close: ranked.length > 1 && ranked[0].a.total - ranked[1].a.total < 0.08, notes };
}

// ---------------------------------------------------------------- the manager's offers
export interface OfferResult { season: Season; error?: string }
const withMarket = (s: Season, m: Partial<Market>): Season => ({ ...s, market: { ...s.market!, ...m } });
export const findAnyone = (s: Season, id: string): Player | undefined => s.squads.flatMap((q) => q.players).find((p) => p.id === id) ?? youthOf(s, id)?.player ?? s.market?.freeAgents.find((f) => f.player.id === id)?.player;

/** Can the manager offer this player a deal now? A reason if not. */
export function offerBlock(s: Season, id: string): string | undefined {
  const m = s.market!;
  if (s.managed >= STATES.length) return 'Only state sides sign players.';
  if (m.freeAgents.some((f) => f.player.id === id)) return windowOpen(s) ? undefined : 'The window has closed.';
  if (windowOpen(s)) return 'Under contract.';
  if (!isFinalYear(s, id)) { const c = contractOf(s, id); if (!c && youthOf(s, id)) return `On a youth contract until the end of the season they\u2019re ${LAST_YOUTH_AGE}.`; return c ? `Under contract for ${c.until - yearOf(s)} more season${c.until - yearOf(s) === 1 ? '' : 's'}.` : 'Not available.'; }
  return undefined;
}

/** Put an offer to a player, or change the one that's there. */
export function makeOffer(s: Season, id: string, salary: number, years: number): OfferResult {
  const no = (error: string): OfferResult => ({ season: s, error });
  const blocked = offerBlock(s, id);
  const p = findAnyone(s, id);
  if (blocked || !p) return no(blocked ?? 'Not available.');
  const pay = round5(salary), yrs = Math.round(clamp(years, 1, MAX_YEARS));
  if (!Number.isFinite(pay)) return no('Enter a salary.');
  const low = Math.max(MIN_SALARY, Math.ceil((askingSalary(s, p) * LOWEST_OFFER) / 5) * 5);
  if (pay < low) return no(`${p.name} won\u2019t consider that. It would take at least ${money(low)}.`);
  const others = s.market!.offers.filter((o) => !(o.team === s.managed && o.playerId === id));
  const without = withMarket(s, { offers: others });
  const external = teamOf(s, id) !== s.managed;
  if (external && !windowOpen(s) && preContracts(without).length >= MAX_PRECONTRACTS) return no(`You can only have ${MAX_PRECONTRACTS} offers out to other states\u2019 players. Withdraw one first.`);
  const sheet = capSheet(without, s.managed);
  if (pay > sheet.room) return no(`That\u2019s over the salary cap. You have ${money(Math.max(0, sheet.room))} left.`);
  if (sheet.players >= MAX_SQUAD) return no(`Your squad would be over ${MAX_SQUAD} players.`);
  return { season: withMarket(s, { offers: [...others, { playerId: id, team: s.managed, salary: pay, years: yrs }] }) };
}
export const withdrawOffer = (s: Season, id: string): Season => withMarket(s, { offers: s.market!.offers.filter((o) => !(o.team === s.managed && o.playerId === id)) });

/** Offer what they're asking to the manager's out-of-contract players who have no offer from you, best first, while there's room. */
export function offerToAll(s: Season): Season {
  const out = s.squads[s.managed].players.filter((p) => isFinalYear(s, p.id) && !s.market!.offers.some((o) => o.team === s.managed && o.playerId === p.id));
  return out.sort((a, b) => keepScore(b) - keepScore(a)).reduce((x, p) => makeOffer(x, p.id, askingSalary(x, p), termFor(p, 0.5)).season, s);
}

// ---------------------------------------------------------------- how the other clubs do business
const keepScore = (p: Player) => p.ca + (p.age <= 23 ? 0.35 * Math.max(0, paRange(p)[1] - p.ca) : 0) - Math.max(0, p.age - 31) * 3;
const termFor = (p: Player, r: number) => (p.age >= 33 ? 1 : p.age >= 30 ? (r < 0.5 ? 1 : 2) : r < 0.45 ? 2 : r < 0.85 ? 3 : 1);
/** What an AI club would pay to keep a player, as a share of what they ask (0: let them go). */
export function wants(s: Season, team: number, p: Player): number {
  // A club fights for its own youngsters, harder the better they are or could be.
  if (youthOf(s, p.id)?.team === team) {
    const talent = Math.max(p.ca + 8, p.dev?.pa ?? p.ca);
    return talent > 100 ? 1.05 + clamp((talent - 100) / 160, 0, 0.35) : 0;
  }
  const share = expectedShare(s.squads[team], p);
  if (share >= 0.9) return 1.15;
  if (p.age <= 23 && paRange(p)[1] >= 125) return 1.05;
  if (share >= 0.4 && p.age < 33) return 1;
  return 0;
}
/** Room an AI club has for a new face, once it has put money by for its own players. */
function spareRoom(s: Season, team: number): number {
  const m = s.market!;
  const own = [...s.squads[team].players, ...youthEnding(s, team)].filter((p) => isFinalYear(s, p.id) && !m.offers.some((o) => o.team === team && o.playerId === p.id) && wants(s, team, p) >= 1.05);
  return capSheet(s, team).room - own.reduce((n, p) => n + askingSalary(s, p), 0);
}
const setOffer = (s: Season, o: Offer): Season => withMarket(s, { offers: [...s.market!.offers.filter((x) => !(x.team === o.team && x.playerId === o.playerId)), o] });
const byId = (s: Season, id: string, team: number) => s.market!.offers.find((o) => o.playerId === id && o.team === team);
const say = (n: Offer) => `${money(n.salary)} a season for ${n.years} year${n.years === 1 ? '' : 's'}`;

/** After a round: rivals make offers to players in their final season, and clubs answer offers for their own. */
export function marketRound(s0: Season, round: number): Season {
  let s = withMarket(s0, { news: [], ticked: [...s0.market!.ticked, round] });
  if (s.champion !== undefined) return s;
  const news: MarketNews[] = [];
  const rng = createRng(deriveSeed(s.seed, `market-${yearOf(s)}-${round}`));
  const ticks = leagueRounds(s);
  const human = s.managed;
  // Now and then a promising youngster has other clubs after them.
  s.second?.sides.forEach((_, t) => {
    for (const p of youthEnding(s, t)) {
      const r = createRng(deriveSeed(s.seed, `war-${yearOf(s)}-${p.id}-${round}`));
      const others = s.market!.offers.filter((o) => o.playerId === p.id && o.team !== t && o.team !== human).length;
      const wanted = Math.max(p.ca + 8, p.dev!.pa) > 105 && createRng(deriveSeed(s.seed, `war-${yearOf(s)}-${p.id}`)).next() < WAR_CHANCE;
      if (wanted && others < 2 && r.next() < 2 / ticks) {
        const clubs = STATES.map((_x, i) => ({ i, r: r.next() })).filter(({ i }) => i !== t && i !== human && !byId(s, p.id, i)).sort((a, b) => a.r - b.r);
        for (const { i } of clubs) {
          const o: Offer = { playerId: p.id, team: i, salary: Math.max(MIN_SALARY, round5(askingSalary(s, p) * (1 + 0.25 * r.next()))), years: 2 + Math.floor(r.next() * 2) };
          if (spareRoom(s, i) < o.salary || capSheet(s, i).players >= MAX_SQUAD - 2) continue;
          s = setOffer(s, o);
          if (t === human) news.push({ text: `${STATES[i].name} want ${p.name} from your second XI: ${say(o)}.`, tone: 'bad', playerId: p.id });
          else if (byId(s, p.id, human)) news.push({ text: `${STATES[i].name} have also made ${p.name} an offer.`, tone: 'info', playerId: p.id });
          break;
        }
      }
      // Their own club doesn't wait long to answer.
      if (t !== human && s.market!.offers.some((o) => o.playerId === p.id && o.team !== t) && r.next() < 0.75) s = answer(s, p, t, news);
    }
  });
  const expiring = s.squads.flatMap((q, t) => q.players.filter((p) => isFinalYear(s, p.id)).map((p) => ({ p, t, r: rng.next() }))).sort((a, b) => a.r - b.r);
  for (const { p, t } of expiring) {
    const ask = askingSalary(s, p);
    const share = playedShare(s, t, p);
    const benched = share !== null && share < 0.4;
    for (let i = 0, start = Math.floor(rng.next() * 6); i < 6; i++) {
      const r = (start + i) % 6;
      if (r === t || r === human) continue;
      const have = byId(s, p.id, r);
      const roll = rng.next(), size = rng.next(), term = rng.next();
      if (have) {
        // Outbid by the manager: now and then they go again.
        const yours = byId(s, p.id, human);
        const up = yours && round5(Math.min(1.2 * ask, yours.salary * 1.04));
        if (up && up > have.salary && roll < 0.25 && capSheet(s, r).room >= up - have.salary) {
          s = setOffer(s, { ...have, salary: up });
          news.push(t === human ? { text: `${STATES[r].name} have raised their offer for ${p.name} to ${say({ ...have, salary: up })}.`, tone: 'bad', playerId: p.id } : { text: `${STATES[r].name} have raised their offer for ${p.name}.`, tone: 'bad', playerId: p.id });
        }
        continue;
      }
      const rivals = s.market!.offers.filter((o) => o.playerId === p.id && o.team !== t && o.team !== human).length;
      if (rivals >= 2 || roll > (benched ? 0.8 : 0.5) / ticks) continue;
      if (expectedShare(squadNext(s, r), p) < 0.9 || p.age >= 35) continue;
      const o: Offer = { playerId: p.id, team: r, salary: Math.max(MIN_SALARY, round5(ask * (0.98 + 0.18 * size))), years: termFor(p, term) };
      if (spareRoom(s, r) < o.salary || capSheet(s, r).players >= MAX_SQUAD - 2) continue;
      s = setOffer(s, o);
      if (t === human) news.push({ text: `${STATES[r].name} have offered ${p.name} ${say(o)}.`, tone: 'bad', playerId: p.id });
      else if (byId(s, p.id, human)) news.push({ text: `${STATES[r].name} have also made ${p.name} an offer.`, tone: 'info', playerId: p.id });
    }
    // The player's own club answers.
    if (t !== human && s.market!.offers.some((o) => o.playerId === p.id && o.team !== t) && rng.next() < 0.5) s = answer(s, p, t, news);
  }
  return withMarket(s, { news });
}

/** An AI club makes its player an offer, or matches the best one on the table, if it can and wants to. */
function answer(s: Season, p: Player, team: number, news?: MarketNews[]): Season {
  const most = wants(s, team, p);
  if (!most) return s;
  const ask = askingSalary(s, p);
  const have = byId(s, p.id, team);
  const best = Math.max(0, ...s.market!.offers.filter((o) => o.playerId === p.id && o.team !== team).map((o) => o.salary));
  const target = round5(clamp(best, ask, Math.max(ask, ask * most)));
  if (have && have.salary >= target) return s;
  const room = capSheet(s, team).room + (have?.salary ?? 0);
  const salary = Math.min(target, Math.floor(room / 5) * 5);
  if (salary < Math.max(MIN_SALARY, ask * LOWEST_OFFER, have?.salary ?? 0)) return s;
  const mine = byId(s, p.id, s.managed);
  if (mine) news?.push({ text: salary >= mine.salary ? `${STATES[team].name} have matched your offer to ${p.name}.` : `${STATES[team].name} have offered ${p.name} a new deal, below yours.`, tone: salary >= mine.salary ? 'bad' : 'info', playerId: p.id });
  return setOffer(s, { playerId: p.id, team, salary, years: have?.years ?? termFor(p, 0.5) });
}

// ---------------------------------------------------------------- contracts run out
/** A player picks from the offers they have (undefined if there are none). */
function choose(s: Season, p: Player, rng: Rng): { offer: Offer; why: string } | undefined {
  const at = teamOf(s, p.id);
  const ranked = s.market!.offers.filter((o) => o.playerId === p.id).map((o) => ({ o, a: appealOf(s, p, o), n: rng.gauss() * 0.05 })).sort((x, y) => y.a.total + y.n - x.a.total - x.n);
  return ranked.length ? { offer: ranked[0].o, why: reason(ranked[0].a, ranked[1]?.a, ranked[0].o.team === at) } : undefined;
}

/**
 * The season is over: everyone whose contract is up decides. `gone` are the
 * players who have retired. Returns the season with new contracts (squads
 * unchanged), where each player goes (-1 for free agents) and what happened.
 */
export function settleContracts(s0: Season, gone: Set<string>): { season: Season; to: Map<string, number>; moves: Move[] } {
  let s = withMarket(s0, { offers: s0.market!.offers.filter((o) => !gone.has(o.playerId)) });
  const year = yearOf(s);
  const to = new Map<string, number>();
  const moves: Move[] = [];
  const contracts = { ...s.market!.contracts };
  const up = s.squads.flatMap((q, t) => [...q.players.filter((p) => isFinalYear(s, p.id) && !gone.has(p.id)), ...youthEnding(s, t)].map((p) => ({ p, t }))).sort((a, b) => keepScore(b.p) - keepScore(a.p));
  // AI clubs make their own players offers first, the ones they most want to keep getting the money.
  // Their own youngsters come before anybody else, so the money for them isn't gone.
  for (const first of [true, false]) for (const { p, t } of up) if (t !== s.managed && !!youthOf(s, p.id) === first) s = answer(s, p, t);
  // Decisions don't change anybody else's view of the offers, so they are all made on the same day.
  for (const { p, t } of up) {
    const yours = !!byId(s, p.id, s.managed);
    const c = choose(s, p, createRng(deriveSeed(s.seed, `decide-${year}-${p.id}`)));
    const youth = !!youthOf(s, p.id);
    // An ordinary club cricketer nobody wants isn't news: they drift off, or stay on in the second XI.
    if (!c && youth && Math.max(p.ca, p.dev!.pa - 20) <= SENIOR_CEILING) continue;
    const base = { ...(youth ? { youth } : {}), playerId: p.id, name: p.name, age: p.age, ca: p.ca, from: t, ...(yours ? { yours } : {}) };
    if (!c) { to.set(p.id, -1); delete contracts[p.id]; moves.push({ ...base, kind: 'released', why: 'no offer' }); continue; }
    to.set(p.id, c.offer.team);
    contracts[p.id] = { salary: c.offer.salary, until: year + c.offer.years, since: year + 1 };
    moves.push({ ...base, to: c.offer.team, salary: c.offer.salary, years: c.offer.years, kind: c.offer.team === t ? 'stayed' : 'moved', why: c.why });
  }
  for (const id of gone) delete contracts[id];
  return { season: withMarket(s, { contracts, offers: [] }), to, moves };
}

/** Open the window on a season that has just been drawn up. */
export function openWindow(s: Season, freeAgents: FreeAgent[], moves: Move[]): Season {
  const m = s.market!;
  return bidForFreeAgents(withMarket({ ...s }, {
    index: indexFor([...s.squads]), topUp: m.nextTopUp, nextTopUp: STATES.map(() => 0), offers: [], ticked: [], news: [], freeAgents, moves, window: { week: 1 },
  }));
}

/** AI clubs with a gap and some money go for the free agents who'd improve them. */
function bidForFreeAgents(s0: Season): Season {
  let s = s0;
  const m = s.market!;
  const rng = createRng(deriveSeed(s.seed, `window-${m.window!.week}`));
  const teams = STATES.map((_, t) => ({ t, r: rng.next() })).sort((a, b) => a.r - b.r).map((x) => x.t).filter((t) => t !== s.managed);
  const pool = [...m.freeAgents].sort((a, b) => keepScore(b.player) - keepScore(a.player));
  for (const t of teams) {
    for (const { player: p } of pool) {
      const sheet = capSheet(s, t);
      if (s.market!.offers.filter((o) => o.team === t).length >= 2) break;
      if (sheet.players >= 21 || byId(s, p.id, t)) continue;
      const share = expectedShare(s.squads[t], p);
      if (share < 0.4 || (share < 0.9 && sheet.players >= 19)) continue;
      const pay = Math.max(MIN_SALARY, round5(askingSalary(s, p) * (0.92 + 0.14 * rng.next())));
      if (pay <= sheet.room) s = setOffer(s, { playerId: p.id, team: t, salary: pay, years: termFor(p, rng.next()) });
    }
  }
  return s;
}

/** A week of the window: free agents with offers may sign, then clubs bid again. The last week settles everyone. */
export function windowWeek(s0: Season): Season {
  let s = s0;
  const week = s.market!.window!.week;
  const last = week >= WINDOW_WEEKS;
  const news: MarketNews[] = [];
  const moves = [...s.market!.moves];
  const year = yearOf(s);
  for (const { player: p, from } of [...s.market!.freeAgents].sort((a, b) => keepScore(b.player) - keepScore(a.player))) {
    const rng = createRng(deriveSeed(s.seed, `sign-${week}-${p.id}`));
    const c = choose(s, p, rng);
    const mine = byId(s, p.id, s.managed);
    if (!c || (!last && rng.next() > 0.3 + 0.15 * week)) {
      if (mine) news.push({ text: `${p.name} is thinking about your offer.`, tone: 'info', playerId: p.id });
      continue;
    }
    const o = c.offer, t = o.team;
    const q = s.squads[t];
    s = { ...s, squads: s.squads.map((x, i) => (i === t ? { ...q, players: [...q.players, p] } : x)) };
    s = withMarket(s, {
      contracts: { ...s.market!.contracts, [p.id]: { salary: o.salary, until: year + o.years - 1, since: year } },
      offers: s.market!.offers.filter((x) => x.playerId !== p.id), freeAgents: s.market!.freeAgents.filter((f) => f.player.id !== p.id),
    });
    moves.push({ playerId: p.id, name: p.name, age: p.age, ca: p.ca, from, to: t, salary: o.salary, years: o.years, kind: 'signed', why: c.why, ...(mine ? { yours: true } : {}) });
    if (t === s.managed) news.push({ text: `${p.name} has signed for you: ${say(o)}.`, tone: 'good', playerId: p.id });
    else news.push({ text: `${p.name} has signed for ${STATES[t].name}${mine ? `, turning you down (${c.why})` : ''}.`, tone: mine ? 'bad' : 'info', playerId: p.id });
  }
  s = withMarket(s, { news, moves, window: { ...s.market!.window!, week: week + 1 } });
  return last ? s : bidForFreeAgents(s);
}

/** The window shuts: anyone still without a club leaves the first-class game. */
export function shutWindow(s: Season): Season {
  const m = s.market!;
  const moves = [...m.moves, ...m.freeAgents.map(({ player: p, from }) => ({ playerId: p.id, name: p.name, age: p.age, ca: p.ca, from, kind: 'gone' as const, why: 'no club' }))];
  const { window: _w, ...rest } = m;
  return { ...s, market: { ...rest, offers: [], freeAgents: [], moves } };
}

/** Final places (1-6) by state: the champion, the beaten finalist, then the table. */
export function finalPlaces(s: Season): number[] {
  const fin: Fixture | undefined = s.fixtures.find((f) => f.final);
  const rows = table(s).map((r) => r.team);
  const top = s.champion !== undefined && fin ? [s.champion, fin.home === s.champion ? fin.away : fin.home] : [];
  const order = [...top, ...rows.filter((t) => !top.includes(t))];
  return STATES.map((_, t) => order.indexOf(t) + 1);
}
