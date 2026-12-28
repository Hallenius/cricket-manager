// Season statistics: leaderboards, charts, player analytics and scouting.
// The charts themselves are here and in charts.ts, plain SVG on the app's own surfaces;
// every chart has its numbers in a table or labels beside it, and hover tips.
import {
  fuzzyCa, knowledge, sideOf, scoutBatter, oversText, BOWLER_STYLE_LABELS,
  type Season, type Player, type PlayerSeasonStats, type ZoneCell, type ScoutNote,
} from '../src/engine/index.ts';
import { POS_TH, posTd } from './sorttable.ts';
import { teamScore } from './scores.ts';
import {
  columns, esc, kindsPie, overviewOf, runSourceBars, scatter, scoreBands, sumKinds, wicketColumns, wicketMapSvg, SCORE_BANDS, type Dot,
} from './charts.ts';

const f1 = (n: number | null) => (n === null ? '-' : n.toFixed(2));
const f0 = (n: number | null) => (n === null ? '-' : n.toFixed(0));
const short = (t: number) => sideOf(t).short;

export type StatsView = 'overview' | 'batting' | 'bowling';
export interface StatsUi { view: StatsView; team: 'all' | number; player: string | null }

/* ------------------------------------------------------------ tooltip */
let tipEl: HTMLDivElement | null = null;
/** The shared tip box: show an element's data-tip near a point. */
function tipBox() {
  if (!tipEl) {
    tipEl = document.createElement('div');
    tipEl.className = 'tip';
    tipEl.setAttribute('role', 'tooltip');
    document.body.appendChild(tipEl);
  }
  const tip = tipEl;
  const show = (el: Element, x: number, y: number) => {
    const host = el.closest('dialog') ?? document.body;
    if (tip.parentElement !== host) host.appendChild(tip);
    tip.innerHTML = el.getAttribute('data-tip')!.split('|').map((l, i) => (i ? `<span>${esc(l)}</span>` : `<b>${esc(l)}</b>`)).join('');
    tip.style.display = 'block';
    const w = tip.offsetWidth; const h = tip.offsetHeight;
    tip.style.left = `${Math.min(window.innerWidth - w - 8, Math.max(8, x + 14))}px`;
    tip.style.top = `${y - h - 12 < 8 ? y + 16 : y - h - 12}px`;
  };
  return { tip, show };
}
/** Hover tips inside a root that keeps redrawing its contents: wire it once. On a touch screen, tap to show and tap away to hide. */
export function liveTips(root: HTMLElement) {
  const { tip, show } = tipBox();
  const hide = () => { tip.style.display = 'none'; };
  const at = (e: PointerEvent) => {
    const el = (e.target as Element).closest?.('[data-tip]');
    if (el && root.contains(el)) show(el, e.clientX, e.clientY); else hide();
  };
  root.addEventListener('pointermove', (e) => { if (e.pointerType !== 'touch') at(e); });
  root.addEventListener('pointerover', (e) => { if (e.pointerType !== 'touch') at(e); });
  root.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'touch') hide(); });
  root.addEventListener('pointerup', (e) => { if (e.pointerType === 'touch') at(e); });
  if (!awayWired) { awayWired = true; document.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') hide(); }); }
}
let awayWired = false;
/** Hover tips for any element with data-tip, inside the given root. */
export function wireTips(root: HTMLElement) {
  const { tip, show } = tipBox();
  root.querySelectorAll('[data-tip]').forEach((el) => {
    el.addEventListener('pointermove', (e) => { const p = e as PointerEvent; show(el, p.clientX, p.clientY); });
    el.addEventListener('pointerleave', () => { tip.style.display = 'none'; });
    el.addEventListener('focus', () => { const r = (el as Element).getBoundingClientRect(); show(el, r.left + r.width / 2, r.top); });
    el.addEventListener('blur', () => { tip.style.display = 'none'; });
  });
}

/* ------------------------------------------------------------ charts */

