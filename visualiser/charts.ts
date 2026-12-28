// The stats tab's charts: the sums behind them (plain data, tested) and the SVG.
// One hue (the accent) for amounts; the --c1..--c7 colours only tell kinds apart,
// always with a key giving the name and number. Hover tips come from wireTips.
import {
  sideOf, type BallLength, type BallLine, type DismissalKind, type InningsSummary, type PlayerSeasonStats, type Season,
} from '../src/engine/index.ts';

export const esc = (s: string) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
export const cap = (s: string) => (s === 'lbw' ? 'LBW' : s[0].toUpperCase() + s.slice(1));
const pct = (n: number, total: number) => (total ? `${Math.round((100 * n) / total)}%` : '-');

export type Kinds = Partial<Record<DismissalKind, number>>;
export type TeamPick = 'all' | number;

/* ------------------------------------------------------------ sums */

/** Every way out, in the order (and so the colour) the charts always use. */
export const KIND_ORDER: DismissalKind[] = ['caught', 'caught behind', 'bowled', 'lbw', 'run out', 'stumped', 'played on'];

export const sumKinds = (list: Kinds[]): Kinds => {
  const out: Kinds = {};
  for (const k of list) for (const [kind, n] of Object.entries(k) as [DismissalKind, number][]) out[kind] = (out[kind] ?? 0) + n;
  return out;
};

export const SCORE_BANDS = ['0', '1-9', '10-24', '25-49', '50-99', '100+'] as const;
/** How many innings ended in each band of scores. */
export function scoreBands(runs: number[]): number[] {
  const out = SCORE_BANDS.map(() => 0);
  for (const r of runs) out[r === 0 ? 0 : r < 10 ? 1 : r < 25 ? 2 : r < 50 ? 3 : r < 100 ? 4 : 5]++;
  return out;
}

/** Runs from fours, sixes and everything else. */
export const runSources = (b: { runs: number; fours: number; sixes: number }): [number, number, number] =>
  [Math.max(0, b.runs - 4 * b.fours - 6 * b.sixes), 4 * b.fours, 6 * b.sixes];

export interface TeamInnings { round: number; opponent: string; inn: InningsSummary; no: number }
export interface WicketCell { n: number; pace: number; spin: number }
export interface Tally { runs: number; outs: number }
export interface Overview {
  matches: number;
  /** Runs, wickets and balls by the side batting and against the side bowling, by team number. */
  batting: Map<number, { runs: number; wickets: number; balls: number }>;
  bowling: Map<number, { runs: number; wickets: number; balls: number }>;
  /** The picked side's own innings, in order (empty for all teams). */
  innings: TeamInnings[];
  /** Runs off the bat and dismissals, by batting position (0 = opener). */
  positions: Tally[];
  /** Runs and wickets in the first to fourth innings of the match. */
  byInnings: Tally[];
  /** Where the ball that took the wicket was, key "length:line" (run-outs left out). */
  wicketMap: Partial<Record<`${BallLength}:${BallLine}`, WicketCell>>;
}

