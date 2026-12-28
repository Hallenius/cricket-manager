// Match centre: two generated five-player sides, one innings each, with
// ball-by-ball commentary, scorecards, the ground and the manager's orders.
import { labelFielder } from './fieldlabel.ts';
import {
  BATTER_STUMPS_X, PITCH_PRESETS, DEFAULT_WEATHER, FIELDS, APPROACH_LABELS, BOWLER_STYLE_LABELS, MENTAL_KEYS, MENTAL_LABELS,
  generateFiveAside, newMatch, playNextOver, matchClock, atSessionEnd, battingSide, bowlingSide, battingOrder, bowlingAttrsFor,
  strategiesFor, asBowler, stanceOf, isSpin, SESSION_OVERS, confidenceFor, FIELDING_KEYS, FIELDING_LABELS, captainsBowler, suggestStrategy, TARGET_LENGTHS, TARGET_LINES, type TargetArea, type TargetLength, type TargetLine, FRONT_FOOT_KEYS, BACK_FOOT_KEYS, FRONT_FOOT_LABELS, BACK_FOOT_LABELS,
  type BallRecord, type BattingApproach, type FieldName, type MatchState, type NextOverOptions, type Player, type Stance, type Team,
  type Tempo, type TechnicalAttributes, type Vec3,
  displayName,
} from '../src/engine/index.ts';

const $ = (id: string) => document.getElementById(id)!;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const opts = (list: [string, string][], v?: string) => list.map(([k, l]) => `<option value="${esc(k)}"${k === v ? ' selected' : ''}>${esc(l)}</option>`).join('');
const oversStr = (balls: number) => `${Math.floor(balls / 6)}${balls % 6 ? `.${balls % 6}` : ''}`;

const ATTR_NAMES: Record<keyof TechnicalAttributes, string> = {
  control: 'Control', pace: 'Pace', bounce: 'Bounce', seam: 'Seam', yorker: 'Yorker', bouncer: 'Bouncer', outswing: 'Outswing',
  inswing: 'Inswing', legCutter: 'Leg cutter', offCutter: 'Off cutter', slowerBall: 'Slower ball', spin: 'Spin', flight: 'Flight',
  legBreak: 'Leg break', wrongUn: "Wrong'un", slider: 'Slider', offBreak: 'Off break', doosra: 'Doosra', armBall: 'Arm ball', topSpinner: 'Top spinner',
} as Record<keyof TechnicalAttributes, string>;

// ---------------------------------------------------------------- state
interface BatOrders { mode: 'approach' | 'target'; approach: BattingApproach; target: number; byBowler: Record<string, string>; stance: Stance | 'own' }
interface BowlOrders { next: string; plans: Record<string, string>; areas: Record<string, TargetArea>; field: string }
const newBat = (): BatOrders => ({ mode: 'approach', approach: 'natural', target: 3, byBowler: {}, stance: 'own' });
const newBowl = (): BowlOrders => ({ next: 'captain', plans: {}, areas: {}, field: 'captain' });

let seed = 1;
let pitchName = 'Balanced (day 1)';
let managed = 0;
let match: MatchState;
/** An over that has been bowled but is still being revealed ball by ball. */
let pending: { next: MatchState; shown: number } | null = null;
let batOrders = newBat();
let bowlOrders = newBowl();
let busy = false;
let watchTimer = 0;
let scTab = 0;
let open = new Set<string>();
/** Every ball shown so far, for the wagon wheel. */
let wagon: { innings: number; end: Vec3; from: Vec3; runs: number; edge: boolean }[] = [];
let lastBall: BallRecord | null = null;
let anim = 0;

function startMatch() {
  stopWatch();
  const teams = generateFiveAside(seed);
  match = newMatch(teams, PITCH_PRESETS[pitchName], DEFAULT_WEATHER, seed * 7 + 3);
  pending = null; wagon = []; lastBall = null; scTab = 0; open = new Set();
  batOrders = newBat(); bowlOrders = newBowl();
  $('subtitle').textContent = `${teams[0].name} v ${teams[1].name}: five-a-side, one innings each, ${pitchName.toLowerCase()} pitch.`;
  ($('manage') as HTMLSelectElement).innerHTML = opts(teams.map((t, i) => [String(i), t.name] as [string, string]), String(managed));
  renderAll();
}

const teamIndex = (s: MatchState, t: Team) => s.teams.indexOf(t);

function orders(s: MatchState): NextOverOptions {
  const o: NextOverOptions = {};
  if (teamIndex(s, battingSide(s)) === managed) {
    const base: Tempo = batOrders.mode === 'target' ? { targetRunRate: batOrders.target } : { approach: batOrders.approach };
    const byBowler: Record<string, Tempo> = {};
    for (const [name, v] of Object.entries(batOrders.byBowler)) if (v) byBowler[name] = v.startsWith('rr:') ? { targetRunRate: Number(v.slice(3)) } : { approach: v as BattingApproach };
    o.batting = { tempo: base, tempoByBowler: byBowler, stance: batOrders.stance };
  }
  if (teamIndex(s, bowlingSide(s)) === managed) {
    o.bowling = {
      nextBowlerId: bowlOrders.next === 'captain' ? undefined : bowlOrders.next,
      strategyById: Object.fromEntries(Object.entries(bowlOrders.plans).filter(([, v]) => v)),
      areaById: Object.fromEntries(Object.entries(bowlOrders.areas).filter(([id, a]) => (a.length || a.line) && bowlOrders.plans[id] === 'Standard Test plan')),
      field: bowlOrders.field === 'captain' ? { mode: 'captain' } : { mode: 'preset', name: bowlOrders.field as FieldName },
    };
  }
  return o;
}

