/**
 * Crowds at the manager's home matches, and what they're worth.
 *
 * - Shield crowds are small: about BASE_DAY people a day at an ordinary club.
 *   Interest in the side (0-100) moves them most. It follows results and how
 *   exciting the cricket is: quick scoring, sixes, hundreds, five-fors and
 *   close finishes, home or away. It drifts back towards average in the winter.
 * - Internationals pull people in, yours more than the visitors'. So do a high
 *   place in the table, a well-kept ground, marketing, lights, and a final.
 * - A dearer ticket keeps people away. How many depends on how well off the
 *   state's crowd is (AFFLUENCE, 1-3). Cheap tickets bring in a few more.
 * - A good crowd lifts the home side a little (`crowdLift`).
 *
 * The figures are estimates made for the game, not measured attendances.
 */
import { clamp } from '../physics/math.ts';
import { createRng, deriveSeed } from '../physics/rng.ts';
import type { Player } from '../players/player.ts';
import { unavailableFor } from './calendar.ts';
import { type Fixture, type FixtureResult, type Season, STATES, formatOf, involves, modeOf, table } from './shield.ts';
import { squadOf } from './international.ts';
import { pickXI } from './squads.ts';

export const BASE_DAY = 900;
export const DEFAULT_PRICE = 10;
export const MAX_PRICE = 40;
/** Members and children get in free: the share of a crowd that buys a ticket. */
export const PAYING = 0.7;
export type Affluence = 1 | 2 | 3;
export const AFFLUENCE: Record<string, Affluence> = { nsw: 3, vic: 3, qld: 2, wa: 2, sa: 1, tas: 1 };
export const affluenceOf = (team: number): Affluence => AFFLUENCE[STATES[team].id];
/** How far above the usual price ($) a crowd will go before it thins out badly. */
const TOLERANCE: Record<Affluence, number> = { 1: 10, 2: 16, 3: 24 };
/** Seats, where a big day could fill them. */
const SEATS: Record<string, number> = { junction: 7000 };

// ---------------------------------------------------------------- marketing
export type CampaignId = 'ads' | 'families' | 'stars' | 'push';
export const CAMPAIGNS: Record<CampaignId, { name: string; cost: number; text: string }> = {
  ads: { name: 'Radio and social ads', cost: 15, text: '10% bigger crowds all season.' },
  families: { name: 'Family days', cost: 12, text: '12% bigger crowds all season while tickets are $10 or less, 3% if they\u2019re dearer.' },
  stars: { name: 'Meet the stars', cost: 12, text: 'Your internationals draw twice the crowd all season, when they play.' },
  push: { name: 'Big match push', cost: 8, text: '30% more at your next home match only.' },
};

// ---------------------------------------------------------------- the ground
export const STADIUM_LEVELS = 5;
/** Lost each season: a level every five years. */
export const STADIUM_WEAR = 0.2;
/** Crowds change by this much for each level away from a good, ordinary ground (4). */
const STADIUM_DRAW = 0.09;
/** Cost of a renovation up to each level. */
const RENOVATE = [0, 0, 40, 55, 75, 100];
export const STADIUM_WORDS = ['', 'Run down', 'Tired', 'Fair', 'Good', 'Superb'];
/** The level a ground's condition (1-5, with wear) counts as. */
export const stadiumLevel = (condition: number): number => clamp(Math.ceil(condition - 1e-6), 1, STADIUM_LEVELS);
/** What the next renovation costs, or undefined for a ground that is as good as new. */
export const renovationCost = (condition: number): number | undefined => (condition > STADIUM_LEVELS - 1e-6 ? undefined : RENOVATE[Math.min(STADIUM_LEVELS, stadiumLevel(condition) + 1)]);

// ---------------------------------------------------------------- interest
/** How exciting a side's cricket was in a match, 0-100 (50 is an ordinary Shield match). */
export function excitement(r: FixtureResult, side: 0 | 1): number {
  const own = r.innings.filter((x) => x.battingTeam === side);
  const balls = own.reduce((n, x) => n + x.balls, 0), runs = own.reduce((n, x) => n + x.runs, 0);
  const sixes = own.reduce((n, x) => n + Object.values(x.card).reduce((a, c) => a + (c.sixes ?? 0), 0), 0);
  const feats = (r.milestones ?? []).filter((m) => m.team === side && m.kind !== 'fifty').length;
  const margin = /by (\d+) (run|wicket)/.exec(r.text);
  const close = r.tie || (margin && (margin[2] === 'run' ? Number(margin[1]) <= 40 : Number(margin[1]) <= 3)) ? 14 : 0;
  return clamp(50 + (balls ? clamp((runs / balls) * 6 - 3.05, -1.2, 1.5) * 24 : 0) + clamp((sixes - 3.5) * 1.6, -5, 14) + (feats - 1.7) * 4 + close - (r.winner === -1 && !r.tie ? 8 : 0), 0, 100);
}
/** Interest after a match: it moves part of the way to how that one went. */
export function interestAfter(interest: number, r: FixtureResult, side: 0 | 1): number {
  const result = r.tie ? 65 : r.winner === side ? 82 : r.winner === -1 ? 45 : 25;
  const match = 50 + 1.5 * (0.55 * result + 0.45 * excitement(r, side) - 50);
  return clamp(interest + 0.22 * (match - interest), 0, 100);
}
export const interestWord = (i: number): string => (i >= 72 ? 'Buzzing' : i >= 58 ? 'Growing' : i >= 43 ? 'Steady' : i >= 30 ? 'Fading' : 'Low');

