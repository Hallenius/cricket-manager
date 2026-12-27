/**
 * Who Australia play Tests against, season by season.
 *
 * Up to 2030-31 it is the real fixture list: the published dates and grounds
 * for 2026-27 and the 2027 Ashes, then the series Cricket Australia announced
 * in December 2026 for 2027-31, on dates of our own as theirs aren't out yet.
 *
 * After that the tours go on by themselves. The Ashes are fixed, home and away
 * in turn every two years. Everyone else takes their turn: whoever has waited
 * longest is next. India and England play five Tests; the rest play four, or
 * two countries share a summer or a tour, two Tests against one and three
 * against the other.
 */
import { type Rng, createRng, deriveSeed } from '../physics/rng.ts';
import { FIRST_SEASON_YEAR, type DateRange, addDays, daysBetween, monthOf, overlaps } from './calendar.ts';
import { AUS_TEAM, NATIONS, NATION_BASE, nationOf } from './nations.ts';
import type { Fixture } from './shield.ts';
import { GROUNDS } from './grounds.ts';

/** A Test between two other nations. */
export interface WorldTest { id: string; end: string; home: number; away: number }

interface Tour {
  /** The other side, by nation id. */
  opp: string;
  home: boolean;
  /** First day of each Test, as month and day. */
  starts: string[];
  /** Where, if not the host's usual grounds in their usual order. */
  grounds?: string[];
  /** If not the usual name. */
  name?: string;
  /** Goes into the fixture ids: one for each series of a season. */
  tag: string;
}

/** The last season of the real list. */
const LAST_REAL = 2030;
const AUS_ORDER = ['perth', 'adelaide', 'mcg', 'scg', 'gabba'];
/** A home summer, all of it inside the Big Bash break. */
const SUMMER = ['12-10', '12-18', '12-26', '01-04', '01-13'];
/** February and March tours. */
const SPRING = { four: ['02-09', '02-18', '02-27', '03-08'], five: ['01-26', '02-03', '02-13', '02-21', '03-01'], two: ['02-05', '02-13'], three: ['02-25', '03-05', '03-13'] };
/** Tours to the West Indies, after the Shield. */
const WINTER = { four: ['06-10', '06-20', '07-01', '07-11'], three: ['06-10', '06-20', '07-01'] };
const ASHES_AWAY = ['06-18', '06-30', '07-08', '07-21', '07-29'];

const ashesHome: Tour = { opp: 'eng', home: true, starts: SUMMER, name: 'The Ashes in Australia', tag: 'h' };
const ashesAway: Tour = { opp: 'eng', home: false, starts: ASHES_AWAY, grounds: ['nottingham', 'lords', 'birmingham', 'southampton', 'theoval'], name: 'The Ashes in England', tag: 'w' };

const REAL: Record<number, Tour[]> = {
  2026: [
    { opp: 'nz', home: true, starts: SUMMER.slice(0, 4), tag: 'h' },
    { opp: 'ind', home: false, starts: ['01-21', '01-29', '02-11', '02-19', '02-27'], grounds: ['nagpur', 'chennai', 'guwahati', 'ranchi', 'ahmedabad'], tag: 'a' },
    { opp: 'eng', home: true, starts: ['03-11'], grounds: ['mcg'], name: '150th Anniversary Test', tag: 'x' },
    ashesAway,
  ],
  2027: [
    { opp: 'pak', home: true, starts: ['12-16', '12-26', '01-04'], grounds: ['perth', 'mcg', 'scg'], tag: 'h' },
    { opp: 'wi', home: true, starts: ['02-05', '02-13'], grounds: ['adelaide', 'gabba'], tag: 'i' },
    { opp: 'nz', home: false, starts: ['02-28', '03-08'], tag: 'a' },
  ],
  2028: [
    { opp: 'ind', home: true, starts: SUMMER, tag: 'h' },
    // Bangladesh in real life, but they aren't one of the game's eight nations.
    { opp: 'sl', home: false, starts: ['02-18', '02-27'], tag: 'a' },
  ],
  2029: [ashesHome],
  2030: [
    // Sri Lanka or Bangladesh, still to be settled.
    { opp: 'sl', home: true, starts: SUMMER.slice(0, 2), tag: 'h' },
    { opp: 'sa', home: true, starts: SUMMER.slice(2), grounds: AUS_ORDER.slice(2), tag: 'i' },
    { opp: 'ind', home: false, starts: SPRING.five, tag: 'a' },
    ashesAway,
  ],
};

