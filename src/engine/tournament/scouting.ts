/**
 * Scouting: how well the manager knows other states' players.
 *
 * - Knowledge runs from 0 to 1. Your own players are known exactly. For anyone
 *   else, ability and attributes show as a range that always holds the true
 *   number and closes in on it as knowledge grows. Established players start a
 *   little better known.
 * - Playing against someone teaches you about them, more if they bat or bowl for
 *   a while. A scout sent to watch them teaches you much more.
 * - Scouts are retired players whose mental attributes were stronger than their
 *   technical ones, from any state. They can be hired from the second season.
 *   Each works through the watch list, one player at a time; with nobody left on
 *   it, they keep an eye on one state.
 * - The shortlist is the manager's own list, open from the start.
 */
import { clamp } from '../physics/math.ts';
import { createRng, deriveSeed } from '../physics/rng.ts';
import type { Player, Position } from '../players/player.ts';
import { getAttr, personalityLabel } from '../players/development.ts';
import { MENTAL_KEYS } from '../players/mental.ts';
import { FRONT_FOOT_KEYS, BACK_FOOT_KEYS } from '../batting/skills.ts';
import { bowlingAttrsFor, positionOf } from '../players/player.ts';
import { acceptChance } from './coaches.ts';
import type { MarketNews } from './contracts.ts';
import type { StaffDeal } from './staff.ts';
import { type Fixture, type Season, STATES, modeOf } from './shield.ts';

export const START_SCOUT_SLOTS = 2;
export const MAX_SCOUT_SLOTS = 4;
/** From here a player is known exactly. */
export const FULLY_KNOWN = 0.95;
/** The Scouting tab's scouts can be hired from the second season. */
export const scoutsUnlocked = (year: number | undefined): boolean => (year ?? 1) >= 2;

export interface ScoutProfile {
  id: string; name: string; age: number; team: number; roleLabel: string; position?: Position; personality: string;
  /** How good a judge they are, 1-20, from their mental attributes as a player. */
  judgement: number;
}
export interface Scout extends ScoutProfile { /** Their contract (staff.ts). */ deal?: StaffDeal; hired: number; /** The state they watch when the list is empty. */ beat: number }
export interface ScoutCandidate extends ScoutProfile { accept: number; status: 'open' | 'accepted' | 'declined' }
export interface Scouting {
  slots: number;
  scouts: Scout[];
  candidates: ScoutCandidate[];
  /** What has been learned about each player, on top of their reputation. */
  know: Record<string, number>;
  shortlist: string[];
  /** Players for the scouts to watch, in order. */
  watch: string[];
}
export const newScouting = (): Scouting => ({ slots: START_SCOUT_SLOTS, scouts: [], candidates: [], know: {}, shortlist: [], watch: [] });
const withScouting = (s: Season, x: Partial<Scouting>): Season => ({ ...s, scouting: { ...(s.scouting ?? newScouting()), ...x } });

// ---------------------------------------------------------------- what the manager knows
/** How well the manager knows a player, 0 to 1. */
export function knowledge(s: Season, team: number, p: Player): number {
  if (!s.scouting || team === s.managed || team >= STATES.length || s.managed >= STATES.length) return 1;
  const fame = 0.15 + Math.min(0.2, (p.dev?.career.matches ?? 0) * 0.008) + (p.ca >= 140 ? 0.1 : 0);
  return Math.min(1, fame + (s.scouting.know[p.id] ?? 0));
}
/** A value as the manager sees it: a range that holds the true number and closes in on it. */
export function fuzzy(id: string, key: string, value: number, know: number, width: number, min = 1, max = 20): [number, number] {
  if (know >= FULLY_KNOWN) return [value, value];
  const w = width * (1 - know);
  const r = createRng(deriveSeed(Number(id.replace(/\D/g, '')) || 7, `fuzz-${key}`)).next();
  return [Math.max(min, Math.round(value - w * r)), Math.min(max, Math.round(value + w * (1 - r)))];
}
export const ATTR_FUZZ = 9;
export const CA_FUZZ = 50;
export const fuzzyCa = (p: Player, know: number): [number, number] => fuzzy(p.id, 'ca', p.ca, know, CA_FUZZ, 1, 200);
const learn = (know: Record<string, number>, id: string, by: number) => { know[id] = Math.min(1, Math.round(((know[id] ?? 0) + by) * 1000) / 1000); };

