import type { BatterCard, Dismissal } from '../match/over.ts';
import type { InningsSummary } from '../match/match.ts';
import type { Player } from '../players/player.ts';
import type { Fixture, FixtureResult, Season } from './shield.ts';
import { table } from './shield.ts';
import { AUS_TEAM, isNation } from './nations.ts';

/**
 * The record book: all-time records since the save began, for the Shield, each
 * state, and Australia's Tests. A season's scorecards are thrown away when the
 * next begins, so what matters in them is folded into `season.book` first
 * (`closeBook`). This season's matches are never stored there: `recordBook`
 * adds them each time it's asked, so the records can't drift from the cards.
 *
 * Team numbers tell the two competitions apart: 0-5 are the states, the rest
 * the Test nations. Players are known by id, as names can come round again.
 */

export type Scope = number | 'shield' | 'test';
export const inScope = (scope: Scope, team: number): boolean => (typeof scope === 'number' ? team === scope : isNation(team) === (scope === 'test'));

/** One line of a list. `v` ranks it (always highest first, so "lowest" lists hold it negated), then `w`, then who got there first. */
export interface RecordEntry {
  v: number;
  w?: number;
  /** Season number; 0 = before the book was opened. */
  y: number;
  team: number;
  opp?: number;
  ground?: string;
  final?: boolean;
  /** Who (nobody for a team record), and their ids. */
  names?: string[];
  ids?: string[];
  /** The figure as it's shown, and the detail beside it. */
  text: string;
  note?: string;
}

/** Team lists hold one line a match or innings; the rest belong to players. */
export type ListId =
  | 'highScore' | 'matchRuns' | 'twinTons' | 'quickTon' | 'mostSixes' | 'mostFours' | 'longInnings' | 'blockathon' | 'longDuck' | 'carried' | 'share' | 'youngTon' | 'oldTon'
  | 'seasonRuns' | 'seasonTons' | 'seasonAverage'
  | 'bestInnings' | 'bestMatch' | 'hatTricks' | 'miserly' | 'expensive' | 'wicketless' | 'marathon' | 'youngFive' | 'oldFive' | 'seasonWickets' | 'matchCatches' | 'seasonCatches'
  | 'stand' | `stand${number}` | `position${number}`
  | 'highTotal' | 'lowTotal' | 'aggregate' | 'chase' | 'winInnings' | 'winRuns' | 'closeRuns' | 'closeWickets' | 'followOnWin' | 'ties' | 'collapse' | 'rescue' | 'extras'
  | 'streakWins' | 'streakUnbeaten' | 'streakWinless' | 'seasonPoints' | 'seasonPointsLow';

/** A player's figures for one side. */
export interface CareerRow {
  name: string;
  matches: number; inns: number; notOuts: number; runs: number; faced: number; fours: number; sixes: number;
  hundreds: number; fifties: number; nineties: number; ducks: number; high: number; highNotOut: boolean;
  balls: number; maidens: number; conceded: number; wickets: number; fiveFors: number; tenFors: number; hatTricks: number;
  /** Best bowling in an innings (0 for 0 until they have taken a wicket). */
  bestW: number; bestR: number;
  catches: number; runOuts: number;
}

export interface TeamRow {
  played: number; won: number; lost: number; drawn: number; tied: number;
  /** Matches in a row won, unbeaten and without a win, and the season each run began. */
  run: { wins: number; unbeaten: number; winless: number; from: [number, number, number] };
}
export interface Honours { year: number; champion?: number; runnerUp?: number; last?: number; runs?: TopLine; wickets?: TopLine }
export interface TopLine { name: string; team: number; value: number }
export interface UmpireRow { matches: number; mistakes: number }

export interface RecordBook {
  /** The first season whose scorecards are in the book (later than 1 in a save from before there was one). */
  since: number;
  lists: Partial<Record<ListId, RecordEntry[]>>;
  /** Key "team|player id". */
  players: Record<string, CareerRow>;
  teams: Record<number, TeamRow>;
  /** Times a bowler has dismissed a batter, key "bowler's team|bowler id|batter id". */
  bunnies: Record<string, number>;
  /** Batting pairs, key "team|id|id" (ids sorted): [stands, runs, hundred stands]. */
  pairs: Record<string, [number, number, number]>;
  /** Key "shield|name" or "test|name". */
  umpires: Record<string, UmpireRow>;
  honours: Honours[];
}

/** How many of a list are kept: the best in each competition, and the best for each side. */
const KEEP = { competition: 10, team: 5 };
const KEEP_ONE = { competition: 1, team: 1 };
const keepFor = (id: string) => (/^(stand|position)\d+$/.test(id) ? KEEP_ONE : KEEP);
/** An economical spell, and a slow innings, are at least this many balls. */
export const MISERLY_BALLS = 90;
export const BLOCKATHON_BALLS = 100;
/** A collapse is this many wickets. */
export const COLLAPSE_WICKETS = 6;

const emptyBook = (since: number): RecordBook => ({ since, lists: {}, players: {}, teams: {}, bunnies: {}, pairs: {}, umpires: {}, honours: [] });
const emptyRow = (name: string): CareerRow => ({
  name, matches: 0, inns: 0, notOuts: 0, runs: 0, faced: 0, fours: 0, sixes: 0, hundreds: 0, fifties: 0, nineties: 0, ducks: 0, high: 0, highNotOut: false,
  balls: 0, maidens: 0, conceded: 0, wickets: 0, fiveFors: 0, tenFors: 0, hatTricks: 0, bestW: 0, bestR: 0, catches: 0, runOuts: 0,
});
const betterBowling = (w: number, r: number, bestW: number, bestR: number) => w > bestW || (w === bestW && w > 0 && r < bestR);