/** The Ashes in a season: at home (2029-30, 2033-34...), away the winter after it (2027, 2031, 2035...), or neither. */
export const ashesIn = (startYear: number): 'home' | 'away' | undefined => (['home', 'away'] as const)[(((startYear - 2029) % 4) + 4) % 4];

/** The season each nation last toured Australia and last hosted them, going into 2031-32. The tours before 2026 are real ones. */
const LAST_HOME = { nz: 2026, pak: 2027, wi: 2027, ind: 2028, sl: 2030, sa: 2030 };
const LAST_AWAY = { pak: 2021, wi: 2024, sa: 2025, nz: 2027, sl: 2028, ind: 2030 };

/** The seasons worked out so far, from 2031-32. Every game has the same ones. */
const later: Tour[][] = [];
const lastHome: Record<string, number> = { ...LAST_HOME };
const lastAway: Record<string, number> = { ...LAST_AWAY };

/**
 * The next opponents in turn: one (India, or a four-Test series) or two who
 * share. Whoever has waited longest always plays.
 */
function takeTurns(last: Record<string, number>, year: number, rng: Rng, not: string[]): string[] {
  const queue = Object.keys(last).filter((id) => !not.includes(id)).sort((a, b) => last[a] - last[b]);
  const share = rng.next() < 0.5;
  const partner = queue.slice(1).find((id) => id !== 'ind')!;
  const out = queue[0] === 'ind' || !share ? [queue[0]] : [queue[0], partner];
  for (const id of out) last[id] = year;
  return out;
}

function nextTours(year: number): Tour[] {
  const rng = createRng(deriveSeed(year, 'tours'));
  const ashes = ashesIn(year);
  const out: Tour[] = [];
  if (ashes === 'home') out.push(ashesHome);
  else {
    const [a, b] = takeTurns(lastHome, year, rng, []);
    if (b) out.push({ opp: a, home: true, starts: SUMMER.slice(0, 2), tag: 'h' }, { opp: b, home: true, starts: SUMMER.slice(2), grounds: AUS_ORDER.slice(2), tag: 'i' });
    else out.push({ opp: a, home: true, starts: a === 'ind' ? SUMMER : SUMMER.slice(0, 4), tag: 'h' });
  }
  // Nobody comes and goes in the same season, and an Ashes winter leaves no room for the Caribbean.
  const [a, b] = takeTurns(lastAway, year, rng, [...out.map((t) => t.opp), ...(ashes === 'away' ? ['wi'] : [])]);
  if (!b) out.push({ opp: a, home: false, starts: a === 'wi' ? WINTER.four : a === 'ind' ? SPRING.five : SPRING.four, tag: 'a' });
  else {
    // The West Indies are always the second half: their Tests are in June.
    const [first, second] = a === 'wi' ? [b, a] : [a, b];
    out.push({ opp: first, home: false, starts: SPRING.two, tag: 'a' }, { opp: second, home: false, starts: second === 'wi' ? WINTER.three : SPRING.three, tag: 'b' });
  }
  if (ashes === 'away') out.push(ashesAway);
  return out;
}

function toursOf(startYear: number): Tour[] {
  if (startYear <= LAST_REAL) return REAL[Math.max(startYear, FIRST_SEASON_YEAR)];
  while (later.length < startYear - LAST_REAL) later.push(nextTours(LAST_REAL + 1 + later.length));
  return later[startYear - LAST_REAL - 1];
}

const teamById = (id: string) => NATION_BASE + NATIONS.findIndex((n) => n.id === id);

/**
 * The home summer's day-night Test. The real one in 2026-27 is the 150th
 * Anniversary Test; after that there is one a summer, as Cricket Australia has
 * promised its broadcasters to 2031, at Adelaide or the Gabba. Which of them
 * isn't announced, so they take turns when both have a Test. No other country
 * has plans for any.
 */
