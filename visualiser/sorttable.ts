// Sortable player lists. Any `<table data-sorts="key">` gets a button in each
// column heading; the chosen order is remembered by key, so it survives the
// page being redrawn. Cells sort by `data-v` when they have it, otherwise by
// what they show. Pages only write the table: `watchTables` does the rest.
import { POSITION_CODES, POSITION_LABELS, positionOf, type Player, type Position } from '../src/engine/index.ts';

export type Dir = 'asc' | 'desc';
interface Order { col: string; dir: Dir }

// ---------------------------------------------------------------- the Position column
export const POS_TH = `<th data-name="Position" title="${POSITION_CODES.map((k) => `${k}: ${POSITION_LABELS[k].toLowerCase()}`).join(', ')}">Pos</th>`;
/** A position cell. They sort batters, keepers, pace, off spin, leg spin. */
export const posCell = (k: Position | undefined): string => (k ? `<td class="posn" data-v="${POSITION_CODES.indexOf(k)}"><abbr title="${POSITION_LABELS[k]}">${k}</abbr></td>` : '<td class="posn">-</td>');
export const posTd = (p: Player | undefined): string => posCell(p && positionOf(p));

// ---------------------------------------------------------------- comparing
/** What a cell sorts by: a number ("$120k" needs data-v; "118\u2013144" is its middle), text, or null when blank. */
export function sortValue(text: string): number | string | null {
  const t = text.trim();
  if (!t || t === '-') return null;
  const range = /^(\d+(?:\.\d+)?)\s*[-\u2013]\s*(\d+(?:\.\d+)?)$/.exec(t);
  if (range) return (Number(range[1]) + Number(range[2])) / 2;
  const n = /^(-?\d+(?:\.\d+)?)[%*]?$/.exec(t);
  return n ? Number(n[1]) : t;
}
/** The order of the rows, as indexes. Ties keep the list's own order and blanks go last either way. */
export function sortOrder(values: (number | string | null)[], dir: Dir): number[] {
  const sign = dir === 'asc' ? 1 : -1;
  return values.map((_, i) => i).sort((i, j) => {
    const a = values[i], b = values[j];
    if (a === null || b === null) return Number(a === null) - Number(b === null) || i - j;
    const d = typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b));
    return sign * d || i - j;
  });
}

// ---------------------------------------------------------------- the tables
/** The order chosen for each list; null is the list's own order. */
const chosen = new Map<string, Order | null>();
/** Each table's rows as the page wrote them, with any open detail row kept under its player. */
const rowsOf = new WeakMap<HTMLTableElement, HTMLTableRowElement[][]>();

const cols = (t: HTMLTableElement) => [...t.tHead!.rows[0].cells];
const nameOf = (th: HTMLElement) => th.dataset.name ?? th.textContent!.trim();
const firstDir = (th: HTMLElement): Dir => (th.dataset.dir as Dir | undefined) ?? (th.classList.contains('r') ? 'desc' : 'asc');
/** The order a list opens in, from data-sort0="Column". */
const opening = (t: HTMLTableElement): Order | null => {
  const th = cols(t).find((c) => nameOf(c) === t.dataset.sort0);
  return th ? { col: nameOf(th), dir: firstDir(th) } : null;
};
const orderOf = (t: HTMLTableElement): Order | null => { const o = chosen.get(t.dataset.sorts!); return o === undefined ? opening(t) : o; };

function cellValue(cell: HTMLElement | undefined): number | string | null {
  if (!cell) return null;
  if (cell.dataset.v !== undefined) return sortValue(cell.dataset.v);
  const name = cell.querySelector('.pl');
  if (name) return sortValue(name.textContent!);
  // The small print under a figure (an average, a change in CA) isn't part of it.
  const main = cell.cloneNode(true) as HTMLElement;
  main.querySelectorAll('.role,.up,.down').forEach((x) => x.remove());
  return sortValue(main.textContent!);
}