/** After playing against a side: a little about everyone, more about those who batted or bowled a while. */
export function learnFromMatch(s: Season, f: Fixture): Season {
  if (!s.scouting || !f.result || (f.home !== s.managed && f.away !== s.managed)) return s;
  const side = f.home === s.managed ? 1 : 0;
  const team = side ? f.away : f.home;
  if (team >= STATES.length) return s;
  const know = { ...s.scouting.know };
  for (const name of f.result.teams[side]) {
    const p = s.squads[team].players.find((q) => q.name === name);
    if (!p) continue;
    const faced = f.result.innings.reduce((n, inn) => n + (inn.battingTeam === side ? inn.card[name]?.balls ?? 0 : 0), 0);
    const bowled = f.result.innings.reduce((n, inn) => n + (inn.battingTeam === side ? 0 : inn.figures[name]?.balls ?? 0), 0);
    learn(know, p.id, 0.1 + 0.1 * Math.min(1, faced / 60) + 0.1 * Math.min(1, bowled / 120));
  }
  return withScouting(s, { know });
}

/** How much a scout learns about the player they're watching in one round. A full season has more rounds, so each counts for less. */
export const scoutRate = (s: Season, judgement: number): number => (0.14 + 0.02 * judgement) * (modeOf(s) === 'full' ? 0.6 : 1);
/** A round (or an off-season week) of scouting. Finished reports are added to the news. */
export function scoutRound(s: Season): Season {
  const sc = s.scouting;
  if (!sc?.scouts.length) return s;
  const know = { ...sc.know };
  const where = new Map<string, { p: Player; team: number }>();
  s.squads.forEach((q, team) => q.players.forEach((p) => where.set(p.id, { p, team })));
  s.second?.sides.forEach((q, team) => q.players.forEach((p) => where.set(p.id, { p, team })));
  s.market?.freeAgents.forEach((f) => where.set(f.player.id, { p: f.player, team: f.from === s.managed ? -1 : f.from }));
  const at = (id: string) => { const x = where.get(id)!; return Math.min(1, knowledge({ ...s, scouting: { ...sc, know } }, x.team, x.p)); };
  const watch = sc.watch.filter((id) => where.has(id) && where.get(id)!.team !== s.managed && at(id) < FULLY_KNOWN);
  const news: MarketNews[] = [];
  sc.scouts.forEach((x, i) => {
    const rate = scoutRate(s, x.judgement);
    const id = watch[i];
    if (id) {
      learn(know, id, rate);
      if (at(id) >= FULLY_KNOWN) news.push({ text: `${x.name} has finished a full report on ${where.get(id)!.p.name}.`, tone: 'good', playerId: id });
    } else for (const p of [...(s.squads[x.beat]?.players ?? []), ...(s.second?.sides[x.beat]?.players ?? [])]) learn(know, p.id, rate * 0.2);
  });
  const out = withScouting(s, { know, watch: watch.filter((id) => at(id) < FULLY_KNOWN) });
  return news.length && out.market ? { ...out, market: { ...out.market, news: [...out.market.news, ...news] } } : out;
}

export const toggleShortlist = (s: Season, id: string): Season => {
  const list = s.scouting?.shortlist ?? [];
  return withScouting(s, { shortlist: list.includes(id) ? list.filter((x) => x !== id) : [...list, id] });
};
/** Send the scouts to watch a player (or call them off). They go on the shortlist too. */
export const toggleWatch = (s: Season, id: string): Season => {
  const sc = s.scouting ?? newScouting();
  if (sc.watch.includes(id)) return withScouting(s, { watch: sc.watch.filter((x) => x !== id) });
  return withScouting(s, { watch: [...sc.watch, id], shortlist: sc.shortlist.includes(id) ? sc.shortlist : [...sc.shortlist, id] });
};