function dayNightTest(startYear: number, tests: Fixture[]): string | undefined {
  const home = tests.filter((f) => f.home === AUS_TEAM && GROUNDS[f.ground].lights);
  const at = (ground: string) => home.find((f) => f.ground === ground)?.id;
  if (startYear === FIRST_SEASON_YEAR) return home.find((f) => f.test!.of === 1)?.id;
  return startYear % 2 ? at('gabba') ?? at('adelaide') : at('adelaide') ?? at('gabba');
}

/** Australia's Tests for a season (October to the August after), in date order. Tours in February and March clash with the Shield. */
export function ausTests(startYear: number): Fixture[] {
  const tests = toursOf(startYear).flatMap((t) => {
    const opp = teamById(t.opp);
    const [home, away] = t.home ? [AUS_TEAM, opp] : [opp, AUS_TEAM];
    const grounds = t.grounds ?? nationOf(home).grounds;
    const series = t.name ?? (t.home ? `${nationOf(opp).name} in Australia` : `Australia in ${t.opp === 'wi' ? 'the West Indies' : nationOf(opp).name}`);
    return t.starts.map((day, i): Fixture => {
      const start = `${Number(day.slice(0, 2)) >= 10 ? startYear : startYear + 1}-${day}`;
      return {
        id: `t${startYear}${t.tag}${i + 1}`, round: i + 1, month: monthOf(start), start, end: addDays(start, 4), home, away,
        ground: grounds[i % grounds.length], test: { series, no: i + 1, of: t.starts.length },
      };
    });
  });
  const night = dayNightTest(startYear, tests);
  return tests.map((f) => (f.id === night ? { ...f, dayNight: true } : f));
}

export interface TourSummary { series: string; tests: number; opponent: number; home: boolean }
/** Australia's series in a season, for looking ahead. */
export function toursIn(startYear: number): TourSummary[] {
  return ausTests(startYear).filter((f) => f.test!.no === 1).map((f) => ({ series: f.test!.series, tests: f.test!.of, opponent: f.home === AUS_TEAM ? f.away : f.home, home: f.home === AUS_TEAM }));
}

/** The other nations' Tests: each hosts one series and tours once, five Tests between India and England and three otherwise. */
export function worldTests(startYear: number): WorldTest[] {
  const others = NATIONS.slice(1).map((_, i) => AUS_TEAM + 1 + i);
  const step = (((startYear - FIRST_SEASON_YEAR) % 6) + 6) % 6 + 1;
  // The date each host would like to start, and every week it could.
  const wish = [`${startYear}-10-16`, `${startYear}-11-14`, `${startYear}-12-12`, `${startYear + 1}-01-08`, `${startYear + 1}-02-04`, `${startYear + 1}-03-02`];
  const weeks = (from: string, n: number) => Array.from({ length: n }, (_, i) => addDays(from, 7 * i));
  const summer = weeks(`${startYear}-10-10`, 22), winter = weeks(`${startYear + 1}-05-16`, 14);
  // Nobody is in two places at once, as far as the calendar allows.
  const busy: (DateRange & { team: number })[] = ausTests(startYear).map((f) => ({ team: f.home === AUS_TEAM ? f.away : f.home, from: f.start!, to: f.end! }));
  const out: WorldTest[] = [];
  others.forEach((home, i) => {
    const away = others[(i + step) % others.length];
    const five = (t: number) => ['ind', 'eng'].includes(nationOf(t).id);
    const count = five(home) && five(away) ? 5 : 3;
    const span = (from: string): DateRange => ({ from, to: addDays(from, 9 * (count - 1) + 4) });
    const clash = (from: string) => busy.filter((b) => (b.team === home || b.team === away) && overlaps(b, span(from))).length;
    const like = nationOf(home).winter ? `${startYear + 1}-06-28` : wish[i % wish.length];
    const off = (from: string) => Math.abs(daysBetween(from, like));
    const from = [...(nationOf(home).winter ? winter : summer)].sort((a, b) => clash(a) - clash(b) || off(a) - off(b))[0];
    for (const team of [home, away]) busy.push({ team, ...span(from) });
    for (let k = 0; k < count; k++) out.push({ id: `w${startYear}-${home}-${k + 1}`, end: addDays(from, 9 * k + 4), home, away });
  });
  return out.sort((a, b) => a.end.localeCompare(b.end));
}
