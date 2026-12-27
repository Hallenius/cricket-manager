import { captaincy } from '../players/tactical.ts';
import { isSpin } from '../bowling/bowler.ts';
import { type Team } from '../players/generate.ts';
import { type Player, battingRating, bowlingRating } from '../players/player.ts';
import type { BatRole, BowlRole } from '../players/roles.ts';
import { type Squad, pickXI } from './squads.ts';

/**
 * Line-ups the manager plans on the squad page: eleven slots in batting order
 * (null = still open), the captain, the keeper and any roles. The one marked
 * as first choice is the side match day starts from.
 */
export interface Lineup {
  id: string;
  name: string;
  /** Player ids by batting position. */
  slots: (string | null)[];
  captainId?: string;
  keeperId?: string;
  batRoles?: Record<string, BatRole>;
  bowlRoles?: Record<string, BowlRole>;
  /** The 12th man and the other reserve (ids); unset = the selectors' choice. */
  reserves?: (string | null)[];
}
export interface Lineups {
  list: Lineup[];
  /** The starred line-up (id): the side for the first match, and whenever it has been changed since the last one. */
  first?: string;
  /** The starred line-up was chosen or edited since the last match began, so it plays next instead of last match's side. */
  changed?: boolean;
}

/** The line-ups after a change on the squad page, noting whether the starred side is a new choice (a new name isn't). */
export function noteChange(before: Lineups, next: Lineups): Lineups {
  const starred = (x: Lineups) => { const l = x.list.find((y) => y.id === x.first); return l && JSON.stringify({ ...l, name: '' }); };
  const now = starred(next);
  const { changed: _, ...rest } = next;
  return now && (before.changed || now !== starred(before)) ? { ...rest, changed: true } : rest;
}

export const SIDE = 11;
/** Keeping from here up is a specialist's. */
export const KEEPER_FROM = 13;
/** A bowling rating from here up is a proper bowling option. */
export const BOWLER_FROM = 9.5;
/** Facing the new ball well enough to open. */
export const OPENER_FROM = 11;

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const find = (squad: Squad, id?: string | null) => (id ? squad.players.find((p) => p.id === id) : undefined);

/** How suited a batter is to the new ball (1-20): technique, concentration and defence. */
export const openingRating = (p: Player) =>
  (p.batting.technique + p.mental.concentration + p.batting.shots.frontFoot.defence + p.batting.shots.backFoot.defence) / 4;
export const isKeeper = (p: Player) => p.fielding.keeping >= KEEPER_FROM;

export function lineupFrom(team: Team, id: string, name: string): Lineup {
  const order = team.order ?? team.players.map((p) => p.id);
  return { id, name, slots: Array.from({ length: SIDE }, (_, i) => order[i] ?? null), captainId: team.captainId, keeperId: team.keeperId };
}
export const lineupIds = (l: Lineup): string[] => l.slots.filter((x): x is string => !!x);

/** The players in batting order, open slots left out. */
export const lineupPlayers = (l: Lineup, squad: Squad): Player[] => l.slots.map((id) => find(squad, id)).filter((p): p is Player => !!p);

/**
 * Put a player in a batting position. Someone already in the side swaps places
 * with whoever is there; a new player takes over the slot, and the armband or
 * gloves left behind go back to the default.
 */
export function placeInLineup(l: Lineup, id: string, slot: number): Lineup {
  if (slot < 0 || slot >= SIDE) return l;
  const slots = [...l.slots];
  const from = slots.indexOf(id);
  if (from === slot) return l;
  const there = slots[slot];
  if (from >= 0) slots[from] = there;
  slots[slot] = id;
  return tidy({ ...l, slots });
}
export function dropFromLineup(l: Lineup, id: string): Lineup {
  return tidy({ ...l, slots: l.slots.map((x) => (x === id ? null : x)) });
}
/** A captain or keeper who isn't in the side is no captain or keeper. */
function tidy(l: Lineup): Lineup {
  const inSide = (id?: string) => (id && l.slots.includes(id) ? id : undefined);
  return { ...l, captainId: inSide(l.captainId), keeperId: inSide(l.keeperId), ...(l.reserves ? { reserves: l.reserves.map((id) => (id && !l.slots.includes(id) ? id : null)) } : {}) };
}
/** Drop players who have left the squad. */
export function cleanLineup(l: Lineup, squad: Squad): Lineup {
  return l.slots.every((id) => !id || find(squad, id)) ? l : tidy({ ...l, slots: l.slots.map((id) => (find(squad, id) ? id : null)) });
}

/** Who leads and who keeps: the ones named, or the squad captain (else the best leader) and the best gloveman. */
export function lineupCaptain(l: Lineup, squad: Squad): Player | undefined {
  const ps = lineupPlayers(l, squad);
  return ps.find((p) => p.id === l.captainId) ?? ps.find((p) => p.id === squad.captainId) ?? [...ps].sort((a, b) => captaincy(b) - captaincy(a))[0];
}
export function lineupKeeper(l: Lineup, squad: Squad): Player | undefined {
  const ps = lineupPlayers(l, squad);
  return ps.find((p) => p.id === l.keeperId) ?? [...ps].sort((a, b) => b.fielding.keeping - a.fielding.keeping)[0];
}

