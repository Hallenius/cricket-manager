// Test cricket's pages: the world rankings, the card about Australia on a
// state's overview, and picking Australia's squad from the six states.
import { icon } from './icons.ts';
import { handLabel } from './stats.ts';
import { caText } from './clubui.ts';
import { POS_TH, posTd } from './sorttable.ts';
import {
  absenceFor, AUS_TEAM, SQUAD_MAX, STATES, battingRating, bowlingRating, canTakeAustralia, displayName, fixturesDuring, formatDate, formatRange, isSpin, nationOf, nextTest,
  ordinal, paRange, rankings, roleForm, seasonStats, selectorsSquad, seriesNames, seriesScore, seriesWindow, setCallUps, setNationalCaptain, squadChecks, squadOf, statKey, stateOf, tierOf,
  type Player, type PlayerSeasonStats, type Season,
} from '../src/engine/index.ts';

const esc = (s: string) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const KIND = { batter: 'Batter', bowler: 'Bowler', allRounder: 'All-rounder' } as const;
const TIERS = { 1: 'Top', 2: 'Second', 3: 'Third' } as const;
const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '\u2212' : ''}${Math.abs(n)}`;
const move = (n: number) => (n ? `<span class="${n > 0 ? 'up' : 'down'}">${signed(n)}</span>` : '<span class="muted">0</span>');

// ---------------------------------------------------------------- rankings
export interface RankingsUi { /** The nation whose squad is showing. */ open: number | null }

export function rankingsHtml(s: Season, ui: RankingsUi, compact = false): string {
  const intl = s.intl!;
  const before = [...intl.nations].map((n) => n.start).sort((a, b) => b - a);
  const rows = rankings(intl).map((x) => {
    const n = x.state;
    const change = Math.round(n.reputation) - Math.round(n.start);
    const was = before.indexOf(n.start) + 1;
    const open = !compact && ui.open === x.team;
    const name = `<span class="dot" style="background:${x.nation.colour}"></span>`;
    const squad = squadOf(s, x.team);
    return `<tr class="${x.team === AUS_TEAM ? 'me' : ''}${open ? ' open' : ''}" style="--team:${x.nation.colour}"><td class="pos">${x.rank}</td>
      <td>${name}${compact ? esc(x.nation.name) : `<button class="pl" data-nation="${x.team}" aria-expanded="${open}">${esc(x.nation.name)}</button>${was !== x.rank ? `<span class="muted small"> (was ${ordinal(was)})</span>` : ''}`}</td>
      ${compact ? '' : `<td class="barcell"><span class="repbar"><i style="width:${n.reputation / 10}%"></i></span></td>`}
      <td class="r"><b>${Math.round(n.reputation)}</b></td><td class="r">${move(change)}</td>
      ${compact ? '' : `<td>${TIERS[tierOf(n.reputation)]}</td><td class="r">${n.played}</td><td class="r">${n.won}</td><td class="r">${n.lost}</td><td class="r">${n.drawn}</td>`}</tr>
      ${open ? `<tr><td colspan="10"><p><b>${esc(x.nation.style)}</b></p><ul class="natsquad">${squad.players.map((p) => `<li><span><button class="pl" data-natpl="${p.id}">${esc(displayName(p))}</button><span class="role muted small">${esc(p.role.label)}, age ${p.age}</span></span><b>${caText(s, x.team, p)}</b></li>`).join('')}</ul></td></tr>` : ''}`;
  }).join('');
  const sheet = `<table class="sheet league ranks"><thead><tr><th>#</th><th>Nation</th>${compact ? '' : '<th></th>'}<th class="r">Reputation</th><th class="r" title="Change this season">+/\u2212</th>${compact ? '' : '<th>Tier</th><th class="r">P</th><th class="r">W</th><th class="r">L</th><th class="r">D</th>'}</tr></thead><tbody>${rows}</tbody></table>`;
  if (compact) return sheet;
  const latest = intl.results.slice(-12).reverse().map((r) => {
    const change = (i: 0 | 1) => `${esc(nationOf(i ? r.away : r.home).short)} ${move(Math.round(r.change[i]))}`;
    return `<li><b>${esc(nationOf(r.home).name)} v ${esc(nationOf(r.away).name)}</b>: ${esc(r.text)}. <span class="muted small">${formatDate(r.end)}</span> <span class="small">${change(0)}, ${change(1)}</span></li>`;
  }).join('');
  const past = intl.series.slice(-10).reverse().map((x) => `<li>${esc(x.name)}: <b>${esc(x.text)}</b> <span class="muted small">season ${x.year}</span></li>`).join('');
  return `<div class="card"><h2>${icon('star')}World Test rankings</h2>
      <p class="muted small">Reputation runs from 0 to 1,000 and started from ten years of real Test results. Every Test moves it: beating a better side is worth far more than beating a weaker one. The higher it is, the better the new players a country finds. Tap a nation for its squad.</p>
      <div class="scroll">${sheet}</div></div>
    <div class="grid2"><div class="card"><h2>${icon('ball')}Latest Tests</h2>${latest ? `<ul class="plain">${latest}</ul>` : '<p class="muted">No Tests played yet this season.</p>'}</div>
    <div class="card"><h2>${icon('calendar')}Australia\u2019s past series</h2>${past ? `<ul class="plain">${past}</ul>` : '<p class="muted">None finished yet.</p>'}${jobHtml(s)}</div></div>`;
}

