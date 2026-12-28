import type { BallLine, Dismissal, DismissalKind } from '../match/over.ts';
import type { BowlerStyle } from '../bowling/bowler.ts';
import type { ShotType } from '../batting/shots.ts';
import type { Season } from './shield.ts';
import { AUS_TEAM } from './nations.ts';
import { testView } from './international.ts';
import { type PlayerSeasonStats, type ZoneCell, type ZoneKey, seasonStats, statKey } from './stats.ts';

/**
 * The batting file: how every batter has been getting out, season after season.
 *
 * Nobody in the game has a labelled weakness. What a batter struggles with
 * comes out of their attributes and traits in the match engine, and shows up
 * here for the manager (and the staff, insights.ts) to find. A season's
 * scorecards are thrown away when the next begins, so each batter's dismissals
 * and the balls they faced are folded into `season.batLog` first, packed small.
 * This season's are always read from the cards, so the two can't drift apart.
 */

/** Length of the wicket ball, a step finer than the pitch maps. */
export type OutLength = 'yorker' | 'full' | 'good' | 'back' | 'short';
/** Where a catch went. */
export type CaughtAt = 'keeper' | 'slips' | 'close' | 'ring' | 'deep' | 'bowler';

export interface Out {
  /** Season number. */
  year: number;
  kind: DismissalKind;
  bowling: 'pace' | 'spin';
  style?: BowlerStyle;
  arm?: 'right' | 'left';
  length: OutLength;
  line: BallLine;
  move?: 'in' | 'away';
  shot: string;
  balls: number;
  at?: CaughtAt;
}

export interface BatRecord {
  /** Seasons with an innings in them, this one included. */
  seasons: number;
  inns: number; notOuts: number; runs: number; balls: number;
  /** Oldest first. */
  outs: Out[];
  zones: Partial<Record<ZoneKey, ZoneCell>>;
  vs: PlayerSeasonStats['bat']['vs'];
}

const emptyRecord = (): BatRecord => ({ seasons: 0, inns: 0, notOuts: 0, runs: 0, balls: 0, outs: [], zones: {}, vs: { pace: [0, 0, 0, 0], spin: [0, 0, 0, 0] } });

/** Scorecards from before the exact length was kept only say full, good or short. */
export function outLength(d: Pick<Dismissal, 'length' | 'lengthM'>): OutLength {
  const m = d.lengthM;
  if (m === undefined) return d.length;
  return m < 2 ? 'yorker' : m < 5 ? 'full' : m < 8 ? 'good' : m < 10 ? 'back' : 'short';
}
export function caughtAt(d: Pick<Dismissal, 'kind' | 'at'>): CaughtAt | undefined {
  if (d.kind === 'caught behind') return 'keeper';
  if (d.kind !== 'caught' || !d.at) return undefined;
  const p = d.at.toLowerCase();
  if (p.includes('bowler')) return 'bowler';
  if (/short leg|silly|leg slip|leg gully|short cover|short midwicket/.test(p)) return 'close';
  if (/slip|gully/.test(p)) return 'slips';
  if (/deep|long|fine leg|third|sweeper/.test(p)) return 'deep';
  return 'ring';
}
const outOf = (d: Dismissal, year: number): Out => ({
  year, kind: d.kind, bowling: d.bowling, length: outLength(d), line: d.line, shot: d.shot, balls: d.ballsFaced,
  ...(d.style ? { style: d.style } : {}), ...(d.arm ? { arm: d.arm } : {}), ...(d.move ? { move: d.move } : {}), ...(caughtAt(d) ? { at: caughtAt(d) } : {}),
});