/** Bowl one over (committing any over still being revealed first). */
function bowlOver(): MatchState {
  if (pending) commitPending();
  const prev = match;
  const next = playNextOver(match, orders(match));
  addWagon(prev, next, next.lastOver?.balls.length ?? 0, 0);
  match = next;
  if (bowlOrders.next !== 'captain') bowlOrders.next = 'captain'; // a one-over order
  return prev;
}
function addWagon(prev: MatchState, next: MatchState, upto: number, from: number) {
  const balls = next.lastOver?.balls ?? [];
  for (let i = from; i < upto; i++) {
    const b = balls[i];
    lastBall = b;
    const s = b.shot.samples;
    if (b.outcome.runs > 0 && s.length && b.shot.contactPoint) {
      const end = b.outcome.fielding?.at ?? s[s.length - 1].p;
      wagon.push({ innings: prev.inningsNo, end, from: b.shot.contactPoint, runs: b.outcome.runs, edge: b.shot.contact !== 'middle' });
    }
  }
}
function commitPending() {
  if (!pending) return;
  addWagon(match, pending.next, pending.next.lastOver!.balls.length, pending.shown);
  match = pending.next;
  pending = null;
  if (bowlOrders.next !== 'captain') bowlOrders.next = 'captain';
}

/** Reveal the next ball: bowl a fresh over if none is in progress. */
function nextBall() {
  if (match.result && !pending) return;
  if (!pending) {
    const next = playNextOver(match, orders(match));
    pending = { next, shown: 0 };
  }
  const balls = pending.next.lastOver!.balls;
  addWagon(match, pending.next, pending.shown + 1, pending.shown);
  pending.shown++;
  if (pending.shown >= balls.length) commitPending();
  renderAll(true);
  animateBall();
}

function stopWatch() { if (watchTimer) { clearTimeout(watchTimer); watchTimer = 0; } setBusy(''); }
function watchOver() {
  if (watchTimer) return stopWatch();
  if (match.result && !pending) return;
  ($('bWatch') as HTMLButtonElement).textContent = 'Stop watching';
  const step = () => {
    nextBall();
    const lb = lastBall as BallRecord | null;
    if (lb?.outcome.wicket) { watchTimer = 0; ($('bWatch') as HTMLButtonElement).textContent = 'Watch next over'; setBusy(`Wicket! ${lb.outcome.wicket?.batter ?? lb.striker} is out. Paused.`); return; }
    if (pending) watchTimer = window.setTimeout(step, 2200);
    else { watchTimer = 0; ($('bWatch') as HTMLButtonElement).textContent = 'Watch next over'; }
  };
  step();
  // A one-ball over can't happen, but guard the label anyway.
  if (!pending && !watchTimer) ($('bWatch') as HTMLButtonElement).textContent = 'Watch next over';
}

async function simulate(n: number, untilWicket = false) {
  if (busy) return;
  stopWatch();
  busy = true;
  setButtons();
  const startInnings = match.inningsNo;
  let why = '';
  for (let i = 0; i < n; i++) {
    if (match.result) break;
    setBusy(`Simulating over ${i + 1} of ${n}…`);
    await new Promise((r) => setTimeout(r, 0));
    if (pending) commitPending();
    const prev = match;
    const next = playNextOver(match, orders(match));
    if (bowlOrders.next !== 'captain') bowlOrders.next = 'captain';
    const balls = next.lastOver?.balls ?? [];
    const w = balls.findIndex((b) => b.outcome.wicket);
    if (w >= 0) {
      // Stop on the wicket ball: the rest of the over waits to be revealed.
      addWagon(prev, next, w + 1, 0);
      if (w + 1 >= balls.length) match = next; else pending = { next, shown: w + 1 };
      const b = balls[w];
      why = `Wicket! ${b.outcome.wicket?.batter ?? b.striker} is out (${b.label}).${w + 1 < balls.length ? ' The rest of the over is still to come.' : ''}`;
      renderAll(true);
      break;
    }
    addWagon(prev, next, balls.length, 0);
    match = next;
    renderAll(true);
    if (match.result) { why = 'Match over.'; break; }
    if (match.inningsNo !== startInnings) { why = 'End of the innings: stopped for the change of innings.'; break; }
    if (atSessionEnd(match)) { why = `End of the session: ${sessionName(match)}.`; break; }
  }
  busy = false;
  if (!why && untilWicket && !match.result) why = `No wicket in ${n} overs.`;
  setBusy(why);
  setButtons();
  renderAll();
}
function sessionName(s: MatchState) {
  const inDay = s.matchOvers % (3 * SESSION_OVERS);
  return inDay === SESSION_OVERS ? 'lunch' : inDay === 2 * SESSION_OVERS ? 'tea' : 'stumps';
}
function setBusy(t: string) { $('busy').textContent = t; }
function setButtons() {
  const done = !!match.result && !pending;
  for (const id of ['bBall', 'bWatch', 'bOver', 'b5', 'bN', 'bW', 'bNew', 'bRand']) ($(id) as HTMLButtonElement).disabled = busy || (done && !['bNew', 'bRand'].includes(id));
}