/** The season's finished matches added up. With a team: its own batting, and its bowlers' wickets on the map. */
export function overviewOf(season: Season, team: TeamPick): Overview {
  const o: Overview = {
    matches: 0, batting: new Map(), bowling: new Map(), innings: [], wicketMap: {},
    positions: Array.from({ length: 11 }, () => ({ runs: 0, outs: 0 })), byInnings: Array.from({ length: 4 }, () => ({ runs: 0, outs: 0 })),
  };
  const add = (m: Overview['batting'], t: number, inn: InningsSummary) => {
    const x = m.get(t) ?? { runs: 0, wickets: 0, balls: 0 };
    x.runs += inn.runs; x.wickets += inn.wickets; x.balls += inn.balls;
    m.set(t, x);
  };
  for (const f of season.fixtures) {
    if (!f.result || (team !== 'all' && f.home !== team && f.away !== team)) continue;
    o.matches++;
    const sides = [f.home, f.away];
    f.result.innings.forEach((inn, i) => {
      const bat = sides[inn.battingTeam]; const bowl = sides[1 - inn.battingTeam];
      add(o.batting, bat, inn); add(o.bowling, bowl, inn);
      if (team === 'all' || team === bat) {
        if (team === bat) o.innings.push({ round: f.round, opponent: `v ${sideOf(bowl).short}`, inn, no: i + 1 });
        if (o.byInnings[i]) { o.byInnings[i].runs += inn.runs; o.byInnings[i].outs += inn.wickets; }
        inn.order.slice(0, 11).forEach((name, k) => {
          const c = inn.card[name];
          if (!c) return;
          o.positions[k].runs += c.runs;
          if (c.out) o.positions[k].outs++;
        });
      }
      if (team === 'all' || team === bowl) for (const c of Object.values(inn.card)) {
        const d = c.dismissal;
        if (!d || d.kind === 'run out') continue;
        const cell = (o.wicketMap[`${d.length}:${d.line}`] ??= { n: 0, pace: 0, spin: 0 });
        cell.n++; cell[d.bowling]++;
      }
    });
  }
  return o;
}

/* ------------------------------------------------------------ drawing */

export interface Slice { label: string; value: number; color: number; tip?: string }

const key = (s: Slice, total: number) => `<li><i style="background:var(--c${s.color})"></i><span>${esc(s.label)}</span><b>${s.value}</b><em>${pct(s.value, total)}</em></li>`;

/** A pie with the total in the middle, and a key with every number. */
export function pie(slices: Slice[], opts: { title: string; unit: string }): string {
  const rows = slices.filter((s) => s.value > 0);
  const total = rows.reduce((a, s) => a + s.value, 0);
  if (!total) return '<p class="muted small">Nothing yet.</p>';
  const R = 88; const r = 50; const C = 90;
  const at = (rad: number, a: number) => `${(C + rad * Math.sin(a)).toFixed(2)},${(C - rad * Math.cos(a)).toFixed(2)}`;
  let from = 0;
  const paths = rows.map((s) => {
    const to = from + (2 * Math.PI * s.value) / total;
    const big = to - from > Math.PI ? 1 : 0;
    const d = rows.length === 1
      ? `M${at(R, 0)} A${R},${R} 0 1 1 ${at(R, Math.PI)} A${R},${R} 0 1 1 ${at(R, 0)} M${at(r, 0)} A${r},${r} 0 1 0 ${at(r, Math.PI)} A${r},${r} 0 1 0 ${at(r, 0)} Z`
      : `M${at(R, from)} A${R},${R} 0 ${big} 1 ${at(R, to)} L${at(r, to)} A${r},${r} 0 ${big} 0 ${at(r, from)} Z`;
    from = to;
    return `<path d="${d}" class="hit slice" tabindex="0" style="fill:var(--c${s.color})" data-tip="${esc(`${s.label}|${s.value} of ${total} (${pct(s.value, total)})${s.tip ? `|${s.tip}` : ''}`)}"/>`;
  });
  return `<div class="pie"><svg class="chart" viewBox="0 0 180 180" role="img" aria-label="${esc(`${opts.title}: ${rows.map((s) => `${s.label} ${s.value}`).join(', ')}`)}">${paths.join('')}
    <text x="${C}" y="${C + 4}" text-anchor="middle" class="ptot">${total}</text><text x="${C}" y="${C + 21}" text-anchor="middle" class="tick">${esc(opts.unit)}</text></svg>
    <ul class="key">${rows.map((s) => key(s, total)).join('')}</ul></div>`;
}

export const kindsPie = (kinds: Kinds, title: string, unit = 'wickets') =>
  pie(KIND_ORDER.map((k, i) => ({ label: cap(k), value: kinds[k] ?? 0, color: i + 1 })), { title, unit });

export interface Col { label: string; value: number; text?: string; tip: string; faint?: boolean }