/** The way to the Australia job: open once a state's manager has won the Shield. */
function jobHtml(s: Season, live = false): string {
  if (s.managed === AUS_TEAM) return '';
  if (!canTakeAustralia(s)) return `<p class="muted small">${icon('lock')}Win the Sheffield Shield and you can take over as Australia\u2019s manager.</p>`;
  return `<p><b>The Australia job is yours if you want it.</b> You\u2019d leave ${esc(STATES[s.managed].name)}, and its coaches and line-ups, for good. The offer stays open.</p>
    <div class="bar"><button id="takeAus" ${live ? 'disabled' : ''}>${icon('flag')}Leave to manage Australia</button></div>${live ? '<p class="muted small">Finish your match first.</p>' : ''}`;
}

/** Australia, on a state manager's overview: the current series, who has been picked from your side, and the job. */
export function nationHtml(s: Season, live: boolean): string {
  if (!s.intl) return '';
  const next = nextTest(s);
  const names = seriesNames(s.intl);
  const name = next?.test!.series ?? names.at(-1);
  const score = name ? seriesScore(s.intl.tests, name) : '';
  const mine = squadOf(s, AUS_TEAM).players.filter((p) => stateOf(s, p.id) === s.managed);
  const window = next && seriesWindow(s.intl.tests, next.test!.series);
  const rank = rankings(s.intl).find((x) => x.team === AUS_TEAM)!;
  return `<div class="card" style="--team:${nationOf(AUS_TEAM).colour}"><h2>${icon('flag')}Australia <span class="muted small">ranked ${ordinal(rank.rank)}, reputation ${Math.round(rank.state.reputation)}</span></h2>
    ${name ? `<p><b>${esc(name)}</b>${score ? `: ${esc(score)}` : ''}. ${next ? `${ordinal(next.test!.no)} Test on ${formatDate(next.start!)}.` : ''}</p>` : ''}
    ${window ? `<p>${mine.length ? `In the squad from your side: ${mine.map((p) => `<b>${esc(p.name)}</b>`).join(', ')}.` : 'Nobody from your side is in the squad.'} <span class="muted">Players are away ${formatRange(window)}.</span></p>` : ''}
    ${jobHtml(s, live)}</div>`;
}

// ---------------------------------------------------------------- picking the squad
type SelKind = 'all' | 'batter' | 'opener' | 'keeper' | 'allRounder' | 'pace' | 'spin' | 'young';
const SEL_KINDS: Record<SelKind, string> = { all: 'Everyone', batter: 'Batters', opener: 'Openers', keeper: 'Wicket-keepers', allRounder: 'All-rounders', pace: 'Pace bowlers', spin: 'Spinners', young: '23 and under' };
export interface SelectUi { state: 'all' | number; kind: SelKind; search: string }

