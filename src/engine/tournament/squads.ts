import { captaincy } from '../players/tactical.ts';
import { isSpin } from '../bowling/bowler.ts';
import type { BowlerStyle } from '../bowling/bowler.ts';
import { clamp } from '../physics/math.ts';
import { type Rng, createRng, deriveSeed } from '../physics/rng.ts';
import { type Archetype, type Team, generatePlayer } from '../players/generate.ts';
import { type Player, battingRating, bowlingRating } from '../players/player.ts';
import { preferredBat } from '../players/positions.ts';
import { australianName } from './names.ts';

/**
 * A 21-man state squad: about a third batters, a third bowlers and a third
 * all-rounders. Current Ability mostly 80-140 (median about 112) with the odd
 * star or raw youngster outside that, from 60 to 180. Ages mostly 21-30.
 */
export interface Squad {
  name: string;
  short: string;
  players: Player[];
  captainId: string;
}

interface Slot { archetype: Archetype; allRounder?: boolean; bowlStyle?: BowlerStyle; /** The first-choice keeper: always a decent one. */ firstKeeper?: boolean }
/** The least a first-choice keeper is worth: Wicket-keeping, and Current Ability. */
const FIRST_KEEPER = { keeping: 15, ca: 100 };

function slots(rng: Rng): Slot[] {
  const r = <T>(xs: T[]) => xs[Math.floor(rng.next() * xs.length) % xs.length];
  const spinner = (): BowlerStyle => (rng.next() < 0.6 ? 'offSpin' : 'legSpin');
  return [
    // Batters (7): two keepers (a decent one and a backup of any standard), openers, middle order.
    { archetype: 'keeper', firstKeeper: true }, { archetype: 'keeper' }, { archetype: 'opener' }, { archetype: 'opener' },
    { archetype: r(['topOrder', 'anchor'] as Archetype[]) }, { archetype: r(['middleOrder', 'strokeMaker'] as Archetype[]) },
    { archetype: r(['strokeMaker', 'hitter', 'anchor', 'opener', 'topOrder', 'middleOrder', 'lowerOrder'] as Archetype[]) },
    // Bowlers (7): the attack.
    { archetype: 'fast' }, { archetype: r(['fast', 'fastMedium'] as Archetype[]) }, { archetype: 'fastMedium' }, { archetype: 'fastMedium' },
    { archetype: r(['medium', 'fastMedium', 'fast'] as Archetype[]) }, { archetype: spinner() }, { archetype: spinner() },
    // All-rounders (7): pace, spin and batting all-rounders.
    { archetype: 'fastMedium', allRounder: true }, { archetype: r(['fastMedium', 'medium', 'fast'] as Archetype[]), allRounder: true },
    { archetype: 'medium', allRounder: true }, { archetype: spinner(), allRounder: true },
    { archetype: r(['strokeMaker', 'anchor', 'middleOrder', 'lowerOrder'] as Archetype[]), allRounder: true, bowlStyle: r(['medium', 'fastMedium'] as BowlerStyle[]) },
    { archetype: r(['strokeMaker', 'hitter', 'lowerOrder'] as Archetype[]), allRounder: true, bowlStyle: spinner() },
    { archetype: r(['strokeMaker', 'anchor', 'opener'] as Archetype[]), allRounder: true, bowlStyle: r(['offSpin', 'medium'] as BowlerStyle[]) },
  ];
}

/** A target CA: mostly 80-140, now and then a star or a raw talent. */
function drawCa(rng: Rng, strength: number, age: number): number {
  let ca = 112 + strength + rng.gauss() * 20;
  if (rng.next() < 0.07) ca += rng.next() < 0.6 ? 25 + rng.next() * 15 : -25 - rng.next() * 15;
  // The very top is rare: squash the tail above 160 (a 180 is a once-in-a-generation player).
  if (ca > 160) ca = 160 + (ca - 160) * 0.45;
  // The youngest are still learning; the late twenties are the peak.
  if (age < 21) ca -= (21 - age) * 6;
  if (age > 33) ca -= (age - 33) * 2;
  return Math.round(clamp(ca, 60, 180));
}

const drawAge = (rng: Rng) => Math.round(clamp(25.5 + rng.gauss() * 4.3, 17, 39));

export function generateSquad(name: string, short: string, seed: number, used: Set<string>, strength = 0): Squad {
  const rng = createRng(deriveSeed(seed, `squad-${name}`));
  const players = slots(rng).map((slot, i) => {
    const age = drawAge(rng);
    const drawn = drawCa(rng, strength, age);
    const ca = slot.firstKeeper ? Math.max(FIRST_KEEPER.ca, drawn) : drawn;
    let nm = australianName(rng);
    for (let k = 0; used.has(nm) && k < 30; k++) nm = australianName(rng);
    used.add(nm);
    return generatePlayer(slot.archetype, deriveSeed(seed, `${name}-${i}`), { ca, name: nm, age, allRounder: slot.allRounder, bowlStyle: slot.bowlStyle, minKeeping: slot.firstKeeper ? FIRST_KEEPER.keeping : undefined });
  });
  const captainId = players.reduce((a, b) => (captaincy(b) + b.ca / 20 > captaincy(a) + a.ca / 20 ? b : a), players[0]).id;
  return { name, short, players, captainId };
}

/** How useful a player is with bat and ball together. */
const overall = (p: Player) => Math.max(battingRating(p), bowlingRating(p)) + 0.4 * Math.min(battingRating(p), bowlingRating(p));

/**
 * The selectors' XI: a keeper, six who can bat, at least four bowlers with
 * three seamers and (on most pitches) a spinner, then the best of the rest.
 * The batting order: openers first, the keeper at 6 or 7, bowlers last.
 */