const niceStep = (span: number, n: number) => {
  const raw = span / n; const p = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 5, 10].map((m) => m * p).find((s) => s >= raw)!;
};

/** Upright bars from zero, with an optional dashed line across (an average). */
export function columns(cols: Col[], opts: { title: string; whole?: boolean; line?: { value: number; label: string } }): string {
  if (!cols.some((c) => c.value > 0)) return '<p class="muted small">Nothing yet.</p>';
  const W = 520; const H = 190; const padL = 34; const padR = opts.line ? 58 : 0; const padB = 24; const padT = 18;
  const max = Math.max(...cols.map((c) => c.value), opts.line?.value ?? 0);
  const step = Math.max(opts.whole ? 1 : 0, niceStep(max, 4));
  const top = Math.ceil(max / step) * step;
  const slot = (W - padL - padR) / Math.max(cols.length, 4); const bw = Math.min(34, slot * 0.72);
  const y = (v: number) => padT + (H - padT - padB) * (1 - v / top);
  const every = Math.ceil(cols.length / 13); // Names under the bars, thinned out when there are many.
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => +(i * step).toFixed(6));
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(opts.title)}">
    ${ticks.map((g) => `<line x1="${padL}" x2="${W - padR}" y1="${y(g)}" y2="${y(g)}" class="${g ? 'grid' : 'axis'}"/><text x="${padL - 6}" y="${y(g) + 4}" text-anchor="end" class="tick">${g}</text>`).join('')}
    ${cols.map((c, i) => {
      const x = padL + i * slot + (slot - bw) / 2; const h = y(0) - y(c.value); const q = Math.min(4, h, bw / 2);
      return `<g class="hit" tabindex="0" data-tip="${esc(c.tip)}"><rect x="${padL + i * slot}" y="${padT}" width="${slot}" height="${H - padT}" fill="transparent"/>
        ${h > 0 ? `<path d="M${x},${y(0)} v${-(h - q)} a${q},${q} 0 0 1 ${q},${-q} h${bw - 2 * q} a${q},${q} 0 0 1 ${q},${q} v${h - q} z" class="bar${c.faint ? ' no' : ''}"/>` : ''}
        ${cols.length <= 13 && c.text !== undefined ? `<text x="${x + bw / 2}" y="${y(c.value) - 5}" text-anchor="middle" class="val">${esc(c.text)}</text>` : ''}
        ${i % every === 0 ? `<text x="${x + bw / 2}" y="${H - 7}" text-anchor="middle" class="tick">${esc(c.label)}</text>` : ''}</g>`;
    }).join('')}
    ${opts.line ? `<line x1="${padL}" x2="${W - padR}" y1="${y(opts.line.value)}" y2="${y(opts.line.value)}" class="ref"/><text x="${W - padR + 5}" y="${y(opts.line.value) + 4}" class="tick">${esc(opts.line.label)}</text>` : ''}
  </svg>`;
}

const SOURCES = ['Run between the wickets', 'Fours', 'Sixes'];
/** Rows split into where the runs came from, one scale for all of them. */
export function runSourceBars(rows: { label: string; key?: string; bat: { runs: number; fours: number; sixes: number } }[]): string {
  const list = rows.filter((r) => r.bat.runs > 0);
  if (!list.length) return '<p class="muted small">Nothing yet.</p>';
  const W = 520; const one = list.length === 1; const labelW = one ? 0 : 150; const valW = 44; const rowH = 26; const barH = 16; const gap = 2;
  const max = Math.max(...list.map((r) => r.bat.runs)); const H = list.length * rowH + 4;
  return `<ul class="key row">${SOURCES.map((s, i) => `<li><i style="background:var(--c${i + 1})"></i><span>${s}</span></li>`).join('')}</ul>
  <svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Where the runs came from">${list.map((r, i) => {
    const y = i * rowH + 4; const parts = runSources(r.bat); const plot = W - labelW - valW;
    let x = labelW;
    const tip = `${r.label}: ${r.bat.runs} runs|${SOURCES.map((s, k) => `${s}: ${parts[k]} (${pct(parts[k], r.bat.runs)})`).join('|')}`;
    const segs = parts.map((v, k) => {
      const w = (plot * v) / max; const x0 = x; x += w;
      return v ? `<rect x="${x0}" y="${y}" width="${Math.max(1, w - gap)}" height="${barH}" rx="2" style="fill:var(--c${k + 1})"/>` : '';
    }).join('');
    return `<g class="hit" tabindex="0" data-tip="${esc(tip)}"${r.key ? ` data-player="${esc(r.key)}"` : ''}><rect x="0" y="${y - 3}" width="${W}" height="${rowH}" fill="transparent"/>
      ${one ? '' : `<text x="${labelW - 8}" y="${y + barH - 3}" text-anchor="end" class="lab">${esc(r.label)}</text>`}${segs}<text x="${x + 5}" y="${y + barH - 3}" class="val">${r.bat.runs}</text></g>`;
  }).join('')}</svg>`;
}

export interface Dot { label: string; x: number; y: number; tip: string; key: string; mine: boolean; /** Best first: the top few are named. */ rank: number }

/** One dot a player on two measures. Your players are filled; names go where they fit. */
export function scatter(dots: Dot[], opts: { title: string; x: string; y: string; best: string; anyMine: boolean }): string {
  if (dots.length < 3) return '<p class="muted small">Not enough players yet.</p>';
  const W = 520; const H = 300; const padL = 40; const padR = 14; const padT = 14; const padB = 42;
  const axis = (v: number[]) => {
    const lo = Math.min(...v); const hi = Math.max(...v); const step = niceStep(hi - lo || Math.max(1, hi), 5);
    const a = Math.max(0, Math.floor(lo / step - 0.2) * step); const b = Math.ceil(hi / step + 0.2) * step;
    return { a, b, ticks: Array.from({ length: Math.round((b - a) / step) + 1 }, (_, i) => +(a + i * step).toFixed(6)) };
  };
  const ax = axis(dots.map((d) => d.x)); const ay = axis(dots.map((d) => d.y));
  const px = (v: number) => padL + ((W - padL - padR) * (v - ax.a)) / (ax.b - ax.a);
  const py = (v: number) => padT + (H - padT - padB) * (1 - (v - ay.a) / (ay.b - ay.a));
  // Name the best few, skipping any that would sit on a dot or another name.
  const taken = dots.map((d) => [px(d.x) - 6, py(d.y) - 6, px(d.x) + 6, py(d.y) + 6]);
  const names = [...dots].sort((a, b) => a.rank - b.rank).slice(0, 6).map((d) => {
    const w = d.label.length * 6.6; const cx = px(d.x); const cy = py(d.y);
    for (const [x, y] of [[cx + 9, cy + 4], [cx - 9 - w, cy + 4], [cx - w / 2, cy - 10], [cx - w / 2, cy + 19], [cx - 5, cy - 10], [cx - 5, cy + 19], [cx - w + 5, cy - 10], [cx - w + 5, cy + 19]]) {
      const box = [x, y - 11, x + w, y + 3];
      if (box[0] < padL || box[2] > W || box[1] < 0 || box[3] > H - padB) continue;
      if (taken.some((t) => box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1])) continue;
      taken.push(box);
      return `<text x="${x}" y="${y}" class="lab small">${esc(d.label)}</text>`;
    }
    return '';
  });
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(opts.title)}">
    ${ay.ticks.map((t) => `<line x1="${padL}" x2="${W - padR}" y1="${py(t)}" y2="${py(t)}" class="${t === ay.a ? 'axis' : 'grid'}"/><text x="${padL - 6}" y="${py(t) + 4}" text-anchor="end" class="tick">${t}</text>`).join('')}
    ${ax.ticks.map((t) => `<text x="${px(t)}" y="${H - padB + 16}" text-anchor="middle" class="tick">${t}</text>`).join('')}
    <text x="${(W + padL) / 2}" y="${H - 6}" text-anchor="middle" class="tick">${esc(opts.x)}</text>
    <text x="11" y="${(H - padB + padT) / 2}" text-anchor="middle" class="tick" transform="rotate(-90 11 ${(H - padB + padT) / 2})">${esc(opts.y)}</text>
    ${names.join('')}
    ${[...dots].sort((a, b) => Number(a.mine) - Number(b.mine)).map((d) => `<g class="hit" tabindex="0" data-tip="${esc(d.tip)}" data-player="${esc(d.key)}"><circle cx="${px(d.x)}" cy="${py(d.y)}" r="12" fill="transparent"/><circle cx="${px(d.x)}" cy="${py(d.y)}" r="5" class="pt${d.mine || !opts.anyMine ? '' : ' other'}"/></g>`).join('')}
  </svg><p class="muted small">${esc(opts.best)}${opts.anyMine ? ' Your players are the bright dots.' : ''} Tap a dot for the player.</p>`;
}