// ---------------------------------------------------------------- a day at the cricket
/** How many come at a price, against the usual one. */
export function priceDraw(price: number, affluence: Affluence): number {
  const over = price - DEFAULT_PRICE;
  return over <= 0 ? 1 - 0.018 * over : Math.exp(-((over / TOLERANCE[affluence]) ** 1.5));
}
/** Players people come to see: in Australia's squad or already capped or, with no Tests in the season, the very best. */
export function isStar(s: Season, p: Player): boolean {
  return s.intl ? s.intl.callUps.includes(p.id) || !!s.intl.records[p.id]?.caps : p.ca >= 145;
}

export interface Gate {
  fixture: string; year: number; opponent: number;
  /** People through the gate on an average day, and over the match. */
  day: number; total: number;
  price: number; revenue: number;
}
export interface CrowdForecast extends Omit<Gate, 'fixture' | 'year' | 'opponent'> {
  /** What is moving the crowd, as changes against an ordinary day (0.1 is 10% more). */
  because: { text: string; by: number }[];
  /** Kept away by a ticket dearer than the usual one, each day. */
  pricedOut: number;
}

/** The crowd for one of the manager's home matches. Certain once it's played; `names` are the two XIs then. */
export function crowdFor(s: Season, f: Fixture, opts: { price?: number; names?: [string[], string[]] } = {}): CrowdForecast {
  const club = s.finance!, price = opts.price ?? club.price;
  const because: CrowdForecast['because'] = [];
  const add = (text: string, factor: number) => { if (Math.abs(factor - 1) >= 0.005) because.push({ text, by: factor - 1 }); return factor; };
  const xi = (team: number, side: 0 | 1): Player[] => {
    const squad = squadOf(s, team);
    if (opts.names) return squad.players.filter((p) => opts.names![side].includes(p.name));
    return pickXI(squad, { unavailable: unavailableFor(s, f) }).players;
  };
  const mine = xi(f.home, 0).filter((p) => isStar(s, p)).length, theirs = xi(f.away, 1).filter((p) => isStar(s, p)).length;
  const has = (id: CampaignId) => club.campaigns.includes(id);
  let k = add('Interest in the side', Math.exp((club.interest - 50) * 0.016));
  const played = s.fixtures.filter((x) => x.result && !x.final && involves(x, f.home)).length;
  if (played >= 2 && !f.final) k *= add('Place in the table', 1 + 0.035 * (3.5 - (table(s).findIndex((r) => r.team === f.home) + 1)));
  k *= add(`${s.intl ? 'Internationals' : 'Big names'} playing`, 1 + Math.min(0.5, 0.07 * mine * (has('stars') ? 2 : 1) + 0.03 * theirs));
  k *= add('Condition of the ground', 1 + STADIUM_DRAW * (stadiumLevel(club.stadium) - 4));
  k *= add('Marketing', 1 + (has('ads') ? 0.1 : 0) + (has('families') ? (price <= DEFAULT_PRICE ? 0.12 : 0.03) : 0) + (club.push === f.id ? 0.3 : 0));
  if (f.dayNight) k *= add('Day-night cricket', 1.25);
  if (f.final) k *= add('It\u2019s the final', 3);
  // Half as many matches in the short season: each is a bigger occasion.
  const base = BASE_DAY * (modeOf(s) === 'short' ? 2 : 1) * k * (1 + 0.1 * clamp(createRng(deriveSeed(s.seed, `crowd-${f.id}`)).gauss(), -1.5, 1.5));
  const draw = add('Ticket price', priceDraw(price, affluenceOf(f.home)));
  const day = Math.round(Math.min(SEATS[f.ground] ?? 30000, base * draw) / 10) * 10;
  const total = day * (formatOf(f).days ?? 4);
  return { day, total, price, revenue: Math.round((total * PAYING * price) / 1000), because, pricedOut: draw < 1 ? Math.round((base * (1 - draw)) / 10) * 10 : 0 };
}
/** How much a crowd lifts the home side, 0 (an ordinary day or quieter) to 1. */
export const crowdLift = (day: number, mode: 'short' | 'full'): number => clamp((day / (mode === 'short' ? 2 : 1) - BASE_DAY) / 1500, 0, 1);
/** The day's crowd for a Shield match at the manager's home ground (the only crowds that are followed). */
export const homeCrowd = (s: Season, f: Fixture): number | undefined => (s.finance && !f.test && f.home === s.managed ? crowdFor(s, f).day : undefined);
/** The manager's home matches still to come. */
export const homeToCome = (s: Season): Fixture[] => s.fixtures.filter((f) => !f.result && f.home === s.managed);