function apply(t: HTMLTableElement): void {
  const order = orderOf(t), heads = cols(t), groups = rowsOf.get(t)!;
  const at = order ? heads.findIndex((h) => nameOf(h) === order.col) : -1;
  heads.forEach((h, i) => {
    if (!h.querySelector('.sortb')) return;
    if (i === at) h.setAttribute('aria-sort', order!.dir === 'asc' ? 'ascending' : 'descending'); else h.removeAttribute('aria-sort');
  });
  const next = at < 0 ? groups : sortOrder(groups.map((g) => cellValue(g[0].cells[at])), order!.dir).map((i) => groups[i]);
  const rows = next.flat(), body = t.tBodies[0];
  if (rows.some((r, i) => body.rows[i] !== r)) {
    // Moving a row drops the focus from anything in it.
    const focus = document.activeElement as HTMLElement | null;
    body.append(...rows);
    if (focus && body.contains(focus)) focus.focus({ preventScroll: true });
  }
  const key = t.dataset.sorts!;
  document.querySelectorAll<HTMLSelectElement>(`select[data-sortfor="${key}"]`).forEach((s) => {
    if (!s.options.length) s.append(...heads.filter((h) => h.querySelector('.sortb')).map((h) => new Option(nameOf(h))));
    s.value = order?.col ?? '';
  });
  document.querySelectorAll<HTMLElement>(`[data-sortset^="${key}:"]`).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.sortset === `${key}:${order?.col ?? ''}`)));
}

function choose(key: string, order: Order | null): void {
  chosen.set(key, order);
  document.querySelectorAll<HTMLTableElement>(`table[data-sorts="${key}"]`).forEach((t) => { if (rowsOf.has(t)) apply(t); });
}
/** Sort by a column the way its heading would on the first click; no name is the list's own order. */
function chooseCol(key: string, col: string): void {
  const th = [...document.querySelectorAll<HTMLTableElement>(`table[data-sorts="${key}"]`)].flatMap(cols).find((h) => nameOf(h) === col);
  choose(key, th ? { col, dir: firstDir(th) } : null);
}

function setUp(t: HTMLTableElement): void {
  const groups: HTMLTableRowElement[][] = [];
  for (const r of t.tBodies[0].rows) {
    if (groups.length && r.cells[0]?.hasAttribute('colspan')) groups.at(-1)!.push(r); else groups.push([r]);
  }
  rowsOf.set(t, groups);
  for (const th of cols(t)) {
    const col = nameOf(th);
    if (!col) continue;
    th.dataset.name = col;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'sortb';
    b.append(...th.childNodes);
    th.append(b);
    b.addEventListener('click', () => {
      const now = orderOf(t), first = firstDir(th), key = t.dataset.sorts!;
      if (now?.col !== col) return choose(key, { col, dir: first });
      if (now.dir === first) return choose(key, { col, dir: first === 'asc' ? 'desc' : 'asc' });
      // A third click goes back to where the list began.
      choose(key, opening(t) ? { col, dir: first } : null);
    });
  }
  apply(t);
}

/** Make every sortable table under `el` work, now and whenever a page is redrawn. */
export function watchTables(el: HTMLElement): void {
  const look = () => el.querySelectorAll<HTMLTableElement>('table[data-sorts]').forEach((t) => { if (!rowsOf.has(t) && t.tHead && t.tBodies.length) setUp(t); });
  new MutationObserver(look).observe(el, { childList: true, subtree: true });
  el.addEventListener('change', (e) => { const s = e.target as HTMLSelectElement; if (s.dataset?.sortfor) chooseCol(s.dataset.sortfor, s.value); });
  el.addEventListener('click', (e) => { const b = (e.target as Element).closest<HTMLElement>('[data-sortset]'); if (b) { const [key, col] = b.dataset.sortset!.split(':'); chooseCol(key, col); } });
  look();
}