/** The players who can bowl in this side, best first (not the keeper, nor anyone told not to). */
export function lineupBowlers(l: Lineup, squad: Squad): Player[] {
  const keeper = lineupKeeper(l, squad);
  return lineupPlayers(l, squad)
    .filter((p) => p !== keeper && l.bowlRoles?.[p.id] !== 'none' && bowlingRating(p) >= BOWLER_FROM)
    .sort((a, b) => bowlingRating(b) - bowlingRating(a));
}

export interface LineupBalance {
  /** Averages on the 1-20 scale; null when nobody in the side covers it. */
  topOrder: number | null;
  lowerOrder: number | null;
  pace: number | null;
  spin: number | null;
  keeping: number | null;
  fielding: number | null;
  picked: number;
  paceBowlers: number;
  spinners: number;
  rightHanders: number;
  leftHanders: number;
  averageCa: number | null;
  averageAge: number | null;
}

/** The strengths of a side: batting in the top six and below, the attack, the gloves and the fielding. */
export function lineupBalance(l: Lineup, squad: Squad): LineupBalance {
  const ps = lineupPlayers(l, squad);
  const at = (from: number, to: number) => l.slots.slice(from, to).map((id) => find(squad, id)).filter((p): p is Player => !!p);
  const keeper = lineupKeeper(l, squad);
  const bowlers = lineupBowlers(l, squad);
  const pace = bowlers.filter((p) => !isSpin(p.bowlStyle));
  const spin = bowlers.filter((p) => isSpin(p.bowlStyle));
  return {
    topOrder: mean(at(0, 6).map(battingRating)), lowerOrder: mean(at(6, SIDE).map(battingRating)),
    pace: mean(pace.slice(0, 3).map(bowlingRating)), spin: spin.length ? bowlingRating(spin[0]) : null,
    keeping: keeper?.fielding.keeping ?? null,
    fielding: mean(ps.filter((p) => p !== keeper).map((p) => (p.fielding.catching + p.fielding.throwing + p.fielding.agility) / 3)),
    picked: ps.length, paceBowlers: pace.length, spinners: spin.length,
    rightHanders: ps.filter((p) => p.batHand === 'right').length, leftHanders: ps.filter((p) => p.batHand === 'left').length,
    averageCa: mean(ps.map((p) => p.ca)), averageAge: mean(ps.map((p) => p.age)),
  };
}

export interface LineupCheck { id: 'eleven' | 'keeper' | 'openers' | 'attack' | 'newBall' | 'spin' | 'tail' | 'away' | 'injured' | 'workload'; ok: boolean; text: string }

/** Is the side sound? One line for each thing a selector would look at. */
export function lineupChecks(l: Lineup, squad: Squad, opts: { spinners?: number; unavailable?: string[]; injured?: string[]; overworked?: string[] } = {}): LineupCheck[] {
  const ps = lineupPlayers(l, squad);
  const out: LineupCheck[] = [];
  const add = (id: LineupCheck['id'], ok: boolean, text: string) => out.push({ id, ok, text });
  const gaps = SIDE - ps.length;
  add('eleven', gaps === 0, gaps === 0 ? 'Eleven picked' : `${gaps} place${gaps === 1 ? '' : 's'} still to fill`);
  const injured = ps.filter((p) => opts.injured?.includes(p.id));
  if (injured.length) add('injured', false, `Injured for the next match: ${injured.map((p) => p.name).join(', ')}`);
  const tired = ps.filter((p) => opts.overworked?.includes(p.id) && !injured.includes(p));
  if (tired.length) add('workload', false, `High injury risk: ${tired.map((p) => p.name).join(', ')}`);
  const away = ps.filter((p) => opts.unavailable?.includes(p.id) && !injured.includes(p));
  if (away.length) add('away', false, `Away for the next match: ${away.map((p) => p.name).join(', ')}`);
  const k = lineupKeeper(l, squad);
  const spare = ps.find((p) => p !== k && isKeeper(p));
  if (!k) add('keeper', false, 'No wicket-keeper');
  else if (isKeeper(k)) add('keeper', true, `${k.name} keeps wicket (Wicket-keeping ${k.fielding.keeping})`);
  else add('keeper', false, `${k.name} isn\u2019t a specialist keeper (Wicket-keeping ${k.fielding.keeping})${spare ? `, but ${spare.name} is` : ''}`);
  const openers = l.slots.slice(0, 2).map((id) => find(squad, id));
  const shaky = openers.filter((p): p is Player => !!p && openingRating(p) < OPENER_FROM);
  if (openers.some((p) => !p)) add('openers', false, 'Needs two openers');
  else add('openers', !shaky.length, shaky.length ? `${shaky.map((p) => p.name).join(' and ')} may struggle against the new ball` : 'Both openers can face the new ball');
  const bowlers = lineupBowlers(l, squad);
  const pace = bowlers.filter((p) => !isSpin(p.bowlStyle));
  const spin = bowlers.filter((p) => isSpin(p.bowlStyle));
  add('attack', bowlers.length >= 4, bowlers.length >= 5 ? `${bowlers.length} bowling options` : bowlers.length === 4 ? 'Four bowling options, with no spare' : `Only ${bowlers.length} bowling option${bowlers.length === 1 ? '' : 's'}: four is the minimum`);
  add('newBall', pace.length >= 2, pace.length >= 2 ? 'A pair of quicks for the new ball' : 'Needs two pace bowlers for the new ball');
  const want = opts.spinners ?? 1;
  add('spin', spin.length >= want, spin.length >= want
    ? spin.length ? `${spin.length} spinner${spin.length === 1 ? '' : 's'}` : 'No spinner, which suits the next pitch'
    : want > 1 ? `The next pitch suits ${want} spinners: you have ${spin.length || 'none'}` : 'No spinner');
  const tail = ps.filter((p) => battingRating(p) < 8).length;
  add('tail', tail <= 4, tail <= 4 ? (tail ? `Tail of ${tail}` : 'Everyone can bat') : `Long tail: ${tail} who can\u2019t bat much`);
  return out;
}