const keeps = (p: Player) => p.fielding.keeping >= 13;
const FITS: Record<SelKind, (p: Player) => boolean> = {
  all: () => true, batter: (p) => p.role.kind === 'batter' && !keeps(p), keeper: keeps, allRounder: (p) => p.role.kind === 'allRounder',
  opener: (p) => p.role.kind !== 'bowler' && (p.batting.technique + p.mental.concentration + p.batting.shots.frontFoot.defence + p.batting.shots.backFoot.defence) / 4 >= 13,
  pace: (p) => p.role.kind !== 'batter' && !isSpin(p.bowlStyle), spin: (p) => p.role.kind !== 'batter' && isSpin(p.bowlStyle), young: (p) => p.age <= 23,
};
const avg = (x: number | null | undefined) => (x === null || x === undefined ? '-' : x.toFixed(1));

/** A figure over its average, as in the Shield columns. */
const figure = (n: number, total: number, per: number) => `${n}<span class="role">${avg(per ? total / per : null)}</span>`;
/** Form for the job they do: a bowler's is with the ball, an all-rounder's is both. */
function formTd(p: Player): string {
  const bowl = p.dev?.bowlForm ?? 10;
  if (p.role.kind === 'bowler') return `<td class="r" title="Bowling form">${bowl}</td>`;
  if (p.role.kind === 'batter') return `<td class="r" title="Batting form">${p.form}</td>`;
  return `<td class="r" title="Batting form, then bowling form" data-v="${roleForm(p)}">${p.form} / ${bowl}</td>`;
}