export function pickXI(squad: Squad, opts: { spinners?: number; unavailable?: string[] } = {}): Team {
  let pool = squad.players.filter((p) => !opts.unavailable?.includes(p.id));
  // Short of eleven, someone has to play through it.
  if (pool.length < 11) pool = [...pool, ...squad.players.filter((p) => !pool.includes(p)).sort((a, b) => b.ca - a.ca).slice(0, 11 - pool.length)];
  const chosen = new Set<Player>();
  const keeper = [...pool].sort((a, b) => b.fielding.keeping + battingRating(b) * 0.3 - (a.fielding.keeping + battingRating(a) * 0.3))[0];
  if (keeper) chosen.add(keeper);
  const bowlers = pool.filter((p) => !chosen.has(p)).sort((a, b) => bowlingRating(b) - bowlingRating(a));
  const spinners = bowlers.filter((p) => isSpin(p.bowlStyle));
  const seamers = bowlers.filter((p) => !isSpin(p.bowlStyle));
  for (const p of spinners.slice(0, opts.spinners ?? 1)) chosen.add(p);
  for (const p of seamers.slice(0, 3)) chosen.add(p);
  // Six batters (all-rounders count).
  const bats = pool.filter((p) => !chosen.has(p)).sort((a, b) => battingRating(b) + 0.15 * bowlingRating(b) - (battingRating(a) + 0.15 * bowlingRating(a)));
  for (const p of bats.slice(0, 6)) chosen.add(p);
  const rest = pool.filter((p) => !chosen.has(p)).sort((a, b) => overall(b) - overall(a));
  for (const p of rest) { if (chosen.size >= 11) break; chosen.add(p); }
  const xi = [...chosen].slice(0, 11);
  return teamFromXI(squad, xi.map((p) => p.id));
}

/** The best reserves for an XI: a 12th man who bowls pace (the usual choice) and a batter. `wanted` ids come first, if they can play. */
export function pickReserves(squad: Squad, xi: string[], unavailable: string[] = [], wanted: (string | null | undefined)[] = []): Player[] {
  const free = squad.players.filter((p) => !xi.includes(p.id) && !unavailable.includes(p.id));
  const out: (Player | undefined)[] = [0, 1].map((i) => free.find((p) => p.id === wanted[i]));
  if (out[0] === out[1]) out[1] = undefined;
  const left = () => free.filter((p) => !out.includes(p));
  out[0] ??= left().filter((p) => p.role.kind !== 'batter' && !isSpin(p.bowlStyle)).sort((a, b) => bowlingRating(b) - bowlingRating(a))[0] ?? left()[0];
  out[1] ??= left().filter((p) => p.role.kind !== 'bowler').sort((a, b) => battingRating(b) - battingRating(a))[0] ?? left()[0];
  return out.filter((p): p is Player => !!p);
}

/** A Team from a chosen XI (ids), with a sensible batting order unless one is given. */
export function teamFromXI(squad: Squad, ids: string[], order?: string[], roles: Pick<Team, 'keeperId' | 'batRoles' | 'bowlRoles'> & { captainId?: string; reserves?: Player[] } = {}): Team {
  const players = ids.map((id) => squad.players.find((p) => p.id === id)!).filter(Boolean);
  const captainId = roles.captainId && players.some((p) => p.id === roles.captainId) ? roles.captainId
    : players.some((p) => p.id === squad.captainId) ? squad.captainId : players.reduce((a, b) => (captaincy(b) > captaincy(a) ? b : a), players[0])?.id ?? '';
  const keeperId = roles.keeperId && players.some((p) => p.id === roles.keeperId) ? roles.keeperId
    : [...players].sort((a, b) => b.fielding.keeping - a.fielding.keeping)[0]?.id;
  return { name: squad.name, players, captainId, keeperId, order: order ?? defaultOrder(players), ...(roles.batRoles ? { batRoles: roles.batRoles } : {}), ...(roles.bowlRoles ? { bowlRoles: roles.bowlRoles } : {}), ...(roles.reserves ? { reserves: roles.reserves } : {}) };
}

/** Openers first, then the best batters, the keeper around 6, bowlers by batting. */
export function defaultOrder(players: Player[]): string[] {
  const keeper = [...players].sort((a, b) => b.fielding.keeping - a.fielding.keeping)[0];
  const byBat = [...players].filter((p) => p !== keeper).sort((a, b) => battingRating(b) - battingRating(a));
  const top = byBat.slice(0, 5);
  // Openers: built to face the new ball (Technique, Concentration, defence, patience),
  // not simply the best batters, who usually go in at 3 and 4.
  const sk = (p: Player) => p.batting.shots;
  const openScore = (p: Player) => p.batting.technique + 0.7 * p.mental.concentration + 0.3 * (sk(p).frontFoot.defence + sk(p).backFoot.defence)
    + 0.3 * p.mental.composure - 0.3 * p.mental.aggression - 0.25 * battingRating(p) + (preferredBat(p) === 'opener' ? 4 : 0);
  const openers = [...top].sort((a, b) => openScore(b) - openScore(a)).slice(0, 2);
  // Whoever sees No. 3 as their own goes in there.
  const middle = top.filter((p) => !openers.includes(p)).sort((a, b) => Number(preferredBat(b) === 'three') - Number(preferredBat(a) === 'three'));
  const tail = byBat.slice(5);
  const kAt = keeper && battingRating(keeper) > battingRating(tail[0] ?? keeper) ? 0 : 1;
  const order = [...openers, ...middle, ...tail.slice(0, kAt), ...(keeper ? [keeper] : []), ...tail.slice(kAt)];
  return order.map((p) => p.id);
}
