/**
 * Club finances, in thousands of dollars.
 *
 * Wages come out of the salary cap, which is the same for everybody. A club's
 * own money is separate. In: a yearly grant (equal for all), prize money by
 * finishing place, and the gate at home matches (crowds.ts). Out: coaches' and
 * scouts' wages at the end of the season (staff.ts), and whatever the manager
 * buys: a capped wage top-up for the next season, marketing, work on the ground
 * and the pitch (homepitch.ts), and places for more coaches and scouts. The top-up is
 * small and lasts one season, so a rich side can't run away with the league.
 *
 * The balance can only go below zero through staff wages. An overdrawn club
 * can't buy anything until it's back in the black.
 */
import { clamp } from '../physics/math.ts';
import type { Fixture, FixtureResult, Season } from './shield.ts';
import { START_COACH_SLOTS, MAX_COACH_SLOTS, emptyStaff } from './coaches.ts';
import { MAX_TOP_UP, SALARY_CAP, capSheet, finalPlaces, topUpFor, windowOpen } from './contracts.ts';
import { CAMPAIGNS, type CampaignId, DEFAULT_PRICE, type Gate, MAX_PRICE, STADIUM_LEVELS, STADIUM_WEAR, crowdFor, homeToCome, interestAfter, renovationCost, stadiumLevel } from './crowds.ts';
import { type PitchDesign, designOf, pitchCost, pitchOpen, usualDesign } from './homepitch.ts';
import { MAX_SCOUT_SLOTS, START_SCOUT_SLOTS } from './scouting.ts';
import { staffWages } from './staff.ts';
import { STATES, table } from './shield.ts';

export const STARTING_CASH = 100;
export const GRANT = 150;
/** Prize money for finishing 1st to 6th. */
export const PRIZES = [350, 260, 190, 150, 120, 100];
export const COACH_SLOT_COSTS = [300, 450];
export const SCOUT_SLOT_COSTS = [150, 250];

export type LedgerKind = 'grant' | 'prize' | 'gate' | 'staff' | 'wages' | 'marketing' | 'ground' | 'places' | 'other';
export interface LedgerLine { year: number; text: string; amount: number; /** Missing in older saves. */ kind?: LedgerKind }
export interface Finance {
  cash: number;
  ledger: LedgerLine[];
  /** A day's ticket ($). */
  price: number;
  /** How interested the state is in its side, 0-100. */
  interest: number;
  /** Condition of the ground, 1-5: it wears between renovations. */
  stadium: number;
  /** The season of the last renovation (one a season). */
  renovated?: number;
  /** This season's marketing. */
  campaigns: CampaignId[];
  /** The fixture a big match push was bought for. */
  push?: string;
  gates: Gate[];
  /** The manager's own recipe for the home pitch (missing: the usual one). */
  pitch?: PitchDesign;
}
export const newFinance = (): Finance => ({ cash: STARTING_CASH, ledger: [], price: DEFAULT_PRICE, interest: 50, stadium: 4, campaigns: [], gates: [] });

const year = (s: Season) => s.year ?? 1;
/** Money in or out, with a line in the books. */
export function book(s: Season, text: string, amount: number, kind: LedgerKind): Season {
  const f = s.finance!;
  return { ...s, finance: { ...f, cash: f.cash + amount, ledger: [...f.ledger, { year: year(s), text, amount, kind }].slice(-80) } };
}
const ORD = ['1st', '2nd', '3rd', '4th', '5th', '6th'];

/** What each level of the old training centre and youth academy cost, for paying it back. */
const OLD_FACILITIES: Record<string, { name: string; costs: number[] }> = { training: { name: 'training centre', costs: [250, 400, 600] }, academy: { name: 'youth academy', costs: [200, 350, 550] } };
/** A save from before crowds: the new parts of the books, and money back for facilities that are gone. */
export function ensureFinance(s0: Season): Season {
  const old = s0.finance as (Finance & { facilities?: Record<string, number> }) | undefined;
  if (!old) return { ...s0, finance: newFinance() };
  if (old.gates && !old.facilities) return s0;
  const { facilities, ...rest } = old;
  let s: Season = { ...s0, finance: { ...newFinance(), ...rest } };
  for (const [id, x] of Object.entries(OLD_FACILITIES)) {
    const paid = x.costs.slice(0, facilities?.[id] ?? 0).reduce((a, b) => a + b, 0);
    if (paid) s = book(s, `Refund for the ${x.name}`, paid, 'other');
  }
  return s;
}