// ---------------------------------------------------------------- what's on screen
/** The score as the viewer has seen it (part-way through an over if revealing). */
function viewState() {
  const s = match;
  let runs = s.innings.runs, wkts = s.innings.wickets, balls = 0;
  let shownBalls: BallRecord[] = [];
  if (pending) {
    shownBalls = pending.next.lastOver!.balls.slice(0, pending.shown);
    for (const b of shownBalls) { runs += b.outcome.runs + b.outcome.extras; if (b.outcome.wicket) wkts++; if (b.outcome.legal) balls++; }
  }
  return { runs, wkts, legal: s.innings.overs * 6 + balls, shownBalls };
}

function renderBoard() {
  const s = match;
  const v = viewState();
  const bat = battingSide(s);
  const sum = s.summaries[s.inningsNo];
  const inningsOverJustNow = !pending && s.inningsNo === 1 && s.innings.overs === 0 && s.summaries.length === 2;
  $('tot').innerHTML = `${esc(bat.name)} ${v.runs}/${v.wkts} <small>(${oversStr(v.legal)} ov)</small>`;
  const rr = v.legal ? (v.runs / v.legal) * 6 : 0;
  let sub = `Run rate ${rr.toFixed(2)}`;
  if (s.inningsNo === 1) {
    const target = s.summaries[0].runs + 1;
    sub = `Target ${target}. Need ${Math.max(0, target - v.runs)} more. ${sub}`;
  } else sub += `. ${esc(bowlingSide(s).name)} bat next.`;
  if (inningsOverJustNow) sub = `${esc(s.teams[s.summaries[0].battingTeam].name)} made ${s.summaries[0].runs}/${s.summaries[0].wickets}. ` + sub;
  $('totSub').innerHTML = sub;
  $('result').textContent = !pending && s.result ? s.result : '';

  // At the crease (the striker first) and the bowler.
  const card = pending ? cardAfter(pending.next, pending.shown) : sum.card;
  const crease = pending ? creaseAfter(pending.next, pending.shown) : s.innings.atCrease.map((b) => b.name);
  const rows: string[] = [];
  crease.forEach((n, i) => {
    const c = card[n];
    const pl = bat.players.find((p) => p.name === n);
    const eyeIn = Math.round(confidenceFor(pl?.form, c?.balls ?? 0) * 100);
    rows.push(`<span class="${i === 0 ? 'on' : ''}">${esc(n)} <span style="color:var(--mute);font-size:13px" title="How set they are: grows with balls faced, starts higher for batters in form">eye in ${eyeIn}%</span></span><span>${c ? `${c.runs} (${c.balls})` : '0 (0)'}</span>`);
  });
  if (pending) {
    const name = pending.next.lastOver!.balls[0].bowler;
    const f = { ...(sum.figures[name] ?? { balls: 0, maidens: 0, runs: 0, wickets: 0 }) };
    for (const b of v.shownBalls) { if (b.outcome.legal) f.balls++; f.runs += b.outcome.runs + b.outcome.extras; if (b.outcome.wicket) f.wickets++; }
    rows.push(`<span style="color:var(--mute)">Bowling: ${esc(name)}</span><span style="color:var(--mute)">${oversStr(f.balls)}-${f.maidens}-${f.runs}-${f.wickets}</span>`);
  } else if (s.lastOver && !s.result && s.innings.overs > 0) {
    const lb = s.lastOver.balls[0]?.bowler;
    const f = lb ? sum.figures[lb] : undefined;
    if (lb && f) rows.push(`<span style="color:var(--mute)">Last over: ${esc(lb)}</span><span style="color:var(--mute)">${oversStr(f.balls)}-${f.maidens}-${f.runs}-${f.wickets}</span>`);
  }
  $('crease').innerHTML = s.result && !pending ? '' : rows.join('');

  // This over, ball by ball.
  const balls = pending ? v.shownBalls : s.lastOver?.balls ?? [];
  $('overDots').innerHTML = balls.map((b) => {
    const o = b.outcome;
    const t = o.wicket ? 'W' : o.extras ? `${o.extras + o.runs}${o.legal ? 'lb' : 'x'}` : o.runs ? String(o.runs) : '•';
    return `<span class="${o.wicket ? 'w' : o.boundary ? 'b' : o.extras ? 'x' : ''}" title="${esc(b.label)}">${t}</span>`;
  }).join('');

  const c = matchClock(s);
  const bowlP = bowlingSide(s).players;
  const fresh = bowlP.map((p) => `${esc(p.name.split(' ').pop()!)} ${Math.round((s.condition[p.id]?.energy ?? 1) * 100)}%`).join(', ');
  $('clock').innerHTML = [
    ['Day and session', `Day ${c.day}, session ${c.session} (${c.toBreak} overs to ${c.session === 1 ? 'lunch' : c.session === 2 ? 'tea' : 'stumps'})`],
    ['Ball', `${c.ballAge} overs old${c.newBallDue ? ', new ball due' : ''}`],
    ['Bowlers\u2019 energy', fresh],
  ].map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
}

