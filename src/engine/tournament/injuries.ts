/**
 * Injuries over a season: the bowling in each player's legs, how likely they
 * are to break down, and the matches they miss when they do. What happens
 * during a match is in match/injury.ts.
 */
import { type InjuryRisk, type MatchInjury, INJURIES, injuryAfterMatch, matchInjuryChance, NO_RISK } from '../match/injury.ts';
import type { MatchState } from '../match/match.ts';
import { isSpin } from '../bowling/bowler.ts';
import { createRng, deriveSeed } from '../physics/rng.ts';
import type { Player } from '../players/player.ts';
import { type Absence, activeOn, addDays, datesOf, daysBetween, outOf, seasonDate, seasonStart } from './calendar.ts';
import { squadOf } from './international.ts';
import type { Fixture, FixtureResult, Season } from './shield.ts';

/** Recent overs count half as much for every fortnight that passes. */
const HALF_LIFE = 14;
/** The short season has no dates: its rounds count as a fortnight apart, and as three weeks of recovery. */
const ROUND_GAP = 14, ROUND_DAYS = 21;
/** A side always keeps this many fit, so that it can field an eleven and a 12th man. */
const MIN_FIT = 12;

const oversIn = (r: FixtureResult, name: string) => r.innings.reduce((n, inn) => n + (inn.figures[name]?.balls ?? 0) / 6, 0);
const allMatches = (s: Season): Fixture[] => [...s.fixtures, ...(s.intl?.tests ?? [])];

export interface Workload {
  /** Overs in their legs now: recent matches, fading by half every fortnight. */
  load: number;
  /** Overs this season. */
  season: number;
  /** Overs in their last match, if it was recent. */
  last: number;
}
/** A player's bowling so far this season, as they would start fixture `f`. */
export function workloadOf(s: Season, f: Fixture, name: string): Workload {
  const w: Workload = { load: 0, season: 0, last: 0 };
  let latest = Infinity;
  for (const x of allMatches(s)) {
    if (!x.result || x === f || x.id === f.id) continue;
    const days = f.start && x.end ? daysBetween(x.end, f.start) - 1 : (f.round - x.round - 1) * ROUND_GAP + 8;
    if (days < 0) continue;
    const o = oversIn(x.result, name);
    if (!o) continue;
    w.season += o;
    w.load += o * 0.5 ** (days / HALF_LIFE);
    if (days < latest) { latest = days; w.last = days <= 28 ? o : 0; }
  }
  return w;
}

/** Back from injury for less than this long, a player is more likely to break down again. */
const RETURN_DAYS = 35;
/** Is this player only just back? */
export function justBack(s: Season, f: Fixture, id: string): boolean {
  return !!s.absences?.some((a) => {
    if (a.reason !== 'injury' || a.playerId !== id) return false;
    if (a.rounds) return a.rounds[1] === f.round - 1;
    return !!f.start && a.to < f.start && daysBetween(a.to, f.start) <= RETURN_DAYS;
  });
}

/** What a player carries into a fixture. */
export function riskFor(s: Season, f: Fixture, p: Player): InjuryRisk {
  const w = workloadOf(s, f, p.name);
  const quick = p.role.kind !== 'batter' && !isSpin(p.bowlStyle);
  const age = quick && p.age <= 22 ? 1.2 : 1 + 0.05 * Math.max(0, p.age - 30);
  const stamina = 1.3 - 0.03 * p.physical.stamina;
  const prone = Math.exp(0.06 * ((p.dev?.personality.injuryProneness ?? 8) - 8));
  return { frailty: age * stamina * prone * (justBack(s, f, p.id) ? 1.5 : 1), load: w.load, seasonOvers: w.season };
}
/** The risk of everyone in two sides, for the match engine. */
export const matchRisks = (s: Season, f: Fixture, players: Player[]): Record<string, InjuryRisk> => Object.fromEntries(players.map((p) => [p.id, riskFor(s, f, p)]));

