// The first XI planner on the squad page: drag players between the squad and
// eleven batting places, give out roles, the armband and the gloves, see the
// balance of the side, compare players and keep several line-ups. Everything
// drag and drop does can also be done with the buttons.
import { prefersLine } from './positionui.ts';
import { icon } from './icons.ts';
import { handLabel } from './stats.ts';
import {
  SIDE, lineupPlayers, placeInLineup, dropFromLineup, cleanLineup, lineupFrom, lineupCaptain, lineupKeeper, lineupBalance, lineupChecks, similarPlayers,
  openingRating, isKeeper, BOWLER_FROM, BAT_ROLES, BOWL_ROLES, pickXI, battingRating, bowlingRating, isSpin, displayName, allAttrKeys, getAttr, careerBatAvg, careerBowlAvg, paRange,
  pickReserves, RISK_LABELS, type RiskLevel,
  noteChange, type Lineup, type Lineups, type LineupBalance, type BatRole, type BowlRole, type Player, type Squad,
} from '../src/engine/index.ts';

export interface PlannerContext {
  squad: Squad;
  /** The other sides, for the average to measure against. */
  others: Squad[];
  /** What to call them: "states" or "nations". */
  league: string;
  lineups: Lineups | undefined;
  /** The side from the last match: it plays again unless the starred line-up has been changed since. */
  last: Lineup | undefined;
  /** Spinners the next pitch suits, who is away for it, and what to call it. */
  spinners?: number;
  unavailable: string[];
  /** Each player for the next match: why they're out, or how likely they are to break down. */
  fitness: Record<string, { out?: string; injured: boolean; risk: RiskLevel; tip: string }>;
  next?: string;
  /** A match is being played: changes count from the one after. */
  live: boolean;
  save(l: Lineups): void;
  openPlayer(id: string): void;
  attrLabel(p: Player, key: string): string;
  band(v: number): string;
}

type Filter = 'all' | 'batter' | 'allRounder' | 'bowler' | 'keeper';
const FILTERS: Record<Filter, string> = { all: 'All', batter: 'Batters', allRounder: 'All-rounders', bowler: 'Bowlers', keeper: 'Keepers' };

const esc = (s: string) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const ordinal = (n: number) => `No. ${n}`;

// What the manager is looking at (not saved).
let openId = '';
let filter: Filter = 'all';
/** A player picked up with a button, waiting for a place. */
let armed: string | null = null;
let compare: [string | null, string | null] = [null, null];
let renaming = false;
let undo: { squad: string; state: Lineups | undefined; open: string }[] = [];
let squadShown = '';
let nextShown: string | undefined;

/** The line-ups as shown: the saved ones, or last match's side (the selectors' before the first match) as a starting point (saved once it's changed). */
function current(c: PlannerContext): { all: Lineups; open: Lineup; draft: boolean } {
  const saved = c.lineups?.list.length ? c.lineups : undefined;
  const all = saved ?? { list: [c.last ? { ...c.last, id: 'l1', name: 'First XI' } : lineupFrom(pickXI(c.squad, { spinners: c.spinners, unavailable: c.unavailable }), 'l1', 'First XI')], first: 'l1' };
  const raw = all.list.find((l) => l.id === openId) ?? all.list.find((l) => l.id === all.first) ?? all.list[0];
  return { all, open: cleanLineup(raw, c.squad), draft: !saved };
}

const newId = (all: Lineups) => { let n = all.list.length + 1; while (all.list.some((l) => l.id === `l${n}`)) n++; return `l${n}`; };

export function mountPlanner(el: HTMLElement, getContext: () => PlannerContext) {
  const draw = (focus?: string) => {
    el.innerHTML = plannerHtml(getContext());
    wire(el, getContext, draw);
    if (focus) (el.querySelector(focus) as HTMLElement | null)?.focus({ preventScroll: true });
  };
  const c = getContext();
  // Another season or side: nothing carries over.
  const key = `${c.squad.name}|${c.squad.players[0]?.id}`;
  if (squadShown !== key) { squadShown = key; openId = ''; armed = null; compare = [null, null]; undo = []; renaming = false; }
  // Undo doesn't reach back past a match.
  if (nextShown !== c.next) { nextShown = c.next; undo = []; }
  stopDrag?.();
  draw();
}