/** The batting card part-way through a pending over: rebuilt from the balls. */
function cardAfter(next: MatchState, shown: number) {
  const card: Record<string, { runs: number; balls: number }> = {};
  const base = match.summaries[match.inningsNo].card;
  for (const [k, c] of Object.entries(base)) card[k] = { runs: c.runs, balls: c.balls };
  for (const b of next.lastOver!.balls.slice(0, shown)) {
    const c = (card[b.striker] ??= { runs: 0, balls: 0 });
    c.runs += b.outcome.runs;
    if (b.outcome.legal) c.balls++;
  }
  return card;
}
/** Who's at the crease after `shown` balls of the pending over (striker first). */
function creaseAfter(next: MatchState, shown: number): string[] {
  const balls = next.lastOver!.balls;
  if (shown >= balls.length) return next.innings.atCrease.map((b) => b.name);
  let pair = match.innings.atCrease.map((b) => b.name);
  const toCome = match.innings.toCome.map((b) => b.name);
  for (const b of balls.slice(0, shown)) if (b.outcome.wicket) { const gone = b.outcome.wicket.batter ?? b.striker; pair = pair.map((n) => (n === gone ? toCome.shift() ?? n : n)); }
  const striker = balls[shown].striker;
  return [striker, ...pair.filter((n) => n !== striker)].slice(0, 2);
}

function renderCommentary(flash = false) {
  const log = pending ? pending.next.log.slice(0, match.log.length + pending.shown) : match.log;
  const items: string[] = [];
  const from = Math.max(0, log.length - 400);
  let lastInnings = -1;
  const out: string[] = [];
  for (let i = from; i < log.length; i++) {
    const l = log[i];
    if (l.innings !== lastInnings) {
      lastInnings = l.innings;
      const team = match.teams[match.summaries[l.innings]?.battingTeam ?? (l.innings === 0 ? match.battingFirst : 1 - match.battingFirst)];
      out.push(`<li class="inn">${esc(team.name)} innings</li>`);
    }
    const cls = l.wicket ? 'w' : l.boundary ? 'b4' : '';
    const rn = l.wicket ? 'W' : l.extras ? `${l.runs + l.extras}x` : l.runs ? String(l.runs) : '•';
    out.push(`<li class="${cls}${flash && i >= log.length - (pending ? 1 : 6) ? ' new' : ''}"><span class="lb">${esc(l.label)}</span><span class="rn">${rn}</span><span>${esc(l.text.startsWith(l.label + ' ') ? l.text.slice(l.label.length + 1) : l.text)}</span></li>`);
    if (l.endOfOver && !(pending && i === log.length - 1 && pending.shown < pending.next.lastOver!.balls.length)) out.push(`<li class="eo">${esc(l.endOfOver)}</li>`);
  }
  items.push(...out.reverse());
  $('comm').innerHTML = items.join('') || '<li class="eo">Play has not started. Use the buttons above to bowl the first ball.</li>';
}

function renderScorecards() {
  const s = pending ? pending.next : match;
  const tabs = s.summaries.map((x, i) => `<button aria-pressed="${i === scTab}" data-sc="${i}">${esc(s.teams[x.battingTeam].name)} innings</button>`).join('');
  $('scTabs').innerHTML = tabs;
  const sum = s.summaries[Math.min(scTab, s.summaries.length - 1)];
  if (!sum) return;
  const bat = s.teams[sum.battingTeam];
  const byName = new Map(bat.players.map((p) => [p.name, p]));
  const batRows = sum.order.map((n) => {
    const c = sum.card[n];
    const isIn = (s.inningsNo === s.summaries.indexOf(sum)) && s.innings.atCrease.some((b) => b.name === n) && !s.result;
    const how = c?.out ?? (isIn ? 'not out' : c ? 'not out' : 'did not bat');
    const sr = c && c.balls ? ((c.runs / c.balls) * 100).toFixed(0) : '';
    const cap = byName.get(n)?.id === bat.captainId ? ' <span class="capt">C</span>' : '';
    return `<tr><td>${esc(n)}${cap}<span class="role">${esc(how)}</span></td><td class="r">${c?.runs ?? ''}</td><td class="r">${c?.balls ?? ''}</td><td class="r">${c?.fours ?? ''}</td><td class="r">${c?.sixes ?? ''}</td><td class="r">${sr}</td></tr>`;
  }).join('');
  const batRuns = Object.values(sum.card).reduce((a, c) => a + c.runs, 0);
  const extras = sum.runs - batRuns;
  const bowlRows = sum.bowlingOrder.map((n) => {
    const f = sum.figures[n];
    return `<tr><td>${esc(n)}</td><td class="r">${oversStr(f.balls)}</td><td class="r">${f.maidens}</td><td class="r">${f.runs}</td><td class="r">${f.wickets}</td><td class="r">${f.balls ? ((f.runs / f.balls) * 6).toFixed(2) : ''}</td></tr>`;
  }).join('');
  $('scorecard').innerHTML = `
    <table class="sheet"><thead><tr><th>Batter</th><th class="r">R</th><th class="r">B</th><th class="r">4s</th><th class="r">6s</th><th class="r">SR</th></tr></thead><tbody>${batRows}
    <tr><td>Extras</td><td class="r">${extras}</td><td colspan="4"></td></tr>
    <tr><td><b>Total</b></td><td class="r"><b>${sum.runs}/${sum.wickets}</b></td><td colspan="4" class="r">${oversStr(sum.overs * 6 + 0)} overs</td></tr></tbody></table>
    <p class="note">Fall of wickets: ${sum.fallOfWickets.length ? sum.fallOfWickets.map(esc).join('; ') : 'none yet'}</p>
    <table class="sheet"><thead><tr><th>Bowler</th><th class="r">O</th><th class="r">M</th><th class="r">R</th><th class="r">W</th><th class="r">Econ</th></tr></thead><tbody>${bowlRows || '<tr><td colspan="6">Yet to bowl</td></tr>'}</tbody></table>`;
}