/** How far apart two players are in what they'd bring to a side (0 = the same job done as well). */
export function playerDistance(a: Player, b: Player): number {
  const batW = (p: Player) => (p.role.kind === 'bowler' ? 0.35 : 1);
  const bowlW = (p: Player) => (p.role.kind === 'batter' ? 0.2 : 1);
  let d = Math.max(batW(a), batW(b)) * Math.abs(battingRating(a) - battingRating(b)) + Math.max(bowlW(a), bowlW(b)) * Math.abs(bowlingRating(a) - bowlingRating(b));
  if (a.role.kind !== b.role.kind) d += 2;
  if (isKeeper(a) !== isKeeper(b)) d += 14;
  else if (isKeeper(a)) d += 0.15 * Math.abs(a.fielding.keeping - b.fielding.keeping);
  if (a.role.kind !== 'batter' && b.role.kind !== 'batter') {
    if (isSpin(a.bowlStyle) !== isSpin(b.bowlStyle)) d += 7;
    else if (a.bowlStyle !== b.bowlStyle) d += 0.7;
  }
  if (a.role.kind !== 'bowler' && b.role.kind !== 'bowler') d += 0.3 * Math.abs(openingRating(a) - openingRating(b));
  return d;
}
/** The squad's most similar players, closest first. */
export function similarPlayers(p: Player, squad: Squad, n = 4): Player[] {
  return squad.players.filter((q) => q.id !== p.id).map((q) => ({ q, d: playerDistance(p, q) })).sort((a, b) => a.d - b.d).slice(0, n).map((x) => x.q);
}

export interface LineupChange { out?: Player; in: Player }
/**
 * A full, available side from a planned line-up: whoever is away is replaced
 * like for like in the same batting position, and open slots go to the best of
 * the rest from the selectors' XI.
 */
export function fillLineup(l0: Lineup, squad: Squad, opts: { spinners?: number; unavailable?: string[] } = {}): { lineup: Lineup; changes: LineupChange[] } {
  const l = cleanLineup(l0, squad);
  const away = new Set(opts.unavailable ?? []);
  const slots = l.slots.map((id) => (id && !away.has(id) ? id : null));
  const changes: LineupChange[] = [];
  const free = () => squad.players.filter((p) => !away.has(p.id) && !slots.includes(p.id));
  const bring = (i: number, p: Player | undefined, out?: Player) => { if (p) { slots[i] = p.id; changes.push({ out, in: p }); } };
  l.slots.forEach((id, i) => {
    const out = find(squad, id);
    // Like for like, but a better player is worth a little difference.
    if (out && !slots[i]) bring(i, free().sort((a, b) => playerDistance(out, a) - a.ca / 15 - (playerDistance(out, b) - b.ca / 15))[0], out);
  });
  const pick = pickXI(squad, opts);
  const order = pick.order!.map((id) => find(squad, id)!);
  // Without a keeper in the side, the gloves come first.
  if (!slots.some((id) => id && isKeeper(find(squad, id)!))) order.sort((a, b) => Number(isKeeper(b)) - Number(isKeeper(a)));
  slots.forEach((id, i) => {
    if (id) return;
    const f = free();
    bring(i, order.find((p) => f.includes(p)) ?? f.sort((a, b) => b.ca - a.ca)[0]);
  });
  return { lineup: tidy({ ...l, slots }), changes };
}