/** Add one row's figures to another. */
function addRow(to: CareerRow, x: CareerRow): CareerRow {
  for (const k of ['matches', 'inns', 'notOuts', 'runs', 'faced', 'fours', 'sixes', 'hundreds', 'fifties', 'nineties', 'ducks', 'balls', 'maidens', 'conceded', 'wickets', 'fiveFors', 'tenFors', 'hatTricks', 'catches', 'runOuts'] as const) to[k] += x[k];
  if (x.high > to.high || (x.high === to.high && x.highNotOut)) { to.high = x.high; to.highNotOut = x.highNotOut; }
  if (betterBowling(x.bestW, x.bestR, to.bestW, to.bestR)) { to.bestW = x.bestW; to.bestR = x.bestR; }
  return to;
}

const byRank = (a: RecordEntry, b: RecordEntry) => b.v - a.v || (b.w ?? 0) - (a.w ?? 0);
/** Lists can be read for each state and Australia, but not for the sides Australia play. */
const hasOwnLists = (team: number) => !isNation(team) || team === AUS_TEAM;
/** Sort every list and drop what nobody will ever see. Equal records stay in the order they were set. */
function prune(book: RecordBook): RecordBook {
  for (const [id, all] of Object.entries(book.lists) as [ListId, RecordEntry[]][]) {
    const keep = keepFor(id), seen: Record<string, number> = {}, once = /^(young|old)/.test(id);
    const count = (k: string) => (seen[k] = (seen[k] ?? 0) + 1);
    book.lists[id] = all.sort(byRank).filter((e) => {
      // The youngest and oldest are lists of players, not of everything they did that year.
      if (once && count(`p${e.team}${e.ids![0]}`) > 1) return false;
      const team = count(`t${e.team}`), comp = count(isNation(e.team) ? 'test' : 'shield');
      return (hasOwnLists(e.team) && team <= keep.team) || comp <= keep.competition;
    });
  }
  return book;
}

// ---------------------------------------------------------------- reading a scorecard
/** Did a batter get to the crease? (Listed but neither out nor facing a ball: no.) */
const batted = (c: BatterCard | undefined): c is BatterCard => !!c && (c.balls > 0 || !!c.out);

/** Was the innings ended by the bowlers (not a declaration, a win or the clock)? */
export function allOut(r: FixtureResult, i: number): boolean {
  const inn = r.innings[i];
  if (inn.declared) return false;
  if (inn.wickets >= 10 || i < r.innings.length - 1) return true;
  return !!r.tie || (r.winner >= 0 && r.winner !== inn.battingTeam);
}

export interface Stand { wicket: number; runs: number; names: [string, string]; unbroken: boolean }
interface Fall { runs: number; name: string }
/** "123-4 (A Batter, 45.2)", one for each wicket. A card without them has no stands, but mustn't stop the next season. */
export const fallsOf = (inn: InningsSummary): Fall[] => (inn.fallOfWickets ?? []).map((t) => {
  const m = /^(\d+)-\d+ \((.*), [^,]*\)$/.exec(t);
  return { runs: Number(m?.[1] ?? NaN), name: m?.[2] ?? '' };
});

/**
 * Every partnership of an innings, worked out from the batting order and the
 * fall of wickets. A stand somebody retired hurt from had three batters in it,
 * and the card doesn't say when they left, so it isn't counted. `together` (who
 * faced balls with whom) shows who had already gone.
 */
export function standsOf(inn: InningsSummary, together?: FixtureResult['together'], over = false): Stand[] {
  const out: Stand[] = [];
  const queue = inn.order.slice(2);
  let crease = inn.order.slice(0, 2);
  const retired = (n: string) => !!inn.card[n]?.retired;
  const met = (a: string, b: string) => !together || !!together[a < b ? `${a}|${b}` : `${b}|${a}`];
  const replace = (gone: string) => {
    const next = queue.shift();
    crease = crease.filter((n) => n !== gone);
    if (next) crease.push(next);
  };
  /** Somebody in the stand has retired: their last stand was a three-hander. */
  const retire = (name: string) => {
    const i = out.map((s) => s.names.includes(name)).lastIndexOf(true);
    if (i >= 0) out.splice(i, 1);
    replace(name);
  };
  /** Did somebody go before this stand began? Then they never batted with the other. */
  const settle = () => {
    const gone = crease.length === 2 && !met(crease[0], crease[1]) ? crease.find(retired) : undefined;
    if (gone) retire(gone);
  };
  let from = 0;
  const falls = fallsOf(inn);
  for (const [i, f] of falls.entries()) {
    if (Number.isNaN(f.runs)) return out;
    let mixed = false;
    settle();
    while (!crease.includes(f.name)) {
      const gone = crease.find(retired);
      if (!gone) return out;
      replace(gone);
      mixed = true;
    }
    if (crease.length === 2 && !mixed) out.push({ wicket: i + 1, runs: f.runs - from, names: [crease[0], crease[1]], unbroken: false });
    from = f.runs;
    replace(f.name);
  }
  settle();
  const [a, b] = crease;
  if (!over && b && !crease.some(retired) && falls.length < 10 && inn.runs > from) out.push({ wicket: falls.length + 1, runs: inn.runs - from, names: [a, b], unbroken: true });
  return out;
}