const band = (v: number) => (v <= 5 ? 'a1' : v <= 10 ? 'a2' : v <= 15 ? 'a3' : 'a4');
const attr = (label: string, v: number) => `<div><span>${esc(label)}</span><span class="${band(v)}">${v}</span></div>`;

function renderSheets() {
  const s = match;
  $('sheets').innerHTML = s.teams.map((t, ti) => {
    const order = battingOrder(t);
    const rows = order.map((p) => {
      const isOpen = open.has(p.id);
      const cap = p.id === t.captainId ? ' <span class="capt">C</span>' : '';
      const energy = s.condition[p.id]?.energy ?? 1;
      const style = `${p.batHand === 'right' ? 'RHB' : 'LHB'}, ${p.bowlArm === 'right' ? 'right' : 'left'}-arm ${BOWLER_STYLE_LABELS[p.bowlStyle].toLowerCase()}`;
      const detail = isOpen ? `<tr><td colspan="3"><div class="attrs">
        <div style="display:block"><h3>Batting</h3>${attr('Technique', p.batting.technique)}${attr('Footwork', p.batting.footwork)}
          <h3>Front foot</h3>${FRONT_FOOT_KEYS.map((k) => attr(FRONT_FOOT_LABELS[k], p.batting.shots.frontFoot[k])).join('')}
          <h3>Back foot</h3>${BACK_FOOT_KEYS.map((k) => attr(BACK_FOOT_LABELS[k], p.batting.shots.backFoot[k])).join('')}</div>
        <div style="display:block"><h3>Bowling (${esc(BOWLER_STYLE_LABELS[p.bowlStyle].toLowerCase())})</h3>${bowlingAttrsFor(p.bowlStyle).map((k) => attr(ATTR_NAMES[k] ?? k, p.bowling[k])).join('')}</div>
        <div style="display:block"><h3>Fielding (${esc(p.role.fielding.toLowerCase())})</h3>${FIELDING_KEYS.map((k) => attr(FIELDING_LABELS[k], p.fielding[k])).join('')}</div>
        <div style="display:block"><h3>Mental</h3>${MENTAL_KEYS.map((k) => attr(MENTAL_LABELS[k], p.mental[k])).join('')}</div>
        <div style="display:block"><h3>Physical</h3>${attr('Running speed', p.physical.runningSpeed)}${attr('Strength', p.physical.strength)}${attr('Stamina', p.physical.stamina)}
          <div><span>Height</span><span>${p.heightM.toFixed(2)} m</span></div><div><span>Age</span><span>${p.age}</span></div><div><span>Form</span><span class="${band(p.form)}">${p.form}</span></div><div><span>Stance</span><span>${stanceOf(p)}</span></div></div>
      </div></td></tr>` : '';
      return `<tr><td><button class="pl" data-pl="${p.id}" aria-expanded="${isOpen}">${esc(displayName(p))}</button>${cap}<span class="role">${esc(p.role.label)}</span><span class="role">${esc(style)}. In the field: ${esc(p.role.fielding.toLowerCase())}</span></td>
        <td class="r">${p.ca}</td><td class="r"><span class="energy" title="Energy ${Math.round(energy * 100)}%"><i style="width:${Math.round(energy * 100)}%"></i></span></td></tr>${detail}`;
    }).join('');
    return `<div class="card"><h2>${esc(t.name)}${ti === managed ? ' (your side)' : ''}</h2>
      <table class="sheet"><thead><tr><th>Player and role (tap for attributes)</th><th class="r">CA</th><th class="r">Energy</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }).join('');
}

function renderOrders() {
  const s = match;
  const batIdx = teamIndex(s, battingSide(s));
  const approaches = Object.entries(APPROACH_LABELS) as [string, string][];
  const opp = s.teams[1 - managed];
  const mine = s.teams[managed];
  const batting = batIdx === managed;
  const oppBowlers = opp.players;
  $('batOrders').innerHTML = `<h2>Batting orders${batting ? '' : ' (when you bat)'}</h2>
    <div class="sel"><label for="oMode">Approach</label><select id="oMode">${opts([...approaches.map(([k, l]) => [`a:${k}`, l] as [string, string]), ['target', 'Target run rate']], batOrders.mode === 'target' ? 'target' : `a:${batOrders.approach}`)}</select></div>
    ${batOrders.mode === 'target' ? `<div class="ctl"><label for="oRR">Target run rate (runs an over)</label><input type="range" id="oRR" min="1" max="6" step="0.25" value="${batOrders.target}"><output>${batOrders.target.toFixed(2)}</output></div>` : ''}
    <div class="sel"><label for="oStance">Stance at the crease</label><select id="oStance">${opts([['own', 'Each batter\u2019s own preference'], ['deep', 'Deep in the crease'], ['balanced', 'Balanced'], ['forward', 'In front of the crease']], batOrders.stance)}</select></div>
    <p class="cap">Against each bowler</p>
    ${oppBowlers.map((p) => `<div class="order-row"><span>${esc(p.name)} <span class="role" style="display:block;color:var(--mute);font-size:12px">${esc(p.role.bowling || p.role.label)}</span></span><select data-tb="${esc(p.name)}" aria-label="Approach against ${esc(p.name)}">${opts([['', 'As above'], ...approaches, ['rr:2', 'Target 2 an over'], ['rr:4', 'Target 4 an over']], batOrders.byBowler[p.name] ?? '')}</select></div>`).join('')}
    <p class="note">Batters still put away bad balls and won't throw their wicket away chasing a target, depending on their Decisions, Teamwork and Aggression.</p>`;

  const bowling = !batting;
  const fieldList: [string, string][] = [['captain', `Captain decides (${mine.players.find((p) => p.id === mine.captainId)?.name ?? ''})`], ...Object.keys(FIELDS).map((k) => [k, k] as [string, string])];
  const eligible = mine.players.filter((p) => p.id !== s.lastBowlerId);
  $('bowlOrders').innerHTML = `<h2>Bowling orders${bowling ? '' : ' (when you bowl)'}</h2>
    <div class="sel"><label for="oNext">Next over</label><select id="oNext">${opts([['captain', 'Captain\u2019s choice'], ...eligible.map((p) => [p.id, `${p.name} (${Math.round((s.condition[p.id]?.energy ?? 1) * 100)}% energy)`] as [string, string])], bowlOrders.next)}</select></div>
    <div class="sel"><label for="oField">Field</label><select id="oField">${opts(fieldList, bowlOrders.field)}</select></div>
    <p class="cap">Plan for each bowler</p>
    ${mine.players.map((p) => {
      const list = strategiesFor(asBowler(p)).map((x) => [x.name, x.name] as [string, string]);
      return `<div class="order-row"><span>${esc(p.name)}<span class="role" style="display:block;color:var(--mute);font-size:12px">${esc(isSpin(p.bowlStyle) ? 'spin' : 'pace')}</span></span><select data-plan="${p.id}" aria-label="Plan for ${esc(p.name)}">${opts([['', 'Captain\u2019s plan'], ...list], bowlOrders.plans[p.id] ?? '')}</select></div>`;
    }).join('')}
    <p class="note">"Next over" applies to one over, then the captain takes over again. Bowlers with low Teamwork may still go off the plan.</p>`;
}

/** Who bowls next, and the orders for that over, before it starts. */
function renderPreview() {
  const s = match;
  const el = $('preview');
  if (pending || s.result) { el.hidden = true; return; }
  el.hidden = false;
  const side = bowlingSide(s);
  const ordered = bowlOrders.next !== 'captain' && teamIndex(s, side) === managed ? side.players.find((p) => p.id === bowlOrders.next) : undefined;
  const p = ordered ?? captainsBowler(s);
  const sum = s.summaries[s.inningsNo];
  const f = sum.figures[p.name];
  const energy = Math.round((s.condition[p.id]?.energy ?? 1) * 100);
  const bw = asBowler(p);
  const captainPlan = suggestStrategy(matchClock(s).ballAge, bw);
  const t = p.bowling;
  const keys = isSpin(p.bowlStyle) ? (['control', 'spin', 'flight'] as const) : (['control', 'pace', 'seam'] as const);
  const strengths = keys.map((k) => `${ATTR_NAMES[k]} ${t[k]}`).join(', ');
  const who = `<div class="who"><span>Next over (${s.innings.overs + 1})</span><b>${esc(p.name)}</b>
    <span>${esc(p.role.bowling || p.role.label)}, ${p.bowlArm}-arm ${esc(BOWLER_STYLE_LABELS[p.bowlStyle].toLowerCase())}</span>
    <span>${strengths}. Energy ${energy}%.</span>
    <span>${f ? `So far ${oversStr(f.balls)}-${f.maidens}-${f.runs}-${f.wickets}` : 'Yet to bowl'}. ${ordered ? 'Your choice.' : 'Captain\u2019s choice.'}</span></div>`;
  let ctl = '';
  if (teamIndex(s, side) === managed) {
    const plan = bowlOrders.plans[p.id] ?? '';
    const list = strategiesFor(bw).map((x) => [x.name, x.name] as [string, string]);
    const area = bowlOrders.areas[p.id] ?? {};
    const standard = plan === 'Standard Test plan';
    ctl = `<div><div class="sel"><label for="pvPlan">Plan for this bowler</label><select id="pvPlan" data-id="${p.id}">${opts([['', `Captain\u2019s plan (${captainPlan})`], ...list], plan)}</select></div>
      ${standard ? `<div class="two" style="gap:8px"><div class="sel"><label for="pvLen">Length</label><select id="pvLen" data-id="${p.id}">${opts([['', 'As the plan'], ...Object.entries(TARGET_LENGTHS).map(([k, [l]]) => [k, l] as [string, string])], area.length ?? '')}</select></div>
        <div class="sel"><label for="pvLine">Line</label><select id="pvLine" data-id="${p.id}">${opts([['', 'As the plan'], ...Object.entries(TARGET_LINES).map(([k, [l]]) => [k, l] as [string, string])], area.line ?? '')}</select></div></div>` : '<p class="note">Choose the Standard Test plan to give the bowler a rough area to target.</p>'}</div>`;
  } else {
    const tb = batOrders.byBowler[p.name] ?? '';
    const approaches = Object.entries(APPROACH_LABELS) as [string, string][];
    ctl = `<div><div class="sel"><label for="pvTempo">Your batters against ${esc(p.name)}</label><select id="pvTempo" data-name="${esc(p.name)}">${opts([['', 'As the general orders'], ...approaches, ['rr:2', 'Target 2 an over'], ['rr:4', 'Target 4 an over']], tb)}</select></div></div>`;
  }
  el.innerHTML = `<div class="pv">${who}${ctl}</div>`;
}

function renderAll(flash = false) {
  renderPreview();
  renderBoard();
  renderCommentary(flash);
  renderScorecards();
  renderSheets();
  renderOrders();
  drawGround(1e9);
  setButtons();
}

// ---------------------------------------------------------------- the ground
/** Wagon wheel colours by runs: 1 white, 2 sky blue, 3 green, 4 gold, 6 pink. */
const RUN_COLOURS: Record<number, string> = { 1: '#f3f1e8', 2: '#7cc4ff', 3: '#7fd69a', 4: '#ffd34d', 5: '#ffd34d', 6: '#ff6b9a' };
function fit(c: HTMLCanvasElement) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = c.clientWidth, h = c.clientHeight;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
  const g = c.getContext('2d')!;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { g, w, h };
}
function drawGround(t: number) {
  const c = $('ground') as HTMLCanvasElement;
  if (!c.clientWidth) return;
  const { g, w, h } = fit(c);
  const cx = w / 2, cy = h / 2, R = 68;
  const k = (Math.min(w, h) / 2 - 8) / R;
  const mid = BATTER_STUMPS_X / 2;
  // Looking from behind the bowler: the batter's end at the bottom. Mirror for
  // left-handers so the off side is always on the same side of the screen.
  const off = lastBall && lastBall.strikerHand === 'left' ? -1 : 1;
  const X = (p: Vec3): [number, number] => [cx + off * p.y * k, cy + (p.x - mid) * k];
  g.clearRect(0, 0, w, h);
  g.fillStyle = '#2d5a3c';
  g.beginPath(); g.arc(cx, cy, 65 * k, 0, Math.PI * 2); g.fill();
  g.strokeStyle = 'rgba(255,255,255,0.8)'; g.lineWidth = 1.5; g.stroke();
  g.strokeStyle = 'rgba(255,255,255,0.25)'; g.setLineDash([4, 4]);
  g.beginPath(); g.arc(cx, cy, 27.4 * k, 0, Math.PI * 2); g.stroke(); g.setLineDash([]);
  const a = X({ x: 0, y: -1.5, z: 0 }), b = X({ x: BATTER_STUMPS_X, y: 1.5, z: 0 });
  g.fillStyle = '#c9b27a';
  g.fillRect(Math.min(a[0], b[0]), a[1], Math.abs(b[0] - a[0]), b[1] - a[1]);
  // Wagon wheel for the innings being shown.
  const inn = pending ? match.inningsNo : match.inningsNo;
  for (const s of wagon) {
    if (s.innings !== inn) continue;
    const p0 = X(s.from), p1 = X(s.end);
    // Each shot is drawn for a right-hander's view regardless; good enough for a summary.
    g.strokeStyle = RUN_COLOURS[Math.min(s.runs, 6)] ?? RUN_COLOURS[1];
    g.globalAlpha = s.edge ? 0.55 : 0.9;
    g.lineWidth = s.runs >= 4 ? 2 : 1.3;
    g.beginPath(); g.moveTo(p0[0], p0[1]); g.lineTo(p1[0], p1[1]); g.stroke();
  }
  g.globalAlpha = 1;
  // Legend.
  g.font = '12px Barlow, sans-serif'; g.textAlign = 'left';
  [[1, '1'], [2, '2'], [3, '3'], [4, '4'], [6, '6']].forEach(([r, l], i) => {
    const x = 10 + i * 34, y = 16;
    g.fillStyle = RUN_COLOURS[r as number]; g.fillRect(x, y - 8, 14, 4);
    g.fillStyle = 'rgba(255,255,255,0.85)'; g.fillText(String(l), x + 17, y - 2);
  });
  // Field and the last ball.
  if (lastBall) {
    const hot = lastBall.outcome.fielding?.fielder ?? '';
    g.font = '11px Barlow, sans-serif'; g.textAlign = 'center';
    for (const f of lastBall.fielders) {
      const p = X(f.p);
      const isHot = f.name === hot;
      g.fillStyle = isHot ? '#ffd34d' : '#f3f1e8';
      g.beginPath(); g.arc(p[0], p[1], isHot ? 6 : 4.5, 0, Math.PI * 2); g.fill();
      const cordon = f.keeper || f.name.includes('slip');
      if (!cordon || isHot) { g.fillStyle = isHot ? '#ffd34d' : 'rgba(255,255,255,0.75)'; labelFielder(g, f, p[0], p[1], cx); }
    }
    const s = lastBall.shot.samples;
    if (s.length) {
      const t0 = s[0].t;
      const pts = s.filter((q) => q.t - t0 <= t).map((q) => X(q.p));
      g.strokeStyle = '#ffffff'; g.lineWidth = 2.2;
      g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.stroke();
      const cur = pts[pts.length - 1];
      if (cur) { g.fillStyle = '#d4202c'; g.beginPath(); g.arc(cur[0], cur[1], 4.5, 0, Math.PI * 2); g.fill(); }
    }
    g.fillStyle = 'rgba(255,255,255,0.85)'; g.font = '13px Barlow, sans-serif';
    g.fillText('off side', w - 34, cy); g.fillText('leg side', 34, cy);
    g.fillText(`Last ball: ${lastBall.label}, ${lastBall.striker}`, cx, h - 8);
  }
}
function animateBall() {
  cancelAnimationFrame(anim);
  if (!lastBall || !lastBall.shot.samples.length || matchMedia('(prefers-reduced-motion: reduce)').matches) { drawGround(1e9); return; }
  const s = lastBall.shot.samples;
  const dur = Math.min(2.5, s[s.length - 1].t - s[0].t);
  const start = performance.now();
  const frame = (now: number) => {
    const t = (now - start) / 1000;
    drawGround(t);
    if (t < dur) anim = requestAnimationFrame(frame);
  };
  anim = requestAnimationFrame(frame);
}

// ---------------------------------------------------------------- wiring
function init() {
  ($('pitch') as HTMLSelectElement).innerHTML = opts(Object.keys(PITCH_PRESETS).map((k) => [k, k] as [string, string]), pitchName);
  $('pitch').addEventListener('change', (e) => { pitchName = (e.target as HTMLSelectElement).value; });
  $('manage').addEventListener('change', (e) => { managed = Number((e.target as HTMLSelectElement).value); renderOrders(); renderSheets(); renderPreview(); });
  $('seed').addEventListener('change', (e) => { seed = Math.max(1, Math.floor(Number((e.target as HTMLInputElement).value) || 1)); });
  $('bNew').addEventListener('click', () => { seed = Math.max(1, Math.floor(Number(($('seed') as HTMLInputElement).value) || 1)); startMatch(); });
  $('bRand').addEventListener('click', () => { seed = 1 + Math.floor(Math.random() * 99999); ($('seed') as HTMLInputElement).value = String(seed); startMatch(); });
  $('bBall').addEventListener('click', () => { stopWatch(); nextBall(); });
  $('bWatch').addEventListener('click', watchOver);
  $('bOver').addEventListener('click', () => { stopWatch(); simulate(1); });
  $('b5').addEventListener('click', () => simulate(5));
  $('bW').addEventListener('click', () => simulate(90, true));
  $('bN').addEventListener('click', () => simulate(Math.max(1, Math.min(90, Math.floor(Number(($('nOvers') as HTMLInputElement).value) || 1)))));
  $('scTabs').addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest('[data-sc]'); if (b) { scTab = Number(b.getAttribute('data-sc')); renderScorecards(); } });
  $('sheets').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('[data-pl]');
    if (!b) return;
    const id = b.getAttribute('data-pl')!;
    if (open.has(id)) open.delete(id); else open.add(id);
    renderSheets();
    (document.querySelector(`[data-pl="${id}"]`) as HTMLElement | null)?.focus();
  });
  $('batOrders').addEventListener('change', (e) => {
    const el = e.target as HTMLSelectElement | HTMLInputElement;
    if (el.id === 'oMode') {
      if (el.value === 'target') batOrders.mode = 'target';
      else { batOrders.mode = 'approach'; batOrders.approach = el.value.slice(2) as BattingApproach; }
      renderOrders();
    } else if (el.id === 'oStance') batOrders.stance = el.value as Stance | 'own';
    else if (el.dataset.tb) { batOrders.byBowler[el.dataset.tb] = el.value; renderPreview(); }
  });
  $('batOrders').addEventListener('input', (e) => {
    const el = e.target as HTMLInputElement;
    if (el.id === 'oRR') { batOrders.target = Number(el.value); (el.nextElementSibling as HTMLOutputElement).textContent = batOrders.target.toFixed(2); }
  });
  $('bowlOrders').addEventListener('change', (e) => {
    const el = e.target as HTMLSelectElement;
    if (el.id === 'oNext') bowlOrders.next = el.value;
    else if (el.id === 'oField') bowlOrders.field = el.value;
    else if (el.dataset.plan) bowlOrders.plans[el.dataset.plan] = el.value;
    renderPreview();
  });
  $('preview').addEventListener('change', (e) => {
    const el = e.target as HTMLSelectElement;
    const id = el.dataset.id;
    if (el.id === 'pvPlan' && id) { bowlOrders.plans[id] = el.value; renderPreview(); renderOrders(); }
    else if (el.id === 'pvLen' && id) bowlOrders.areas[id] = { ...bowlOrders.areas[id], length: (el.value || undefined) as TargetLength | undefined };
    else if (el.id === 'pvLine' && id) bowlOrders.areas[id] = { ...bowlOrders.areas[id], line: (el.value || undefined) as TargetLine | undefined };
    else if (el.id === 'pvTempo' && el.dataset.name) { batOrders.byBowler[el.dataset.name] = el.value; renderOrders(); }
  });
  window.addEventListener('resize', () => drawGround(1e9));
  startMatch();
}
init();

// Exposed for quick checks from the console.
(window as unknown as { __match: () => MatchState }).__match = () => match;
export type { Player };