// ---------------------------------------------------------------- scouts
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
export const mentalLevel = (p: Player): number => mean(MENTAL_KEYS.filter((k) => k !== 'aggression').map((k) => p.mental[k]));
/** Average technical attribute at what they did: batting, bowling, or both for an all-rounder. */
export function technicalLevel(p: Player): number {
  const bat = mean(['bat.technique', 'bat.footwork', ...FRONT_FOOT_KEYS.map((k) => `ff.${k}`), ...BACK_FOOT_KEYS.map((k) => `bf.${k}`)].map((k) => getAttr(p, k)));
  const bowl = mean(bowlingAttrsFor(p.bowlStyle).filter((k) => k !== 'pace').map((k) => p.bowling[k]));
  return p.role.kind === 'batter' ? bat : p.role.kind === 'bowler' ? bowl : (bat + bowl) / 2;
}
/** Retirees who'd make scouts: stronger mentally than technically. There are always a couple, so nobody is left without. */
export function scoutCandidates(retired: { player: Player; team: number }[], managed: number): ScoutCandidate[] {
  const all = retired.map((r) => ({ ...r, edge: mentalLevel(r.player) - technicalLevel(r.player) })).sort((a, b) => b.edge - a.edge);
  return all.filter((x, i) => x.edge > 0 || i < 2).map(({ player: p, team }) => ({
    id: p.id, name: p.name, age: p.age, team, roleLabel: p.role.label, position: positionOf(p), personality: p.dev ? personalityLabel(p.dev.personality) : 'Balanced',
    judgement: Math.round(clamp(mentalLevel(p) + 1, 1, 20)), accept: acceptChance(p, team === managed), status: 'open' as const,
  })).sort((a, b) => Number(b.team === managed) - Number(a.team === managed) || b.judgement - a.judgement);
}
/** Offer a retiree a scouting job; they answer at once. */
export function offerScoutJob(s: Season, id: string): { season: Season; accepted: boolean } {
  const sc = s.scouting!;
  const c = sc.candidates.find((x) => x.id === id);
  if (!c || c.status !== 'open' || !scoutsUnlocked(s.year) || sc.scouts.length >= sc.slots || s.coaching?.coaches.some((x) => x.id === id)) return { season: s, accepted: false };
  const accepted = createRng(deriveSeed(s.seed, `scout-offer-${s.year ?? 1}-${id}`)).next() < c.accept;
  const candidates = sc.candidates.map((x) => (x.id === id ? { ...x, status: accepted ? 'accepted' as const : 'declined' as const } : x));
  if (!accepted) return { season: withScouting(s, { candidates }), accepted };
  const { accept: _a, status: _s, ...profile } = c;
  // They start on a state nobody is watching.
  const beats = STATES.map((_, t) => t).filter((t) => t !== s.managed);
  const beat = beats.find((t) => !sc.scouts.some((x) => x.beat === t)) ?? beats[0];
  return { season: withScouting(s, { candidates, scouts: [...sc.scouts, { ...profile, hired: s.year ?? 1, beat }] }), accepted };
}
export const releaseScout = (s: Season, id: string): Season => withScouting(s, { scouts: s.scouting!.scouts.filter((x) => x.id !== id) });
export const setBeat = (s: Season, id: string, beat: number): Season => withScouting(s, { scouts: s.scouting!.scouts.map((x) => (x.id === id ? { ...x, beat } : x)) });

/** Into a new season: players change, so what you knew goes a little stale, and there's a new set of retirees to hire. */
export function rolloverScouting(sc: Scouting, retired: { player: Player; team: number }[], managed: number, here: Set<string>): Scouting {
  const know: Record<string, number> = {};
  for (const [id, k] of Object.entries(sc.know)) if (here.has(id) && k * 0.75 >= 0.03) know[id] = Math.round(k * 750) / 1000;
  return { ...sc, know, shortlist: sc.shortlist.filter((id) => here.has(id)), watch: sc.watch.filter((id) => here.has(id)), candidates: scoutCandidates(retired, managed) };
}