// ---------------------------------------------------------------- html
function plannerHtml(c: PlannerContext): string {
  const { all, open: l, draft } = current(c);
  const ps = lineupPlayers(l, c.squad);
  const cap = lineupCaptain(l, c.squad), keep = lineupKeeper(l, c.squad);
  // Last match's side plays again until the starred line-up is changed or chosen afresh.
  const lastPlays = !!c.last && !draft && !all.changed;
  const isFirst = all.first === l.id && !lastPlays;
  const arm = armed ? c.squad.players.find((p) => p.id === armed) : undefined;
  const tabs = all.list.map((x) => `<button data-open="${esc(x.id)}" aria-pressed="${x.id === l.id}">${x.id === all.first ? icon('star', lastPlays ? 'First choice' : 'Plays on match day') : ''}${esc(x.name)}</button>`).join('');
  const status = isFirst
    ? `${icon('star')}<span><b>This side plays${c.next ? ` ${esc(c.next)}` : ' next'}.</b> ${draft ? `It\u2019s ${c.last ? 'your side from the last match' : 'the selectors\u2019 pick'} until you change something.` : 'Match day starts from it, and you can still change it there.'}${c.live ? ' A match is in progress, so changes count from the next one.' : ''}</span>`
    : lastPlays ? `<span><b>Your side from the last match plays${c.next ? ` ${esc(c.next)}` : ' next'}</b>, with anyone missing replaced. To play this one instead, press Use on match day${all.first === l.id ? ' or change it' : ''}.${c.live ? ' A match is in progress, so changes count from the next one.' : ''}</span>`
    : `<span>${all.first ? `${esc(all.list.find((x) => x.id === all.first)?.name ?? '')} plays on match day.` : 'The selectors pick your side for each pitch.'}</span>`;
  return `<div class="card xp-head"><h2>${icon('users')}First XI planner</h2>
    <p class="muted">Drag players into the batting order, or use Pick. Drop one on another to swap them.</p>
    <div class="bar small xp-tabs" role="group" aria-label="Line-ups">${tabs}<button data-act="copy">Copy this line-up</button><button data-act="blank">New blank one</button></div>
    ${renaming ? `<form class="bar small xp-rename"><label for="xpName">Name</label><input id="xpName" maxlength="30" value="${esc(l.name)}"><button>Save name</button></form>` : ''}
    <div class="xp-status">${status}</div>
    <div class="bar small">${isFirst ? draft && c.last ? '' : `<button data-act="unfirst">${c.last ? 'Use last match\u2019s side instead' : 'Let the selectors choose instead'}</button>` : `<button class="go" data-act="first">${icon('star')}Use on match day</button>`}
      <button data-act="auto">Pick for me</button><button data-act="clear" ${ps.length ? '' : 'disabled'}>Clear the side</button><button data-act="rename">Rename</button>
      <button data-act="delete" ${all.list.length > 1 ? '' : 'disabled'}>Delete</button><button data-act="undo" ${undo.length ? '' : 'disabled'}>${icon('replay')}Undo</button></div></div>
  ${arm ? `<div class="card xp-armed" role="status"><span>Choose a place for <b>${esc(displayName(arm))}</b>.</span><button data-act="disarm">Cancel</button></div>` : ''}
  <div class="xp-grid">
    <div class="card xp-side"><h2>${esc(l.name)} <span class="muted small">${ps.length} of ${SIDE}</span></h2>
      <ol class="xp-slots">${l.slots.map((id, i) => slotHtml(c, l, i, cap, keep, arm)).join('')}</ol>${reservesHtml(c, l)}</div>
    <div class="card xp-bench" data-bench><h2>Squad <span class="muted small">not in this side</span></h2>${benchHtml(c, l)}</div>
    <div class="xp-info">${balanceHtml(c, l, all)}</div>
  </div>
  ${compareHtml(c, l)}`;
}

const nums = (p: Player) => `<span class="xp-num" title="Age"><small>Age</small>${p.age}</span><span class="xp-num" title="Batting"><small>Bat</small>${battingRating(p).toFixed(1)}</span><span class="xp-num" title="Bowling"><small>Bowl</small>${bowlingRating(p).toFixed(1)}</span><span class="xp-num" title="Current ability"><small>CA</small>${p.ca}</span>`;
const options = (o: [string, string][], v: string) => o.map(([k, t]) => `<option value="${k}"${k === v ? ' selected' : ''}>${esc(t)}</option>`).join('');

