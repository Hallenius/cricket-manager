// The Records tab: all-time records since the save began, for the manager's
// side, the whole Shield, another state or Australia's Tests. What the records
// are is worked out in src/engine/tournament/records.ts; this only lays them out.
import { icon } from './icons.ts';
import { scoresIn } from './scores.ts';
import {
  AUS_TEAM, BLOCKATHON_BALLS, COLLAPSE_WICKETS, GROUNDS, MISERLY_BALLS, STATES, bunnies, careerList, careers, cups, isNation, listOf, ordinal, pairs, qualification, recordBook, seasonLabel, sideOf, squadOf, umpireList,
  type CareerLine, type CareerStat, type ListId, type RecordBook, type RecordEntry, type Scope, type Season,
} from '../src/engine/index.ts';

const esc = (s: string) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

const VIEWS = { headlines: 'Headlines', batting: 'Batting', bowling: 'Bowling and fielding', stands: 'Partnerships', teams: 'Teams', oddities: 'Oddities' } as const;
export type RecordsView = keyof typeof VIEWS;
/** `scope` is the manager's own side until they choose another. */
export interface RecordsUi { view: RecordsView; scope?: Scope }

/** One line of a board. `team` puts a side's colour and short name after the name. */
interface Row { who: string; team?: number; text: string; note?: string; fresh?: boolean }
interface Board { title: string; rows: Row[]; hint?: string }

const SHOWN = 5;
const teamTag = (t: number) => `<span class="rectag"><span class="dot" style="background:${sideOf(t).colour}"></span>${esc(sideOf(t).short)}</span>`;
const rowHtml = (r: Row, i: number) => `<li><span class="recno">${i + 1}</span><span class="recwho"><b>${r.who}</b>${r.team === undefined ? '' : ` ${teamTag(r.team)}`}${r.fresh ? ' <span class="recnew">New</span>' : ''}${r.note ? `<small>${r.note}</small>` : ''}</span><span class="recval">${esc(r.text)}</span></li>`;
function boardHtml(b: Board): string {
  const list = (rows: Row[], from: number) => `<ol class="recs">${rows.map((r, i) => rowHtml(r, from + i)).join('')}</ol>`;
  return `<div class="card recboard"><h3>${esc(b.title)}</h3>${b.hint ? `<p class="muted small">${esc(b.hint)}</p>` : ''}${b.rows.length ? list(b.rows.slice(0, SHOWN), 0) : '<p class="muted small">Nobody yet.</p>'}
    ${b.rows.length > SHOWN ? `<details><summary>Show the top ${b.rows.length}</summary>${list(b.rows.slice(SHOWN), SHOWN)}</details>` : ''}</div>`;
}
const boardsHtml = (bs: Board[]) => `<div class="recgrid">${bs.map(boardHtml).join('')}</div>`;

