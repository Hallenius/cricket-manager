// The batting file (how a batter has been getting out) and what the staff make
// of it: the batting coach on your own players, the scouts on everyone else's.
import {
  type BatRecord, type CaughtAt, type Out, type OutLength, type Player, type Season, type Suggestion, AUS_TEAM, ATTACK_LABELS, BOWLER_STYLE_LABELS, FULLY_KNOWN, LOOK_BACK, PLAN_SCOUTS, SHOTS,
  batRecord, battingCoach, coachViews, coachesUnlocked, fullTeam, getAttr, knowledge, leagueOuts, scoutOn, scoutViews, scoutsFor, scoutsUnlocked, seasonLabel, squadOf,
} from '../src/engine/index.ts';
import { cap, esc, kindsPie } from './charts.ts';
import { icon } from './icons.ts';
import { hBars } from './stats.ts';

const LENGTHS: [OutLength, string][] = [['short', 'Short'], ['back', 'Back of a length'], ['good', 'Good'], ['full', 'Full'], ['yorker', 'Yorker']];
const LINES = [['wide', 'Wide'], ['off', 'Off'], ['stumps', 'Stumps'], ['leg', 'Pads']] as const;
const PLACES: Record<CaughtAt, string> = { keeper: 'Keeper', slips: 'Slips and gully', close: 'Close in', ring: 'In the ring', deep: 'In the deep', bowler: 'Bowler' };
const lengthName = (o: Out) => LENGTHS.find(([k]) => k === o.length)![1].toLowerCase();
const shotName = (id: string) => (id === 'left' || id === 'leave' ? 'Left alone' : id === 'no shot' ? 'No shot' : SHOTS[id as keyof typeof SHOTS]?.label ?? id);
const styleName = (o: Out) => (o.style ? `${o.arm === 'left' ? 'Left' : 'Right'}-arm ${BOWLER_STYLE_LABELS[o.style].toLowerCase()}` : cap(o.bowling));
const STAYS: [number, string][] = [[10, 'First 10 balls'], [30, '11 to 30'], [60, '31 to 60'], [120, '61 to 120'], [Infinity, 'After 120']];
const share = (n: number, of: number) => (of ? `${Math.round((100 * n) / of)}%` : '-');

const leagueIn = new WeakMap<Season, Out[]>();
const league = (s: Season) => { let x = leagueIn.get(s); if (!x) leagueIn.set(s, x = leagueOuts(s)); return x; };

/** Dismissals counted by something, most first, each with what is usual across the league in its tip. */
function countBars(title: string, outs: Out[], all: Out[], of: (o: Out) => string | undefined, order?: string[]): string {
  const count = (xs: Out[]) => { const m = new Map<string, number>(); let total = 0; for (const o of xs) { const k = of(o); if (k) { m.set(k, (m.get(k) ?? 0) + 1); total++; } } return { m, total }; };
  const mine = count(outs), usual = count(all);
  if (!mine.total) return '';
  const rows = [...mine.m].sort((a, b) => (order ? order.indexOf(a[0]) - order.indexOf(b[0]) : b[1] - a[1])).slice(0, 7);
  return `<div><h4>${esc(title)}</h4>${hBars(rows.map(([label, n]) => ({ label, value: n, text: `${n} (${share(n, mine.total)})`, tip: `${label}|${n} of ${mine.total}|League: ${share(usual.m.get(label) ?? 0, usual.total)}` })), { title, width: 420 })}</div>`;
}