/** Out of the next match, or at risk of an injury in it. */
function fitness(c: PlannerContext, p: Player): string {
  const x = c.fitness[p.id];
  if (x?.out) return `<span class="warnline small">${esc(x.out)}</span>`;
  return x && (x.risk === 'high' || x.risk === 'veryHigh') ? `<span class="small"><span class="inj ${x.risk}" title="${esc(x.tip)}">${RISK_LABELS[x.risk]} injury risk</span></span>` : '';
}
/** The 12th man and a second reserve. */
function reservesHtml(c: PlannerContext, l: Lineup): string {
  const xi = l.slots.filter((id): id is string => !!id);
  if (xi.length < SIDE) return '';
  const out = c.unavailable.filter((id) => !xi.includes(id));
  const rs = pickReserves(c.squad, xi, out, l.reserves);
  const free = c.squad.players.filter((p) => !xi.includes(p.id) && !out.includes(p.id)).sort((a, b) => b.ca - a.ca);
  return `<div class="xp-res">${rs.map((r, i) => `<div class="sel"><label for="xpR${i}">${i ? 'Second reserve' : '12th man'}</label><select id="xpR${i}" data-reserve="${i}">${free.map((p) => `<option value="${p.id}"${p === r ? ' selected' : ''}>${esc(p.name)} (${esc(p.role.label)})</option>`).join('')}</select></div>`).join('')}</div>
    <p class="muted small">Reserves cover injuries during a match. A pace bowler and a batter cover most of them.</p>`;
}

function slotHtml(c: PlannerContext, l: Lineup, i: number, cap: Player | undefined, keep: Player | undefined, arm: Player | undefined): string {
  const p = c.squad.players.find((q) => q.id === l.slots[i]);
  const here = arm && arm.id !== p?.id ? `<button class="go xp-here" data-place="${i}" aria-label="Put ${esc(arm.name)} at ${ordinal(i + 1)}">Here</button>` : '';
  const no = `<span class="xp-no" title="${i < 2 ? 'Opener' : `Bats at ${ordinal(i + 1)}`}">${i + 1}</span>`;
  if (!p) return `<li class="xp-slot empty" data-slot="${i}">${no}<span class="muted">${i < 2 ? 'Opener' : 'Open place'}</span>${here}</li>`;
  const bowls = p !== keep && bowlingRating(p) >= 5;
  const batRole = l.batRoles?.[p.id] ?? 'natural', bowlRole = l.bowlRoles?.[p.id] ?? 'auto';
  return `<li class="xp-slot" data-slot="${i}" data-drag="${p.id}">${no}
    <div class="xp-who"><button class="pl" data-info="${p.id}">${esc(displayName(p))}</button>
      <span class="muted" title="${esc(p.role.label)}">${esc(handLabel(p))} &middot; ${esc(p.role.label)}</span>${prefersLine(p, i + 1)}${fitness(c, p)}</div>
    <div class="xp-nums">${nums(p)}</div>
    <div class="xp-roles">
      <select data-bat="${p.id}" aria-label="Batting role for ${esc(p.name)}" title="${esc(BAT_ROLES[batRole].detail)}">${options(Object.entries(BAT_ROLES).map(([k, r]) => [k, r.label]), batRole)}</select>
      ${bowls ? `<select data-bowl="${p.id}" aria-label="Bowling role for ${esc(p.name)}" title="${esc(BOWL_ROLES[bowlRole].detail)}">${options(Object.entries(BOWL_ROLES).map(([k, r]) => [k, k === 'auto' ? 'Captain decides' : r.label]), bowlRole)}</select>` : `<span class="muted small xp-nobowl">${p === keep ? 'Keeping wicket' : 'Doesn\u2019t bowl'}</span>`}
      <span class="xp-btns">
        <button data-cap="${p.id}" aria-pressed="${p === cap}" title="Captain (Leadership ${p.mental.leadership}, Tactical awareness ${p.mental.tactical ?? 10}${p.dev?.traits.includes('tactician') ? ', Tactician' : ''})" aria-label="Make ${esc(p.name)} captain">${icon('captain')}</button>
        <button data-keep="${p.id}" aria-pressed="${p === keep}" title="Wicket-keeper (Wicket-keeping ${p.fielding.keeping})" aria-label="Give ${esc(p.name)} the gloves">${icon('gloves')}</button>
        <button data-up="${i}" ${i ? '' : 'disabled'} title="Bat higher" aria-label="Move ${esc(p.name)} up">${icon('up')}</button>
        <button data-down="${i}" ${i < SIDE - 1 ? '' : 'disabled'} title="Bat lower" aria-label="Move ${esc(p.name)} down">${icon('down')}</button>
        <button data-cmp="${p.id}" title="Compare" aria-label="Compare ${esc(p.name)}">${icon('swap')}</button>
        <button data-drop="${p.id}" title="Leave out" aria-label="Leave out ${esc(p.name)}">${icon('close')}</button>
      </span></div>${here}</li>`;
}

