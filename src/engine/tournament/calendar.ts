/**
 * The dated calendar of a full-length Shield season, and who is away when.
 *
 * Dates are ISO days ("2026-10-08"), so they compare and sort as text. The
 * season follows the shape of the real 2026-27 fixture list: six rounds from
 * early October to early December, a break of about two months for the Big
 * Bash and the home Tests, four rounds from February to mid-March, then the
 * final in late March. Every year keeps the same days of the week.
 *
 * International cricket (international.ts) plugs in here: a tour goes on the
 * calendar with `addCalendarEvent`, `fixturesDuring` says which Shield matches
 * it clashes with, and `addAbsences` takes the players picked for it out of
 * their state sides. Selection (AI and manager) already leaves out
 * anyone `unavailableFor` a fixture.
 */
import type { Rng } from '../physics/rng.ts';
import type { Fixture, Season } from './shield.ts';

export interface DateRange { from: string; to: string }

export interface CalendarEvent extends DateRange {
  id: string;
  name: string;
  kind: 'break' | 'international';
}

/** A player who can't play for their state between two dates (inclusive). */
export interface Absence extends DateRange {
  playerId: string;
  /** 'second': sent down to the second XI, until they're brought back. */
  reason: 'international' | 'injury' | 'rested' | 'second';
  /** What they're away for, e.g. "First Test v New Zealand". */
  note?: string;
  /** First and last round missed, in a season without dates (`from` and `to` are empty). */
  rounds?: [number, number];
  /** The match an injury happened in (fixture id). */
  match?: string;
}

/** The first season of the full-length mode starts in October of this year. */
export const FIRST_SEASON_YEAR = 2026;
export const FULL_ROUNDS = 10;

const DAY = 86400000;
const parse = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
export const addDays = (iso: string, days: number): string => new Date(parse(iso) + days * DAY).toISOString().slice(0, 10);
/** Days from one date to another (negative if the second is earlier). */
export const daysBetween = (from: string, to: string): number => Math.round((parse(to) - parse(from)) / DAY);
export const monthOf = (iso: string): number => Number(iso.slice(5, 7));
export const overlaps = (a: DateRange, b: DateRange): boolean => a.from <= b.to && b.from <= a.to;

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "Thu 8 Oct 2026" */
export function formatDate(iso: string): string {
  const d = new Date(parse(iso));
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${SHORT_MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}
/** "8-11 Oct" or "30 Oct - 2 Nov" */
export function formatRange(r: DateRange): string {
  const day = (iso: string) => Number(iso.slice(8));
  const mon = (iso: string) => SHORT_MONTHS[monthOf(iso) - 1];
  return monthOf(r.from) === monthOf(r.to) ? `${day(r.from)}\u2013${day(r.to)} ${mon(r.to)}` : `${day(r.from)} ${mon(r.from)} \u2013 ${day(r.to)} ${mon(r.to)}`;
}
/** "1st", "2nd", "3rd", "4th" (a series is never longer than five). */
export const ordinal = (n: number): string => `${n}${['th', 'st', 'nd', 'rd'][n] ?? 'th'}`;
/** "2026-27" */
export const seasonLabel = (startYear: number): string => `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;

/** Days from the first round to the start of each round, as in 2026-27. */
const ROUND_OFFSETS = [0, 11, 22, 34, 46, 56, 123, 135, 145, 157];
const FINAL_OFFSET = 168;
/** Rounds whose matches don't all start on the same day (up to a day either side). */
const STAGGERED = new Set([1, 3, 5]);

/** The Thursday nearest 8 October: the main start day of round one. */
export function seasonStart(startYear: number): string {
  const base = `${startYear}-10-08`;
  const off = (4 - new Date(parse(base)).getUTCDay() + 7) % 7;
  return addDays(base, off > 3 ? off - 7 : off);
}

/** The first day of a round (1-10), before any stagger. */
export const roundStart = (startYear: number, round: number): string => addDays(seasonStart(startYear), ROUND_OFFSETS[round - 1]);
/** The five days set aside for the final. */
export function finalDates(startYear: number): DateRange {
  const from = addDays(seasonStart(startYear), FINAL_OFFSET);
  return { from, to: addDays(from, 4) };
}

/** Dates for one four-day match in a round. */
export function matchDates(startYear: number, round: number, rng: Rng): DateRange {
  const shift = STAGGERED.has(round) ? Math.floor(rng.next() * 3) - 1 : 0;
  const from = addDays(roundStart(startYear, round), shift);
  return { from, to: addDays(from, 3) };
}

/** What else is on: the midsummer break between rounds six and seven. */
export function seasonEvents(startYear: number): CalendarEvent[] {
  return [{
    id: 'summer-break', name: 'Big Bash and home Tests', kind: 'break',
    from: addDays(roundStart(startYear, 6), 4), to: addDays(roundStart(startYear, 7), -1),
  }];
}

/** A fixture's dates, if the season has a calendar (the short season doesn't). */
export const datesOf = (f: Fixture): DateRange | undefined => (f.start && f.end ? { from: f.start, to: f.end } : undefined);

/**
 * Today in the game: the day after the last match finished, or a week before
 * round one. Undefined in the short season.
 */
export function seasonDate(season: Season): string | undefined {
  if (season.startYear === undefined) return undefined;
  const ends = [...season.fixtures, ...(season.intl?.tests ?? [])].filter((f) => f.result && f.end).map((f) => f.end!).sort();
  return ends.length ? addDays(ends[ends.length - 1], 1) : addDays(seasonStart(season.startYear), -7);
}

/** Shield matches that clash with a tour or a Test. */
export const fixturesDuring = (season: Season, r: DateRange): Fixture[] =>
  season.fixtures.filter((f) => { const d = datesOf(f); return !!d && overlaps(d, r); });

/** Put a tour, a Test or another break on the season's calendar. */
export const addCalendarEvent = (season: Season, e: CalendarEvent): Season =>
  ({ ...season, events: [...(season.events ?? []).filter((x) => x.id !== e.id), e].sort((a, b) => a.from.localeCompare(b.from)) });

/** Take players out of their state sides for a while (a national call-up, say). */
export const addAbsences = (season: Season, absences: Absence[]): Season => ({ ...season, absences: [...(season.absences ?? []), ...absences] });

/** Does this absence rule a player out of a fixture? */
export function outOf(a: Absence, f: Fixture): boolean {
  if (a.rounds) return !f.start && f.round >= a.rounds[0] && f.round <= a.rounds[1];
  const d = datesOf(f);
  return !!d && overlaps(a, d) && !(f.test && (a.reason === 'international' || a.reason === 'second'));
}
/** Is a dated absence running on this day? */
export const activeOn = (a: Absence, iso: string): boolean => !a.rounds && a.from <= iso && iso <= a.to;

/** Why a player misses a fixture, or undefined if they can play. Any overlap rules them out of the whole match. */
export function absenceFor(season: Season, f: Fixture, playerId: string): Absence | undefined {
  const all = season.absences?.filter((a) => a.playerId === playerId && outOf(a, f)) ?? [];
  // Someone hurt while with the national team is injured first and foremost.
  return all.find((a) => a.reason === 'injury') ?? all.find((a) => a.reason !== 'second') ?? all[0];
}

/** Ids of everyone who can't play in a fixture (being with the national team is no bar to playing a Test). */
export function unavailableFor(season: Season, f: Fixture): string[] {
  return (season.absences ?? []).filter((a) => outOf(a, f)).map((a) => a.playerId);
}