/** Where the balls that got them out pitched, off side on the left. */
function outMap(outs: Out[], kind: 'pace' | 'spin'): string {
  const xs = outs.filter((o) => o.bowling === kind);
  if (!xs.length) return `<div class="zone"><h4>Out to ${kind}</h4><p class="muted small">Not yet.</p></div>`;
  const cw = 62, ch = 30, padL = 104, padT = 20, n = (len: OutLength, line: string) => xs.filter((o) => o.length === len && o.line === line);
  const most = Math.max(...LENGTHS.flatMap(([len]) => LINES.map(([line]) => n(len, line).length)));
  return `<div class="zone"><h4>Out to ${kind} <span class="muted">(${xs.length})</span></h4><svg class="chart" viewBox="0 0 ${padL + 4 * cw} ${padT + 5 * ch + 4}" role="img" aria-label="Where the balls that got them out to ${kind} pitched">
    ${LINES.map(([, l], i) => `<text x="${padL + (i + 0.5) * cw}" y="13" text-anchor="middle" class="tick">${l}</text>`).join('')}
    ${LENGTHS.map(([, l], j) => `<text x="${padL - 6}" y="${padT + (j + 0.5) * ch + 4}" text-anchor="end" class="tick">${l}</text>`).join('')}
    ${LENGTHS.flatMap(([len, ln], j) => LINES.map(([line, l], i) => {
      const c = n(len, line), f = c.length ? Math.round(12 + 78 * (c.length / most)) : 0;
      const kinds = [...new Set(c.map((o) => o.kind))].map((k) => `${c.filter((o) => o.kind === k).length} ${k}`).join(', ');
      return `<g class="hit" tabindex="0" data-tip="${esc(`${l}, ${ln.toLowerCase()}|${c.length ? kinds : 'Never out here'}`)}"><rect x="${padL + i * cw + 1}" y="${padT + j * ch + 1}" width="${cw - 2}" height="${ch - 2}" rx="4" style="fill:color-mix(in srgb,var(--accent) ${f}%,var(--panel))" class="cell"/><text x="${padL + (i + 0.5) * cw}" y="${padT + (j + 0.5) * ch + 5}" text-anchor="middle" class="cv${f > 55 ? ' dark' : ''}">${c.length || ''}</text></g>`;
    })).join('')}</svg></div>`;
}

const seasonName = (s: Season, year: number) => (s.startYear ? seasonLabel(s.startYear - ((s.year ?? 1) - year)) : `Season ${year}`);
function recordHtml(s: Season, r: BatRecord): string {
  const outs = r.outs.filter((o) => o.kind !== 'run out'), all = league(s);
  if (!r.outs.length) return '<p class="muted small">Not out yet.</p>';
  const kinds: Partial<Record<Out['kind'], number>> = {};
  for (const o of r.outs) kinds[o.kind] = (kinds[o.kind] ?? 0) + 1;
  const log = [...r.outs].reverse().map((o) => `<tr><td>${esc(seasonName(s, o.year))}</td><td>${esc(cap(o.kind))}${o.at && o.at !== 'keeper' ? ` <span class="muted">(${PLACES[o.at].toLowerCase()})</span>` : ''}</td>${o.kind === 'run out' ? '<td colspan="3"></td>'
    : `<td>${esc(styleName(o))}</td><td>${esc(cap(lengthName(o)))}, ${LINES.find(([k]) => k === o.line)![1].toLowerCase()}${o.move ? `, moving ${o.move}` : ''}</td><td>${esc(shotName(o.shot))}</td>`}<td class="r">${o.balls}</td></tr>`).join('');
  return `<p class="muted small">${r.inns} innings, ${r.runs} runs, out ${r.outs.length} times${r.seasons > 1 ? ` over ${r.seasons} seasons` : ''}, average ${(r.runs / r.outs.length).toFixed(1)}. Hover or tap a bar to compare with the league.</p>
    <div class="zones">${outMap(outs, 'pace')}${outMap(outs, 'spin')}</div>
    <div class="grid2 tight"><div><h4>How they get out</h4>${kindsPie(kinds, 'Modes of dismissal', 'times out')}</div>
      ${countBars('Shot they were playing', outs, all, (o) => shotName(o.shot))}
      ${countBars('What the ball did', outs, all, (o) => (o.move ? `Moved ${o.move}` : o.style ? 'Straight on' : undefined))}
      ${countBars('Where they were caught', outs, all, (o) => o.at && PLACES[o.at])}
      ${countBars('Bowler', outs, all, styleName)}
      ${countBars('Balls faced when out', outs, all, (o) => STAYS.find(([n]) => o.balls <= n)![1], STAYS.map((x) => x[1]))}</div>
    <details><summary>Every dismissal</summary><div class="scroll"><table class="sheet"><thead><tr><th>Season</th><th>Out</th><th>Bowler</th><th>Ball</th><th>Shot</th><th class="r">Balls</th></tr></thead><tbody>${log}</tbody></table></div></details>`;
}