function benchHtml(c: PlannerContext, l: Lineup): string {
  const order = { batter: 0, allRounder: 1, bowler: 2 } as const;
  const out = c.squad.players.filter((p) => !l.slots.includes(p.id));
  const shown = out.filter((p) => filter === 'all' || (filter === 'keeper' ? isKeeper(p) : p.role.kind === filter)).sort((a, b) => order[a.role.kind] - order[b.role.kind] || b.ca - a.ca);
  return `<div class="bar small xp-filter" role="group" aria-label="Show">${(Object.keys(FILTERS) as Filter[]).map((k) => `<button data-filter="${k}" aria-pressed="${k === filter}">${FILTERS[k]}</button>`).join('')}</div>
    <ul class="xp-list">${shown.map((p) => `<li class="xp-card${armed === p.id ? ' on' : ''}" data-drag="${p.id}">
      <div class="xp-who"><button class="pl" data-info="${p.id}">${esc(displayName(p))}</button><span class="muted">${esc(handLabel(p))} &middot; ${esc(p.role.label)}</span>${prefersLine(p)}${fitness(c, p)}</div>
      <div class="xp-nums">${nums(p)}</div>
      <div class="xp-btns"><button data-cmp="${p.id}" title="Compare" aria-label="Compare ${esc(p.name)}">${icon('swap')}</button><button data-pick="${p.id}" aria-label="Pick ${esc(p.name)}">Pick</button></div></li>`).join('') || `<li class="muted">${out.length ? 'Nobody of that kind is left out.' : 'Everyone is in the side.'}</li>`}</ul>
    <p class="muted small">Drop a player here to leave them out.</p>`;
}

const METERS: { key: 'topOrder' | 'lowerOrder' | 'pace' | 'spin' | 'keeping' | 'fielding'; label: string; tip: string }[] = [
  { key: 'topOrder', label: 'Top six batting', tip: 'Average batting of the first six places' },
  { key: 'lowerOrder', label: 'Lower order', tip: 'Average batting from No. 7 down' },
  { key: 'pace', label: 'Pace attack', tip: 'Average bowling of the best three pace bowlers' },
  { key: 'spin', label: 'Spin', tip: 'Bowling of the best spinner' },
  { key: 'keeping', label: 'Keeping', tip: 'The keeper\u2019s Wicket-keeping' },
  { key: 'fielding', label: 'Fielding', tip: 'Average catching, throwing and agility, without the keeper' },
];
/** The average of the other states' best sides, worked out once for each set of squads. */
const averages = new WeakMap<Squad, Record<string, number | null>>();
function leagueAverage(others: Squad[]): Record<string, number | null> {
  const hit = others[0] && averages.get(others[0]);
  if (hit) return hit;
  const bs = others.map((q) => lineupBalance(lineupFrom(pickXI(q), 'x', 'x'), q));
  const out = Object.fromEntries(METERS.map(({ key }) => { const v = bs.map((b) => b[key]).filter((x): x is number => x !== null); return [key, v.length ? v.reduce((a, b) => a + b, 0) / v.length : null]; }));
  if (others[0]) averages.set(others[0], out);
  return out;
}