export function selectionHtml(s: Season, ui: SelectUi, live: boolean): string {
  const intl = s.intl!;
  const squad = squadOf(s, AUS_TEAM);
  const picked = new Set(squad.players.map((p) => p.id));
  const stats = seasonStats(s);
  const next = nextTest(s);
  const window = next && seriesWindow(intl.tests, next.test!.series);
  const missed = window ? [...new Set(fixturesDuring(s, window).filter((f) => !f.result).map((f) => f.round))] : [];
  const full = picked.size >= SQUAD_MAX;
  const hurt = (p: Player) => { const a = next && absenceFor(s, next, p.id); return a?.reason === 'injury' ? `<span class="role"><span class="inj out">${icon('cross')}Injured</span> ${esc(a.note ?? '')}, out until ${formatDate(a.to)}</span>` : ''; };
  const badge = (t: number) => `<span class="badge" style="--team:${STATES[t].colour}">${STATES[t].short}</span>`;
  const groups: [string, (p: Player) => boolean][] = [['Wicket-keepers', keeps], ['Batters', FITS.batter], ['All-rounders', (p) => FITS.allRounder(p) && !keeps(p)], ['Pace bowlers', (p) => p.role.kind === 'bowler' && !isSpin(p.bowlStyle)], ['Spinners', (p) => p.role.kind === 'bowler' && isSpin(p.bowlStyle)]];
  const mine = groups.map(([label, f]) => {
    const ps = squad.players.filter(f).sort((a, b) => b.ca - a.ca);
    return ps.length ? `<h3>${label}</h3><ul>${ps.map((p) => `<li><span><button class="pl" data-selpl="${p.id}">${esc(p.name)}</button> ${badge(stateOf(s, p.id))}${hurt(p)}</span><span class="muted small">CA ${p.ca}</span><button data-out="${p.id}" aria-label="Drop ${esc(p.name)}" ${live ? 'disabled' : ''}>Drop</button></li>`).join('')}</ul>` : '';
  }).join('');
  const rec = (p: Player) => {
    const r = intl.records[p.id];
    if (!r) return '';
    const bat = r.outs ? (r.runs / r.outs).toFixed(1) : '-', bowl = r.wickets ? (r.conceded / r.wickets).toFixed(1) : '-';
    return `<span class="role">${r.caps} Test${r.caps === 1 ? '' : 's'}: ${p.role.kind === 'bowler' ? '' : `${r.runs} runs at ${bat}`}${p.role.kind === 'allRounder' ? ', ' : ''}${p.role.kind === 'batter' ? '' : `${r.wickets} wickets at ${bowl}`}</span>`;
  };
  const q = ui.search.trim().toLowerCase();
  const pool = s.squads.flatMap((sq, t) => sq.players.map((p) => ({ p, t, st: stats.get(statKey(t, p.name)) })))
    .filter((x) => (ui.state === 'all' || x.t === ui.state) && FITS[ui.kind](x.p) && (!q || x.p.name.toLowerCase().includes(q)))
    .sort((a, b) => b.p.ca - a.p.ca);
  // Nothing to look back on in the first season.
  const past = s.squads.some((sq) => sq.players.some((p) => p.dev?.last));
  const opt = <K extends string>(o: Record<K, string>, v: string) => (Object.keys(o) as K[]).map((k) => `<option value="${k}" ${k === v ? 'selected' : ''}>${esc(o[k])}</option>`).join('');
  return `<div class="selgrid">
    <div><div class="card picked"><h2>${icon('flag')}Australia <span class="muted small">${picked.size} of ${SQUAD_MAX}</span></h2>
      <div class="bar small"><button id="selClear" ${live || !picked.size ? 'disabled' : ''}>${icon('close')}Clear squad</button><button id="selAuto" ${live ? 'disabled' : ''}>${icon('star')}Selectors\u2019 squad</button></div>
      ${next ? `<p class="small">For <b>${esc(next.test!.series)}</b>, ${formatRange(window!)}. ${missed.length ? `Everyone you pick misses Shield round${missed.length === 1 ? '' : 's'} ${missed.join(', ')}.` : 'It doesn\u2019t clash with the Shield.'}</p>` : '<p class="small muted">No more Tests this season.</p>'}
      ${live ? '<p class="warnline">A Test is being played: change the squad when it finishes.</p>' : ''}
      <ul class="xp-checks plain">${squadChecks(squad.players).map((c) => `<li class="${c.ok ? 'ok' : 'no'}"><span aria-hidden="true">${c.ok ? '\u2713' : '!'}</span><span>${esc(c.text)}</span></li>`).join('')}</ul>
      ${mine || '<p class="muted">Nobody picked yet.</p>'}
      ${squad.players.length ? `<div class="sel" style="margin-top:12px"><label for="ausCap">Captain</label><select id="ausCap" ${live ? 'disabled' : ''}>${[...squad.players].sort((a, b) => b.mental.leadership - a.mental.leadership).map((p) => `<option value="${p.id}" ${p.id === squad.captainId ? 'selected' : ''}>${esc(p.name)} (Leadership ${p.mental.leadership}, Tactical awareness ${p.mental.tactical ?? 10}${p.dev?.traits.includes('tactician') ? ', Tactician' : ''})</option>`).join('')}</select></div>` : ''}</div></div>
    <div class="card"><h2>${icon('users')}Players in the Shield <span class="muted small">${pool.length} shown</span></h2>
      <div class="selfilters">
        <label>State<select id="selState"><option value="all">All states</option>${STATES.map((x, i) => `<option value="${i}" ${ui.state === i ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
        <label>Type<select id="selKind">${opt(SEL_KINDS, ui.kind)}</select></label>
        <label>Sort by<select id="selSort" data-sortfor="select"></select></label>
        <label>Name<input id="selSearch" type="search" value="${esc(ui.search)}" autocomplete="off"></label>
      </div>
      ${full ? `<p class="muted small">The squad is full: drop someone to call up another player.</p>` : ''}
      <div class="scroll"><table class="sheet" data-sorts="select" data-sort0="Current ability"><thead><tr><th>Player</th>${POS_TH}<th>State</th><th class="r" data-dir="asc">Age</th><th class="r" data-name="Batting">Bat</th><th class="r" data-name="Bowling">Bowl</th><th class="r" data-name="Current ability">CA</th><th class="r" data-name="Potential" title="Potential ability: the scouts' estimate">PA</th><th class="r" title="From their last five matches: 10 is what you\u2019d expect of them">Form</th><th class="r" data-name="Shield runs" title="This season in the Shield: runs and average">Runs</th><th class="r" data-name="Shield wickets" title="This season in the Shield: wickets and average">Wkts</th>${past ? '<th class="r" data-name="Last season\u2019s runs" title="Last season in the Shield: runs and average">Last runs</th><th class="r" data-name="Last season\u2019s wickets" title="Last season in the Shield: wickets and average">Last wkts</th>' : ''}<th></th></tr></thead><tbody>
      ${pool.map(({ p, t, st }) => {
        const inIt = picked.has(p.id);
        const [lo, hi] = paRange(p), last = p.dev?.last;
        return `<tr class="${inIt ? 'me' : ''}"><td><button class="pl" data-selpl="${p.id}">${esc(displayName(p))}</button><span class="role">${esc(p.role.label)}</span><span class="role">${KIND[p.role.kind]}, ${esc(handLabel(p))}</span>${rec(p)}${hurt(p)}</td>${posTd(p)}<td>${badge(t)}</td><td class="r">${p.age}</td><td class="r">${battingRating(p).toFixed(1)}</td><td class="r">${bowlingRating(p).toFixed(1)}</td><td class="r"><b>${p.ca}</b></td><td class="r">${lo === hi ? lo : `${lo}-${hi}`}</td>${formTd(p)}
          <td class="r">${st?.bat.inns ? `${st.bat.runs}<span class="role">${avg(st.bat.average)}</span>` : '-'}</td><td class="r">${st?.bowl.balls ? `${st.bowl.wickets}<span class="role">${avg(st.bowl.average)}</span>` : '-'}</td>${past ? `<td class="r">${last?.runs || last?.outs ? figure(last.runs, last.runs, last.outs) : '-'}</td><td class="r">${last?.balls ? figure(last.wickets, last.conceded, last.wickets) : '-'}</td>` : ''}
          <td class="r"><button data-${inIt ? 'out' : 'in'}="${p.id}" aria-label="${inIt ? 'Drop' : 'Call up'} ${esc(p.name)}" ${live || (!inIt && full) ? 'disabled' : ''}>${inIt ? 'Drop' : 'Call up'}</button></td></tr>`;
      }).join('') || '<tr><td colspan="14" class="muted">Nobody fits those filters.</td></tr>'}
      </tbody></table></div></div></div>`;
}

export interface SelectionHooks { season(): Season; save(s: Season): void; openPlayer(team: number, id: string): void }
export function wireSelection(el: HTMLElement, ui: SelectUi, draw: () => void, h: SelectionHooks): void {
  const ids = () => squadOf(h.season(), AUS_TEAM).players.map((p) => p.id);
  const on = (sel: string, f: (b: HTMLElement) => void) => el.querySelectorAll<HTMLElement>(sel).forEach((b) => b.addEventListener('click', () => f(b)));
  /** Redraw where the page was, with the same control in focus. */
  const again = (focus?: string) => { const y = window.scrollY; draw(); window.scrollTo(0, y); if (focus) el.querySelector<HTMLElement>(focus)?.focus({ preventScroll: true }); };
  const pick = (next: string[], focus?: string) => { h.save(setCallUps(h.season(), next)); again(focus); };
  on('[data-in]', (b) => pick([...ids(), b.dataset.in!], `td [data-out="${b.dataset.in}"]`));
  on('[data-out]', (b) => pick(ids().filter((x) => x !== b.dataset.out), `td [data-in="${b.dataset.out}"]`));
  on('[data-selpl]', (b) => h.openPlayer(stateOf(h.season(), b.dataset.selpl!), b.dataset.selpl!));
  on('#selAuto', () => pick(selectorsSquad(h.season()), '#selAuto'));
  on('#selClear', () => pick([], '#selAuto'));
  const change = (sel: string, f: (v: string) => void) => el.querySelector(sel)?.addEventListener('change', (e) => { f((e.target as HTMLSelectElement).value); again(sel); });
  change('#selState', (v) => { ui.state = v === 'all' ? 'all' : Number(v); });
  change('#selKind', (v) => { ui.kind = v as SelectUi['kind']; });
  change('#ausCap', (v) => h.save(setNationalCaptain(h.season(), v)));
  el.querySelector<HTMLInputElement>('#selSearch')?.addEventListener('input', (e) => {
    const input = e.target as HTMLInputElement;
    ui.search = input.value;
    const at = input.selectionStart;
    again('#selSearch');
    el.querySelector<HTMLInputElement>('#selSearch')?.setSelectionRange(at, at);
  });
}