/** A batter's dismissals, this season and over the years. */
export function batFileHtml(s: Season, p: Player): string {
  const now = batRecord(s, p.id, 1), three = batRecord(s, p.id, LOOK_BACK), all = batRecord(s, p.id);
  if (!all.outs.length) return '';
  const spans = [['This season', now], ['Last three seasons', three], ['Every season', all]] as [string, BatRecord][];
  // Only offer the longer views once they hold more than the shorter ones.
  const show = spans.filter(([, r], i) => r.outs.length && (!i || r.outs.length > spans[i - 1][1].outs.length));
  const on = show.length - 1;
  return `<div class="batfile"><h3>${icon('chart')}Dismissals</h3>${show.length > 1 ? `<div class="bar small"><span class="seg">${show.map(([l], i) => `<button data-batspan="${i}" aria-pressed="${i === on}">${l}</button>`).join('')}</span></div>` : ''}
    ${show.map(([, r], i) => `<div data-batpane="${i}" ${i === on ? '' : 'hidden'}>${recordHtml(s, r)}</div>`).join('')}</div>`;
}
if (typeof document !== 'undefined') document.addEventListener('click', (e) => {
  const b = (e.target as Element).closest?.('[data-batspan]'), file = b?.closest('.batfile');
  if (!b || !file) return;
  file.querySelectorAll('[data-batspan]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  file.querySelectorAll<HTMLElement>('[data-batpane]').forEach((x) => { x.hidden = x.dataset.batpane !== b.getAttribute('data-batspan'); });
});

// ---------------------------------------------------------------- the staff's opinions
/** An attribute's name. The app has the full list; these are the batting ones a coach picks from. */
export const FOCUS_NAMES: Record<string, string> = {
  'bat.technique': 'Technique', 'mental.anticipation': 'Anticipation', 'ff.defence': 'Front-foot defence', 'ff.drive': 'Front-foot drive', 'ff.loftedDrive': 'Lofted drive', 'ff.sweep': 'Sweep',
  'bf.defence': 'Back-foot defence', 'bf.drive': 'Back-foot drive', 'bf.cut': 'Cut', 'bf.pull': 'Pull and hook',
};
/** The coach's points about one of your batters, each with a button to train it. */
function coachList(s: Season, p: Player): string {
  const c = battingCoach(s)!;
  return coachViews(s, p, c).map((v) => {
    const on = p.dev?.training.focus === v.focus;
    return `<li><span>${esc(v.text)} <span class="muted">${esc(c.name)} would work on <b>${esc(FOCUS_NAMES[v.focus])}</b> (${getAttr(p, v.focus)}).</span></span> <button data-setfocus="${esc(p.id)}|${v.focus}" ${on ? 'disabled' : ''}>${on ? 'In training' : 'Make it the focus'}</button></li>`;
  }).join('');
}
/** What the coach (your players) or a scout (theirs) says about a batter. */
export function staffHtml(s: Season, team: number, p: Player): string {
  if (team === s.managed) {
    if (team === AUS_TEAM) return '';
    const c = battingCoach(s), list = c && coachList(s, p);
    return `<h3>${icon('dumbbell')}Batting coach</h3>${c ? (list ? `<ul class="plain views">${list}</ul>` : `<p class="muted small">${esc(c.name)} hasn\u2019t spotted a pattern in how ${esc(p.name)} gets out.</p>`)
      : `<p class="muted small">${coachesUnlocked(s.year) ? 'Hire a batting coach and they\u2019ll look for patterns in how your batters get out.' : 'You can hire a batting coach after your first season. Until then the dismissals are yours to read.'}</p>`}`;
  }
  return `<h3>${icon('eye')}Scout\u2019s view</h3>${viewsHtml(s, team, p)}`;
}
export function viewsHtml(s: Season, team: number, p: Player): string {
  const j = scoutOn(s, team);
  if (!j) return `<p class="muted small">${scoutsUnlocked(s.year) ? 'You have no scouts, so nobody has a view.' : 'No scouts until your second season.'} Their dismissals are in their profile: see what you can spot.</p>`;
  const v = scoutViews(s, team, p, j), known = knowledge(s, team, p) >= FULLY_KNOWN;
  if (!v.length) return `<p class="muted small">${esc(j.name)} ${known ? 'can\u2019t see an obvious way through.' : 'hasn\u2019t worked them out yet.'}</p>`;
  return `<ul class="scout">${v.map((x) => `<li class="${x.sure ? 'weak' : 'info'}"><span class="tag">${x.sure ? 'Confident' : 'Hunch'}</span>${esc(p.name)} ${esc(x.text)}</li>`).join('')}</ul><p class="muted small">In ${esc(j.name)}\u2019s opinion${s.managed === AUS_TEAM ? '' : ` (judgement ${Math.round(j.judgement)})`}.</p>`;
}

/** Everything the batting coach has noticed, for the Coaches tab. */
export function coachCardHtml(s: Season): string {
  const c = battingCoach(s);
  if (!c) return `<div class="card"><h2>${icon('eye')}Batting coach\u2019s notes</h2><p class="muted">Put a coach in charge of batting and they\u2019ll look for patterns in how your batters get out, and suggest something to train.</p></div>`;
  const rows = squadOf(s, s.managed).players.map((p) => ({ p, list: coachList(s, p) })).filter((x) => x.list);
  return `<div class="card"><h2>${icon('eye')}${esc(c.name)}\u2019s notes on your batters</h2><p class="muted small">Patterns in how they\u2019ve been getting out over the last three seasons. These are one coach\u2019s opinions: a more skilled coach is right more often.</p>
    ${rows.length ? rows.map(({ p, list }) => `<div class="coachnote"><b>${esc(p.name)}</b><ul class="plain views">${list}</ul></div>`).join('') : '<p class="muted">Nothing yet. A pattern takes at least six dismissals to show.</p>'}</div>`;
}

// ---------------------------------------------------------------- the pre-match plan
export const suggestionText = (x: Suggestion) => [x.plan.attack && ATTACK_LABELS[x.plan.attack], x.plan.strategy, x.plan.field && `field: ${x.plan.field}`].filter(Boolean).join(' \u00b7 ');
/** The scouting team's plan as a whole, above the batters. */
export function planCardHtml(s: Season, plan: Record<string, Suggestion> | undefined, taken: (name: string) => boolean): string {
  if (!plan) return fullTeam(s) || s.managed === AUS_TEAM ? '' : `<p class="note">With ${PLAN_SCOUTS} scouts or more, your scouting team suggests a bowling plan here before each match. You have ${scoutsFor(s).length || 'none'}${scoutsUnlocked(s.year) ? '' : ', and can hire them after your first season'}.</p>`;
  const names = Object.keys(plan), left = names.filter((n) => !taken(n));
  return `<div class="teamplan"><h3>${icon('eye')}Your scouting team\u2019s bowling plan</h3>${names.length ? `<ul class="plain views">${names.map((n) => `<li><span><b>${esc(n)}</b> ${esc(plan[n].why)} <span class="muted">${esc(suggestionText(plan[n]))}.</span></span> <button data-useplan="${esc(n)}" ${taken(n) ? 'disabled' : ''}>${taken(n) ? 'In your plans' : 'Use'}</button></li>`).join('')}</ul>
    <div class="bar"><button id="usePlan" class="go" ${left.length ? '' : 'disabled'}>Use the whole plan</button></div><p class="muted small">It\u2019s only advice: change any of it below, or ignore it. Using it replaces what you\u2019ve set for those batters.</p>` : '<p class="muted">They see no clear openings in this side. The captain will decide.</p>'}</div>`;
}