// ---------------------------------------------------------------- packing
// Browsers give a save only a few megabytes, so each dismissal is ten
// characters, and a season's pitch map one short string.
// Only ever add to the end of these lists.
const KINDS: DismissalKind[] = ['bowled', 'lbw', 'caught', 'caught behind', 'played on', 'stumped', 'run out'];
const STYLES: BowlerStyle[] = ['fast', 'fastMedium', 'medium', 'offSpin', 'legSpin'];
const LENGTHS: OutLength[] = ['yorker', 'full', 'good', 'back', 'short'];
const LINES: BallLine[] = ['wide', 'off', 'stumps', 'leg'];
const PLACES: CaughtAt[] = ['keeper', 'slips', 'close', 'ring', 'deep', 'bowler'];
const SHOTS: (ShotType | 'left' | 'no shot')[] = [
  'left', 'no shot', 'leave', 'duck', 'sway', 'forwardDefence', 'backDefence', 'fend', 'digOut', 'push', 'backPush', 'straight', 'off', 'on', 'cover', 'square',
  'backFootStraight', 'backFootOff', 'backFootCover', 'flick', 'glance', 'cut', 'lateCut', 'pull', 'hook', 'sweep', 'loftedDrive', 'bigHit', 'slog', 'reverseSweep', 'ramp', 'switchHit',
];
const ZONES = (['pace', 'spin'] as const).flatMap((k) => (['full', 'good', 'short'] as const).flatMap((len) => LINES.map((line): ZoneKey => `${k}:${len}:${line}`)));
/** An index as one character; 0 is "not known". */
const put = <T>(list: readonly T[], v: T | undefined) => (v === undefined ? 0 : list.indexOf(v) + 1).toString(36);
const take = <T>(list: readonly T[], c: string): T | undefined => list[parseInt(c, 36) - 1];

export const packOut = (o: Out): string => put(KINDS, o.kind) + (STYLES.indexOf(o.style!) + 1 + (o.style ? 0 : o.bowling === 'spin' ? 7 : 6)).toString(36) + put(['right', 'left'], o.arm) + put(LENGTHS, o.length) + put(LINES, o.line)
  + put(['in', 'away'], o.move) + put(SHOTS, o.shot as ShotType) + put(PLACES, o.at) + Math.min(1295, o.balls).toString(36).padStart(2, '0');
const OUT_SIZE = 10;
export function unpackOut(t: string, year: number): Out {
  const style = take(STYLES, t[1]), arm = take(['right', 'left'] as const, t[2]), move = take(['in', 'away'] as const, t[5]), at = take(PLACES, t[7]);
  return {
    year, kind: take(KINDS, t[0])!, bowling: style ? (style === 'offSpin' || style === 'legSpin' ? 'spin' : 'pace') : t[1] === '7' ? 'spin' : 'pace',
    length: take(LENGTHS, t[3])!, line: take(LINES, t[4])!, shot: take(SHOTS, t[6]) ?? 'no shot', balls: parseInt(t.slice(8), 36),
    ...(style ? { style } : {}), ...(arm ? { arm } : {}), ...(move ? { move } : {}), ...(at ? { at } : {}),
  };
}
/** One batter's season: [season, innings, not outs, runs, balls, against pace, against spin, dismissals, pitch map]. */
export type SavedBat = [number, number, number, number, number, number[], number[], string, string];
/** By player id, oldest season first. */
export type BatLog = Record<string, SavedBat[]>;
/** Seasons kept for one batter: longer than nearly every career. */
export const LOG_SEASONS = 12;

const packSeason = (r: BatRecord, year: number): SavedBat => [
  year, r.inns, r.notOuts, r.runs, r.balls, [...r.vs.pace], [...r.vs.spin], r.outs.map(packOut).join(''),
  ZONES.flatMap((k, i) => { const c = r.zones[k]; return c?.[0] ? [`${i.toString(36)}${c.map((n) => n.toString(36)).join('.')}`] : []; }).join(' '),
];
function addSaved(r: BatRecord, [year, inns, notOuts, runs, balls, pace, spin, outs, zones]: SavedBat) {
  r.seasons++;
  r.inns += inns; r.notOuts += notOuts; r.runs += runs; r.balls += balls;
  pace.forEach((n, i) => { r.vs.pace[i] += n; });
  spin.forEach((n, i) => { r.vs.spin[i] += n; });
  for (let i = 0; i + OUT_SIZE <= outs.length; i += OUT_SIZE) r.outs.push(unpackOut(outs.slice(i, i + OUT_SIZE), year));
  for (const z of zones ? zones.split(' ') : []) addZone(r, ZONES[parseInt(z[0], 36)], z.slice(1).split('.').map((n) => parseInt(n, 36)));
}
function addZone(r: BatRecord, key: ZoneKey, c: readonly number[]) {
  const to = (r.zones[key] ??= [0, 0, 0]);
  to[0] += c[0]; to[1] += c[1]; to[2] += c[2];
}
function addStats(r: BatRecord, b: PlayerSeasonStats['bat'], year: number) {
  r.inns += b.inns; r.notOuts += b.notOuts; r.runs += b.runs; r.balls += b.balls;
  for (const k of ['pace', 'spin'] as const) b.vs[k].forEach((n, i) => { r.vs[k][i] += n; });
  for (const [k, c] of Object.entries(b.zones)) if (c) addZone(r, k as ZoneKey, c);
  for (const i of b.innings) if (i.dismissal) r.outs.push(outOf(i.dismissal, year));
}