/** After one of the manager's matches: the gate, if it was at home, and what people made of it. */
export function settleMatch(before: Season, s: Season, f: Fixture, r: FixtureResult): Season {
  if (!s.finance || !before.finance || f.test || (f.home !== s.managed && f.away !== s.managed) || s.finance.gates.some((g) => g.fixture === f.id && g.year === year(s))) return s;
  let out = s;
  if (f.home === s.managed) {
    const { day, total, price, revenue } = crowdFor(before, f, { names: r.teams });
    const gate: Gate = { fixture: f.id, year: year(s), opponent: f.away, day, total, price, revenue };
    out = { ...out, finance: { ...out.finance!, gates: [...out.finance!.gates, gate].slice(-24) } };
    out = book(out, `Gate: ${total.toLocaleString('en-AU')} against ${STATES[f.away].name}`, revenue, 'gate');
  }
  return { ...out, finance: { ...out.finance!, interest: Math.round(10 * interestAfter(out.finance!.interest, r, f.home === s.managed ? 0 : 1)) / 10 } };
}

/** The Shield has been won: final places, prize money, staff wages, and the other clubs' wage top-ups for next season. */
export function settleSeason(s0: Season): Season {
  if (s0.champion === undefined || !s0.market || s0.market.paidYear === year(s0)) return s0;
  const places = finalPlaces(s0);
  // Other clubs put about a third of their income into wages, up to the same limit.
  const nextTopUp = STATES.map((_, t) => (t === s0.managed ? s0.market!.nextTopUp[t] : Math.min(MAX_TOP_UP, Math.round((0.33 * (GRANT + PRIZES[places[t] - 1])) / 10) * 10)));
  let s: Season = { ...s0, market: { ...s0.market, places, nextTopUp, paidYear: year(s0) } };
  if (!s.finance) return s;
  const place = places[s.managed];
  s = book(s, 'State grant', GRANT, 'grant');
  s = book(s, `Prize money, ${ORD[place - 1]} place`, PRIZES[place - 1], 'prize');
  const staff = staffWages(s);
  return staff ? book(s, 'Coaches\u2019 and scouts\u2019 wages', -staff, 'staff') : s;
}

/** Into a new season: the ground wears, marketing runs out and interest settles down over the winter. */
export function rolloverFinance(f: Finance): Finance {
  const { push: _p, ...rest } = f;
  return { ...rest, campaigns: [], stadium: Math.max(1, Math.round((f.stadium - STADIUM_WEAR) * 100) / 100), interest: Math.round(10 * (f.interest + 0.25 * (50 - f.interest))) / 10 };
}

/** Where the money stands this season, and where it's heading. */
export interface Outlook {
  cash: number;
  /** Money in and out so far this season. */
  in: number; out: number;
  /** Still to come: the grant, prize money for the present place, gates at the present price, and staff wages. */
  grant: number; prize: number; place: number; gates: number; matches: number; staff: number;
  /** The balance at the end of the season if nothing else changes. */
  end: number;
}
export function outlook(s: Season): Outlook {
  const f = s.finance!, lines = f.ledger.filter((l) => l.year === year(s));
  const sum = (sign: 1 | -1) => lines.reduce((n, l) => n + Math.max(0, sign * l.amount), 0);
  const paid = s.market?.paidYear === year(s);
  const started = s.fixtures.some((x) => x.result && !x.final);
  const place = paid ? s.market!.places[s.managed] : started ? table(s).findIndex((r) => r.team === s.managed) + 1 : s.market?.places[s.managed] ?? 4;
  const left = homeToCome(s);
  const x = { grant: paid ? 0 : GRANT, prize: paid ? 0 : PRIZES[place - 1], gates: left.reduce((n, m) => n + crowdFor(s, m).revenue, 0), staff: paid ? 0 : staffWages(s) };
  return { cash: f.cash, in: sum(1), out: sum(-1), place, matches: left.length, ...x, end: f.cash + x.grant + x.prize + x.gates - x.staff };
}

export interface SpendResult { season: Season; error?: string }
const NO_MONEY = 'You can\u2019t afford that yet.';
/** Set how much of the club's money tops up next season's cap (this season's while the window is open). */
export function setTopUp(s: Season, amount: number): SpendResult {
  const now = topUpFor(s, s.managed);
  const want = Math.round(clamp(Number.isFinite(amount) ? amount : 0, 0, MAX_TOP_UP) / 10) * 10;
  const diff = want - now;
  if (!diff) return { season: s };
  if (diff > s.finance!.cash) return { season: s, error: 'You don\u2019t have that much money.' };
  if (diff < 0 && capSheet(s, s.managed).room + diff < 0) return { season: s, error: 'Your contracts and offers already need that money.' };
  const key = windowOpen(s) ? 'topUp' : 'nextTopUp';
  const list = s.market![key].map((x, t) => (t === s.managed ? want : x));
  const out = book({ ...s, market: { ...s.market!, [key]: list } }, diff > 0 ? 'Added to the wage budget' : 'Taken back from the wage budget', -diff, 'wages');
  return { season: out };
}
export const setPrice = (s: Season, price: number): Season => ({ ...s, finance: { ...s.finance!, price: Math.round(clamp(Number.isFinite(price) ? price : DEFAULT_PRICE, 0, MAX_PRICE)) } });