/** Horizontal bars, one hue, value labels at the bar ends, names on the left. */
function hBars(rows: { label: string; value: number; text: string; tip: string; key?: string; faint?: boolean }[], opts: { title: string; width?: number }): string {
  if (!rows.length) return `<p class="muted">Nothing yet.</p>`;
  const W = opts.width ?? 520; const labelW = 150; const valW = 64; const rowH = 26; const barH = 16;
  const max = Math.max(...rows.map((r) => r.value), 1);
  const plotW = W - labelW - valW;
  const H = rows.length * rowH + 4;
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(opts.title)}">
    ${rows.map((r, i) => {
      const y = i * rowH + 4;
      const w = Math.max(2, (plotW * r.value) / max);
      return `<g class="hit" tabindex="0" data-tip="${esc(r.tip)}"${r.key ? ` data-player="${esc(r.key)}"` : ''}>
        <rect x="0" y="${y - 3}" width="${W}" height="${rowH}" fill="transparent"/>
        <text x="${labelW - 8}" y="${y + barH - 3}" text-anchor="end" class="lab">${esc(r.label)}</text>
        <path d="M${labelW},${y} h${w - 4} a4,4 0 0 1 4,4 v${barH - 8} a4,4 0 0 1 -4,4 h${-(w - 4)} z" class="bar${r.faint ? ' no' : ''}"/>
        <text x="${labelW + w + 6}" y="${y + barH - 3}" class="val">${esc(r.text)}</text></g>`;
    }).join('')}
    <line x1="${labelW}" x2="${labelW}" y1="0" y2="${H}" class="axis"/>
  </svg>`;
}

/** Runs in each innings, in order: vertical bars from a zero baseline. */
function inningsChart(p: PlayerSeasonStats): string {
  const inns = p.bat.innings;
  if (!inns.length) return '';
  const W = 520; const H = 170; const padL = 34; const padB = 34; const padT = 16;
  const max = Math.max(50, ...inns.map((i) => i.runs));
  const top = Math.ceil(max / 50) * 50;
  const n = inns.length; const slot = (W - padL) / Math.max(n, 6); const bw = Math.min(26, slot - 6);
  const y = (v: number) => padT + (H - padT - padB) * (1 - v / top);
  const grid = [0, 50, 100, 150, 200, 250, 300].filter((g) => g <= top);
  const avg = p.bat.average;
  return `<svg class="chart inn" viewBox="0 0 ${W} ${H}" role="img" aria-label="Runs in each innings">
    ${grid.map((g) => `<line x1="${padL}" x2="${W}" y1="${y(g)}" y2="${y(g)}" class="${g ? 'grid' : 'axis'}"/><text x="${padL - 6}" y="${y(g) + 4}" text-anchor="end" class="tick">${g}</text>`).join('')}
    ${inns.map((i, k) => {
      const x = padL + k * slot + (slot - bw) / 2;
      const h = Math.max(2, y(0) - y(i.runs));
      const how = i.notOut ? 'not out' : i.dismissal ? `${i.dismissal.kind}${i.dismissal.bowler ? `, ${i.dismissal.bowler}` : ''}` : 'out';
      return `<g class="hit" tabindex="0" data-tip="${esc(`${i.runs}${i.notOut ? '*' : ''} (${i.balls} balls)|Round ${i.round} ${i.opponent}|${how}`)}">
        <rect x="${x - 3}" y="${padT}" width="${bw + 6}" height="${H - padT - padB}" fill="transparent"/>
        <path d="M${x},${y(0)} v${-(h - 4)} a4,4 0 0 1 4,-4 h${bw - 8} a4,4 0 0 1 4,4 v${h - 4} z" class="bar${i.notOut ? ' no' : ''}"/>
        ${i.runs >= 50 || n <= 8 ? `<text x="${x + bw / 2}" y="${y(i.runs) - 5}" text-anchor="middle" class="val">${i.runs}${i.notOut ? '*' : ''}</text>` : ''}
        <text x="${x + bw / 2}" y="${H - padB + 16}" text-anchor="middle" class="tick">R${i.round}</text></g>`;
    }).join('')}
    ${avg !== null && avg <= top ? `<line x1="${padL}" x2="${W}" y1="${y(avg)}" y2="${y(avg)}" class="ref"/>` : ''}
  </svg><p class="muted small">${avg !== null && avg <= top ? `The dashed line is their average, ${avg.toFixed(1)}. ` : ''}Lighter bars were not out. Hover a bar for the details.</p>`;
}

const LENGTHS = ['short', 'good', 'full'] as const;
const LINES = ['wide', 'off', 'stumps', 'leg'] as const;
const LINE_LABEL = { wide: 'Wide', off: 'Off', stumps: 'Stumps', leg: 'Pads' };

/**
 * A pitch map of where they faced the ball (bowler's-eye, off side on the
 * left for every batter): colour is runs per 100 balls, crosses are dismissals.
 */
function zoneMap(p: PlayerSeasonStats, kind: 'pace' | 'spin'): string {
  const cells = LENGTHS.flatMap((len) => LINES.map((line) => ({ len, line, c: (p.bat.zones[`${kind}:${len}:${line}`] ?? [0, 0, 0]) as ZoneCell })));
  const balls = cells.reduce((a, x) => a + x.c[0], 0);
  if (balls < 12) return `<div class="zone"><h4>Against ${kind}</h4><p class="muted small">Not enough balls faced yet.</p></div>`;
  const cw = 64; const ch = 44; const padL = 46; const padT = 20;
  const W = padL + 4 * cw; const H = padT + 3 * ch + 4;
  const sr = (c: ZoneCell) => (c[0] ? (100 * c[1]) / c[0] : 0);
  return `<div class="zone"><h4>Against ${kind} <span class="muted">(${balls} balls)</span></h4>
  <svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Scoring by line and length against ${kind}">
    ${LINES.map((l, i) => `<text x="${padL + i * cw + cw / 2}" y="13" text-anchor="middle" class="tick">${LINE_LABEL[l]}</text>`).join('')}
    ${LENGTHS.map((l, j) => `<text x="${padL - 6}" y="${padT + j * ch + ch / 2 + 4}" text-anchor="end" class="tick">${l[0].toUpperCase() + l.slice(1)}</text>`).join('')}
    ${cells.map(({ len, line, c }) => {
      const i = LINES.indexOf(line); const j = LENGTHS.indexOf(len);
      const x = padL + i * cw; const yy = padT + j * ch;
      const v = sr(c);
      // Sequential: one hue from the surface to the accent, by strike rate (0-100+).
      const pct = c[0] < 4 ? 0 : Math.round(12 + 78 * Math.min(1, v / 100));
      const avg = c[2] ? (c[1] / c[2]).toFixed(1) : '-';
      return `<g class="hit" tabindex="0" data-tip="${esc(`${LINE_LABEL[line]}, ${len} length|${c[0]} balls, ${c[1]} runs (SR ${v.toFixed(0)})|${c[2]} out${c[2] === 1 ? '' : 's'}, average ${avg}`)}">
        <rect x="${x + 1}" y="${yy + 1}" width="${cw - 2}" height="${ch - 2}" rx="4" style="fill:color-mix(in srgb,var(--accent) ${pct}%,var(--panel))" class="cell"/>
        <text x="${x + cw / 2}" y="${yy + ch / 2 + (c[2] ? 0 : 5)}" text-anchor="middle" class="${pct > 55 ? 'cv dark' : 'cv'}">${c[0] >= 4 ? v.toFixed(0) : c[0] ? '\u00b7' : ''}</text>
        ${c[2] ? `<text x="${x + cw / 2}" y="${yy + ch / 2 + 15}" text-anchor="middle" class="${pct > 55 ? 'cx dark' : 'cx'}">${'\u00d7'.repeat(Math.min(4, c[2]))}</text>` : ''}</g>`;
    }).join('')}
  </svg></div>`;
}

/* ------------------------------------------------------------ screens */

const playerOf = (season: Season, s: PlayerSeasonStats): Player | undefined => season.squads[s.team].players.find((p) => p.name === s.name);

export function statsHtml(season: Season, stats: Map<string, PlayerSeasonStats>, ui: StatsUi): string {
  const all = [...stats.values()].filter((s) => ui.team === 'all' || s.team === ui.team);
  const who = (x: PlayerSeasonStats) => season.squads[x.team]?.players.find((p) => p.name === x.name);
  const played = season.fixtures.filter((f) => f.result).length;
  const teamBtns = `<label>Team <select id="stTeam"><option value="all">All teams</option>${season.squads.map((sq, i) => !sq.players.length ? '' : `<option value="${i}" ${ui.team === i ? 'selected' : ''}>${esc(sq.name)}</option>`).join('')}</select></label>`;
  const head = `<div class="bar small statbar"><span class="seg">${(['overview', 'batting', 'bowling'] as const).map((v) => `<button aria-pressed="${ui.view === v}" data-stview="${v}">${v[0].toUpperCase() + v.slice(1)}</button>`).join('')}</span>${teamBtns}</div>`;
  if (!played) return `<div class="card"><h2>Season stats</h2>${head}<p class="muted">No matches finished yet. Stats appear after round 1.</p></div>`;

  const profile = ui.player ? stats.get(ui.player) : undefined;
  const profileHtml = profile ? playerProfileHtml(season, profile) : '';

  if (ui.view === 'overview') return `${profileHtml}<div class="card"><h2>Season stats: overview</h2>${head}${overviewHtml(season, all, ui.team)}</div>`;
  if (ui.view === 'batting') {
    const bats = all.filter((s) => s.bat.inns > 0);
    const byRuns = [...bats].sort((a, b) => b.bat.runs - a.bat.runs);
    const minInns = Math.max(2, Math.floor(played / 6));
    const byAvg = bats.filter((s) => s.bat.inns >= minInns && s.bat.average !== null).sort((a, b) => b.bat.average! - a.bat.average!);
    const tip = (s: PlayerSeasonStats) => `${s.name} (${short(s.team)})|${s.bat.runs} runs in ${s.bat.inns} innings|Average ${f1(s.bat.average)}, SR ${f0(s.bat.strikeRate)}|High score ${s.bat.high}${s.bat.highNotOut ? '*' : ''}`;
    return `${profileHtml}<div class="card"><h2>Season stats: batting</h2>${head}
      <div class="grid2 tight">
        <div><h3>Most runs</h3>${hBars(byRuns.slice(0, 10).map((s) => ({ label: `${s.name} (${short(s.team)})`, value: s.bat.runs, text: String(s.bat.runs), tip: tip(s), key: s.key })), { title: 'Most runs' })}</div>
        <div><h3>Best average <span class="muted">(${minInns}+ innings)</span></h3>${hBars(byAvg.slice(0, 10).map((s) => ({ label: `${s.name} (${short(s.team)})`, value: s.bat.average!, text: f1(s.bat.average), tip: tip(s), key: s.key })), { title: 'Best batting average' })}</div>
        <div><h3>How ${ui.team === 'all' ? 'batters' : 'their batters'} got out</h3>${kindsPie(sumKinds(bats.map((s) => s.bat.dismissals)), 'How batters got out')}</div>
        <div><h3>Scores made</h3>${bandColumns(bats.flatMap((s) => s.bat.innings.map((i) => i.runs)))}</div>
        <div><h3>Where the runs came from <span class="muted">(top ten)</span></h3>${runSourceBars(byRuns.slice(0, 10).map((s) => ({ label: `${s.name} (${short(s.team)})`, key: s.key, bat: s.bat })))}</div>
        <div><h3>Average and strike rate <span class="muted">(${minInns}+ innings)</span></h3>${scatter(byAvg.filter((s) => s.bat.strikeRate !== null).map((s, i): Dot => ({ label: s.name, x: s.bat.strikeRate!, y: s.bat.average!, tip: tip(s), key: s.key, mine: s.team === season.managed, rank: i })), { title: 'Batting average against strike rate', x: 'Strike rate', y: 'Average', best: 'Higher is more runs per wicket; further right is faster.', anyMine: ui.team === 'all' && byAvg.some((s) => s.team === season.managed) })}</div>
      </div>
      <h3>All batters <span class="muted">(tap a name for their analysis)</span></h3>
      <div class="scroll"><table class="sheet" data-sorts="batting" data-sort0="Runs"><thead><tr><th>Player</th>${POS_TH}<th class="r">M</th><th class="r">Inns</th><th class="r">NO</th><th class="r">Runs</th><th class="r">HS</th><th class="r">Avg</th><th class="r">SR</th><th class="r">100</th><th class="r">50</th><th class="r">4s</th><th class="r">6s</th></tr></thead><tbody>
      ${byRuns.map((s) => `<tr class="${s.team === season.managed ? 'me' : ''}"><td><button class="pl" data-player="${esc(s.key)}">${esc(s.name)}</button> <span class="muted">${short(s.team)}</span></td>${posTd(who(s))}<td class="r">${s.matches}</td><td class="r">${s.bat.inns}</td><td class="r">${s.bat.notOuts}</td><td class="r"><b>${s.bat.runs}</b></td><td class="r">${s.bat.high}${s.bat.highNotOut ? '*' : ''}</td><td class="r">${f1(s.bat.average)}</td><td class="r">${f0(s.bat.strikeRate)}</td><td class="r">${s.bat.hundreds}</td><td class="r">${s.bat.fifties}</td><td class="r">${s.bat.fours}</td><td class="r">${s.bat.sixes}</td></tr>`).join('')}
      </tbody></table></div></div>`;
  }
  const bowls = all.filter((s) => s.bowl.balls > 0);
  const byW = [...bowls].sort((a, b) => b.bowl.wickets - a.bowl.wickets || (a.bowl.average ?? 999) - (b.bowl.average ?? 999));
  const minW = Math.max(5, Math.floor(played / 2));
  const byAvg = bowls.filter((s) => s.bowl.wickets >= minW).sort((a, b) => a.bowl.average! - b.bowl.average!);
  const tip = (s: PlayerSeasonStats) => `${s.name} (${short(s.team)})|${s.bowl.wickets} wickets at ${f1(s.bowl.average)}|Economy ${f1(s.bowl.economy)}, SR ${f1(s.bowl.strikeRate)}|Best ${s.bowl.best ? `${s.bowl.best.wickets}/${s.bowl.best.runs}` : '-'}`;
  return `${profileHtml}<div class="card"><h2>Season stats: bowling</h2>${head}
    <div class="grid2 tight">
      <div><h3>Most wickets</h3>${hBars(byW.slice(0, 10).map((s) => ({ label: `${s.name} (${short(s.team)})`, value: s.bowl.wickets, text: String(s.bowl.wickets), tip: tip(s), key: s.key })), { title: 'Most wickets' })}</div>
      <div><h3>Best average <span class="muted">(${minW}+ wickets; shorter is better)</span></h3>${hBars(byAvg.slice(0, 10).map((s) => ({ label: `${s.name} (${short(s.team)})`, value: s.bowl.average!, text: f1(s.bowl.average), tip: tip(s), key: s.key })), { title: 'Best bowling average' })}</div>
      <div><h3>How ${ui.team === 'all' ? 'bowlers' : 'their bowlers'} took wickets</h3>${kindsPie(sumKinds(bowls.map((s) => s.bowl.kinds)), 'How bowlers took their wickets')}</div>
      <div><h3>Most overs bowled</h3>${hBars([...bowls].sort((a, b) => b.bowl.balls - a.bowl.balls).slice(0, 10).map((s) => ({ label: `${s.name} (${short(s.team)})`, value: s.bowl.balls, text: oversText(s.bowl.balls), tip: tip(s), key: s.key })), { title: 'Most overs bowled' })}</div>
      <div><h3>Economy and strike rate <span class="muted">(${minW}+ wickets)</span></h3>${scatter(byAvg.map((s, i): Dot => ({ label: s.name, x: s.bowl.economy!, y: s.bowl.strikeRate!, tip: tip(s), key: s.key, mine: s.team === season.managed, rank: i })), { title: 'Bowling economy against strike rate', x: 'Runs per over', y: 'Balls per wicket', best: 'Bottom left is best: cheap and quick to strike.', anyMine: ui.team === 'all' && byAvg.some((s) => s.team === season.managed) })}</div>
      <div><h3>Wickets in an innings</h3>${haulColumns(bowls.flatMap((s) => s.bowl.innings.map((i) => i.wickets)))}</div>
    </div>
    <h3>All bowlers <span class="muted">(tap a name for their analysis)</span></h3>
    <div class="scroll"><table class="sheet" data-sorts="bowling" data-sort0="Wkts"><thead><tr><th>Player</th>${POS_TH}<th class="r">M</th><th class="r">Overs</th><th class="r">Mdns</th><th class="r">Runs</th><th class="r">Wkts</th><th class="r">Best</th><th class="r" data-dir="asc">Avg</th><th class="r" data-dir="asc">Econ</th><th class="r" data-dir="asc">SR</th><th class="r">5w</th></tr></thead><tbody>
    ${byW.map((s) => `<tr class="${s.team === season.managed ? 'me' : ''}"><td><button class="pl" data-player="${esc(s.key)}">${esc(s.name)}</button> <span class="muted">${short(s.team)}</span></td>${posTd(who(s))}<td class="r">${s.matches}</td><td class="r">${oversText(s.bowl.balls)}</td><td class="r">${s.bowl.maidens}</td><td class="r">${s.bowl.runs}</td><td class="r"><b>${s.bowl.wickets}</b></td><td class="r" data-v="${s.bowl.best ? s.bowl.best.wickets * 1000 - s.bowl.best.runs : ''}">${s.bowl.best ? `${s.bowl.best.wickets}/${s.bowl.best.runs}` : '-'}</td><td class="r">${f1(s.bowl.average)}</td><td class="r">${f1(s.bowl.economy)}</td><td class="r">${f1(s.bowl.strikeRate)}</td><td class="r">${s.bowl.fiveFors}</td></tr>`).join('')}
    </tbody></table></div></div>`;
}

const bandColumns = (runs: number[]) => {
  const n = scoreBands(runs);
  return columns(n.map((v, i) => ({ label: SCORE_BANDS[i], value: v, text: String(v), tip: `${SCORE_BANDS[i]} runs|${v} of ${runs.length} innings` })), { title: 'Innings by score', whole: true });
};

const haulColumns = (hauls: number[]) => columns([0, 1, 2, 3, 4, 5].map((n) => {
  const v = hauls.filter((h) => (n === 5 ? h >= 5 : h === n)).length;
  const label = n === 5 ? '5+' : String(n);
  return { label, value: v, text: String(v), tip: `${label} wicket${n === 1 ? '' : 's'}|${v} of ${hauls.length} times someone bowled in an innings` };
}), { title: 'Bowling innings by wickets taken', whole: true });

const per = (runs: number, wickets: number) => (wickets ? runs / wickets : 0);
const ORDINALS = ['1st', '2nd', '3rd', '4th'];

/** The season at a glance: everyone, or one side's batting and bowling. */
function overviewHtml(season: Season, players: PlayerSeasonStats[], team: 'all' | number): string {
  const o = overviewOf(season, team);
  if (!o.matches) return '<p class="muted">This side has not finished a match yet.</p>';
  const add = (m: typeof o.batting) => [...m].filter(([t]) => team === 'all' || t === team).reduce((a, [, x]) => ({ runs: a.runs + x.runs, wickets: a.wickets + x.wickets, balls: a.balls + x.balls }), { runs: 0, wickets: 0, balls: 0 });
  const bat = add(o.batting); const bowl = add(o.bowling);
  const sum = (f: (s: PlayerSeasonStats) => number) => players.reduce((a, s) => a + f(s), 0);
  const all = team === 'all';
  const rate = (x: typeof bat) => (x.balls ? ((6 * x.runs) / x.balls).toFixed(2) : '-');
  const avg = (x: typeof bat) => (x.wickets ? per(x.runs, x.wickets).toFixed(1) : '-');
  const tiles = all
    ? [tile('Matches', String(o.matches)), tile('Runs', bat.runs.toLocaleString('en-AU')), tile('Wickets', String(bat.wickets)), tile('Runs per wicket', avg(bat)), tile('Runs per over', rate(bat)), tile('Hundreds', String(sum((s) => s.bat.hundreds))), tile('Five-wicket hauls', String(sum((s) => s.bowl.fiveFors)))]
    : [tile('Matches', String(o.matches)), tile('Runs per wicket', avg(bat)), tile('Runs per over', rate(bat)), tile('Hundreds', String(sum((s) => s.bat.hundreds))), tile('Conceded per wicket', avg(bowl)), tile('Conceded per over', rate(bowl)), tile('Five-wicket hauls', String(sum((s) => s.bowl.fiveFors)))];

  const outs = sumKinds(players.map((s) => s.bat.dismissals));
  // For one side the bowlers' own wickets: run-outs aren't credited to them.
  const taken = sumKinds(players.map((s) => s.bowl.kinds));
  const vs = (k: 'pace' | 'spin') => ({ balls: sum((s) => s.bat.vs[k][0]), runs: sum((s) => s.bat.vs[k][1]), outs: sum((s) => s.bat.vs[k][2]) });
  const paceSpin = (['pace', 'spin'] as const).map((k) => ({ k, name: k === 'pace' ? 'Pace' : 'Spin', ...vs(k) })).filter((v) => v.balls);
  const teams = (m: typeof o.batting, low: boolean, what: string) => {
    const mine = m.has(season.managed);
    return hBars([...m].filter(([, x]) => x.wickets).sort((a, b) => (low ? 1 : -1) * (per(a[1].runs, a[1].wickets) - per(b[1].runs, b[1].wickets)))
      .map(([t, x]) => ({ label: sideOf(t).name, value: per(x.runs, x.wickets), text: avg(x), tip: `${sideOf(t).name}|${x.runs} runs, ${x.wickets} wickets|${rate(x)} an over`, faint: mine && t !== season.managed })), { title: what });
  };
  const box = (title: string, html: string, note = '') => `<div><h3>${title}</h3>${html}${note ? `<p class="muted small">${note}</p>` : ''}</div>`;
  const sources = (t: number) => players.filter((s) => s.team === t).reduce((a, s) => ({ runs: a.runs + s.bat.runs, fours: a.fours + s.bat.fours, sixes: a.sixes + s.bat.sixes }), { runs: 0, fours: 0, sixes: 0 });
  const played = o.positions.filter((p) => p.runs || p.outs).length;
  return `<div class="tiles">${tiles.join('')}</div><div class="grid2 tight">
    ${box(all ? 'How batters got out' : 'How their batters got out', kindsPie(outs, 'How batters got out'))}
    ${all ? '' : box('How their bowlers took wickets', kindsPie(taken, 'How bowlers took their wickets'))}
    ${all ? '' : box('Every innings', columns(o.innings.map((i) => ({ label: `R${i.round}`, value: i.inn.runs, text: String(i.inn.runs), tip: `${i.inn.wickets >= 10 ? `${i.inn.runs} all out` : `${teamScore(i.inn.runs, i.inn.wickets)}${i.inn.declared ? ' dec' : ''}`}|Round ${i.round} ${i.opponent}|${i.inn.overs} overs, ${ORDINALS[i.no - 1] ?? ''} innings of the match` })), { title: 'Runs in each team innings' }))}
    ${box(all ? 'Runs per wicket against pace and spin' : 'Their batting against pace and spin', hBars(paceSpin.map((v) => ({ label: v.name, value: per(v.runs, v.outs), text: v.outs ? per(v.runs, v.outs).toFixed(1) : '-', tip: `${v.name}|${v.runs} runs off ${v.balls} balls, ${v.outs} out|Strike rate ${((100 * v.runs) / v.balls).toFixed(0)}` })), { title: 'Runs per wicket against pace and spin' }))}
    ${all ? box('Batting: runs per wicket', teams(o.batting, false, 'Runs per wicket by team'), 'Longer is better.') : ''}
    ${all ? box('Bowling: runs conceded per wicket', teams(o.bowling, true, 'Runs conceded per wicket by team'), 'Shorter is better.') : ''}
    ${box(all ? 'Where the runs came from' : 'Where their runs came from', runSourceBars((all ? [...o.batting.keys()] : [team]).map((t) => ({ label: sideOf(t).name, bat: sources(t) })).sort((a, b) => b.bat.runs - a.bat.runs)), 'Runs off the bat.')}
    ${box('Average by batting position', columns(o.positions.slice(0, played).map((p, i) => ({ label: String(i + 1), value: per(p.runs, p.outs), text: p.outs ? per(p.runs, p.outs).toFixed(0) : '-', tip: `Number ${i + 1}|${p.runs} runs, out ${p.outs} times|Average ${p.outs ? per(p.runs, p.outs).toFixed(1) : '-'}` })), { title: 'Average by batting position' }))}
    ${box('Runs per wicket by innings of the match', columns(o.byInnings.map((p, i) => ({ label: ORDINALS[i], value: per(p.runs, p.outs), text: p.outs ? per(p.runs, p.outs).toFixed(1) : '-', tip: `${ORDINALS[i]} innings|${p.runs} runs, ${p.outs} wickets` })), { title: 'Runs per wicket by innings of the match' }))}
    ${box(all ? 'Where the wicket balls were' : 'Where their bowlers got wickets', wicketMapSvg(o.wicketMap), 'Share of wickets by line and length, off side on the left. Run-outs are left out.')}
  </div>`;
}

const tile = (label: string, value: string) => `<div class="stile"><span>${esc(label)}</span><b>${esc(value)}</b></div>`;

export function scoutNotesHtml(notes: ScoutNote[]): string {
  return `<ul class="scout">${notes.map((n) => `<li class="${n.tone}"><span class="tag">${n.tone === 'weak' ? 'Target' : n.tone === 'strong' ? 'Avoid' : 'Note'}</span>${esc(n.text)}</li>`).join('')}</ul>`;
}

export function playerProfileHtml(season: Season, s: PlayerSeasonStats, inDialog = false): string {
  const p = playerOf(season, s);
  const b = s.bat; const w = s.bowl;
  const vsRow = (k: 'pace' | 'spin') => {
    const v = b.vs[k];
    return `<tr><td>${k[0].toUpperCase() + k.slice(1)}</td><td class="r">${v[0]}</td><td class="r">${v[1]}</td><td class="r">${v[2]}</td><td class="r">${v[2] ? (v[1] / v[2]).toFixed(1) : '-'}</td><td class="r">${v[0] ? ((100 * v[1]) / v[0]).toFixed(0) : '-'}</td><td class="r">${v[0] ? ((100 * v[3]) / v[0]).toFixed(0) + '%' : '-'}</td></tr>`;
  };
  const batting = b.inns ? `
    <h3>Batting</h3>
    <div class="tiles">${tile('Innings', String(b.inns))}${tile('Runs', String(b.runs))}${tile('Average', f1(b.average))}${tile('Strike rate', f0(b.strikeRate))}${tile('High score', `${b.high}${b.highNotOut ? '*' : ''}`)}${tile('100s / 50s', `${b.hundreds} / ${b.fifties}`)}</div>
    ${inningsChart(s)}
    <div class="grid2 tight">
      <div><h4>How they get out</h4>${Object.keys(b.dismissals).length ? kindsPie(b.dismissals, 'Modes of dismissal', 'times out') : '<p class="muted small">Not out yet.</p>'}</div>
      <div><h4>Pace against spin</h4><table class="sheet"><thead><tr><th></th><th class="r">Balls</th><th class="r">Runs</th><th class="r">Outs</th><th class="r">Avg</th><th class="r">SR</th><th class="r">Beaten</th></tr></thead><tbody>${vsRow('pace')}${vsRow('spin')}</tbody></table>
      <p class="muted small">"Beaten" counts plays and misses and edges.</p>
      <h4>Where the runs came from</h4>${runSourceBars([{ label: s.name, bat: b }])}</div>
    </div>
    <h4>Where they score <span class="muted">(numbers are runs per 100 balls, \u00d7 marks a dismissal; off side on the left)</span></h4>
    <div class="zones">${zoneMap(s, 'pace')}${zoneMap(s, 'spin')}</div>` : '';
  const bowling = w.balls ? `
    <h3>Bowling</h3>
    <div class="tiles">${tile('Overs', oversText(w.balls))}${tile('Wickets', String(w.wickets))}${tile('Average', f1(w.average))}${tile('Economy', f1(w.economy))}${tile('Strike rate', f1(w.strikeRate))}${tile('Best', w.best ? `${w.best.wickets}/${w.best.runs}` : '-')}</div>
    <div class="grid2 tight"><div><h4>How their wickets fell</h4>${Object.keys(w.kinds).length ? kindsPie(w.kinds, 'Wickets by mode') : '<p class="muted small">No wickets yet.</p>'}</div>
    <div><h4>Wickets, innings by innings</h4>${wicketColumns(s)}<table class="sheet"><thead><tr><th>Round</th><th class="r">Overs</th><th class="r">Figures</th></tr></thead><tbody>${w.innings.map((i) => `<tr><td>R${i.round} ${esc(i.opponent)}</td><td class="r">${oversText(i.balls)}</td><td class="r">${i.wickets}/${i.runs}</td></tr>`).join('')}</tbody></table></div></div>` : '';
  const scouting = p && (b.inns || p.role.kind !== 'bowler') ? `<h3>Scouting report</h3>${scoutNotesHtml(scoutBatter(p, s))}` : '';
  const sub = `${esc(season.squads[s.team].name)}${p ? ` &middot; ${esc(p.role.label)} &middot; ${esc(handLabel(p))} &middot; age ${p.age}, CA ${s.team < 6 ? fuzzyCa(p, knowledge(season, s.team, p)).filter((x, i, a) => !i || x !== a[0]).join('\u2013') : p.ca}` : ''}`;
  const head = inDialog ? `<p class="kicker">${sub}</p>` : `<div class="bar between"><div><p class="kicker">${sub}</p><h2>${esc(s.name)}</h2></div><button id="closeProfile">Close</button></div>`;
  return `<div class="${inDialog ? 'profile-in' : 'card profile'}" id="${inDialog ? 'profileIn' : 'profile'}">${head}
    <p class="muted">${s.matches} match${s.matches === 1 ? '' : 'es'} this season.</p>
    ${batting}${bowling}${scouting || ''}${!b.inns && !w.balls ? '<p class="muted">No games yet this season.</p>' : ''}</div>`;
}

/** Wire the stats tab. `redraw` re-renders with the updated ui state. */
export function wireStats(root: HTMLElement, ui: StatsUi, redraw: () => void) {
  root.querySelectorAll('[data-stview]').forEach((b) => b.addEventListener('click', () => { ui.view = b.getAttribute('data-stview') as StatsView; redraw(); }));
  root.querySelector('#stTeam')?.addEventListener('change', (e) => { const v = (e.target as HTMLSelectElement).value; ui.team = v === 'all' ? 'all' : Number(v); redraw(); });
  const open = (k: string) => { ui.player = k; redraw(); document.getElementById('profile')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  root.querySelectorAll('[data-player]').forEach((el) => {
    el.addEventListener('click', () => open(el.getAttribute('data-player')!));
    el.addEventListener('keydown', (e) => { if ((e as KeyboardEvent).key === 'Enter') open(el.getAttribute('data-player')!); });
  });
  root.querySelector('#closeProfile')?.addEventListener('click', () => { ui.player = null; redraw(); });
  wireTips(root);
}

/* ------------------------------------------------------------ player pop-up */

/** "RHB · RA fast medium": how a player bats and bowls, short. */
export function handLabel(p: Pick<Player, 'batHand' | 'bowlArm' | 'bowlStyle'>): string {
  const style = p.bowlStyle === 'offSpin' && p.bowlArm === 'left' ? 'orthodox spin' : p.bowlStyle === 'legSpin' && p.bowlArm === 'left' ? 'wrist spin' : BOWLER_STYLE_LABELS[p.bowlStyle].toLowerCase();
  return `${p.batHand === 'right' ? 'RHB' : 'LHB'} \u00b7 ${p.bowlArm === 'right' ? 'RA' : 'LA'} ${style}`;
}

let dlg: HTMLDialogElement | null = null;
/** Show a player's profile in a pop-up over whatever screen is open. */
export function openPlayerDialog(title: string, html: string) {
  if (!dlg) {
    dlg = document.createElement('dialog');
    dlg.className = 'pinfo';
    dlg.setAttribute('aria-labelledby', 'pinfoTitle');
    document.body.appendChild(dlg);
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg!.close(); });
  }
  dlg.innerHTML = `<div class="rphead"><h2 id="pinfoTitle">${esc(title)}</h2><button id="pinfoClose">Close</button></div><div class="pbody">${html}</div>`;
  dlg.querySelector('#pinfoClose')!.addEventListener('click', () => dlg!.close());
  wireTips(dlg);
  if (!dlg.open) dlg.showModal();
  (dlg.querySelector('.pbody') as HTMLElement).scrollTop = 0;
}