const credited = (d: Dismissal | undefined) => (d && d.kind !== 'run out' ? d.bowler : undefined);
const oversOf = (balls: number) => `${Math.floor(balls / 6)}${balls % 6 ? `.${balls % 6}` : ''}`;
const star = (runs: number, notOut: boolean) => `${runs}${notOut ? '*' : ''}`;
const totalOf = (inn: InningsSummary) => `${inn.runs}${inn.wickets < 10 ? `/${inn.wickets}` : ''}${inn.declared ? 'd' : ''}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ---------------------------------------------------------------- folding a season in
/** Everyone in the season by side and name. Australia's players are found in their states. */
function whoIsWho(s: Season): (team: number, name: string) => { id: string; age?: number } {
  const by = new Map<string, Player>();
  const put = (team: number, players: Player[]) => players.forEach((p) => { if (!by.has(`${team}|${p.name}`)) by.set(`${team}|${p.name}`, p); });
  s.squads.forEach((sq, t) => { put(t, sq.players); put(AUS_TEAM, sq.players); });
  s.second?.sides.forEach((sd, t) => { put(t, sd.players); put(AUS_TEAM, sd.players); });
  s.intl?.squads.forEach((sq, i) => put(AUS_TEAM + 1 + i, sq.players));
  return (team, name) => by.get(`${team}|${name}`) ?? { id: `?${name}` };
}

function fold(book: RecordBook, s: Season): RecordBook {
  const year = s.year ?? 1;
  const who = whoIsWho(s);
  const add = (id: ListId, e: Omit<RecordEntry, 'y'>) => { (book.lists[id] ??= []).push({ ...e, y: year }); };
  /** This season's figures alone, for the season records. */
  const season: Record<string, CareerRow> = {};
  const played = [...s.fixtures, ...(s.intl?.tests ?? [])].filter((f) => f.result);
  for (const f of played) foldMatch(book, season, f, f.result!, who, add, year);

  for (const [key, row] of Object.entries(season)) {
    const [t, id] = key.split('|');
    const mine = { team: Number(t), names: [row.name], ids: [id] };
    const outs = row.inns - row.notOuts;
    if (row.runs) add('seasonRuns', { ...mine, v: row.runs, w: -row.inns, text: `${row.runs}`, note: `${plural(row.matches, 'match', 'matches')}, average ${outs ? (row.runs / outs).toFixed(1) : '-'}` });
    if (row.hundreds) add('seasonTons', { ...mine, v: row.hundreds, w: row.runs, text: `${row.hundreds}`, note: `${row.runs} runs` });
    if (row.inns >= 6 && outs) add('seasonAverage', { ...mine, v: row.runs / outs, text: (row.runs / outs).toFixed(2), note: `${row.runs} runs in ${row.inns} innings` });
    if (row.wickets) add('seasonWickets', { ...mine, v: row.wickets, w: -row.conceded, text: `${row.wickets}`, note: `average ${(row.conceded / row.wickets).toFixed(1)}` });
    if (row.catches) add('seasonCatches', { ...mine, v: row.catches, w: -row.matches, text: `${row.catches}` });
    book.players[key] = addRow(book.players[key] ?? emptyRow(row.name), row);
  }

  const league = s.fixtures.filter((f) => !f.final);
  if (league.length && league.every((f) => f.result)) {
    const rows = table(s);
    for (const r of rows) {
      const line = { team: r.team, text: r.points.toFixed(2), note: `won ${r.won}, lost ${r.lost}, drew ${r.drawn}` };
      add('seasonPoints', { ...line, v: r.points });
      add('seasonPointsLow', { ...line, v: -r.points });
    }
    const final = s.fixtures.find((f) => f.final);
    if (s.champion !== undefined && final) {
      const best = (k: 'runs' | 'wickets'): TopLine | undefined => {
        const [key, row] = Object.entries(season).filter(([x]) => !isNation(Number(x.split('|')[0]))).sort((a, b) => b[1][k] - a[1][k])[0] ?? [];
        return row && { name: row.name, team: Number(key!.split('|')[0]), value: row[k] };
      };
      book.honours.push({ year, champion: s.champion, runnerUp: final.home === s.champion ? final.away : final.home, last: rows.at(-1)!.team, runs: best('runs'), wickets: best('wickets') });
    }
  }
  return book;
}

type Add = (id: ListId, e: Omit<RecordEntry, 'y'>) => void;

function foldMatch(book: RecordBook, season: Record<string, CareerRow>, f: Fixture, r: FixtureResult, who: ReturnType<typeof whoIsWho>, add: Add, year: number): void {
  const sides = [f.home, f.away];
  const at = (side: number) => ({ team: sides[side], opp: sides[1 - side], ground: f.ground, ...(f.final ? { final: true } : {}) });
  const row = (side: number, name: string) => (season[`${sides[side]}|${who(sides[side], name).id}`] ??= emptyRow(name));
  const line = (side: number, ...names: string[]) => ({ ...at(side), names, ids: names.map((n) => who(sides[side], n).id) });
  const age = (side: number, name: string) => who(sides[side], name).age;

  const bats = new Map<string, { runs: number; notOut: boolean }[]>();
  const bowls = new Map<string, { w: number; r: number }>();
  r.teams.forEach((names, side) => new Set(names).forEach((n) => { row(side, n).matches++; }));

  r.innings.forEach((inn, i) => {
    const bat = inn.battingTeam, bowl = 1 - bat;
    const out = allOut(r, i);
    // ---- batting
    inn.order.forEach((name, place) => {
      const c = inn.card[name];
      if (!batted(c)) return;
      const notOut = !c.out, me = line(bat, name), x = row(bat, name);
      x.inns++; x.runs += c.runs; x.faced += c.balls; x.fours += c.fours; x.sixes += c.sixes;
      if (notOut) x.notOuts++;
      if (c.runs >= 100) x.hundreds++; else if (c.runs >= 50) x.fifties++;
      if (c.runs >= 90 && c.runs < 100) x.nineties++;
      if (!c.runs && !notOut) x.ducks++;
      if (c.runs > x.high || (c.runs === x.high && notOut)) { x.high = c.runs; x.highNotOut = notOut; }
      const key = `${bat}|${name}`;
      bats.set(key, [...(bats.get(key) ?? []), { runs: c.runs, notOut }]);
      const score = star(c.runs, notOut), rate = c.balls ? (100 * c.runs) / c.balls : 0;
      if (c.runs) {
        add('highScore', { ...me, v: c.runs, w: -c.balls, text: score, note: `${c.balls} balls, ${plural(c.fours, 'four')}, ${plural(c.sixes, 'six', 'sixes')}` });
        // A replacement for an injured player can bat at twelve.
        if (place < 11) add(`position${place + 1}`, { ...me, v: c.runs, w: -c.balls, text: score, note: `${c.balls} balls` });
      }
      if (c.runs >= 100) {
        add('quickTon', { ...me, v: rate, text: rate.toFixed(1), note: `${score} off ${c.balls}` });
        const a = age(bat, name);
        if (a !== undefined) {
          add('youngTon', { ...me, v: -a, w: c.runs, text: `${a}`, note: `made ${score}` });
          add('oldTon', { ...me, v: a, w: c.runs, text: `${a}`, note: `made ${score}` });
        }
      }
      if (c.sixes) add('mostSixes', { ...me, v: c.sixes, w: c.runs, text: `${c.sixes}`, note: `made ${score}` });
      if (c.fours) add('mostFours', { ...me, v: c.fours, w: c.runs, text: `${c.fours}`, note: `made ${score}` });
      add('longInnings', { ...me, v: c.balls, w: c.runs, text: `${c.balls}`, note: `made ${score}` });
      if (c.balls >= BLOCKATHON_BALLS) add('blockathon', { ...me, v: -rate, w: c.balls, text: rate.toFixed(1), note: `${score} off ${c.balls}` });
      if (!c.runs && !notOut) add('longDuck', { ...me, v: c.balls, text: `${c.balls}` });
      if (out && place < 2 && notOut && !c.retired) add('carried', { ...me, v: c.runs, text: score, note: `out of ${inn.runs}` });
      if (out && inn.runs && c.runs >= 30) add('share', { ...me, v: c.runs / inn.runs, text: `${((100 * c.runs) / inn.runs).toFixed(1)}%`, note: `${score} out of ${inn.runs}` });
      const by = credited(c.dismissal);
      if (by) {
        const k = `${sides[bowl]}|${who(sides[bowl], by).id}|${me.ids[0]}`;
        book.bunnies[k] = (book.bunnies[k] ?? 0) + 1;
      }
    });
    // ---- partnerships
    for (const p of standsOf(inn, r.together, out)) {
      const me = line(bat, ...p.names), e = { ...me, v: p.runs, text: star(p.runs, p.unbroken) };
      if (p.runs) { add('stand', { ...e, note: `for the ${nth(p.wicket)} wicket` }); add(`stand${p.wicket}`, e); }
      const pk = `${sides[bat]}|${[...me.ids].sort().join('|')}`;
      const t = (book.pairs[pk] ??= [0, 0, 0]);
      t[0]++; t[1] += p.runs; if (p.runs >= 100) t[2]++;
    }
    // ---- bowling
    for (const name of inn.bowlingOrder) {
      const g = inn.figures[name];
      if (!g) continue;
      const me = line(bowl, name), x = row(bowl, name);
      x.balls += g.balls; x.maidens += g.maidens; x.conceded += g.runs; x.wickets += g.wickets;
      if (g.wickets >= 5) x.fiveFors++;
      if (betterBowling(g.wickets, g.runs, x.bestW, x.bestR)) { x.bestW = g.wickets; x.bestR = g.runs; }
      const m = bowls.get(`${bowl}|${name}`) ?? { w: 0, r: 0 };
      bowls.set(`${bowl}|${name}`, { w: m.w + g.wickets, r: m.r + g.runs });
      const figs = `${oversOf(g.balls)}-${g.maidens}-${g.runs}-${g.wickets}`, short = `${g.wickets}/${g.runs}`;
      if (g.wickets) add('bestInnings', { ...me, v: g.wickets, w: -g.runs, text: short, note: `${oversOf(g.balls)} overs` });
      if (g.balls >= MISERLY_BALLS) add('miserly', { ...me, v: -g.runs / g.balls, text: ((6 * g.runs) / g.balls).toFixed(2), note: figs });
      if (g.runs) add('expensive', { ...me, v: g.runs, w: -g.wickets, text: `${g.runs}`, note: figs });
      if (!g.wickets && g.runs) add('wicketless', { ...me, v: g.runs, text: `0/${g.runs}`, note: `${oversOf(g.balls)} overs` });
      if (g.balls) add('marathon', { ...me, v: g.balls, w: -g.runs, text: oversOf(g.balls), note: figs });
      const a = g.wickets >= 5 ? age(bowl, name) : undefined;
      if (a !== undefined) {
        add('youngFive', { ...me, v: -a, w: g.wickets, text: `${a}`, note: `took ${short}` });
        add('oldFive', { ...me, v: a, w: g.wickets, text: `${a}`, note: `took ${short}` });
      }
    }
    // ---- the side
    const side = at(bat), falls = fallsOf(inn).map((x) => x.runs);
    add('highTotal', { ...side, v: inn.runs, text: totalOf(inn), note: `${inn.overs} overs` });
    if (out) add('lowTotal', { ...side, v: -inn.runs, text: `${inn.runs}`, note: `${inn.overs} overs` });
    const scores = [0, ...falls];
    let worst: { lost: number; from: number } | undefined;
    for (let k = 0; k + COLLAPSE_WICKETS < scores.length; k++) {
      const lost = scores[k + COLLAPSE_WICKETS] - scores[k];
      if (!worst || lost < worst.lost) worst = { lost, from: k };
    }
    if (worst) add('collapse', { ...side, v: -worst.lost, text: `${COLLAPSE_WICKETS} for ${worst.lost}`, note: `${scores[worst.from]}/${worst.from} to ${scores[worst.from + COLLAPSE_WICKETS]}${worst.from + COLLAPSE_WICKETS < 10 ? `/${worst.from + COLLAPSE_WICKETS}` : ' all out'}` });
    if (falls.length >= 5 && inn.runs > falls[4]) add('rescue', { ...side, v: inn.runs - falls[4], text: `+${inn.runs - falls[4]}`, note: `${falls[4]}/5 to ${totalOf(inn)}` });
    const extras = (inn.byes ?? 0) + (inn.legByes ?? 0);
    if (extras) add('extras', { ...at(bowl), v: extras, text: `${extras}`, note: `in ${totalOf(inn)}` });
  });

  // ---- over the whole match
  for (const [key, xs] of bats) {
    const [side, name] = [Number(key[0]), key.slice(2)], sum = xs.reduce((n, x) => n + x.runs, 0);
    const both = xs.map((x) => star(x.runs, x.notOut)).join(' and ');
    if (sum) add('matchRuns', { ...line(side, name), v: sum, text: `${sum}`, ...(xs.length > 1 ? { note: both } : {}) });
    if (xs.filter((x) => x.runs >= 100).length === 2) add('twinTons', { ...line(side, name), v: sum, text: both });
  }
  for (const [key, x] of bowls) {
    const [side, name] = [Number(key[0]), key.slice(2)];
    if (x.w) add('bestMatch', { ...line(side, name), v: x.w, w: -x.r, text: `${x.w}/${x.r}` });
    if (x.w >= 10) row(side, name).tenFors++;
  }
  for (const m of r.milestones ?? []) if (m.kind === 'hatTrick') {
    row(m.team, m.name).hatTricks++;
    // The latest first: later matches are folded in later.
    add('hatTricks', { ...line(m.team, m.name), v: year, w: (book.lists.hatTricks?.length ?? 0) + 1, text: 'Hat-trick', note: `completed in over ${m.label}` });
  }
  for (const [key, x] of Object.entries(r.feats ?? {})) {
    const [side, name] = [Number(key[0]), key.slice(2)];
    // A substitute fielder's catch isn't in anybody's career.
    if (!r.teams[side].includes(name)) continue;
    const mine = row(side, name);
    mine.catches += x.catches ?? 0; mine.runOuts += x.runOuts ?? 0;
    if (x.catches) add('matchCatches', { ...line(side, name), v: x.catches, text: `${x.catches}` });
  }

  // ---- results
  const total = (side: number) => r.innings.filter((x) => x.battingTeam === side).reduce((n, x) => n + x.runs, 0);
  const all = total(0) + total(1);
  add('aggregate', { ...at(0), v: all, text: `${all}`, note: r.text });
  if (r.tie) add('ties', { ...at(0), v: year, text: 'Tied', note: `${plural(all, 'run')} in the match` });
  const w = r.winner;
  if (w === 0 || w === 1) {
    const last = r.innings.at(-1)!;
    const inns = /by an innings and (\d+) run/.exec(r.text), wkts = /by (\d+) wicket/.exec(r.text), runs = /by (\d+) run/.exec(r.text);
    const by = (m: RegExpExecArray) => Number(m[1]);
    if (inns) add('winInnings', { ...at(w), v: by(inns), text: `Innings and ${by(inns)}` });
    else if (wkts) {
      add('closeWickets', { ...at(w), v: -by(wkts), w: last.runs, text: plural(by(wkts), 'wicket'), note: `chasing ${last.runs}` });
      add('chase', { ...at(w), v: last.runs, w: -last.wickets, text: `${last.runs}/${last.wickets}`, note: `won by ${plural(by(wkts), 'wicket')}` });
    } else if (runs) {
      add('winRuns', { ...at(w), v: by(runs), text: plural(by(runs), 'run') });
      add('closeRuns', { ...at(w), v: -by(runs), text: plural(by(runs), 'run') });
    }
    if (r.innings.some((x) => x.followingOn && x.battingTeam === w)) add('followOnWin', { ...at(w), v: year, text: r.text.replace(/^.* win /, 'Won ') });
  }
  [0, 1].forEach((side) => {
    const t = (book.teams[sides[side]] ??= { played: 0, won: 0, lost: 0, drawn: 0, tied: 0, run: { wins: 0, unbeaten: 0, winless: 0, from: [year, year, year] } });
    const won = w === side, lost = w === 1 - side;
    t.played++;
    if (won) t.won++; else if (lost) t.lost++; else if (r.tie) t.tied++; else t.drawn++;
    ([['wins', 'streakWins', won], ['unbeaten', 'streakUnbeaten', !lost], ['winless', 'streakWinless', !won]] as const).forEach(([k, list, on], i) => {
      if (on) { if (!t.run[k]++) t.run.from[i] = year; return; }
      if (t.run[k] > 1) add(list, streak(sides[side], t.run[k]));
      t.run[k] = 0;
    });
  });
  const comp = f.test ? 'test' : 'shield';
  for (const u of r.umpires ?? []) {
    const x = (book.umpires[`${comp}|${u.name}`] ??= { matches: 0, mistakes: 0 });
    x.matches++;
    x.mistakes += (r.decisions ?? []).filter((d) => d.mistake && d.umpire === u.name).length;
  }
}
const streak = (team: number, n: number, going = false) => ({ team, v: n, text: `${n}`, ...(going ? { note: 'still going' } : {}) });
const nth = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;

// ---------------------------------------------------------------- the book
/**
 * A save from before there was a book: the scorecards of its earlier seasons
 * are gone, but players still there carry their career figures, and the
 * champions are known. A career covers Tests too, so those come off it.
 */
function earlierBook(s: Season): RecordBook {
  const year = s.year ?? 1;
  const book = emptyBook(year);
  book.honours = (s.history ?? []).map((h) => ({ year: h.year, ...(h.champion === undefined ? {} : { champion: h.champion }) }));
  if (year === 1) return book;
  const now = fold(emptyBook(year), s).players;
  /** Who they played for before the last off-season, if they moved in it. */
  const cameFrom = new Map((s.market?.moves ?? []).filter((m) => m.to !== undefined && m.to !== m.from && m.from >= 0 && !m.youth).map((m) => [m.playerId, m.from]));
  const early = (list: ListId, e: Omit<RecordEntry, 'y'>) => { (book.lists[list] ??= []).push({ ...e, y: 0 }); };
  const put = (team: number, p: Player, x: Partial<CareerRow>, sure: boolean) => {
    if (!x.matches || x.matches < 0) return;
    const row = { ...emptyRow(p.name), ...Object.fromEntries(Object.entries(x).map(([k, v]) => [k, typeof v === 'number' ? Math.max(0, v) : v])) } as CareerRow;
    book.players[`${team}|${p.id}`] = row;
    const me = { team, names: [p.name], ids: [p.id] };
    if (row.high) early('highScore', { ...me, v: row.high, text: star(row.high, row.highNotOut) });
    if (sure && row.bestW) early('bestInnings', { ...me, v: row.bestW, w: -row.bestR, text: `${row.bestW}/${row.bestR}` });
  };
  const before = (team: number, p: Player) => {
    const c = p.dev?.career;
    if (!c) return;
    const test = s.intl?.records[p.id];
    const mine = now[`${team}|${p.id}`] ?? emptyRow(p.name);
    // What a Test record doesn't hold (fifties, best bowling) can't be taken off a capped player's career.
    const sure = !test;
    put(isNation(team) ? team : cameFrom.get(p.id) ?? team, p, {
      matches: c.matches - mine.matches - (test?.caps ?? 0), inns: c.inns - mine.inns - (test?.inns ?? 0), notOuts: c.notOuts - mine.notOuts - (test ? test.inns - test.outs : 0),
      runs: c.runs - mine.runs - (test?.runs ?? 0), hundreds: c.hundreds - mine.hundreds - (test?.hundreds ?? 0),
      balls: c.bowlBalls - mine.balls - (test?.balls ?? 0), conceded: c.conceded - mine.conceded - (test?.conceded ?? 0), wickets: c.wickets - mine.wickets - (test?.wickets ?? 0),
      ...(c.hs > mine.high && c.hs !== test?.high ? { high: c.hs, highNotOut: c.hsNotOut } : {}),
      ...(sure ? { fifties: c.fifties - mine.fifties, fiveFors: c.fiveW - mine.fiveFors } : {}),
      ...(sure && betterBowling(c.bestW, c.bestR, mine.bestW, mine.bestR) ? { bestW: c.bestW, bestR: c.bestR } : {}),
    }, sure);
    if (!test) return;
    const caps = now[`${AUS_TEAM}|${p.id}`] ?? emptyRow(p.name);
    put(AUS_TEAM, p, {
      matches: test.caps - caps.matches, inns: test.inns - caps.inns, notOuts: test.inns - test.outs - caps.notOuts, runs: test.runs - caps.runs, hundreds: test.hundreds - caps.hundreds,
      balls: test.balls - caps.balls, conceded: test.conceded - caps.conceded, wickets: test.wickets - caps.wickets, ...(test.high > caps.high ? { high: test.high } : {}),
    }, false);
  };
  s.squads.forEach((sq, t) => sq.players.forEach((p) => before(t, p)));
  s.intl?.squads.forEach((sq, i) => sq.players.forEach((p) => before(AUS_TEAM + 1 + i, p)));
  return book;
}

/**
 * The book as it's saved. Browsers give a save only a few megabytes, so the
 * two big parts, the lists and the careers, are rows of values without the
 * field names, in the order of LINE and CAREER. Add new fields at the end.
 */
export interface SavedBook extends Omit<RecordBook, 'lists' | 'players'> { lists: Record<string, unknown[][]>; players: Record<string, unknown[]> }
const LINE = ['v', 'w', 'y', 'team', 'opp', 'ground', 'final', 'names', 'ids', 'text', 'note'] as const satisfies readonly (keyof RecordEntry)[];
const CAREER = Object.keys(emptyRow('')) as (keyof CareerRow)[];
const pack = (x: object, keys: readonly string[]): unknown[] => keys.map((k) => { const v = (x as Record<string, unknown>)[k]; return v === undefined ? 0 : typeof v === 'number' ? Math.round(v * 1e5) / 1e5 : typeof v === 'boolean' ? Number(v) : v; });
function packBook(b: RecordBook): SavedBook {
  // Team numbers start at 0, so the other side is kept one up: 0 is nobody.
  const line = (e: RecordEntry) => pack({ ...e, opp: e.opp === undefined ? 0 : e.opp + 1 }, LINE);
  return { ...b, lists: Object.fromEntries((Object.entries(b.lists) as [ListId, RecordEntry[]][]).map(([id, es]) => [id, es.map(line)])), players: Object.fromEntries(Object.entries(b.players).map(([k, x]) => [k, pack(x, CAREER)])) };
}
function unpackBook(b: SavedBook): RecordBook {
  const line = (x: unknown[]): RecordEntry => {
    const e = Object.fromEntries(LINE.map((k, i) => [k, x[i]]).filter(([k, v]) => v || k === 'v' || k === 'y' || k === 'team')) as unknown as RecordEntry;
    return { ...e, ...(e.opp ? { opp: e.opp - 1 } : {}), ...(e.final ? { final: true } : {}) };
  };
  const row = (x: unknown[]): CareerRow => { const c = { ...emptyRow(''), ...Object.fromEntries(CAREER.flatMap((k, i) => (x[i] === undefined ? [] : [[k, x[i]]]))) } as CareerRow; return { ...c, highNotOut: !!c.highNotOut }; };
  const { lists, players, ...rest } = b;
  // The rest is changed in place as a season is folded in, so it's copied.
  return { ...structuredClone(rest), lists: Object.fromEntries(Object.entries(lists).map(([id, es]) => [id, es.map(line)])), players: Object.fromEntries(Object.entries(players).map(([k, x]) => [k, row(x)])) };
}

const folded = (s: Season): RecordBook => fold(s.book ? unpackBook(s.book) : earlierBook(s), s);

const read = new WeakMap<Season, RecordBook>();
/** Every record as it stands, this season's matches so far included. */
export function recordBook(s: Season): RecordBook {
  let book = read.get(s);
  if (!book) {
    book = folded(s);
    // Runs still going count for what they are.
    for (const [t, x] of Object.entries(book.teams)) ([['wins', 'streakWins'], ['unbeaten', 'streakUnbeaten'], ['winless', 'streakWinless']] as const).forEach(([k, list], i) => {
      if (x.run[k] > 1) (book!.lists[list] ??= []).push({ ...streak(Number(t), x.run[k], true), y: x.run.from[i] });
    });
    read.set(s, prune(book));
  }
  return book;
}

/** The book to carry into the next season: this one folded in for good. */
export function closeBook(s: Season): SavedBook {
  const book = prune(folded(s));
  // Pairs of players grow by the hundred each season: once one has gone, keep only those with a chance of a place in the lists.
  const here = new Set([...s.squads, ...(s.second?.sides ?? []), ...(s.intl?.squads ?? [])].flatMap((q) => q.players.map((p) => p.id)));
  const both = (k: string) => k.split('|').slice(1).every((id) => here.has(id));
  book.bunnies = Object.fromEntries(Object.entries(book.bunnies).filter(([k, n]) => both(k) || n >= 5));
  book.pairs = Object.fromEntries(Object.entries(book.pairs).filter(([k, v]) => both(k) || v[1] >= 400));
  return packBook(book);
}

// ---------------------------------------------------------------- asking it things
export const listOf = (book: RecordBook, id: ListId, scope: Scope): RecordEntry[] => (book.lists[id] ?? []).filter((e) => inScope(scope, e.team)).slice(0, typeof scope === 'number' ? KEEP.team : KEEP.competition);

export interface CareerLine extends CareerRow { id: string; /** Who for, most matches first. */ teams: number[] }
/** Everyone's career in a competition, or for one side. */
export function careers(book: RecordBook, scope: Scope): CareerLine[] {
  const by = new Map<string, CareerLine & { per: [number, number][] }>();
  for (const [key, row] of Object.entries(book.players)) {
    const cut = key.indexOf('|'), team = Number(key.slice(0, cut)), id = key.slice(cut + 1);
    if (!inScope(scope, team)) continue;
    const x = by.get(id) ?? { ...emptyRow(row.name), id, teams: [], per: [] };
    addRow(x, row);
    x.per.push([row.matches, team]);
    by.set(id, x);
  }
  return [...by.values()].map(({ per, ...x }) => ({ ...x, teams: per.sort((a, b) => b[0] - a[0]).map((p) => p[1]) }));
}

export type CareerStat = 'matches' | 'runs' | 'hundreds' | 'fifties' | 'nineties' | 'sixes' | 'fours' | 'ducks' | 'faced' | 'battingAverage' | 'battingRate' | 'wickets' | 'fiveFors' | 'tenFors' | 'maidens' | 'bowlingAverage' | 'economy' | 'bowlingRate' | 'catches' | 'runOuts';
/** An average needs a fair number of innings or balls behind it, but no more than half what anyone has had. */
export const qualification = (all: CareerRow[], k: 'inns' | 'balls'): number => Math.max(1, Math.min(k === 'inns' ? 20 : 1200, Math.ceil(Math.max(0, ...all.map((x) => x[k])) / 2)));
const per = (a: number, b: number) => (b > 0 ? a / b : null);
/** The best `n` at something over a career, as [player, figure]. For a bowler's average, rate and economy the lowest come first. */
export function careerList(all: CareerLine[], stat: CareerStat, n = 10): { who: CareerLine; value: number }[] {
  const low = stat === 'bowlingAverage' || stat === 'economy' || stat === 'bowlingRate';
  const needs = stat === 'battingAverage' || stat === 'battingRate' ? 'inns' : low ? 'balls' : undefined;
  const least = needs ? qualification(all, needs) : 0;
  const of = (x: CareerLine): number | null => {
    if (needs && x[needs] < least) return null;
    switch (stat) {
      case 'battingAverage': return per(x.runs, x.inns - x.notOuts);
      case 'battingRate': return per(100 * x.runs, x.faced);
      case 'bowlingAverage': return per(x.conceded, x.wickets);
      case 'bowlingRate': return per(x.balls, x.wickets);
      case 'economy': return per(6 * x.conceded, x.balls);
      default: return x[stat] || null;
    }
  };
  // Level on the figure: whoever needed fewer matches.
  return all.flatMap((who) => { const value = of(who); return value === null ? [] : [{ who, value }]; })
    .sort((a, b) => (low ? a.value - b.value : b.value - a.value) || a.who.matches - b.who.matches).slice(0, n);
}

const nameIn = (book: RecordBook): ((id: string) => string) => {
  const names = new Map(Object.entries(book.players).map(([k, x]) => [k.slice(k.indexOf('|') + 1), x.name]));
  return (id) => names.get(id) ?? id.replace(/^\?/, '');
};
export interface PairLine { ids: [string, string]; names: [string, string]; team: number }
/** A bowler and the batter they keep getting out (twice at least). */
export function bunnies(book: RecordBook, scope: Scope, n = 10): (PairLine & { times: number })[] {
  const by = new Map<string, PairLine & { times: number }>(), name = nameIn(book);
  for (const [k, times] of Object.entries(book.bunnies)) {
    const [t, a, b] = k.split('|');
    if (!inScope(scope, Number(t))) continue;
    const x = by.get(`${a}|${b}`);
    if (x) x.times += times; else by.set(`${a}|${b}`, { ids: [a, b], names: [name(a), name(b)], team: Number(t), times });
  }
  return [...by.values()].filter((x) => x.times > 1).sort((a, b) => b.times - a.times).slice(0, n);
}
/** Batting pairs with the most runs together. */
export function pairs(book: RecordBook, scope: Scope, n = 10): (PairLine & { stands: number; runs: number; hundreds: number })[] {
  const name = nameIn(book);
  return Object.entries(book.pairs).map(([k, [stands, runs, hundreds]]) => { const [t, a, b] = k.split('|'); return { ids: [a, b] as [string, string], names: [name(a), name(b)] as [string, string], team: Number(t), stands, runs, hundreds }; })
    .filter((x) => inScope(scope, x.team) && x.runs > 0).sort((a, b) => b.runs - a.runs).slice(0, n);
}
export const umpireList = (book: RecordBook, test: boolean): (UmpireRow & { name: string })[] => Object.entries(book.umpires)
  .filter(([k]) => k.startsWith(test ? 'test|' : 'shield|')).map(([k, x]) => ({ ...x, name: k.slice(k.indexOf('|') + 1) })).sort((a, b) => b.mistakes - a.mistakes || a.matches - b.matches);

export interface CupRow { team: number; titles: number; years: number[]; runnerUp: number; last: number }
/** The Shield roll by side: most titles first, then most finals. */
export function cups(book: RecordBook, states: number): CupRow[] {
  return Array.from({ length: states }, (_, team) => ({
    team, years: book.honours.filter((h) => h.champion === team).map((h) => h.year), titles: book.honours.filter((h) => h.champion === team).length,
    runnerUp: book.honours.filter((h) => h.runnerUp === team).length, last: book.honours.filter((h) => h.last === team).length,
  })).sort((a, b) => b.titles - a.titles || b.runnerUp - a.runnerUp || a.last - b.last);
}