/** Why a campaign can't be bought now, if it can't. */
export function campaignBlock(s: Season, id: CampaignId): string | undefined {
  const f = s.finance!, next = homeToCome(s)[0];
  if (id === 'push' ? !!next && f.push === next.id : f.campaigns.includes(id)) return 'Running';
  if (!next) return 'No home matches left';
  return undefined;
}
export function runCampaign(s: Season, id: CampaignId): SpendResult {
  const block = campaignBlock(s, id), { cost, name } = CAMPAIGNS[id];
  if (block) return { season: s, error: `${block}.` };
  if (cost > s.finance!.cash) return { season: s, error: NO_MONEY };
  const f = s.finance!;
  return { season: book({ ...s, finance: id === 'push' ? { ...f, push: homeToCome(s)[0].id } : { ...f, campaigns: [...f.campaigns, id] } }, `Marketing: ${name.toLowerCase()}`, -cost, 'marketing') };
}
/** Renovate the ground: up a level, as good as new for that level. Once a season. */
export function renovate(s: Season): SpendResult {
  const f = s.finance!, cost = renovationCost(f.stadium);
  if (cost === undefined) return { season: s, error: 'The ground couldn\u2019t be better.' };
  if (f.renovated === year(s)) return { season: s, error: 'The builders have already been this season.' };
  if (cost > f.cash) return { season: s, error: NO_MONEY };
  const level = Math.min(STADIUM_LEVELS, stadiumLevel(f.stadium) + 1);
  return { season: book({ ...s, finance: { ...f, stadium: level, renovated: year(s) } }, `Ground renovated, level ${level}`, -cost, 'ground') };
}
/** Relay or re-prepare the home pitch, before the season. */
export function preparePitchAs(s: Season, d: PitchDesign): SpendResult {
  if (!pitchOpen(s)) return { season: s, error: 'The pitch can only be changed before your first match of the season.' };
  const c = (x: number) => Math.round(clamp(x, 0.03, 0.95) * 100) / 100;
  const want: PitchDesign = { soil: d.soil, grass: c(d.grass), moisture: c(d.moisture), rolling: c(d.rolling) };
  const cost = pitchCost(s, want);
  if (!cost) return { season: s, error: 'That\u2019s the pitch you already have.' };
  if (cost > s.finance!.cash) return { season: s, error: NO_MONEY };
  const relaid = want.soil !== designOf(s).soil, usual = usualDesign(s.managed);
  const back = want.soil === usual.soil && (['grass', 'moisture', 'rolling'] as const).every((k) => Math.abs(want[k] - usual[k]) < 0.005);
  return { season: book({ ...s, finance: { ...s.finance!, pitch: back ? undefined : want } }, relaid ? 'Pitch relaid with new soil' : 'New pitch preparation', -cost, 'ground') };
}

export type Purchase = 'coachSlot' | 'scoutSlot';
/** What the next step costs (undefined when there's nothing more to buy). */
export function priceOf(s: Season, what: Purchase): number | undefined {
  if (what === 'coachSlot') { const n = s.coaching?.slots ?? START_COACH_SLOTS; return n < MAX_COACH_SLOTS ? COACH_SLOT_COSTS[n - START_COACH_SLOTS] : undefined; }
  const n = s.scouting?.slots ?? START_SCOUT_SLOTS;
  return n < MAX_SCOUT_SLOTS ? SCOUT_SLOT_COSTS[n - START_SCOUT_SLOTS] : undefined;
}
export function buy(s: Season, what: Purchase): SpendResult {
  const price = priceOf(s, what);
  if (price === undefined) return { season: s, error: 'There\u2019s nothing more to buy there.' };
  if (price > s.finance!.cash) return { season: s, error: NO_MONEY };
  if (what === 'coachSlot') { const st = s.coaching ?? emptyStaff(); return { season: book({ ...s, coaching: { ...st, slots: st.slots + 1 } }, 'Extra coaching place', -price, 'places') }; }
  return { season: book({ ...s, scouting: { ...s.scouting!, slots: s.scouting!.slots + 1 } }, 'Extra scouting place', -price, 'places') };
}
/** The most a club can pay in wages for the season being planned. */
export const wageLimit = (s: Season): number => SALARY_CAP + topUpFor(s, s.managed);