function balanceHtml(c: PlannerContext, l: Lineup, all: Lineups): string {
  const b = lineupBalance(l, c.squad);
  const ref = all.list.find((x) => x.id === all.first && x.id !== l.id);
  const was: LineupBalance | undefined = ref && lineupBalance(cleanLineup(ref, c.squad), c.squad);
  const avg = leagueAverage(c.others);
  const pct = (v: number) => `${((v / 20) * 100).toFixed(1)}%`;
  const rows = METERS.map(({ key, label, tip }) => {
    const v = b[key], a = avg[key], w = was?.[key];
    const d = v !== null && w !== null && w !== undefined ? Math.round((v - w) * 10) / 10 : 0;
    return `<div class="xp-meter" title="${esc(tip)}${a !== null ? `. Average of the other ${c.league}: ${a.toFixed(1)}` : ''}"><span>${label}</span><span class="xp-bar">${v === null ? '' : `<i style="width:${pct(v)}"></i>`}${a === null ? '' : `<em style="left:${pct(a)}"></em>`}</span><b>${v === null ? 'None' : v.toFixed(1)}</b>${was ? `<small class="${d > 0 ? 'better' : d < 0 ? 'worse' : ''}">${d ? `${d > 0 ? '\u25B2' : '\u25BC'}${Math.abs(d).toFixed(1)}` : '='}</small>` : ''}</div>`;
  }).join('');
  const checks = lineupChecks(l, c.squad, { spinners: c.spinners, unavailable: c.unavailable, injured: Object.keys(c.fitness).filter((id) => c.fitness[id].injured), overworked: Object.keys(c.fitness).filter((id) => ['high', 'veryHigh'].includes(c.fitness[id].risk) && !c.fitness[id].out) });
  const bad = checks.filter((x) => !x.ok).length;
  return `<div class="card"><h2>${icon('target')}Checks</h2>
      <p class="${bad ? 'warnline' : 'muted'}" role="status">${bad ? `${bad} thing${bad === 1 ? '' : 's'} to look at` : 'A sound side'}</p>
      <ul class="xp-checks">${[...checks].sort((x, y) => Number(x.ok) - Number(y.ok)).map((x) => `<li class="${x.ok ? 'ok' : 'no'}"><span aria-hidden="true">${x.ok ? '\u2713' : '!'}</span><span>${x.ok ? '' : '<span class="xp-sr">Problem: </span>'}${esc(x.text)}</span></li>`).join('')}</ul></div>
    <div class="card"><h2>${icon('chart')}Balance</h2><div class="xp-meters${was ? ' vs' : ''}">${rows}</div>
      <p class="muted small"><span class="xp-tick" aria-hidden="true"></span>Average of the other ${c.league}\u2019 best sides.${ref ? ` Arrows compare with ${esc(ref.name)}.` : ''}</p>
      <dl class="xp-facts"><dt>Bowling options</dt><dd>${b.paceBowlers} pace, ${b.spinners} spin</dd><dt>Batting hands</dt><dd>${b.rightHanders} right, ${b.leftHanders} left</dd>
        <dt>Average CA</dt><dd>${b.averageCa === null ? '-' : b.averageCa.toFixed(0)}</dd><dt>Average age</dt><dd>${b.averageAge === null ? '-' : b.averageAge.toFixed(1)}</dd></dl></div>`;
}