const LENS: BallLength[] = ['short', 'good', 'full'];
const LINES: BallLine[] = ['wide', 'off', 'stumps', 'leg'];
const LINE_NAMES: Record<BallLine, string> = { wide: 'Wide', off: 'Off', stumps: 'Stumps', leg: 'Pads' };

/** Share of wickets by the line and length of the ball that took them. */
export function wicketMapSvg(map: Overview['wicketMap']): string {
  const total = Object.values(map).reduce((a, c) => a + c!.n, 0);
  if (!total) return '<p class="muted small">Nothing yet.</p>';
  const most = Math.max(...Object.values(map).map((c) => c!.n));
  const cw = 110; const ch = 46; const padL = 52; const padT = 20;
  return `<svg class="chart" viewBox="0 0 ${padL + 4 * cw} ${padT + 3 * ch + 4}" role="img" aria-label="Where the wicket balls were">
    ${LINES.map((l, i) => `<text x="${padL + (i + 0.5) * cw}" y="13" text-anchor="middle" class="tick">${LINE_NAMES[l]}</text>`).join('')}
    ${LENS.map((l, j) => `<text x="${padL - 6}" y="${padT + (j + 0.5) * ch + 4}" text-anchor="end" class="tick">${cap(l)}</text>`).join('')}
    ${LENS.flatMap((len, j) => LINES.map((line, i) => {
      const c = map[`${len}:${line}`] ?? { n: 0, pace: 0, spin: 0 };
      const f = c.n ? Math.round(8 + 82 * (c.n / most)) : 0;
      return `<g class="hit" tabindex="0" data-tip="${esc(`${LINE_NAMES[line]}, ${len} length|${c.n} of ${total} wickets|Pace ${c.pace}, spin ${c.spin}`)}">
        <rect x="${padL + i * cw + 1}" y="${padT + j * ch + 1}" width="${cw - 2}" height="${ch - 2}" rx="4" style="fill:color-mix(in srgb,var(--accent) ${f}%,var(--panel))" class="cell"/>
        <text x="${padL + (i + 0.5) * cw}" y="${padT + (j + 0.5) * ch + 5}" text-anchor="middle" class="cv${f > 55 ? ' dark' : ''}">${c.n ? pct(c.n, total) : ''}</text></g>`;
    })).join('')}</svg>`;
}

/** Each player's bowling, innings by innings. */
export const wicketColumns = (s: PlayerSeasonStats) => columns(s.bowl.innings.map((i) => ({
  label: `R${i.round}`, value: i.wickets, text: String(i.wickets), tip: `${i.wickets}/${i.runs}|Round ${i.round} ${i.opponent}|${Math.floor(i.balls / 6)}${i.balls % 6 ? `.${i.balls % 6}` : ''} overs`,
})), { title: 'Wickets in each innings', whole: true });