export function recordsHtml(s: Season, ui: RecordsUi): string {
  const book = recordBook(s), year = s.year ?? 1;
  const scope = ui.scope ?? s.managed, wide = typeof scope !== 'number';
  const test = scope === 'test' || (typeof scope === 'number' && isNation(scope));
  const line = careers(book, scope);
  const yearOf = (y: number) => (y < 1 ? 'before the scorecards were kept' : s.startYear ? seasonLabel(s.startYear - (year - y)) : `season ${y}`);

  const sentence = (t: string) => t[0].toUpperCase() + t.slice(1);

  // Anyone still playing opens their page.
  const now = new Map<string, number>();
  s.squads.forEach((q, t) => q.players.forEach((p) => now.set(p.id, t)));
  s.intl?.squads.forEach((q, i) => q.players.forEach((p) => now.set(p.id, AUS_TEAM + 1 + i)));
  const person = (name: string, id: string) => (now.has(id) ? `<button class="pl" data-recpl="${now.get(id)}|${esc(id)}">${esc(name)}</button>` : esc(name));

  /** On one side's own page a team record is told by who it was against. */
  const against = (e: RecordEntry) => !e.names && !wide;
  const where = (e: RecordEntry) => [e.opp === undefined || against(e) ? '' : `v ${sideOf(e.opp).short}`, e.ground ? GROUNDS[e.ground].name : '', e.final ? 'final' : '', yearOf(e.y)].filter(Boolean).join(', ');
  /** Records with players' names carry bowling figures; the rest carry team scores. */
  const said = (e: RecordEntry, t: string) => (e.names ? t : scoresIn(t));
  const rowOf = (e: RecordEntry): Row => ({
    who: e.names ? e.names.map((n, i) => person(n, e.ids![i])).join(' and ') : esc(!against(e) ? sideOf(e.team).name : e.opp === undefined ? sentence(yearOf(e.y)) : `v ${sideOf(e.opp).name}`),
    ...(wide && e.names ? { team: e.team } : {}), text: said(e, e.text), note: [e.note && said(e, e.note), against(e) && e.opp === undefined ? '' : where(e)].filter(Boolean).map((x) => esc(x!)).join('. '), fresh: year > book.since && e.y === year,
  });
  const list = (id: ListId, title: string, hint?: string): Board => ({ title, ...(hint ? { hint } : {}), rows: listOf(book, id, scope).map(rowOf) });
  const span = (x: CareerLine) => (wide ? { team: x.teams[0] } : {});
  const career = (stat: CareerStat, title: string, note: (x: CareerLine) => string, digits = 0, hint?: string): Board => ({
    title, ...(hint ? { hint } : {}), rows: careerList(line, stat).map(({ who, value }) => ({ who: person(who.name, who.id), ...span(who), text: value.toFixed(digits), note: esc(note(who)) })),
  });
  const matches = (x: CareerLine) => `${x.matches} match${x.matches === 1 ? '' : 'es'}`;
  const avg = (a: number, b: number) => (b ? (a / b).toFixed(1) : '-');
  const batLine = (x: CareerLine) => `${matches(x)}, average ${avg(x.runs, x.inns - x.notOuts)}, best ${x.high}${x.highNotOut ? '*' : ''}`;
  const bowlLine = (x: CareerLine) => `${matches(x)}, average ${avg(x.conceded, x.wickets)}, best ${x.bestW}/${x.bestR}`;
  const inns = `At least ${qualification(line, 'inns')} innings`, balls = `At least ${Math.ceil(qualification(line, 'balls') / 6)} overs`;

  const views: Record<RecordsView, () => string> = {
    headlines: () => headlines(),
    batting: () => boardsHtml([
      career('runs', 'Most runs', batLine), list('highScore', 'Highest scores'), career('hundreds', 'Most hundreds', batLine), career('battingAverage', 'Best average', (x) => `${x.runs} runs in ${x.inns} innings`, 2, inns),
      list('seasonRuns', 'Most runs in a season'), list('seasonTons', 'Most hundreds in a season'), list('seasonAverage', 'Best average in a season', 'At least 6 innings'), list('matchRuns', 'Most runs in a match'),
      list('twinTons', 'A hundred in each innings'), list('quickTon', 'Fastest-scoring hundreds', 'By runs per 100 balls over the whole innings'), list('mostSixes', 'Most sixes in an innings'), list('mostFours', 'Most fours in an innings'),
      career('sixes', 'Most sixes', matches), career('fifties', 'Most fifties', batLine), career('faced', 'Most balls faced', batLine), career('battingRate', 'Best strike rate', batLine, 1, inns),
    ]) + positions(),
    bowling: () => boardsHtml([
      career('wickets', 'Most wickets', bowlLine), list('bestInnings', 'Best bowling in an innings'), list('bestMatch', 'Best bowling in a match'), career('bowlingAverage', 'Best average', (x) => `${x.wickets} wickets`, 2, balls),
      list('seasonWickets', 'Most wickets in a season'), career('fiveFors', 'Most five-wicket hauls', bowlLine), career('tenFors', 'Most ten-wicket matches', bowlLine), list('hatTricks', 'Hat-tricks', 'The latest first'),
      career('economy', 'Best economy', (x) => `${x.wickets} wickets`, 2, balls), career('bowlingRate', 'Best strike rate', (x) => `${x.wickets} wickets`, 1, `Balls a wicket. ${balls}`), career('maidens', 'Most maidens', bowlLine),
      career('catches', 'Most catches', matches, 0, 'Wicket-keepers included'), list('seasonCatches', 'Most catches in a season'), list('matchCatches', 'Most catches in a match'), career('runOuts', 'Most run-outs', matches, 0, 'By the fielder who got to the ball'),
    ]),
    stands: () => wickets() + boardsHtml([list('stand', 'Highest partnerships'), pairBoard()]),
    teams: () => (test ? '' : cupsHtml()) + teamTable() + boardsHtml([
      list('highTotal', 'Highest totals'), list('lowTotal', 'Lowest totals', 'All out'), list('chase', 'Highest successful chases'), list('winInnings', 'Biggest wins by an innings'), list('winRuns', 'Biggest wins by runs'),
      list('closeRuns', 'Narrowest wins by runs'), list('closeWickets', 'Narrowest wins by wickets'), ...(wide ? [aggregates()] : []), list('streakWins', 'Most wins in a row'), list('streakUnbeaten', 'Longest unbeaten runs'), list('streakWinless', 'Longest runs without a win'),
      ...(test ? [] : [list('seasonPoints', 'Most points in a season'), list('seasonPointsLow', 'Fewest points in a season')]),
    ]),
    oddities: () => boardsHtml([
      bunnyBoard(), career('ducks', 'Most ducks', (x) => `in ${x.inns} innings`), list('longDuck', 'Longest ducks', 'Balls faced before getting out for nought'), career('nineties', 'Nervous nineties', batLine, 0, 'Most innings that ended between 90 and 99'),
      list('longInnings', 'Longest innings', 'By balls faced'), list('blockathon', 'Slowest innings', `Runs per 100 balls, facing at least ${BLOCKATHON_BALLS}`), list('carried', 'Carried their bat', 'Opened, and still there when the side was all out'), list('share', 'One-man shows', 'Biggest share of an all-out total'),
      list('youngTon', 'Youngest to make a hundred'), list('oldTon', 'Oldest to make a hundred'), list('youngFive', 'Youngest to take five wickets'), list('oldFive', 'Oldest to take five wickets'),
      list('marathon', 'Most overs in an innings'), list('miserly', 'Tightest spells', `Runs an over, bowling at least ${MISERLY_BALLS / 6}`), list('expensive', 'Most runs conceded in an innings'), list('wicketless', 'Toiled without reward', 'Most runs conceded without a wicket'),
      list('collapse', 'Worst collapses', `${COLLAPSE_WICKETS} wickets for the fewest runs`), list('rescue', 'Best rescues', 'Most runs added after losing the fifth wicket'), list('followOnWin', 'Won after following on', 'The latest first'), ...(wide ? [ties()] : []), list('extras', 'Most byes and leg byes let through', 'In an innings'),
      ...(wide ? [umpires()] : []),
    ]),
  };

  function aggregates(): Board { return { title: 'Most runs in a match', hint: 'Both sides together', rows: listOf(book, 'aggregate', scope).map(matchRow) }; }
  function ties(): Board { return { title: 'Tied matches', hint: 'The latest first', rows: listOf(book, 'ties', scope).map(matchRow) }; }
  function matchRow(e: RecordEntry): Row { return { ...rowOf(e), who: `${esc(sideOf(e.team).name)} v ${esc(sideOf(e.opp!).name)}`, note: [e.note && said(e, e.note), GROUNDS[e.ground!].name, yearOf(e.y)].filter(Boolean).map((x) => esc(x!)).join('. ') }; }
  function bunnyBoard(): Board { return { title: 'Bunnies', hint: 'The batters a bowler keeps getting out', rows: bunnies(book, scope).map((x) => ({ who: person(x.names[0], x.ids[0]), ...(wide ? { team: x.team } : {}), text: `${x.times}`, note: `got out ${person(x.names[1], x.ids[1])} ${x.times} times` })) }; }
  function pairBoard(): Board { return { title: 'Most runs as a pair', rows: pairs(book, scope).map((x) => ({ who: `${person(x.names[0], x.ids[0])} and ${person(x.names[1], x.ids[1])}`, ...(wide ? { team: x.team } : {}), text: `${x.runs}`, note: `${x.stands} stand${x.stands === 1 ? '' : 's'}, ${x.hundreds} of a hundred or more` })) }; }
  function umpires(): Board { return { title: 'Umpiring howlers', hint: 'Wrong decisions on the field', rows: umpireList(book, test).filter((u) => u.mistakes).slice(0, 10).map((u) => ({ who: esc(u.name), text: `${u.mistakes}`, note: `in ${u.matches} match${u.matches === 1 ? '' : 'es'}` })) }; }

  /** The record for each wicket, or each place in the order: one line each. */
  function ladder(kind: 'stand' | 'position', title: string, first: string, n: number, hint = ''): string {
    const rows = Array.from({ length: n }, (_, i) => {
      const e = listOf(book, `${kind}${i + 1}`, scope)[0];
      if (!e) return `<tr><td class="pos">${ordinal(i + 1)}</td><td class="muted" colspan="3">Nobody yet</td></tr>`;
      const r = rowOf(e);
      return `<tr><td class="pos">${ordinal(i + 1)}</td><td class="r recbig">${esc(r.text)}</td><td>${r.who}${r.team === undefined ? '' : ` ${teamTag(r.team)}`}${r.fresh ? ' <span class="recnew">New</span>' : ''}</td><td class="muted small">${esc(where(e))}</td></tr>`;
    }).join('');
    return `<div class="card"><h2>${title}</h2>${hint ? `<p class="muted small">${hint}</p>` : ''}<div class="scroll"><table class="sheet recladder"><thead><tr><th>${first}</th><th class="r">Runs</th><th>${kind === 'stand' ? 'Batters' : 'Batter'}</th><th>Match</th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
  }
  function wickets(): string { return ladder('stand', 'Highest partnership for each wicket', 'Wicket', 10, '* unbroken. A stand somebody retired hurt from doesn\u2019t count.'); }
  function positions(): string { return ladder('position', 'Highest score from each place in the order', 'Batting', 11); }

  function cupsHtml(): string {
    const rows = cups(book, STATES.length);
    return `<div class="card"><h2>${icon('cup')}Most Shields</h2><div class="scroll"><table class="sheet league"><thead><tr><th>State</th><th class="r">Shields</th><th class="r">Runners-up</th><th class="r">Last</th><th>Won in</th></tr></thead><tbody>${rows.map((r) => `<tr class="${r.team === s.managed ? 'me' : ''}" style="--team:${sideOf(r.team).colour}"><td><span class="dot" style="background:${sideOf(r.team).colour}"></span>${esc(sideOf(r.team).name)}</td><td class="r"><b>${r.titles}</b></td><td class="r">${r.runnerUp}</td><td class="r">${r.last}</td><td>${r.years.map(yearOf).join(', ') || '<span class="muted">-</span>'}</td></tr>`).join('')}</tbody></table></div></div>`;
  }
  function teamTable(): string {
    const rows = Object.entries(book.teams).map(([t, x]) => ({ t: Number(t), ...x })).filter((x) => isNation(x.t) === test).sort((a, b) => b.won / b.played - a.won / a.played);
    if (!rows.length) return '';
    return `<div class="card"><h2>${icon('table')}All-time table</h2>${test ? '<p class="muted small">Tests against Australia only.</p>' : ''}<div class="scroll"><table class="sheet league"><thead><tr><th>${test ? 'Nation' : 'State'}</th><th class="r">P</th><th class="r">W</th><th class="r">L</th><th class="r">D</th><th class="r">T</th><th class="r">Won</th></tr></thead><tbody>${rows.map((r) => `<tr class="${r.t === s.managed ? 'me' : ''}" style="--team:${sideOf(r.t).colour}"><td><span class="dot" style="background:${sideOf(r.t).colour}"></span>${esc(sideOf(r.t).name)}</td><td class="r">${r.played}</td><td class="r">${r.won}</td><td class="r">${r.lost}</td><td class="r">${r.drawn}</td><td class="r">${r.tied}</td><td class="r"><b>${Math.round((100 * r.won) / r.played)}%</b></td></tr>`).join('')}</tbody></table></div></div>`;
  }
  function rollHtml(): string {
    if (!book.honours.length) return '';
    const best = (x: RecordBook['honours'][number]['runs']) => (x ? `${esc(x.name)} <span class="muted">${esc(sideOf(x.team).short)}</span> <b>${x.value}</b>` : '<span class="muted">-</span>');
    const side = (t: number | undefined) => (t === undefined ? '<span class="muted">-</span>' : `<span class="dot" style="background:${sideOf(t).colour}"></span>${esc(sideOf(t).name)}`);
    return `<div class="card"><h2>${icon('calendar')}Roll of honour</h2><div class="scroll"><table class="sheet recroll"><thead><tr><th>Season</th><th>Champions</th><th>Runners-up</th><th>Most runs</th><th>Most wickets</th></tr></thead><tbody>${[...book.honours].reverse().map((h) => `<tr><td>${h.year === year && s.champion !== undefined ? 'This season' : esc(sentence(yearOf(h.year)))}</td><td>${side(h.champion)}</td><td>${side(h.runnerUp)}</td><td>${best(h.runs)}</td><td>${best(h.wickets)}</td></tr>`).join('')}</tbody></table></div></div>`;
  }

  function headlines(): string {
    const first = (label: string, b: Board) => { const r = b.rows[0]; return { label, ...(r ?? { who: '<span class="muted">Nobody yet</span>', text: '-' }) } as Row & { label: string }; };
    const top = cups(book, STATES.length), most = top[0].titles, tied = top.filter((x) => x.titles === most);
    const cup: Row & { label: string } = { label: 'Most Shields', text: `${most}`, who: most ? tied.map((x) => esc(sideOf(x.team).name)).join(', ') : '<span class="muted">None won yet</span>', ...(most && tied.length === 1 ? { note: tied[0].years.map(yearOf).join(', ') } : {}) };
    const own = typeof scope === 'number' && !test ? top.find((x) => x.team === scope) : undefined;
    const tiles = [
      first('Most runs', career('runs', '', batLine)), first('Highest score', list('highScore', '')), first('Most wickets', career('wickets', '', bowlLine)), first('Best bowling', list('bestInnings', '')),
      ...(own ? [{ label: 'Shields won', text: `${own.titles}`, who: sentence(own.years.map(yearOf).join(', ') || ' ').trim() || '<span class="muted">Still waiting for the first</span>', ...(own.titles === most || !most ? {} : { note: `${esc(tied.map((x) => sideOf(x.team).name).join(', '))} lead${tied.length === 1 ? 's' : ''} with ${most}` }) }] : test ? [] : [cup]),
      first('Highest partnership', list('stand', '')), first('Highest 10th-wicket stand', list('stand10', '')), first('Highest total', list('highTotal', '')), first('Lowest total', list('lowTotal', '')),
      first('Most catches', career('catches', '', matches)), first('Most matches', career('matches', '', batLine)), first('Biggest collapse', list('collapse', '')),
    ];
    return `<div class="rectiles">${tiles.map((t) => `<div class="card rectile"><span class="reclabel">${esc(t.label)}</span><span class="recfig">${esc(t.text)}</span><b>${t.who}${t.team === undefined ? '' : ` ${teamTag(t.team)}`}${t.fresh ? ' <span class="recnew">New</span>' : ''}</b>${t.note ? `<small>${t.note}</small>` : ''}</div>`).join('')}</div>${test ? '' : rollHtml()}`;
  }

  const options: [string, string][] = [
    ...(s.intl && s.managed === AUS_TEAM ? [[`${AUS_TEAM}`, 'Australia'], ['test', 'Australia\u2019s Tests, both sides']] as [string, string][] : []),
    ['shield', 'The whole Shield'], ...[...STATES.keys()].sort((a, b) => Number(b === s.managed) - Number(a === s.managed)).map((t): [string, string] => [`${t}`, STATES[t].name]),
    ...(s.intl && s.managed !== AUS_TEAM ? [[`${AUS_TEAM}`, 'Australia'], ['test', 'Australia\u2019s Tests, both sides']] as [string, string][] : []),
  ];
  const any = line.length > 0;
  const since = book.since > 1 ? ` Scorecards from before ${esc(yearOf(book.since))} weren\u2019t kept, so for those seasons only the career figures of players still around then are in here, under the side they were with.` : '';
  return `<div class="card"><h2>${icon('cup')}All-time records</h2>
      <div class="bar small statbar"><span class="seg recviews" role="group" aria-label="Kind of record">${(Object.keys(VIEWS) as RecordsView[]).map((v) => `<button data-recview="${v}" aria-pressed="${ui.view === v}">${VIEWS[v]}</button>`).join('')}</span><label>Records for <select id="recScope">${options.map(([v, t]) => `<option value="${v}"${v === String(scope) ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></label></div>
      <p class="muted small">Every match since your game began, updated after each one.${since}</p></div>
    ${any ? views[ui.view]() : `<div class="card"><p class="muted">No matches finished yet. The first one sets every record.</p></div>${test ? '' : rollHtml()}`}`;
}

export function wireRecords(body: HTMLElement, s: Season, ui: RecordsUi, draw: () => void, open: (team: number, id: string) => void): void {
  body.querySelectorAll<HTMLElement>('[data-recview]').forEach((b) => b.addEventListener('click', () => { ui.view = b.dataset.recview as RecordsView; draw(); body.querySelector<HTMLElement>(`[data-recview="${ui.view}"]`)?.focus(); }));
  body.querySelector<HTMLSelectElement>('#recScope')?.addEventListener('change', (e) => { const v = (e.target as HTMLSelectElement).value; ui.scope = v === 'shield' || v === 'test' ? v : Number(v); draw(); body.querySelector<HTMLElement>('#recScope')?.focus(); });
  body.querySelectorAll<HTMLElement>('[data-recpl]').forEach((b) => b.addEventListener('click', () => { const [t, id] = b.dataset.recpl!.split('|'); if (squadOf(s, Number(t)).players.some((p) => p.id === id)) open(Number(t), id); }));
}