function compareHtml(c: PlannerContext, l: Lineup): string {
  const get = (id: string | null) => c.squad.players.find((p) => p.id === id);
  const a = get(compare[0]);
  const b = get(compare[1]);
  const names = [...c.squad.players].sort((x, y) => x.name.localeCompare(y.name));
  const pick = (i: 0 | 1, p?: Player) => `<div class="sel"><label for="xpC${i}">${i ? 'With' : 'Compare'}</label><select id="xpC${i}" data-cmpsel="${i}"><option value="">Choose a player</option>${names.map((q) => `<option value="${q.id}"${q === p ? ' selected' : ''}>${esc(q.name)} (${l.slots.includes(q.id) ? `No. ${l.slots.indexOf(q.id) + 1}` : 'out'}, CA ${q.ca})</option>`).join('')}</select></div>`;
  const similar = a ? `<div class="bar small xp-sim"><span>Most like ${esc(a.name)}:</span>${similarPlayers(a, c.squad).map((q) => `<button data-with="${q.id}" aria-pressed="${q === b}">${esc(q.name)}${l.slots.includes(q.id) ? ' (in side)' : ''}</button>`).join('')}</div>` : '';
  let table = '';
  if (a && b && a !== b) {
    const row = (label: string, x: number | null, y: number | null, o: { dp?: number; low?: boolean; plain?: boolean; band?: boolean } = {}) => {
      const f = (v: number | null) => (v === null ? '-' : v.toFixed(o.dp ?? 0));
      const win = o.plain || x === null || y === null || f(x) === f(y) ? 0 : (x > y) !== !!o.low ? 1 : 2;
      const cell = (v: number | null, w: boolean) => `<td class="r${w ? ' win' : ''}">${o.band && v !== null ? `<span class="${c.band(v)}">${f(v)}</span>` : f(v)}${w ? '<span class="xp-sr"> (better)</span>' : ''}</td>`;
      return `<tr><th scope="row">${esc(label)}</th>${cell(x, win === 1)}${cell(y, win === 2)}</tr>`;
    };
    const text = (label: string, x: string, y: string) => `<tr><th scope="row">${label}</th><td class="r">${esc(x)}</td><td class="r">${esc(y)}</td></tr>`;
    const head = (t: string) => `<thead><tr><th scope="col">${t}</th><th scope="col" class="r">${esc(a.name)}</th><th scope="col" class="r">${esc(b.name)}</th></tr></thead>`;
    const pa = (p: Player) => { const [lo, hi] = paRange(p); return lo === hi ? `${lo}` : `${lo}-${hi}`; };
    const bowling = Math.max(bowlingRating(a), bowlingRating(b)) >= BOWLER_FROM;
    const keys = allAttrKeys(a).filter((k) => allAttrKeys(b).includes(k));
    const group = (t: string, pre: string[]) => { const ks = keys.filter((k) => pre.includes(k.split('.')[0])); return ks.length ? `<table class="sheet">${head(t)}<tbody>${ks.map((k) => row(c.attrLabel(a, k), getAttr(a, k), getAttr(b, k), { band: true })).join('')}</tbody></table>` : ''; };
    const styles = isSpin(a.bowlStyle) === isSpin(b.bowlStyle);
    const ia = l.slots.indexOf(a.id), ib = l.slots.indexOf(b.id);
    const swap = (ia >= 0) !== (ib >= 0) ? `<button class="go" data-swapin="${ia >= 0 ? b.id : a.id}|${ia >= 0 ? ia : ib}">${icon('swap')}Bring in ${esc((ia >= 0 ? b : a).name)} for ${esc((ia >= 0 ? a : b).name)}</button>`
      : ia >= 0 ? `<button data-swapin="${a.id}|${ib}">${icon('swap')}Swap their batting places</button>` : '';
    table = `<div class="xp-cmp"><table class="sheet">${head('Overview')}<tbody>
        ${text('Role', a.role.label, b.role.label)}${text('Bats, bowls', handLabel(a), handLabel(b))}${row('Age', a.age, b.age, { plain: true })}
        ${row('Current ability', a.ca, b.ca)}${text('Potential', pa(a), pa(b))}
        ${row('Batting', battingRating(a), battingRating(b), { dp: 1 })}${row('Facing the new ball', openingRating(a), openingRating(b), { dp: 1 })}${row('Bowling', bowlingRating(a), bowlingRating(b), { dp: 1 })}
        ${row('Form', a.form, b.form)}${row('Career batting average', careerBatAvg(a), careerBatAvg(b), { dp: 1 })}${bowling ? row('Career bowling average', careerBowlAvg(a), careerBowlAvg(b), { dp: 1, low: true }) : ''}</tbody></table>
      ${group('Batting', ['bat', 'ff', 'bf'])}${bowling ? group(styles ? 'Bowling' : 'Bowling (shared skills)', ['bowl']) : ''}${group('Fielding and physical', ['field', 'phys'])}${group('Mental', ['mental'])}</div>
      <div class="bar">${swap}</div>`;
  }
  return `<div class="card xp-compare" id="xpCompare"><h2>${icon('swap')}Compare players</h2>
    <div class="xp-pickers">${pick(0, a)}${pick(1, b)}</div>${similar}${table || `<p class="muted">${a ? 'Choose someone to compare with.' : 'Choose a player here, or press the arrows beside a name above.'}</p>`}</div>`;
}