export type RiskLevel = 'low' | 'medium' | 'high' | 'veryHigh';
export const RISK_LABELS: Record<RiskLevel, string> = { low: 'Low', medium: 'Medium', high: 'High', veryHigh: 'Very high' };
export interface RiskReport { chance: number; level: RiskLevel; workload: Workload; back: boolean }
/** How likely a player is to be injured if picked for this fixture, bowling a normal share. */
export function riskReport(s: Season, f: Fixture, p: Player): RiskReport {
  const overs = p.role.kind === 'batter' ? 0 : p.role.kind === 'allRounder' ? 24 : 34;
  const chance = matchInjuryChance(p, riskFor(s, f, p), overs);
  return { chance, level: chance < 0.09 ? 'low' : chance < 0.17 ? 'medium' : chance < 0.21 ? 'high' : 'veryHigh', workload: workloadOf(s, f, p.name), back: justBack(s, f, p.id) };
}

/** The injuries a match caused: those during it, and overuse injuries found afterwards. */
export function matchInjuries(m: MatchState): MatchInjury[] | undefined {
  if (!m.injuries) return undefined;
  const out: MatchInjury[] = (m.hurt ?? []).map(({ player: _p, ...h }) => h);
  const rng = createRng(deriveSeed(m.seed, 'injury-after'));
  m.teams.forEach((t, team) => t.players.forEach((p) => {
    const overs = m.summaries.reduce((n, x) => n + (x.battingTeam === team ? 0 : x.figures[p.name]?.balls ?? 0), 0) / 6;
    const late = overs > 0 ? injuryAfterMatch(p, m.risk?.[p.id] ?? NO_RISK, overs, rng) : null;
    if (late) out.push({ team: team as 0 | 1, playerId: p.id, name: p.name, ...late });
  }));
  return out.length ? out : undefined;
}

/** Rule injured players out of the matches to come. */
export function recordInjuries(s0: Season, f: Fixture, r: FixtureResult): Season {
  let s = s0;
  for (const h of r.injuries ?? []) {
    const team = h.team === 0 ? f.home : f.away;
    const d = datesOf(f);
    const from = d ? addDays(d.to, 1) : '';
    const base = { playerId: h.playerId, reason: 'injury' as const, note: INJURIES[h.injury].label, match: f.id };
    let absence: Absence = d ? { ...base, from, to: addDays(d.to, h.days) } : { ...base, from: '', to: '', rounds: [f.round + 1, f.round + Math.ceil(h.days / ROUND_DAYS)] };
    // Their state's squad, for one of Australia's players.
    const squad = f.test ? s.squads.find((q) => q.players.some((p) => p.id === h.playerId)) ?? squadOf(s, team) : squadOf(s, team);
    const away = new Set([
      ...(s.absences ?? []).filter((a) => (d ? activeOn(a, from) : outOf(a, { ...f, round: f.round + 1 }))).map((a) => a.playerId),
      ...(s.squads.includes(squad) ? s.intl?.callUps ?? [] : []),
    ]);
    if (squad.players.filter((p) => p.id !== h.playerId && !away.has(p.id)).length < MIN_FIT) {
      if (!d) continue;
      absence = { ...absence, to: addDays(d.to, Math.min(h.days, 5)) };
    }
    s = { ...s, absences: [...(s.absences ?? []), absence] };
  }
  return s;
}

export interface CurrentInjury { player: Player; absence: Absence; /** Shield or Test matches of their side they'll miss. */ misses: number; back: string }
/** Everyone in a side who is injured today, the soonest back first. */
export function injuredNow(s: Season, team: number): CurrentInjury[] {
  const today = seasonDate(s);
  const fixtures = allMatches(s).filter((f) => !f.result && (f.home === team || f.away === team));
  const round = s.fixtures.find((f) => !f.result)?.round ?? Infinity;
  return squadOf(s, team).players.flatMap((player) => {
    const absence = (s.absences ?? []).filter((a) => a.reason === 'injury' && a.playerId === player.id && (a.rounds ? a.rounds[1] >= round : a.to >= today!)).at(-1);
    return absence ? [{ player, absence, misses: fixtures.filter((f) => outOf(absence, f)).length, back: absence.rounds ? `round ${absence.rounds[1] + 1}` : addDays(absence.to, 1) }] : [];
  }).sort((a, b) => a.back.localeCompare(b.back, undefined, { numeric: true }));
}

/** Long injuries last into the next season: the ones still to heal when it starts. */
export function carryInjuries(s: Season, playerIds: Set<string>): Absence[] {
  if (s.startYear === undefined) return [];
  const start = addDays(seasonStart(s.startYear + 1), -7);
  return (s.absences ?? []).filter((a) => a.reason === 'injury' && a.to >= start && playerIds.has(a.playerId));
}