// ---------------------------------------------------------------- reading
const cards = new WeakMap<Season, Map<string, BatRecord>>();
/** This season's batting from the scorecards, by player id: the Shield, and Australia's Tests. */
function thisSeason(s: Season): Map<string, BatRecord> {
  let out = cards.get(s);
  if (out) return out;
  out = new Map();
  const year = s.year ?? 1;
  const add = (view: Season, from: number) => {
    const stats = seasonStats(view);
    view.squads.forEach((q, t) => {
      if (t < from) return;
      for (const p of q.players) {
        const b = stats.get(statKey(t, p.name))?.bat;
        if (!b?.inns) continue;
        const r = out!.get(p.id) ?? { ...emptyRecord(), seasons: 1 };
        addStats(r, b, year);
        out!.set(p.id, r);
      }
    });
  };
  // The Tests page hands over a season whose fixtures are the Tests already.
  if (!s.intl || s.fixtures !== s.intl.tests) add(s, 0);
  if (s.intl) add(testView(s), AUS_TEAM);
  cards.set(s, out);
  return out;
}

/** A batter's record: this season only, or up to so many seasons back (this one counts as the first). */
export function batRecord(s: Season, id: string, seasons = Infinity): BatRecord {
  const year = s.year ?? 1, r = emptyRecord();
  for (const x of s.batLog?.[id] ?? []) if (x[0] > year - seasons) addSaved(r, x);
  const now = thisSeason(s).get(id);
  if (now) {
    r.seasons++;
    r.inns += now.inns; r.notOuts += now.notOuts; r.runs += now.runs; r.balls += now.balls;
    for (const k of ['pace', 'spin'] as const) now.vs[k].forEach((n, i) => { r.vs[k][i] += n; });
    for (const [k, c] of Object.entries(now.zones)) addZone(r, k as ZoneKey, c!);
    r.outs.push(...now.outs);
  }
  return r;
}

/** Every dismissal off a bowler this season and last, for what's usual. */
export function leagueOuts(s: Season): Out[] {
  const year = s.year ?? 1;
  const out = [...thisSeason(s).values()].flatMap((r) => r.outs);
  for (const xs of Object.values(s.batLog ?? {})) for (const x of xs) if (x[0] === year - 1) { const r = emptyRecord(); addSaved(r, x); out.push(...r.outs); }
  return out.filter((o) => o.kind !== 'run out');
}

/** The log to carry into the next season: this one folded in, for the batters still in the game. */
export function closeBatLog(s: Season, next: Season): BatLog {
  const here = [...next.squads, ...(next.second?.sides ?? []), ...(next.intl?.squads ?? [])].flatMap((q) => q.players.map((p) => p.id)).concat((next.market?.freeAgents ?? []).map((f) => f.player.id));
  const now = thisSeason(s), out: BatLog = {};
  for (const id of new Set(here)) {
    const r = now.get(id);
    const all = [...(s.batLog?.[id] ?? []), ...(r ? [packSeason(r, s.year ?? 1)] : [])].slice(-LOG_SEASONS);
    if (all.length) out[id] = all;
  }
  return out;
}