// ---------------------------------------------------------------- actions
function wire(el: HTMLElement, getContext: () => PlannerContext, draw: (focus?: string) => void) {
  /** Save a change, with the state before it kept for Undo. */
  const commit = (next: Lineups, open: string, before: { all: Lineups; id: string }, chosen = false) => {
    const c = getContext();
    undo = [...undo.slice(-29), { squad: c.squad.name, state: c.lineups, open: before.id }];
    openId = open;
    c.save(chosen ? { ...next, changed: true } : noteChange(before.all, next));
  };
  const edit = (f: (l: Lineup, c: PlannerContext) => Lineup, focus?: string) => {
    const c = getContext();
    const { all, open } = current(c);
    const l = f(open, c);
    armed = null;
    if (l !== open) commit({ ...all, list: all.list.map((x) => (x.id === open.id ? l : x)) }, open.id, { all, id: open.id });
    draw(focus);
  };
  const on = (sel: string, f: (b: HTMLElement) => void, ev = 'click') => el.querySelectorAll<HTMLElement>(sel).forEach((b) => b.addEventListener(ev, () => f(b)));

  on('[data-open]', (b) => { openId = b.dataset.open!; renaming = false; armed = null; draw(`[data-open="${openId}"]`); });
  on('[data-filter]', (b) => { filter = b.dataset.filter as Filter; draw(`[data-filter="${filter}"]`); });
  on('[data-info]', (b) => getContext().openPlayer(b.dataset.info!));
  on('[data-act]', (b) => {
    const c = getContext();
    const { all, open } = current(c);
    const act = b.dataset.act!;
    const before = { all, id: open.id };
    const again = `[data-act="${act}"]`;
    if (act === 'copy' || act === 'blank') {
      const id = newId(all);
      const n = all.list.length + 1;
      const l: Lineup = act === 'copy' ? { ...open, id, name: `${open.name} copy`.slice(0, 30) } : { id, name: `Line-up ${n}`, slots: Array(SIDE).fill(null) };
      commit({ ...all, list: [...all.list, l] }, id, before);
      armed = null;
      draw(`[data-open="${id}"]`);
    } else if (act === 'first') { commit({ ...all, first: open.id }, open.id, before, true); draw('[data-act="unfirst"]'); }
    else if (act === 'unfirst') { commit({ ...all, first: undefined }, open.id, before); draw('[data-act="first"]'); }
    else if (act === 'delete') { const list = all.list.filter((x) => x.id !== open.id); commit({ list, first: all.first === open.id ? undefined : all.first }, list[0].id, before); draw('[data-act="undo"]'); }
    else if (act === 'undo') { const u = undo.pop(); if (u) { openId = u.open; armed = null; c.save(u.state ?? { list: [] }); } draw(again); }
    else if (act === 'auto') edit((l, cx) => ({ ...lineupFrom(pickXI(cx.squad, { spinners: cx.spinners, unavailable: cx.unavailable }), l.id, l.name), batRoles: l.batRoles, bowlRoles: l.bowlRoles }), again);
    else if (act === 'clear') edit((l) => ({ id: l.id, name: l.name, slots: Array(SIDE).fill(null) }), '[data-act="undo"]');
    else if (act === 'rename') { renaming = !renaming; draw(renaming ? '#xpName' : again); }
    else if (act === 'disarm') { armed = null; draw(); }
  });
  el.querySelector('.xp-rename')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = (el.querySelector('#xpName') as HTMLInputElement).value.trim();
    renaming = false;
    edit((l) => (name && name !== l.name ? { ...l, name } : l), '[data-act="rename"]');
  });
  on('[data-pick]', (b) => {
    const id = b.dataset.pick!;
    const { open } = current(getContext());
    const gap = open.slots.indexOf(null);
    // A free place: straight in. A full side: ask whose place.
    if (gap >= 0) edit((l) => placeInLineup(l, id, gap), `[data-slot="${gap}"] [data-info]`);
    else { armed = id; draw('[data-place]'); }
  });
  on('[data-place]', (b) => { const id = armed; const i = Number(b.dataset.place); if (id) edit((l) => placeInLineup(l, id, i), `[data-slot="${i}"] [data-info]`); });
  on('[data-drop]', (b) => edit((l) => dropFromLineup(l, b.dataset.drop!)));
  on('[data-up]', (b) => { const i = Number(b.dataset.up); edit((l) => placeInLineup(l, l.slots[i]!, i - 1), `[data-up="${i - 1}"]`); });
  on('[data-down]', (b) => { const i = Number(b.dataset.down); edit((l) => placeInLineup(l, l.slots[i]!, i + 1), `[data-down="${i + 1}"]`); });
  on('[data-cap]', (b) => { const id = b.dataset.cap!; edit((l) => ({ ...l, captainId: id }), `[data-cap="${id}"]`); });
  on('[data-keep]', (b) => { const id = b.dataset.keep!; edit((l) => ({ ...l, keeperId: id }), `[data-keep="${id}"]`); });
  on('[data-reserve]', (b) => {
    const i = Number(b.dataset.reserve), id = (b as HTMLSelectElement).value;
    edit((l, cx) => {
      const xi = l.slots.filter((x): x is string => !!x);
      const now = pickReserves(cx.squad, xi, cx.unavailable, l.reserves).map((p) => p.id);
      return { ...l, reserves: now.map((x, k) => (k === i ? id : x === id ? now[i] : x)) };
    }, `#${b.id}`);
  }, 'change');
  on('[data-bat]', (b) => { const id = b.dataset.bat!; edit((l) => ({ ...l, batRoles: { ...l.batRoles, [id]: (b as HTMLSelectElement).value as BatRole } }), `[data-bat="${id}"]`); }, 'change');
  on('[data-bowl]', (b) => { const id = b.dataset.bowl!; edit((l) => ({ ...l, bowlRoles: { ...l.bowlRoles, [id]: (b as HTMLSelectElement).value as BowlRole } }), `[data-bowl="${id}"]`); }, 'change');
  on('[data-cmp]', (b) => {
    const c = getContext();
    const p = c.squad.players.find((q) => q.id === b.dataset.cmp)!;
    // Straight to the closest match on the other side of the selection.
    const { open } = current(c);
    const inSide = open.slots.includes(p.id);
    const like = similarPlayers(p, c.squad, c.squad.players.length);
    compare = [p.id, (like.find((q) => open.slots.includes(q.id) !== inSide) ?? like[0])?.id ?? null];
    draw();
    el.querySelector('#xpCompare')?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    (el.querySelector('#xpC0') as HTMLElement | null)?.focus({ preventScroll: true });
  });
  on('[data-cmpsel]', (b) => { compare[Number(b.dataset.cmpsel) as 0 | 1] = (b as HTMLSelectElement).value || null; draw(`#${b.id}`); }, 'change');
  on('[data-with]', (b) => { compare[1] = b.dataset.with!; draw(`[data-with="${compare[1]}"]`); });
  on('[data-swapin]', (b) => { const [id, i] = b.dataset.swapin!.split('|'); edit((l) => placeInLineup(l, id, Number(i)), '#xpC0'); });
  el.querySelectorAll<HTMLElement>('[data-drag]').forEach((card) => card.addEventListener('pointerdown', (e) => startDrag(e, card, el, (id, where) => {
    if (where === 'bench') edit((l) => (l.slots.includes(id) ? dropFromLineup(l, id) : l));
    else edit((l) => placeInLineup(l, id, where));
  })));
}

/** Drops a drag in progress (the page is being rebuilt under it). */
let stopDrag: (() => void) | null = null;

/** Drag a card with the mouse or a pen. Touch keeps scrolling the page: Pick and the arrows do the same there. */
function startDrag(e0: PointerEvent, card: HTMLElement, el: HTMLElement, drop: (id: string, where: number | 'bench') => void) {
  if (e0.button !== 0 || e0.pointerType === 'touch' || (e0.target as HTMLElement).closest('select,input,.xp-btns,.xp-here')) return;
  const id = card.dataset.drag!;
  let ghost: HTMLElement | null = null;
  let over: HTMLElement | null = null;
  let x = e0.clientX, y = e0.clientY, raf = 0;
  const box = card.getBoundingClientRect();
  const mark = (t: HTMLElement | null) => { if (t === over) return; over?.classList.remove('over'); over = t; over?.classList.add('over'); };
  const track = () => {
    if (!ghost) return;
    ghost.style.transform = `translate(${x - 24}px,${y - 18}px)`;
    const hit = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-slot],[data-bench]') ?? null;
    mark(hit && el.contains(hit) && hit !== card ? hit : null);
  };
  /** Near the top or bottom of the window, scroll. */
  const scroll = () => {
    const edge = 70, dy = y < edge ? y - edge : y > innerHeight - edge ? y - innerHeight + edge : 0;
    if (dy) { window.scrollBy({ top: dy / 4, behavior: 'instant' }); track(); }
    raf = requestAnimationFrame(scroll);
  };
  const move = (e: PointerEvent) => {
    x = e.clientX; y = e.clientY;
    if (!ghost) {
      if (Math.hypot(x - e0.clientX, y - e0.clientY) < 6) return;
      ghost = document.createElement('div');
      ghost.className = 'xp-ghost';
      ghost.style.maxWidth = `${Math.min(320, box.width)}px`;
      ghost.innerHTML = card.querySelector('.xp-who')!.innerHTML;
      document.body.append(ghost);
      card.classList.add('dragging');
      document.documentElement.classList.add('xp-dragging');
      raf = requestAnimationFrame(scroll);
    }
    e.preventDefault();
    track();
  };
  const end = () => {
    cancelAnimationFrame(raf);
    ghost?.remove();
    mark(null);
    card.classList.remove('dragging');
    document.documentElement.classList.remove('xp-dragging');
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', end);
    window.removeEventListener('keydown', key);
    stopDrag = null;
  };
  const up = () => {
    const t = over, dragged = !!ghost;
    end();
    if (!dragged) return;
    // The click that ends a drag isn't a click on the name.
    const eat = (c: Event) => { c.stopPropagation(); c.preventDefault(); };
    window.addEventListener('click', eat, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', eat, true), 0);
    if (t) drop(id, t.dataset.slot !== undefined ? Number(t.dataset.slot) : 'bench');
  };
  const key = (e: KeyboardEvent) => { if (e.key === 'Escape') end(); };
  stopDrag = end;
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', end);
  window.addEventListener('keydown', key);
}
