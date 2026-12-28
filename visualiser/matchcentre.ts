// Match centre: ball-by-ball commentary, scorecards, the ground, the
// manager's orders, wicket replays in 3D, and (in first-class matches)
// declarations and the follow-on. Mounted by the app for a quick match or a
// tournament fixture.
import { paintOval } from './grass.ts';
import { pitchMap } from './pitchmap.ts';
import { createReplay, Replay3D, CAMERA_LABELS, type CameraName } from './replay3d.ts';
import type { ReplayView } from './replaytimeline.ts';
import { setSound, soundSettings } from './replaysound.ts';
import { type Highlight, type HighlightLevel, type ReelSpan, highlightAt, highlightTag, isHighlight, pickReel } from './highlights.ts';
import { GRAPHICS, RUN_COLOURS, graphicContext, graphicFor, graphicHtml, type Graphic } from './tvgraphics.ts';
import { icon } from './icons.ts';
import { fallText, scoreOrder, scoresIn, setScoreOrder, teamScore, teamScoreFor } from './scores.ts';
import { POS_TH, posTd } from './sorttable.ts';
import { openPlayerDialog, handLabel, liveTips } from './stats.ts';
import { openFieldEditor } from './fieldeditor.ts';
import { INJURIES, playerIn, captainCalls, fieldIsCaptains, GAMBITS, UMPIRE_WORDS, UMPIRE_MISTAKES, REVIEWS, type UmpireLog, type Umpire,
  declare, chooseFollowOn, target as chaseTarget, battingLead, oversLeft, battingIndex, teamTotal, OVERS_PER_DAY, describeWeather,
  BATTER_STUMPS_X, PITCH_PRESETS, DEFAULT_WEATHER, FIELDS, APPROACH_LABELS, BOWLER_STYLE_LABELS, MENTAL_KEYS, MENTAL_LABELS,
  generateFiveAside, newMatch, playNextOver, matchClock, NEW_BALL_OVERS, fatigueEffects, atSessionEnd, breakNames, lightNow, oversToTwilight, clockAt, clockText, battingSide, bowlingSide, battingOrder, bowlingAttrsFor,
  strategiesFor, asBowler, stanceOf, battingRating, bowlingRating, isSpin, SESSION_OVERS, confidenceFor, startStyle, batLift, liftAt, FIELDING_KEYS, FIELDING_LABELS, BAT_ROLES, BOWL_ROLES, type BatRole, type BowlRole, captainsBowler, keeperOf, setNextIn, reorderToCome, nightwatchCandidate, oversToStumps, suggestStrategy, TARGET_LENGTHS, TARGET_LINES, type TargetArea, type TargetLength, type TargetLine, FRONT_FOOT_KEYS, BACK_FOOT_KEYS, FRONT_FOOT_LABELS, BACK_FOOT_LABELS,
  type Milestone, MILESTONE_LABELS, type PitchReport, pitchReport, ballReport, type BallRecord, type BattingApproach, type BattingPlan, BATTING_PLAN_LABELS, type FieldName, type MatchState, type NextOverOptions, type Player, type Stance, type Team,
  type Tempo, type TechnicalAttributes, type Vec3, type FieldChoice, type FielderSpot, resolveField, bowlerStyle, BOWLING_STRATEGIES,
  plannedBowler, planFor, withPrePlans, describePlan, ATTACK_LABELS, isTailEnder,
  aiTempo, partTimer, SHOUTS, SHOUT_OVERS, type ShoutId, liveShout, shoutsHeard, sendShout, shoutChance, shoutEffect, shoutFits, respectWord, NEW_COACH_RESPECT,
  type StandGoal, type GoalResult, type CoachNote, goalOptions, setGoal, goalProgress, standAfter, batterMood, viewAfter, declareOutlook,
  type WicketSide, wicketFor, TALKS, type TalkId, talkDue, giveTalk, dayScore, dayWord,
  displayName, TRAITS, type TraitId, type Rope, ROUND_ROPE, ropeAt, fitField,
} from '../src/engine/index.ts';

const $ = (id: string) => document.getElementById(id)!;
const ordinal = (n: number) => ['first', 'second', 'third', 'fourth'][n] ?? `${n + 1}th`;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const opts = (list: [string, string][], v?: string) => list.map(([k, l]) => `<option value="${esc(k)}"${k === v ? ' selected' : ''}>${esc(l)}</option>`).join('');
const oversStr = (balls: number) => `${Math.floor(balls / 6)}${balls % 6 ? `.${balls % 6}` : ''}`;

const ATTR_NAMES: Record<keyof TechnicalAttributes, string> = {
  control: 'Control', pace: 'Pace', bounce: 'Bounce', seam: 'Seam', yorker: 'Yorker', bouncer: 'Bouncer', outswing: 'Outswing',
  inswing: 'Inswing', legCutter: 'Leg cutter', offCutter: 'Off cutter', slowerBall: 'Slower ball', spin: 'Spin', flight: 'Flight',
  legBreak: 'Leg break', wrongUn: "Wrong'un", slider: 'Slider', offBreak: 'Off break', doosra: 'Doosra', armBall: 'Arm ball', topSpinner: 'Top spinner',
} as Record<keyof TechnicalAttributes, string>;

// ---------------------------------------------------------------- state
interface BatOrders { mode: 'approach' | 'target'; approach: BattingApproach; target: number; plan?: BattingPlan; byBowler: Record<string, string>; byPair: Record<string, string>; locked: Record<string, string>; farm: boolean; stance: Stance | 'own'; nightwatch?: string }
interface BowlOrders { next: string; plans: Record<string, string>; areas: Record<string, TargetArea>; pairPlans: Record<string, string>; pairAreas: Record<string, TargetArea>; pairFields: Record<string, string>; customFields: Record<string, FielderSpot[]>; field: string; holdNewBall?: boolean; batterLocks?: Record<string, boolean>; /** Bowler id to the one field he bowls to both batters with, while step 3's field lock is on. */ sharedFields?: Record<string, string>; pick?: boolean; /** Over or around the wicket: by bowler id, and by "bowlerId|batter" (or "*|batter"). */ sides: Record<string, WicketSide>; pairSides: Record<string, WicketSide> }
const newBat = (): BatOrders => ({ mode: 'approach', approach: 'natural', target: 3, byBowler: {}, byPair: {}, locked: {}, farm: false, stance: 'own' });
const newBowl = (): BowlOrders => ({ next: 'captain', plans: {}, areas: {}, pairPlans: {}, pairAreas: {}, pairFields: {}, customFields: {}, field: 'captain', sides: {}, pairSides: {} });

export interface MatchConfig {
  match: MatchState;
  managed: number;
  title: string;
  subtitle: string;
  /** Quick match: show the "New match" card (pitch, seed, side). */
  quick?: { onNew: (pitch: string, seed: number, managed: number) => void; pitch: string; seed: number };
  /** Called whenever the match moves on (to save it). */
  onChange?: (m: MatchState) => void;
  /** Leave the match (finished or not). */
  onExit?: (m: MatchState) => void;
  exitLabel?: string;
  /** A player's profile and scouting (HTML) for the pop-up; team is the match team index. */
  playerInfo?: (team: number, name: string) => string | null;
  /** Another side's current ability as the manager sees it (a range, if they don't know the player well). */
  abilityOf?: (team: number, p: Player) => string;
  /** Shortlist and scout buttons for an opposition player (HTML). */
  playerTools?: (team: number, name: string) => string;
  /** Team colours and short names, in match team order. */
  colours?: [string, string];
  shorts?: [string, string];
}
const DEFAULT_COLOURS: [string, string] = ['#2f6fb5', '#b5452f'];
const teamColour = (i: number) => (cfg.colours ?? DEFAULT_COLOURS)[i];
const teamShort = (i: number) => cfg.shorts?.[i] ?? match.teams[i].name.slice(0, 3).toUpperCase();
const badge = (i: number) => `<span class="badge" style="--team:${teamColour(i)}">${esc(teamShort(i))}</span>`;
let cfg: MatchConfig;
/** A player's name that opens their profile. */
const who = (team: number, name: string) => `<button class="pl who" data-who="${team}|${esc(name)}" title="Profile and scouting report">${esc(name)}</button>`;
let managed = 0;
let match: MatchState;
/** An over that has been bowled but is still being revealed ball by ball. */
/** An over being revealed ball by ball: the orders it started with, and any the manager gave between balls. */
let pending: { next: MatchState; shown: number; opts: NextOverOptions; changes: { fromBall: number; opts: NextOverOptions }[] } | null = null;
let batOrders = newBat();
let bowlOrders = newBowl();
let busy = false;
let scTab = 0;
let open = new Set<string>();
/** Every ball shown so far, for the wagon wheel. */
let wagon: { innings: number; end: Vec3; from: Vec3; runs: number; edge: boolean; hand: 'right' | 'left' }[] = [];
let lastBall: BallRecord | null = null;
let anim = 0;

// ---------------------------------------------------------------- end-of-session summary
interface SessionMark { matchOvers: number; summaries: MatchState['summaries']; logLen: number }
let sessionMark: SessionMark | null = null;
let splashShownAt = -1;
const markSession = (s: MatchState): SessionMark => ({ matchOvers: s.matchOvers, summaries: JSON.parse(JSON.stringify(s.summaries)), logLen: s.log.length });

/** After play stops at a break (lunch, tea, stumps), show what happened in the session. */
function maybeSessionSplash() {
  if (busy || pending || match.format.inningsPerSide !== 2) return;
  if (!atSessionEnd(match) || splashShownAt === match.matchOvers) return;
  splashShownAt = match.matchOvers;
  const from = sessionMark && sessionMark.matchOvers < match.matchOvers ? sessionMark : null;
  sessionMark = markSession(match);
  if (match.result) return; // the result card covers the end of the match
  // Stumps: a chance to talk to the players. The tab isn't kept for lunch and tea.
  const talk = talkDue(match);
  if (sessTab === 'talk') sessTab = 'session';
  const tab = (id: string, label: string) => `<button data-sesstab="${id}" aria-pressed="${sessTab === id}">${label}</button>`;
  openPlayerDialog(sessionTitle(match), `<div class="tabs" role="group" aria-label="What to show">${tab('session', 'This session')}${tab('state', 'State of the game')}${talk ? tab('talk', 'Team talk') : ''}</div>
    ${talk ? `<div class="talkcue"${sessTab === 'talk' ? ' hidden' : ''}><span>${icon('speech')}${esc(dayWord(dayScore(match)))}. The players are waiting to hear from you.</span><button class="go" data-sesstab="talk">Give a team talk</button></div>` : ''}
    <div data-sesspane="session"${sessTab === 'session' ? '' : ' hidden'}>${sessionHtml(match, from)}</div><div data-sesspane="state"${sessTab === 'state' ? '' : ' hidden'}>${stateHtml(match)}</div>${talk ? `<div data-sesspane="talk"${sessTab === 'talk' ? '' : ' hidden'}>${talkHtml(match)}</div>` : ''}`);
}

/** The team talk at stumps: what to say, or how it went down. */
function talkHtml(s: MatchState): string {
  if (!talkDue(s)) {
    const t = s.talk!;
    const felt = Object.entries(t.felt).sort((a, b) => b[1] - a[1]);
    const up = felt.filter(([, x]) => x >= 0.02), down = felt.filter(([, x]) => x <= -0.02).reverse();
    const names = (l: [string, number][]) => l.slice(0, 3).map(([n]) => who(managed, n)).join(', ');
    return `<div class="pressa said"><b>${esc(TALKS[t.id].label)}</b><span>\u201C${esc(TALKS[t.id].text)}\u201D</span></div>
      <div class="pressreact" role="status"><h3>How it went down</h3><ul class="plain">
        ${up.length ? `<li class="good">${icon('up')}<span><b>${up.length} fired up</b>, most of all ${names(up)}.</span></li>` : ''}
        ${down.length ? `<li class="bad">${icon('down')}<span><b>${down.length} took it badly</b>, most of all ${names(down)}.</span></li>` : ''}
        ${felt.length - up.length - down.length ? `<li><span>${felt.length - up.length - down.length} ${up.length || down.length ? 'other' : 'player'}${felt.length - up.length - down.length === 1 ? '' : 's'} barely noticed.</span></li>` : ''}</ul></div>
      <p class="note">They carry it into tomorrow\u2019s play. It wears off through the day.</p>`;
  }
  const last = s.talk?.id;
  return `<p><b>${esc(dayWord(dayScore(s)))}.</b> ${esc(respectWord(s.respect ?? NEW_COACH_RESPECT))}. What do you tell them?</p>
    <div class="pressas" role="group" aria-label="Your team talk">${(Object.keys(TALKS) as TalkId[]).map((id) => `<button class="pressa" data-talk="${id}"><b>${esc(TALKS[id].label)}</b><span>\u201C${esc(TALKS[id].text)}\u201D</span><small>${esc(TALKS[id].effect)}${id === last ? '. You said this last night, so it will mean less' : ''}</small></button>`).join('')}</div>
    <p class="note">One talk a night, and it\u2019s up to you: say nothing and nothing changes.</p>`;
}
/** Open the team talk from the match screen, after the summary has been closed. */
function openTalk() {
  if (busy || pending || !talkDue(match)) return;
  openPlayerDialog('Team talk', `<div data-sesspane="talk">${talkHtml(match)}</div>`);
}

/** The tab last looked at in the session summary. */
let sessTab = 'session';
/** The state of the game: both sides' scores, who's ahead, the two in, the two bowling and the last wicket. */
function stateHtml(s: MatchState): string {
  const sum = s.summaries[s.inningsNo], bi = battingIndex(s), bat = s.teams[bi], opp = s.teams[1 - bi];
  const under = !s.awaiting && sum.balls > 0;
  const scores = (t: number) => s.summaries.filter((x) => x.battingTeam === t && (x.balls > 0 || x !== sum)).map((x) => {
    const live = x === sum && under;
    return `<span class="${live ? 'live' : ''}"><small>(${oversStr(x.balls)} ov)</small> ${x.wickets >= 10 ? x.runs : teamScore(x.runs, x.wickets)}${x.declared ? 'd' : ''}</span>`;
  }).join('<i>&amp;</i>') || '<small>Yet to bat</small>';
  const sides = [s.battingFirst, 1 - s.battingFirst].map((t) => `<div class="sgside${t === bi && under ? ' on' : ''}">${badge(t)}<b>${esc(s.teams[t].name)}</b><span class="sgscore">${scores(t)}</span></div>`).join('');
  const lead = battingLead(s), tgt = chaseTarget(s), runsOf = (n: number) => `${n} run${n === 1 ? '' : 's'}`;
  const head = tgt !== null ? `${bat.name} need ${runsOf(Math.max(0, tgt - s.innings.runs))} to win`
    : s.inningsNo === 0 ? `${bat.name} are batting first` : lead === 0 ? 'Scores are level' : `${bat.name} ${lead > 0 ? 'lead' : 'trail'} by ${runsOf(Math.abs(lead))}`;
  // The last ten overs of this innings, from the ball-by-ball log.
  const span = Math.min(10, s.innings.overs), late = s.log.filter((l) => l.innings === s.inningsNo && l.label && Number(l.label.split('.')[0]) >= s.innings.overs - span);
  const r10 = late.reduce((a, l) => a + l.runs + l.extras, 0), w10 = late.filter((l) => l.wicket).length;
  const left = oversLeft(s), facts = [
    ...(under ? [`Run rate ${((6 * sum.runs) / sum.balls).toFixed(2)}`, `Last ${span} overs ${teamScore(r10, w10)} (${(r10 / span).toFixed(2)})`] : []),
    ...(Number.isFinite(left) ? [`${Math.max(0, left)} overs left in the match`, ...(tgt !== null && left > 0 ? [`Required rate ${(Math.max(0, tgt - s.innings.runs) / left).toFixed(2)}`] : [])] : [])];
  let tables = '';
  if (under) {
    const hand = (n: string) => { const p = bat.players.find((q) => q.name === n); return p ? `<small class="muted">${p.batHand === 'right' ? 'rhb' : 'lhb'}</small>` : ''; };
    const batters = s.innings.atCrease.map((b, i) => { const c = sum.card[b.name] ?? { runs: 0, balls: 0, fours: 0, sixes: 0 }; return `<tr><td>${who(bi, b.name)}${i === 0 ? '<span title="On strike">*</span>' : ''} ${hand(b.name)}</td><td class="r"><b>${c.runs}</b></td><td class="r">${c.balls}</td><td class="r">${c.fours}</td><td class="r">${c.sixes}</td><td class="r">${c.balls ? ((100 * c.runs) / c.balls).toFixed(1) : '-'}</td></tr>`; }).join('');
    const bowlers = [s.lastBowlerId, s.endBowlerId].flatMap((id) => { const p = playerById(s, 1 - bi, id); const g = p && sum.figures[p.name]; return p && g ? [`<tr><td>${who(1 - bi, p.name)} <small class="muted">${esc(BOWLER_STYLE_LABELS[p.bowlStyle].toLowerCase())}</small></td><td class="r">${oversStr(g.balls)}</td><td class="r">${g.maidens}</td><td class="r">${g.runs}</td><td class="r"><b>${g.wickets}</b></td><td class="r">${g.balls ? ((6 * g.runs) / g.balls).toFixed(2) : '-'}</td></tr>`] : []; }).join('');
    const st = standAfter(s, []), sr = s.innings.runs - st.runs, sb = s.innings.overs * 6 - st.balls;
    // "190-7 (Name, 57.5)"
    const fow = /^(\d+)-(\d+) \((.*), ([\d.]+)\)$/.exec(sum.fallOfWickets.at(-1) ?? ''), gone = fow && sum.card[fow[3]];
    const th = (l: string[]) => l.map((x) => `<th class="r">${x}</th>`).join('');
    tables = `<div class="scroll"><table class="sheet sgtable"><thead><tr><th>Batters</th>${th(['R', 'B', '4s', '6s', 'SR'])}</tr></thead><tbody>${batters}</tbody>
      <thead><tr><th>Bowlers</th>${th(['O', 'M', 'R', 'W', 'Econ'])}</tr></thead><tbody>${bowlers}</tbody></table></div>
      <dl class="sgfoot"><div><dt>Partnership</dt><dd>${runsOf(sr)} off ${oversStr(sb)} overs${sb ? ` (${((6 * sr) / sb).toFixed(2)} an over)` : ''}</dd></div>
      <div><dt>Last wicket</dt><dd>${fow ? `${esc(fow[3])}${gone ? ` ${gone.runs} (${gone.balls})${gone.out ? `, ${esc(gone.out)}` : ''}` : ''}, at ${teamScore(fow[1], fow[2])} (${fow[4]} ov)` : 'None yet'}</dd></div></dl>`;
  } else tables = `<p class="note">${s.awaiting ? 'The innings is over.' : `${esc(bat.name)} are about to start their innings against ${esc(opp.name)}.`}</p>`;
  return `${sides}<p class="sghead">${esc(head)}</p><p class="muted">${facts.map(esc).join(' &middot; ')}</p>${tables}`;
}
/** A player by id, injured or fit. */
const playerById = (s: MatchState, team: number, id?: string): Player | undefined => s.teams[team].players.find((p) => p.id === id) ?? s.hurt?.find((h) => h.team === team && h.player.id === id)?.player;

function sessionTitle(s: MatchState): string {
  const name = sessionName(s);
  const day = Math.floor((s.matchOvers - 1) / OVERS_PER_DAY) + 1;
  return name === 'stumps' ? `Stumps, day ${day}` : `${name[0].toUpperCase() + name.slice(1)}, day ${day}`;
}

function sessionHtml(s: MatchState, from: SessionMark | null): string {
  const startOvers = from?.matchOvers ?? Math.max(0, s.matchOvers - SESSION_OVERS);
  const logFrom = from?.logLen ?? 0;
  const log = s.log.slice(logFrom);
  // Per innings in the session.
  const parts: string[] = [];
  const bats: { name: string; team: number; runs: number; balls: number; fours: number; sixes: number; out?: string; total: number; totalBalls: number }[] = [];
  const bowls: { name: string; team: number; balls: number; runs: number; wickets: number }[] = [];
  let runs = 0; let wkts = 0; let balls = 0; let fours = 0; let sixes = 0;
  s.summaries.forEach((now, i) => {
    const then = from?.summaries[i];
    const r = now.runs - (then?.runs ?? 0); const w = now.wickets - (then?.wickets ?? 0); const b = now.balls - (then?.balls ?? 0);
    if (!from && i < s.summaries.length - 1) return;
    if (b <= 0 && r <= 0 && w <= 0) return;
    runs += r; wkts += w; balls += b;
    const team = now.battingTeam;
    parts.push(`<li><b>${esc(s.teams[team].name)}</b> ${teamScoreFor(r, w)} off ${oversStr(b)} overs, now ${teamScore(now.runs, now.wickets)}${now.declared ? ' declared' : ''}</li>`);
    for (const [n, c] of Object.entries(now.card)) {
      const p = then?.card[n];
      const d = { runs: c.runs - (p?.runs ?? 0), balls: c.balls - (p?.balls ?? 0), fours: c.fours - (p?.fours ?? 0), sixes: c.sixes - (p?.sixes ?? 0) };
      fours += d.fours; sixes += d.sixes;
      if (d.balls > 0 || (c.out && !p?.out)) bats.push({ name: n, team, ...d, out: c.out && !p?.out ? c.out : undefined, total: c.runs, totalBalls: c.balls });
    }
    for (const [n, f] of Object.entries(now.figures)) {
      const p = then?.figures[n];
      const d = { balls: f.balls - (p?.balls ?? 0), runs: f.runs - (p?.runs ?? 0), wickets: f.wickets - (p?.wickets ?? 0) };
      if (d.balls > 0) bowls.push({ name: n, team: 1 - team, ...d });
    }
  });
  bats.sort((a, b) => b.runs - a.runs || a.balls - b.balls);
  bowls.sort((a, b) => b.wickets - a.wickets || a.runs - b.runs);
  const outs = bats.filter((b) => b.out);
  // Runs in each over, for the chart.
  const overs: { label: string; runs: number; wkts: number }[] = [];
  for (const l of log) {
    const key = `${l.innings}:${l.label.split('.')[0]}`;
    let o = overs[overs.length - 1];
    if (!o || o.label !== key) { o = { label: key, runs: 0, wkts: 0 }; overs.push(o); }
    o.runs += l.runs + l.extras; if (l.wicket) o.wkts++;
  }
  const rr = balls ? (6 * runs) / balls : 0;
  const tile = (k: string, v: string) => `<div class="stile"><span>${esc(k)}</span><b>${esc(v)}</b></div>`;
  const W = 640, H = 150, padL = 26, padB = 20, padT = 14;
  const max = Math.max(6, ...overs.map((o) => o.runs));
  const slot = (W - padL) / Math.max(overs.length, 10); const bw = Math.max(3, Math.min(16, slot - 3));
  const y = (v: number) => padT + (H - padT - padB) * (1 - v / max);
  const chart = overs.length ? `<svg class="chart inn" viewBox="0 0 ${W} ${H}" role="img" aria-label="Runs in each over of the session">
    ${[0, Math.round(max / 2), max].map((g) => `<line x1="${padL}" x2="${W}" y1="${y(g)}" y2="${y(g)}" class="${g ? 'grid' : 'axis'}"/><text x="${padL - 5}" y="${y(g) + 4}" text-anchor="end" class="tick">${g}</text>`).join('')}
    ${overs.map((o, k) => {
      const x = padL + k * slot + (slot - bw) / 2; const h = Math.max(1, y(0) - y(o.runs));
      const ov = Number(o.label.split(':')[1]) + 1;
      return `<g class="hit" tabindex="0" data-tip="${esc(`Over ${ov}|${o.runs} run${o.runs === 1 ? '' : 's'}${o.wkts ? `, ${o.wkts} wicket${o.wkts > 1 ? 's' : ''}` : ''}`)}">
        <rect x="${x - 1}" y="${padT}" width="${bw + 2}" height="${H - padT - padB}" fill="transparent"/>
        <rect x="${x}" y="${y(0) - h}" width="${bw}" height="${h}" rx="2" class="bar"/>
        ${o.wkts ? `<text x="${x + bw / 2}" y="${y(o.runs) - 4}" text-anchor="middle" class="cx">W</text>` : ''}</g>`;
    }).join('')}
  </svg><p class="muted small">Runs in each over; W marks a wicket. Hover a bar for the over.</p>` : '';
  const team = (t: number) => `<span class="muted">${esc(s.teams[t].name)}</span>`;
  return `<p class="kicker">Overs ${startOvers + 1}-${s.matchOvers} of the match</p>
    <div class="bar">${reelButton('session', 'Watch the session\u2019s highlights', 'go')}${sessionName(s) === 'stumps' ? reelButton('day', 'Watch the day\u2019s highlights') : ''}</div>
    <ul class="plain">${parts.join('') || '<li>No play.</li>'}</ul>
    <div class="tiles">${tile('Runs', String(runs))}${tile('Wickets', String(wkts))}${tile('Overs', oversStr(balls))}${tile('Run rate', rr.toFixed(2))}${tile('Fours / sixes', `${fours} / ${sixes}`)}</div>
    ${chart}
    <div class="grid2 tight">
      <div><h3>Batting in the session</h3><table class="sheet"><thead><tr><th>Batter</th><th class="r">R</th><th class="r">B</th><th class="r">4s</th><th class="r">6s</th></tr></thead><tbody>
        ${bats.slice(0, 6).map((b) => `<tr><td>${who(b.team, b.name)} ${team(b.team)}${b.out ? `<span class="role">${esc(b.out)}</span>` : ''}</td><td class="r">${b.runs}</td><td class="r">${b.balls}</td><td class="r">${b.fours}</td><td class="r">${b.sixes}</td></tr>`).join('')}
      </tbody></table></div>
      <div><h3>Bowling in the session</h3><table class="sheet"><thead><tr><th>Bowler</th><th class="r">O</th><th class="r">R</th><th class="r">W</th><th class="r">Econ</th></tr></thead><tbody>
        ${bowls.map((b) => `<tr><td>${who(b.team, b.name)} ${team(b.team)}</td><td class="r">${oversStr(b.balls)}</td><td class="r">${b.runs}</td><td class="r">${b.wickets}</td><td class="r">${b.balls ? ((6 * b.runs) / b.balls).toFixed(2) : ''}</td></tr>`).join('')}
      </tbody></table></div>
    </div>
    ${outs.length ? `<h3>Wickets</h3><ul class="plain">${outs.map((b) => `<li>${esc(b.name)} ${esc(b.out!)}, ${b.total} (${b.totalBalls} balls)</li>`).join('')}</ul>` : '<p class="muted">No wickets fell in the session.</p>'}`;
}

/** Put a match on screen in `root`. */
export function mountMatch(root: HTMLElement, config: MatchConfig) {
  stopWatch();
  cfg = config;
  managed = config.managed;
  match = config.match;
  sessionMark = markSession(config.match); splashShownAt = config.match.matchOvers;
  keepReel();
  pending = null; queuedRoles = null; wagon = []; lastBall = null; scTab = Math.max(0, match.summaries.length - 1); open = new Set();
  batOrders = newBat(); bowlOrders = newBowl();
  // The page is rebuilt below, so a replay view from the last match would draw
  // into a canvas that is no longer on screen: let it go and make a new one.
  replay?.stop(); replay?.dispose?.(); replay = null;
  milestonesSeen = (config.match.milestones ?? []).length;
  hurtSeen = (config.match.hurt ?? []).length;
  reviewsSeen = visibleReviews().length;
  goalsSeen = (config.match.goals ?? []).length;
  notesSeen = (config.match.coachNotes ?? []).length;
  root.innerHTML = TEMPLATE;
  $('mcTitle').textContent = config.title;
  $('subtitle').textContent = config.subtitle;
  $('mch').style.setProperty('--teamA', teamColour(0));
  $('mch').style.setProperty('--teamB', teamColour(1));
  $('mcBadges').innerHTML = `${badge(0)} <span>v</span> ${badge(1)}`;
  $('newCard').hidden = !config.quick;
  if (config.quick) {
    ($('pitch') as HTMLSelectElement).innerHTML = opts(Object.keys(PITCH_PRESETS).map((k) => [k, k] as [string, string]), config.quick.pitch);
    ($('manage') as HTMLSelectElement).innerHTML = opts(match.teams.map((t, i) => [String(i), t.name] as [string, string]), String(managed));
    ($('seed') as HTMLInputElement).value = String(config.quick.seed);
  }
  ($('bExit') as HTMLButtonElement).textContent = config.exitLabel ?? 'Back';
  $('bExit').hidden = !config.onExit;
  wire();
  renderAll();
}
const changed = () => cfg.onChange?.(match);

const teamIndex = (s: MatchState, t: Team) => s.teams.indexOf(t);

function orders(s: MatchState): NextOverOptions {
  const o: NextOverOptions = {};
  if (teamIndex(s, battingSide(s)) === managed) {
    const base: Tempo = batOrders.mode === 'target' ? { targetRunRate: batOrders.target } : { approach: batOrders.approach };
    const byBowler: Record<string, Tempo> = {};
    const toTempo = (v: string): Tempo => (v.startsWith('rr:') ? { targetRunRate: Number(v.slice(3)) } : { approach: v as BattingApproach });
    for (const [name, v] of Object.entries(batOrders.byBowler)) if (v) byBowler[name] = toTempo(v);
    const byPair: Record<string, Tempo> = {};
    for (const [k, v] of Object.entries(batOrders.byPair ?? {})) if (v && !(k.split('|')[0] in batOrders.locked)) byPair[k] = toTempo(v);
    const byBatter: Record<string, Tempo> = {};
    for (const [k, v] of Object.entries(batOrders.locked ?? {})) if (v) byBatter[k] = toTempo(v);
    o.batting = { plan: batOrders.plan, tempo: base, tempoByBowler: byBowler, tempoByPair: byPair, tempoByBatter: byBatter, farmStrike: batOrders.farm, stance: batOrders.stance, shouts: shoutsHeard(s), nightwatch: s.innings.toCome.some((b) => b.name === batOrders.nightwatch) ? batOrders.nightwatch : undefined };
  }
  if (teamIndex(s, bowlingSide(s)) === managed) {
    // A batter locked "for every bowler" uses the plan stored under "*|name"; otherwise each bowler's own.
    const live = (k: string) => { const [bid, name] = k.split('|'); return !!bowlOrders.batterLocks?.[name] === (bid === '*'); };
    const fieldByPair: Record<string, FieldChoice> = {};
    const keep = <T,>(r: Record<string, T>) => Object.fromEntries(Object.entries(r).filter(([k]) => live(k)));
    for (const [k, v] of Object.entries(keep(bowlOrders.pairFields))) { const c = fieldChoiceOf(v, k); if (c) fieldByPair[k] = c; }
    // One field for both batters: it goes to the whole batting side, so whoever comes in next gets it too.
    const sharedFields = Object.entries(bowlOrders.sharedFields ?? {});
    if (sharedFields.length) {
      // An "every bowler" field would beat it, so spell that out for each bowler first.
      for (const { name } of battingSide(s).players) {
        const every = fieldByPair[`*|${name}`];
        if (!every) continue;
        delete fieldByPair[`*|${name}`];
        for (const q of bowlingSide(s).players) fieldByPair[`${q.id}|${name}`] = every;
      }
    }
    for (const [id, v] of sharedFields) {
      const shared = fieldChoiceOf(v, sharedKey(id));
      for (const { name } of battingSide(s).players) {
        if (shared) fieldByPair[`${id}|${name}`] = shared; else delete fieldByPair[`${id}|${name}`];
      }
    }
    o.bowling = {
      nextBowlerId: pickedBowler(s),
      strategyById: Object.fromEntries(Object.entries(bowlOrders.plans).filter(([, v]) => v).map(([k, v]) => [k, v === AREA ? 'Standard Test plan' : v])),
      strategyByPair: Object.fromEntries(Object.entries(keep(bowlOrders.pairPlans)).filter(([, v]) => v).map(([k, v]) => [k, v === AREA ? 'Standard Test plan' : v])),
      areaById: Object.fromEntries(Object.entries(bowlOrders.areas).filter(([id, a]) => (a.length || a.line) && bowlOrders.plans[id] === AREA)),
      areaByPair: Object.fromEntries(Object.entries(keep(bowlOrders.pairAreas)).filter(([k, a]) => (a.length || a.line) && bowlOrders.pairPlans[k] === AREA)),
      sideById: { ...bowlOrders.sides },
      sideByPair: keep(bowlOrders.pairSides),
      field: fieldChoiceOf(bowlOrders.field, 'all') ?? { mode: 'captain' },
      fieldByPair,
      delayNewBall: !!bowlOrders.holdNewBall,
    };
  }
  return o;
}

/** The plan value that means "aim at a target area" (the Standard Test plan with a length and line). */
const AREA = '__area';
const lengthOpts = (): [string, string][] => [['', 'Any length'], ...Object.entries(TARGET_LENGTHS).map(([k, [l]]) => [k, l[0].toUpperCase() + l.slice(1)] as [string, string])];
const lineOpts = (): [string, string][] => [['', 'Any line'], ...Object.entries(TARGET_LINES).map(([k, [l]]) => [k, l[0].toUpperCase() + l.slice(1)] as [string, string])];
const areaText = (a?: TargetArea) => [a?.length && TARGET_LENGTHS[a.length][0], a?.line && TARGET_LINES[a.line][0]].filter(Boolean).join(', ') || 'no area set yet';

/** A plan control: a toggle between a plan and a target area, then the plan list or length and line. */
function planControl(key: string, kind: 'bowler' | 'pair', label: string, planOptions: [string, string][], value: string, area: TargetArea | undefined) {
  const isArea = value === AREA;
  const k = esc(key);
  return `<div class="planctl"><div class="planhead"><span>${label}</span>
    <span class="seg" role="group" aria-label="Plan or target area"><button data-pmode="plan" data-key="${k}" data-kind="${kind}" aria-pressed="${!isArea}">Plan</button><button data-pmode="area" data-key="${k}" data-kind="${kind}" aria-pressed="${isArea}">Target area</button></span></div>
    ${isArea
      ? `<div class="two" style="gap:8px"><select data-alen="${k}" data-kind="${kind}" aria-label="Length">${opts(lengthOpts(), area?.length ?? '')}</select><select data-aline="${k}" data-kind="${kind}" aria-label="Line">${opts(lineOpts(), area?.line ?? '')}</select></div>`
      : `<select data-pplan="${k}" data-kind="${kind}" aria-label="${esc(label)}">${opts(planOptions, value)}</select>`}</div>`;
}

/** Over or around the wicket: a three-way toggle, where the first choice leaves it to the step before (or the plan). */
function sideControl(key: string, kind: 'bowler' | 'pair', value: WicketSide | undefined, whom: string) {
  const button = (v: WicketSide | '', text: string) => `<button data-side="${v}" data-key="${esc(key)}" data-kind="${kind}" aria-pressed="${(value ?? '') === v}">${text}</button>`;
  return `<div class="planhead sidectl"><span>Wicket</span><span class="seg" role="group" aria-label="Over or around the wicket${esc(whom)}">${button('', kind === 'pair' ? 'Follow step 2' : 'Plan decides')}${button('over', 'Over')}${button('around', 'Around')}</span></div>`;
}

/** A field setting from the UI: '' = not set, 'captain', a preset name, or 'custom' (spots saved under key). */
function fieldChoiceOf(v: string, key: string): FieldChoice | undefined {
  if (!v) return undefined;
  if (v === 'captain') return { mode: 'captain' };
  if (v === 'custom') { const spots = bowlOrders.customFields[key]; return spots ? { mode: 'custom', spots } : undefined; }
  return FIELDS[v as FieldName] ? { mode: 'preset', name: v as FieldName } : undefined;
}

/** Where a bowler's one field for both batters is kept (its custom spots, and its box on the page). */
const sharedKey = (bowlerId: string) => `${bowlerId}|*`;
const isShared = (key: string) => key.endsWith('|*');
const pairField = (key: string) => (isShared(key) ? bowlOrders.sharedFields?.[key.slice(0, -2)] : bowlOrders.pairFields[key]) ?? '';
function setPairField(key: string, v: string) {
  if (isShared(key)) (bowlOrders.sharedFields ??= {})[key.slice(0, -2)] = v;
  else bowlOrders.pairFields[key] = v;
}
function copyField(from: string, to: string) {
  setPairField(to, pairField(from));
  if (bowlOrders.customFields[from]) bowlOrders.customFields[to] = bowlOrders.customFields[from];
  else delete bowlOrders.customFields[to];
}
/** The box a batter's field comes from: shared by both batters, his for every bowler, or his for this bowler. */
const fieldKey = (bowlerId: string, batter: string) => (bowlOrders.sharedFields?.[bowlerId] !== undefined ? sharedKey(bowlerId) : `${bowlOrders.batterLocks?.[batter] ? '*' : bowlerId}|${batter}`);

/** Lock or unlock one field for both batters against this bowler. */
function toggleSharedField(bowlerId: string, batters: string[]) {
  const shared = sharedKey(bowlerId);
  if (bowlOrders.sharedFields?.[bowlerId] !== undefined) {
    // Both keep the field they had, except a batter with his own for every bowler, who goes back to that.
    for (const b of batters) if (!bowlOrders.batterLocks?.[b]) copyField(shared, `${bowlerId}|${b}`);
    delete bowlOrders.sharedFields[bowlerId];
    return;
  }
  // Start from the striker's field, or the other batter's if only he has one.
  const keys = batters.map((b) => fieldKey(bowlerId, b));
  copyField(keys.find((k) => pairField(k)) ?? keys[0], shared);
}

/** Open the field editor for a bowler-wide field (key 'all') or one batter ("bowlerId|batter"). */
function editField(key: string, title: string) {
  const s = match;
  const side = bowlingSide(s);
  const bowlerId = key === 'all' ? (pickedBowler(s) ?? captainsBowler(s).id) : key.split('|')[0];
  const p = side.players.find((q) => q.id === bowlerId) ?? captainsBowler(s);
  const bw = asBowler(p);
  const stratName = (key !== 'all' && bowlOrders.pairPlans[key]) || bowlOrders.plans[p.id] || suggestStrategy(matchClock(s).ballAge, bw);
  const strategy = BOWLING_STRATEGIES[stratName] ?? BOWLING_STRATEGIES['Standard Test plan'];
  const cap = side.players.find((q) => q.id === side.captainId) ?? side.players[0];
  const current = bowlOrders.customFields[key]
    ?? resolveField(fieldChoiceOf(key === 'all' ? bowlOrders.field : (pairField(key) || bowlOrders.field), key === 'all' || !pairField(key) ? 'all' : key), strategy, cap.mental, bowlerStyle(bw), 1).spots;
  openFieldEditor(title, current, (spots) => {
    bowlOrders.customFields[key] = spots;
    if (key === 'all') bowlOrders.field = 'custom'; else setPairField(key, 'custom');
    renderPreview(); renderOrders();
  }, match.rope);
}

/** The rating that matters for the job, for lists where you pick someone to bat or bowl. */
const battingText = (p: Player) => `batting ${battingRating(p).toFixed(1)}/20`;
const bowlingText = (p: Player) => `bowling ${bowlingRating(p).toFixed(1)}/20`;

/** Batters still to come: move them up or down, send one in next, line up a nightwatchman. */
function orderPanel(s: MatchState) {
  const toCome = s.innings.toCome;
  if (batOrders.nightwatch && !toCome.some((b) => b.name === batOrders.nightwatch)) batOrders.nightwatch = undefined;
  const bi = battingIndex(s);
  const players = s.teams[bi].players;
  const info = (name: string) => { const p = players.find((q) => q.name === name); return p ? `${p.role.label}, ${battingText(p)}` : ''; };
  const batting = (name: string) => { const p = players.find((q) => q.name === name); return p ? `, ${battingText(p)}` : ''; };
  const rows = toCome.map((b, i) => `<div class="order-row"><span>${i + 1}. ${who(bi, b.name)}<span class="role" style="display:block;color:var(--mute);font-size:12px">${esc(info(b.name))}</span></span>
    <span class="mv"><button data-up="${i}" ${i === 0 ? 'disabled' : ''} aria-label="Move ${esc(b.name)} up">↑</button><button data-down="${i}" ${i === toCome.length - 1 ? 'disabled' : ''} aria-label="Move ${esc(b.name)} down">↓</button>${i ? `<button data-nextin="${esc(b.name)}">Next in</button>` : ''}</span></div>`).join('');
  const two = s.format.inningsPerSide === 2;
  const suggest = two ? nightwatchCandidate(s) : undefined;
  const late = oversToStumps(s) <= 8;
  const nw = two ? `<div class="sel"><label for="oNight">Nightwatchman</label><select id="oNight">${opts([['', 'None'], ...toCome.map((b) => [b.name, `${b.name}${batting(b.name)}${b.name === suggest ? ' (suggested)' : ''}`] as [string, string])], batOrders.nightwatch ?? '')}</select></div>
    <p class="note">${batOrders.nightwatch ? `${esc(batOrders.nightwatch)} goes in if a wicket falls in the last 8 overs of a day.` : late ? `Stumps is close. ${suggest ? `${esc(suggest)} would be the natural nightwatchman.` : ''}` : 'Goes in if a wicket falls in the last 8 overs of a day.'}</p>` : '';
  return `<p class="cap">Still to bat</p>${rows}${nw}`;
}
/** "Name: RA fast medium, bowling 14.2/20, 85% energy" for the bowler lists. */
function bowlerOption(s: MatchState, q: Player) {
  return `${q.name}: ${handLabel(q).split('\u00b7 ')[1]}, ${bowlingText(q)}, ${Math.round((s.condition[q.id]?.energy ?? 1) * 100)}% energy${q.id === s.endBowlerId ? ' (bowled last from this end)' : ''}`;
}
/** Bowlers who may bowl the next over (not the one who just bowled). */
function eligibleBowlers(s: MatchState) {
  const k = keeperOf(bowlingSide(s))?.id;
  return bowlingSide(s).players.filter((p) => p.id !== s.lastBowlerId && p.id !== k);
}
/**
 * The manager's bowler for the next over, if they're bowling and have one:
 * a one-over choice, or in "pick each over" mode the bowler who last bowled
 * from this end (or the captain's choice when there isn't one).
 */
function pickedBowler(s: MatchState): string | undefined {
  if (teamIndex(s, bowlingSide(s)) !== managed) return undefined;
  const ok = (id?: string) => !!id && eligibleBowlers(s).some((p) => p.id === id);
  if (bowlOrders.next !== 'captain' && ok(bowlOrders.next)) return bowlOrders.next;
  if (!bowlOrders.pick) return undefined;
  return ok(s.endBowlerId) ? s.endBowlerId : captainsBowler(s).id;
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
    if (isHighlight(b, 'big')) reel.push(highlightAt(prev, balls, i));
    const s = b.shot.samples;
    if (b.outcome.runs > 0 && s.length && b.shot.contactPoint) {
      const end = b.outcome.fielding?.at ?? s[s.length - 1].p;
      wagon.push({ innings: prev.inningsNo, end, from: b.shot.contactPoint, runs: b.outcome.runs, edge: b.shot.contact !== 'middle', hand: b.strikerHand });
    }
  }
}
/**
 * Orders changed part-way through an over: replay it with the new orders from
 * the next ball. The balls already shown come out the same (each ball has its
 * own seed and the earlier orders still apply to them).
 */
function applyMidOver() {
  if (!pending) return;
  const balls = pending.next.lastOver!.balls;
  if (pending.shown >= balls.length) return;
  let o: NextOverOptions;
  try { o = orders(match); } catch { return; }
  const current = pending.changes.length ? pending.changes[pending.changes.length - 1].opts : pending.opts;
  if (JSON.stringify(o) === JSON.stringify(current)) return;
  const changes = [...pending.changes.filter((c) => c.fromBall < pending!.shown), { fromBall: pending.shown, opts: o }];
  const next = playNextOver(match, pending.opts, changes);
  // Safety: the balls already seen must be unchanged, or keep the over as it was.
  const same = next.lastOver?.balls.slice(0, pending.shown).every((b, i) => b.label === balls[i].label && b.outcome.runs === balls[i].outcome.runs && !!b.outcome.wicket === !!balls[i].outcome.wicket);
  if (!same || (next.lastOver?.balls.length ?? 0) <= pending.shown) return;
  pending.next = next;
  pending.changes = changes;
}
function commitPending() {
  if (!pending) return;
  applyMidOver();
  addWagon(match, pending.next, pending.next.lastOver!.balls.length, pending.shown);
  match = queuedRoles ? withRoles(pending.next, queuedRoles) : pending.next;
  queuedRoles = null;
  pending = null;
  if (bowlOrders.next !== 'captain') bowlOrders.next = 'captain';
}

/** Have the next ball ready to show: bowl a fresh over if none is in progress. */
function readyBall() {
  applyMidOver();
  if (pending) return pending;
  const opts = orders(match);
  return pending = { next: playNextOver(match, opts), shown: 0, opts, changes: [] };
}
/** Reveal the next ball. */
function nextBall() {
  if (match.result && !pending) return;
  const over = readyBall();
  addWagon(match, over.next, over.shown + 1, over.shown);
  over.shown++;
  if (over.shown >= over.next.lastOver!.balls.length) commitPending();
  renderAll(true);
  animateBall();
  const lb = lastBall as BallRecord | null;
  if (lb?.outcome.wicket) { busyReplay = replayOf(lb); setBusy(`Wicket! ${lb.outcome.wicket.batter ?? lb.striker} is out.`); }
}
/** The replay entry for a ball just shown. */
function replayOf(b: BallRecord) {
  const src = pending?.next ?? match;
  const r = src.replays?.find((x) => x.ball === b) ?? [...(src.replays ?? [])].reverse().find((x) => x.ball.label === b.label);
  return r ? { innings: r.innings, label: r.ball.label } : null;
}

function stopWatch() { if (liveShow) liveShow.stop = true; setBusy(''); }
/** Watch the rest of this over (or a new one) in 3D, ball by ball. The scoreboard gets each ball once it has been seen. A wicket ends it, so the plans can change. */
async function watchOver() {
  if (busy || match.awaiting || (match.result && !pending)) return;
  setBusy('');
  busy = true;
  setButtons();
  const live: LiveShow = { stop: false, runOn: false, over: true };
  liveShow = live;
  do {
    const { next, shown } = readyBall();
    // Closing the window part-way through a ball still counts that ball.
    await showLive(highlightAt(match, next.lastOver!.balls, shown));
    nextBall();
  } while (pending && !live.stop && !lastBall?.outcome.wicket);
  busy = false;
  liveShow = null;
  endShow();
  renderAll();
  changed();
}

type SimStop = 'session' | 'stumps' | 'innings' | 'match';
async function simulate(n: number, untilWicket = false, stop: SimStop = 'session', stopOnWicket = true) {
  if (busy || match.awaiting) return;
  stopWatch();
  busy = true;
  setButtons();
  const startInnings = match.inningsNo;
  let why = '';
  let wkts = 0;
  const live: LiveShow | null = hl.on ? { stop: false, runOn: false } : null;
  liveShow = live;
  for (let i = 0; i < n; i++) {
    if (match.result || match.awaiting) break;
    if (i > 0 && stop !== 'match' && battingIndex(match) === managed && match.format.inningsPerSide === 2 && oversToStumps(match) === 8 && match.innings.toCome.length >= 3 && !batOrders.nightwatch) { why = 'Eight overs to stumps: you can line up a nightwatchman in the batting plan.'; break; }
    if (i > 0 && bowlOrders.pick && teamIndex(match, bowlingSide(match)) === managed && !pending) { why = 'Pick your bowler for the next over.'; break; }
    setBusy(`Simulating over ${i + 1}${n < 1000 ? ` of ${n}` : ''}…`);
    if (live && !live.runOn) await new Promise((r) => setTimeout(r, 40)); // slow enough to see the score tick over
    else if (i % 3 === 0) await new Promise((r) => setTimeout(r, 0));
    if (live?.stop) { why = 'Stopped.'; break; }
    if (pending) commitPending();
    const prev = match;
    const ord = orders(match);
    const next = playNextOver(match, ord);
    if (bowlOrders.next !== 'captain') bowlOrders.next = 'captain';
    const balls = next.lastOver?.balls ?? [];
    const w = balls.findIndex((b) => b.outcome.wicket);
    // Highlights mode: show each big moment of the over before the scoreboard gives it away.
    let stopAt = w >= 0 && stopOnWicket ? w + 1 : 0;
    if (live && !live.runOn) {
      showingOver = next;
      for (let k = 0; k < (stopAt || balls.length); k++) {
        if (!isHighlight(balls[k], hl.level)) continue;
        const r = await showLive(highlightAt(prev, balls, k));
        if (r === 'stop') { stopAt = k + 1; break; }
        if (r === 'runOn') break;
      }
      const end = stopAt || balls.length;
      showingOver = null;
      liveScore(highlightAt(prev, balls, end - 1));
    }
    if (stopAt) {
      // Stop on this ball (a wicket, or the viewer stopped the highlights): the rest of the over waits to be revealed.
      addWagon(prev, next, stopAt, 0);
      if (stopAt >= balls.length) match = next; else pending = { next, shown: stopAt, opts: ord, changes: [] };
      const b = balls[stopAt - 1];
      if (b.outcome.wicket) busyReplay = { innings: prev.inningsNo, label: b.label };
      wkts += balls.slice(0, stopAt).filter((x) => x.outcome.wicket).length;
      why = `${b.outcome.wicket ? `Wicket! ${b.outcome.wicket.batter ?? b.striker} is out (${b.label}).` : `Stopped after ${b.label}.`}${stopAt < balls.length ? ' The rest of the over is still to come.' : ''}`;
      break;
    }
    wkts += balls.filter((b) => b.outcome.wicket).length;
    addWagon(prev, next, balls.length, 0);
    match = next;
    if (!dialogOpen() && (live || i % 4 === 0 || n <= 10)) renderAll(true);
    if (match.result) { why = 'Match over.'; break; }
    const sore = (match.hurt ?? []).slice((prev.hurt ?? []).length).find((h) => h.team === managed);
    if (sore && stop !== 'match') { why = `${sore.name} is injured. ${sore.replacedBy ? `${sore.replacedBy} takes over from him.` : 'A substitute can only field for him.'}`; break; }
    if (match.awaiting === 'followOn') { why = 'Innings over: you can enforce the follow-on.'; break; }
    if (match.inningsNo !== startInnings && stop !== 'match') { why = 'End of the innings: stopped for the change of innings.'; break; }
    const inDay = match.matchOvers % OVERS_PER_DAY;
    if (stop !== 'match' && teamIndex(match, bowlingSide(match)) === managed && match.format.inningsPerSide === 2 && matchClock(match).ballAge === 80) { why = 'The new ball is available: take it or hold off.'; break; }
    if (stop === 'session' && atSessionEnd(match)) { why = `End of the session: ${sessionName(match)}.`; break; }
    if (stop === 'stumps' && inDay === 0) { why = 'Stumps.'; break; }
  }
  busy = false;
  liveShow = null;
  if (live) endShow();
  if (!why && untilWicket && !match.result) why = `No wicket in ${n} overs.`;
  if (!stopOnWicket && wkts) why = `${why} ${wkts} wicket${wkts === 1 ? '' : 's'} fell.`.trim();
  setBusy(why);
  setButtons();
  renderAll();
  changed();
}
function sessionName(s: MatchState) {
  const inDay = s.matchOvers % (3 * SESSION_OVERS);
  return breakNames(s)[inDay === SESSION_OVERS ? 0 : inDay === 2 * SESSION_OVERS ? 1 : 2];
}
let busyReplay: { innings: number; label: string } | null = null;
function setBusy(t: string) {
  const rp = busyReplay && replayFor(busyReplay.innings, busyReplay.label) ? ` <button class="rp" data-rp="${busyReplay.innings}|${esc(busyReplay.label)}">${icon('cube')}Replay</button>` : '';
  const el = document.getElementById('busy');
  if (el) el.innerHTML = esc(t) + rp;
  busyReplay = null;
}
function setButtons() {
  const done = (!!match.result && !pending) || !!match.awaiting;
  for (const id of ['bBall', 'bWatch', 'bOver', 'b5', 'bN', 'bW', 'bSession', 'bStumps', 'bMatch', 'bNew', 'bRand']) ($(id) as HTMLButtonElement).disabled = busy || (done && !['bNew', 'bRand'].includes(id));
  const two = match.format.inningsPerSide === 2;
  $('bStumps').hidden = !two;
  $('bSession').hidden = !two;
  $('bMatch').hidden = false;
  const canDeclare = two && battingIndex(match) === managed && !match.result && !match.awaiting && !pending;
  $('bDeclare').hidden = !canDeclare;
  ($('bDeclare') as HTMLButtonElement).disabled = busy;
  $('bTalk').hidden = busy || !!pending || !talkDue(match);
  $('bShout').hidden = !weBat();
  ($('bShout') as HTMLButtonElement).disabled = busy;
  $('finish').hidden = !(match.result && !pending);
  renderHighlightControls();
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

/** A hover tip: a bold first line, then plain lines (shown by liveTips). */
const tip = (title: string, ...lines: string[]) => ` data-tip="${esc([title, ...lines].filter(Boolean).join('|'))}"`;
/** A number that says what it is when you hover over it. */
const num = (value: string | number, title: string, line = '', tag = 'span') => `<${tag} class="num"${tip(title, line)}>${value}</${tag}>`;
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const oversText = (balls: number) => (balls % 6 ? `${balls >= 6 ? `${count(Math.floor(balls / 6), 'over')} and ` : ''}${count(balls % 6, 'ball')}` : count(balls / 6, 'over'));
/** One of a bowler's figures, under its scorebook letter. */
const figure = (letter: string, value: string | number, title: string, line: string) => `<span class="num"${tip(title, line)}><small>${letter}</small>${value}</span>`;
/** A ball of the over: W, runs, extras or a dot. */
function ballMark(b: BallRecord): string {
  const o = b.outcome;
  const t = o.wicket ? 'W' : o.extras ? `${o.extras + o.runs}${o.legal ? 'lb' : 'x'}` : o.runs ? String(o.runs) : '\u2022';
  const what = o.wicket ? 'Wicket' : o.extras ? `${count(o.extras + o.runs, 'run')}, with extras` : o.boundary ? (o.boundary === 6 ? 'Six' : 'Four') : o.runs ? count(o.runs, 'run') : 'Dot ball';
  return `<span class="${o.wicket ? 'w' : o.boundary ? 'b' : o.extras ? 'x' : ''}"${tip(`Ball ${b.label}: ${what}`, `${b.bowler} to ${b.striker}`)}>${t}</span>`;
}
/** The weather line, with what each part does. */
function weatherHtml(text: string): string {
  const why = (p: string): [string, string] => /\u00b0C/.test(p) ? [`Temperature: ${p}`, 'Bowlers tire faster in real heat']
    : /^humidity/.test(p) ? [p.replace(/^h/, 'H'), 'Above 60% it helps the ball swing slightly. Humid heat also tires bowlers']
    : /wind|breeze|still/.test(p) ? [`Wind: ${p}`, 'Wind pushes the ball about in the air']
    : /tire/.test(p) ? ['Hot conditions', 'Stamina drains quicker than usual today'] : [p, 'Cloud helps the ball swing a little more'];
  return text.split(', ').map((p) => num(esc(p), ...why(p))).join(', ');
}

function renderBoard() {
  const s = match;
  const v = viewState();
  const bat = battingSide(s);
  const sum = s.summaries[s.inningsNo];
  $('boardCard').style.setProperty('--team', teamColour(battingIndex(s)));
  const allOut = bat.players.length - 1;
  $('crest').textContent = teamShort(battingIndex(s));
  $('teamName').textContent = bat.name;
  $('tot').innerHTML = teamScore(
    num(v.runs, `${count(v.runs, 'run')}`, `${bat.name}\u2019s total this innings, extras included`),
    num(v.wkts, `${count(v.wkts, 'wicket')} down`, `Batters out so far. The innings ends when ${allOut} are out`));
  $('totOvers').innerHTML = num(oversStr(v.legal), oversText(v.legal), 'Bowled so far this innings. The figure after the point counts balls, not tenths') + '<small>overs</small>';
  const rr = v.legal ? (v.runs / v.legal) * 6 : 0;
  const bits: string[] = [];
  if (s.format.inningsPerSide === 2) bits.push(`${ordinal(Math.floor(s.inningsNo / 2)).replace(/^./, (ch) => ch.toUpperCase())} innings${sum.followingOn ? ' (following on)' : ''}`);
  const tgt = chaseTarget(s);
  if (tgt !== null) {
    const need = Math.max(0, tgt - v.runs);
    bits.push(`Target ${num(tgt, `Target: ${tgt}`, `What ${bat.name} must reach to win`)}`, `Need ${num(need, `${count(need, 'run')} to win`, `${tgt} to win, ${v.runs} scored so far`)} more`);
  } else if (s.inningsNo > 0) {
    const lead = battingLead(s) - s.innings.runs + v.runs;
    bits.push(lead >= 0 ? `Lead by ${num(lead, `Ahead by ${count(lead, 'run')}`, 'Across every innings of the match so far')}` : `Trail by ${num(-lead, `Behind by ${count(-lead, 'run')}`, 'Across every innings of the match so far')}`);
  }
  bits.push(`Run rate ${num(rr.toFixed(2), `${rr.toFixed(2)} runs an over`, `${count(v.runs, 'run')} from ${oversText(v.legal)}`)}`);
  if (s.format.days) { const left = Math.max(0, oversLeft(s)); bits.push(`${num(left, `${count(left, 'over')} left in the match`, `${OVERS_PER_DAY} overs a day over ${s.format.days} days. If they run out first, it\u2019s a draw`)} overs left in the match`); }
  $('totSub').innerHTML = bits.map((b) => `<span>${b}</span>`).join('');
  const prior = s.summaries.slice(0, s.inningsNo).map((x) => `${esc(s.teams[x.battingTeam].name)} ${teamScore(x.runs, x.wickets)}${x.declared ? 'd' : ''}`);
  $('prior').innerHTML = prior.length ? prior.join(' &middot; ') : '';

  // At the crease (the striker first) and the bowler.
  const card = pending ? cardAfter(pending.next, pending.shown) : sum.card;
  const crease = pending ? creaseAfter(pending.next, pending.shown) : s.innings.atCrease.map((b) => b.name);
  const battingNow = (pending?.next ?? s).summaries[s.inningsNo].order;
  const done = !!s.result && !pending;
  $('bugBat').innerHTML = done ? `<div class="bugresult" id="result">${esc(s.result!)}</div>` : crease.map((n, i) => {
    const c = card[n] ?? { runs: 0, balls: 0 };
    const pl = bat.players.find((p) => p.name === n);
    const eyeIn = Math.round(confidenceFor(pl?.form, startStyle(pl?.dev?.traits, c.balls).eyeBalls, pl ? liftAt(batLift(pl), battingNow.indexOf(n) + 1) : 0) * 100);
    const hits = `${count(c.fours ?? 0, 'four')}, ${c.sixes === 1 ? '1 six' : `${c.sixes ?? 0} sixes`}`;
    return `<div class="bugbatter${i === 0 ? ' on' : ''}">
      <div class="bugline"><span class="bugname">${i === 0 ? '<i class="strike" data-tip="On strike|Facing the next ball"><span class="sr">On strike: </span></i>' : ''}${who(battingIndex(s), n)}</span>
        <span class="bugfigs">${num(c.runs, `${n}: ${count(c.runs, 'run')}`, hits)} ${num(`(${c.balls})`, `${count(c.balls, 'ball')} faced`, `Strike rate ${c.balls ? ((100 * c.runs) / c.balls).toFixed(1) : '0.0'} (runs per 100 balls)`, 'small')}</span></div>
      <div class="bugline"><span class="conf"${tip(`Confidence ${eyeIn}%`, 'Grows with balls faced. Starts higher for batters in form or in their preferred position', 'A confident batter times the ball better')}>${icon('pulse', 'Confidence')}<span class="energy"><i style="width:${eyeIn}%"></i></span></span>${moodHtml(n, battingNow.indexOf(n) + 1)}</div>
    </div>`;
  }).join('');

  // The bowler, their figures and the over so far.
  const balls = pending ? v.shownBalls : s.lastOver?.balls ?? [];
  const marks = balls.map(ballMark).join('');
  const bowlName = pending ? pending.next.lastOver!.balls[0].bowler : s.innings.overs > 0 ? s.lastOver?.balls[0]?.bowler : undefined;
  const f = { ...((bowlName && sum.figures[bowlName]) || { balls: 0, maidens: 0, runs: 0, wickets: 0 }) };
  if (pending) for (const { outcome: o } of v.shownBalls) { if (o.legal) f.balls++; f.runs += o.runs + o.extras - (o.byes ?? 0); if (o.wicket && o.wicket.kind !== 'run out') f.wickets++; }
  const bi = 1 - battingIndex(s);
  $('boardCard').style.setProperty('--team2', teamColour(bi));
  $('bugBowl').hidden = done;
  $('bugBowl').innerHTML = `<div class="bugcap"><span>${pending ? 'Bowling' : bowlName ? 'Last over' : 'In the field'}</span>${badge(bi)}</div>
    ${bowlName ? `<div class="bugname">${who(bi, bowlName)}</div>
    <div class="figrow">${figure('O', oversStr(f.balls), `${oversText(f.balls)} bowled`, `By ${bowlName} this innings`)}${figure('M', f.maidens, count(f.maidens, 'maiden'), 'Maidens are full overs that cost the bowler no runs')}${figure('R', f.runs, `${count(f.runs, 'run')} conceded`, `Economy ${f.balls ? ((6 * f.runs) / f.balls).toFixed(2) : '0.00'} runs an over`)}${figure('W', f.wickets, `${count(f.wickets, 'wicket')} taken`, f.wickets ? `Average ${(f.runs / f.wickets).toFixed(1)} runs for each wicket` : 'None yet this innings')}</div>
    <div class="bugover">${marks}${'<span class="todo" aria-hidden="true"></span>'.repeat(Math.max(0, 6 - balls.filter((b) => b.outcome.legal).length))}</div>` : `<div class="bugname">${esc(s.teams[bi].name)}</div>`}`;
  const hurt = visibleHurt();
  $('crease').innerHTML = standHtml()
    + (hurt.length ? `<div class="hurtlist">${hurt.map((h) => `<p class="small"><span class="inj out">${icon('cross')}Injured</span> ${badge(h.team)} <b>${esc(h.name)}</b>, ${esc(INJURIES[h.injury].label)}. <span class="muted">${h.replacedBy ? `Replaced by ${esc(h.replacedBy)}.` : `${INJURIES[h.injury].bats ? 'Can still bat last' : 'Can\u2019t bat'}${h.player.role.kind === 'batter' ? '' : ' and can\u2019t bowl'}${h.fielder ? `; ${esc(h.fielder)} fields for him` : ''}.`}</span></p>`).join('')}</div>` : '');

  // This over, ball by ball.
  $('overDots').innerHTML = marks;

  const over = pending ? s.innings.overs + 1 : s.innings.overs;
  const conceded = balls.reduce((n, b) => n + b.outcome.runs + b.outcome.extras, 0);
  $('pbScore').textContent = teamScore(v.runs, v.wkts);
  $('pbLabel').innerHTML = balls.length ? `${pending ? 'This over' : 'Last over'}${over ? ` (${over})` : ''}<br>${conceded} run${conceded === 1 ? '' : 's'}, ${esc(balls[0].bowler)}` : 'No balls bowled yet';

  const c = matchClock(s);
  const days = s.format.days;
  const bowlP = bowlingSide(s).players;
  const fresh = `<span class="egrid">${bowlP.map((p) => {
    const e = Math.round((s.condition[p.id]?.energy ?? 1) * 100), tired = fatigueEffects(e / 100);
    const slower = Math.round((1 - tired.paceFactor) * 100), wilder = Math.round((tired.errorFactor - 1) * 100);
    return `<span${tip(`${p.name}: ${e}% stamina`, wilder < 5 ? 'Fresh, and bowling at full strength' : `Line and length about ${wilder}% less accurate${slower ? `, and ${slower}% slower` : ''}`, 'Drains with every ball bowled and comes back with rest')}>${esc(p.name.split(' ').pop()!)} <span class="energy${e < 60 ? ' low' : ''}"><i style="width:${e}%"></i></span></span>`;
  }).join('')}</span>`;
  const brk = breakNames(s)[c.session - 1];
  $('clock').innerHTML = `<div class="meta">
    <div class="t-day"><span>${num(`Day ${c.day}${days ? ` of ${days}` : ''}`, `Day ${c.day}${days ? ` of ${days}` : ''}`, `${OVERS_PER_DAY} overs are bowled each day`)} &middot; ${num(`session ${c.session}`, `Session ${c.session} of 3`, `Each session is ${SESSION_OVERS} overs, with a break after it`)}</span><b>${num(c.toBreak, `${count(c.toBreak, 'over')} to ${brk}`, 'Bowlers get some stamina back at every break')} overs to ${brk}</b></div>
    <div class="t-weather"><span>Weather</span><b>${weatherHtml(describeWeather(s.dayNight ? { ...s.weather, light: lightNow(s) } : s.weather))}</b></div>
    ${lightTile(s)}
    ${ballTile(s)}
    ${umpireTile(s, v.shownBalls)}
    <div class="t-pitch"${tip('What the pitch helps right now', 'It changes as the pitch wears. Open the pitch report below for the detail')}><span>Pitch</span><b>${esc(pitchReport(s).helps.replace(/^./, (ch) => ch.toUpperCase()))}</b></div>
  </div><div class="erow"><span class="lbl">Bowlers\u2019 energy</span>${fresh}</div>${pitchHtml(s)}`;
  $('clock').querySelector('details')?.addEventListener('toggle', (e) => { pitchOpen = (e.target as HTMLDetailsElement).open; });
}

/** In a day-night match: the time, and how long until the hard part of the day for batting. */
function lightTile(s: MatchState): string {
  if (!s.dayNight) return '';
  const light = lightNow(s)!, dusk = oversToTwilight(s)!;
  const now = light === 'day' ? `Daylight, ${dusk} over${dusk === 1 ? '' : 's'} to twilight` : light === 'twilight' ? 'Twilight, lights on' : 'Dark, under lights';
  const note = light === 'day' ? 'Batting is easiest once the ball is old, before twilight' : light === 'twilight' ? 'The pink ball is hardest to see now, and a newer one swings more' : 'A newer ball swings more in the cool air. Dew takes the spinners\u2019 grip';
  return `<div class="balltile t-light"><span>Light, ${clockText(clockAt(s.dayNight, s.matchOvers))}</span><b>${now}</b><small class="bseen">${note}</small></div>`;
}

/** The umpires (three marks for a near-perfect one), and in a Test the reviews each side has left this innings. */
function umpireTile(s: MatchState, shown: BallRecord[]): string {
  if (!s.umpires) return '';
  const dots = (n: number) => `<i aria-hidden="true">${'\u25cf'.repeat(n)}${'\u25cb'.repeat(3 - n)}</i>`;
  const one = (u: Umpire) => `<span class="ump"${tip(`${u.name}: ${UMPIRE_WORDS[u.rating]}`, `Gets about ${Math.round(UMPIRE_MISTAKES[u.rating] * 100)}% of close calls wrong (tight LBWs and thin edges)`)}>${esc(u.name)} ${dots(u.rating)}<span class="sr">, rated ${u.rating} out of 3</span></span>`;
  const key = `<small class="umpkey"><span class="sr">Key to the dots: </span>${([3, 2, 1] as const).map((n) => `<span${tip(`${n} out of 3: ${UMPIRE_WORDS[n]}`, `Gets about ${Math.round(UMPIRE_MISTAKES[n] * 100)}% of close calls wrong`)}>${dots(n)} ${UMPIRE_WORDS[n]}</span>`).join('')}</small>`;
  const left = s.innings.reviews ? { ...s.innings.reviews } : null;
  if (left) for (const b of shown) { const r = b.outcome.umpiring?.review; if (r) left[r.side] = r.left; }
  const bi = battingIndex(s);
  const revs = (i: number, n: number) => `${esc(s.teams[i].name)} ${num(n, `${count(n, 'review')} left`, `Each side can get ${REVIEWS} reviews wrong in an innings. Successful ones are kept`)}`;
  return `<div class="umptile t-umps"><span>Umpires</span><b>${s.umpires.map(one).join('')}</b>${key}${left ? `<small>Reviews left: ${revs(bi, left.batting)}, ${revs(1 - bi, left.fielding)}</small>` : ''}</div>`;
}

let pitchOpen = false;
/** The pitch as it is now: a one-line read, opening out to how each property has changed and the rough at each end. */
function pitchHtml(s: MatchState): string {
  const r = pitchReport(s);
  const bar = (label: string, v: number, v0: number, note: string) => {
    const pct = Math.round(v * 100), d = Math.round((v - v0) * 100);
    const ch = Math.abs(d) >= 3 ? ` <em class="${d > 0 ? 'up' : 'dn'}">${d > 0 ? '+' : '\u2212'}${Math.abs(d)} since the start</em>` : '';
    return `<div class="pbar"${tip(`${label}: ${pct}%`, `Affects ${note}`, `It was ${Math.round(v0 * 100)}% at the start of the match`)}><span>${label}</span><span class="energy wide"><i style="width:${pct}%"></i></span><b>${pct}%</b><small>${note}${ch}</small></div>`;
  };
  return `<details class="pitch"${pitchOpen ? ' open' : ''}><summary><span class="lbl">Pitch report</span> <span class="pshow"></span> &middot; <b>Day ${Math.min(Math.floor(r.day), s.format.days ?? 5)}:</b> ${esc(r.summary)}</summary>
    <div class="pgrid">
      ${bar('Grass', r.now.grass, r.start.grass, 'seam movement')}
      ${bar('Moisture', r.now.moisture, r.start.moisture, 'grip, slower and lower')}
      ${bar('Hardness', r.now.hardness, r.start.hardness, 'pace and bounce')}
      ${bar('Dust and wear', r.now.dust, r.start.dust, 'grip and turn')}
      ${bar('Cracks', r.now.cracks, r.start.cracks, 'variable bounce, sharp deviation')}
      ${bar('Uneven bounce', r.now.unevenness, r.start.unevenness, 'up-and-down')}
    </div>
    ${pitchMap(r)}
    <p class="note">Helps: <b>${esc(r.helps)}</b>. Bounce ${r.bounce >= 0.8 ? 'steep' : r.bounce >= 0.45 ? 'true' : 'low and slow'}${r.now.unevenness > 0.45 ? ', and keeping low now and then' : ''}.</p>
  </details>`;
}

/** The batting card part-way through a pending over: rebuilt from the balls. */
function cardAfter(next: MatchState, shown: number) {
  const card: Record<string, { runs: number; balls: number; fours?: number; sixes?: number }> = {};
  const base = match.summaries[match.inningsNo].card;
  for (const [k, c] of Object.entries(base)) card[k] = { ...c };
  for (const b of next.lastOver!.balls.slice(0, shown)) {
    const c = (card[b.striker] ??= { runs: 0, balls: 0 });
    c.runs += b.outcome.runs;
    if (b.outcome.boundary === 4) c.fours = (c.fours ?? 0) + 1;
    if (b.outcome.boundary === 6) c.sixes = (c.sixes ?? 0) + 1;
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
      const team = match.teams[(pending?.next ?? match).summaries[l.innings]?.battingTeam ?? match.inningsTeams[l.innings] ?? 0];
      out.push(`<li class="inn">${esc(team.name)} ${match.format.inningsPerSide === 2 ? `${ordinal(Math.floor(l.innings / 2))} ` : ''}innings</li>`);
    }
    const cls = l.wicket ? 'w' : l.boundary ? 'b4' : l.review ? 'rv' : '';
    const rn = l.wicket ? 'W' : l.extras ? `${l.runs + l.extras}x` : l.runs ? String(l.runs) : '•';
    if (!l.label) { out.push(`<li class="eo">${esc(scoresIn(l.text))}</li>`); continue; }
    const rp = (l.wicket || l.review) && replayFor(l.innings, l.label) ? ` <button class="rp" data-rp="${l.innings}|${esc(l.label)}">${icon('cube')}Replay</button>` : '';
    out.push(`<li class="${cls}${flash && i >= log.length - (pending ? 1 : 6) ? ' new' : ''}"><span class="lb">${esc(l.label)}</span><span class="rn">${rn}</span><span>${esc(l.text.startsWith(l.label + ' ') ? l.text.slice(l.label.length + 1) : l.text)}${rp}</span></li>`);
    if (l.endOfOver && !(pending && i === log.length - 1 && pending.shown < pending.next.lastOver!.balls.length)) out.push(`<li class="eo oe">${esc(scoresIn(l.endOfOver))}</li>`);
  }
  items.push(...out.reverse());
  $('comm').innerHTML = items.join('') || '<li class="eo">Play has not started. Use the buttons above to bowl the first ball.</li>';
  fitCommentary();
}
/** The latest over should show without scrolling: set the text a little tighter when it wouldn't. */
function fitCommentary() {
  const ul = $('comm');
  ul.classList.remove('tight', 'tighter');
  const items = [...ul.children] as HTMLElement[];
  const firstBall = items.findIndex((li) => li.querySelector('.lb'));
  if (firstBall < 0) return;
  const before = items.findIndex((li, i) => i > firstBall && li.classList.contains('oe'));
  const last = items[before < 0 ? items.length - 1 : before - 1];
  for (const cls of ['tight', 'tighter']) {
    if (last.getBoundingClientRect().bottom - items[0].getBoundingClientRect().top <= ul.clientHeight) return;
    ul.classList.add(cls);
  }
}

function renderScorecards() {
  const s = pending ? pending.next : match;
  const tabs = s.summaries.map((x, i) => `<button aria-pressed="${i === scTab}" data-sc="${i}">${esc(s.teams[x.battingTeam].name)}${s.format.inningsPerSide === 2 ? ` ${i < 2 ? '1st' : '2nd'}` : ''} innings</button>`).join('');
  $('scTabs').innerHTML = tabs;
  const sum = s.summaries[Math.min(scTab, s.summaries.length - 1)];
  if (!sum) return;
  const bat = s.teams[sum.battingTeam];
  const hurt = (s.hurt ?? []).filter((h) => h.team === sum.battingTeam);
  const byName = new Map([...bat.players, ...hurt.map((h) => h.player)].map((p) => [p.name, p]));
  const at = s.summaries.indexOf(sum);
  // Injured before this innings and unable to bat in it.
  const absent = hurt.filter((h) => !h.replacedBy && !INJURIES[h.injury].bats && (h.innings ?? 9) < at && !sum.order.includes(h.name)).map((h) => h.name);
  const batRows = [...sum.order, ...absent].map((n) => {
    const c = sum.card[n];
    const isIn = (s.inningsNo === s.summaries.indexOf(sum)) && s.innings.atCrease.some((b) => b.name === n) && !s.result;
    const how = c?.out ?? (c?.retired ? 'retired hurt' : absent.includes(n) ? 'absent hurt' : isIn ? 'not out' : c ? 'not out' : 'did not bat');
    const sr = c && c.balls ? ((c.runs / c.balls) * 100).toFixed(0) : '';
    const cap = byName.get(n)?.id === bat.captainId ? ` <span class="capt" title="Captain">${icon('captain', 'Captain').replace('class="ic"', 'class="ic solo"')}</span>` : '';
    return `<tr><td>${who(sum.battingTeam, n)}${cap}<span class="role">${esc(how)}</span></td><td class="r">${c?.runs ?? ''}</td><td class="r">${c?.balls ?? ''}</td><td class="r">${c?.fours ?? ''}</td><td class="r">${c?.sixes ?? ''}</td><td class="r">${sr}</td></tr>`;
  }).join('');
  const batRuns = Object.values(sum.card).reduce((a, c) => a + c.runs, 0);
  const extras = sum.runs - batRuns;
  const bowlRows = sum.bowlingOrder.map((n) => {
    const f = sum.figures[n];
    return `<tr><td>${who(1 - sum.battingTeam, n)}</td><td class="r">${oversStr(f.balls)}</td><td class="r">${f.maidens}</td><td class="r">${f.runs}</td><td class="r">${f.wickets}</td><td class="r">${f.balls ? ((f.runs / f.balls) * 6).toFixed(2) : ''}</td></tr>`;
  }).join('');
  $('scorecard').innerHTML = `
    <table class="sheet"><thead><tr><th>Batter</th><th class="r">R</th><th class="r">B</th><th class="r">4s</th><th class="r">6s</th><th class="r">SR</th></tr></thead><tbody>${batRows}
    <tr><td>Extras</td><td class="r">${extras}</td><td colspan="4"></td></tr>
    <tr><td><b>Total</b></td><td class="r"><b>${teamScore(sum.runs, sum.wickets)}${sum.declared ? ' dec' : ''}</b></td><td colspan="4" class="r">${oversStr(sum.overs * 6 + 0)} overs</td></tr></tbody></table>
    <p class="note">Fall of wickets: ${sum.fallOfWickets.length ? sum.fallOfWickets.map((x) => esc(fallText(x))).join('; ') : 'none yet'}</p>
    <table class="sheet"><thead><tr><th>Bowler</th><th class="r">O</th><th class="r">M</th><th class="r">R</th><th class="r">W</th><th class="r">Econ</th></tr></thead><tbody>${bowlRows || '<tr><td colspan="6">Yet to bowl</td></tr>'}</tbody></table>
    <button id="bScores" style="margin-top:10px">Show scores as ${scoreOrder() === 'wickets' ? '245/3' : '3/245'}</button>`;
}

const band = (v: number) => (v <= 5 ? 'a1' : v <= 10 ? 'a2' : v <= 15 ? 'a3' : 'a4');
const attr = (label: string, v: number) => `<div><span>${esc(label)}</span><span class="${band(v)}">${v}</span></div>`;

function renderSheets() {
  const s = match;
  $('sheets').innerHTML = s.teams.map((t, ti) => {
    const order = battingOrder(t);
    const rows = order.map((p) => {
      const isOpen = open.has(p.id);
      const cap = p.id === t.captainId ? ` <span class="capt" title="Captain">${icon('captain', 'Captain').replace('class="ic"', 'class="ic solo"')}</span>` : '';
      const energy = s.condition[p.id]?.energy ?? 1;
      const style = `${p.batHand === 'right' ? 'RHB' : 'LHB'}, ${p.bowlArm === 'right' ? 'right' : 'left'}-arm ${BOWLER_STYLE_LABELS[p.bowlStyle].toLowerCase()}`;
      const detail = isOpen ? `<tr><td colspan="5">${attrsHtml(p)}</td></tr>` : '';
      // Their players open in the pop-up, which only shows what the manager knows.
      const theirs = ti !== managed && !!cfg.abilityOf;
      return `<tr><td>${theirs ? who(ti, p.name) : `<button class="pl" data-pl="${p.id}" aria-expanded="${isOpen}">${esc(displayName(p))}</button>`}${cap}<span class="role">${esc(p.role.label)}</span><span class="role">${esc(style)}. In the field: ${esc(p.role.fielding.toLowerCase())}</span>${theirs ? cfg.playerTools?.(ti, p.name) ?? '' : ''}</td>${posTd(p)}
        <td class="r">${theirs ? cfg.abilityOf!(ti, p) : p.ca}</td><td class="r" data-v="${energy}"><span class="energy" title="Energy ${Math.round(energy * 100)}%"><i style="width:${Math.round(energy * 100)}%"></i></span></td><td class="r" data-v="${s.condition[p.id]?.confidence ?? 0.5}">${(() => { const cf = Math.round((s.condition[p.id]?.confidence ?? 0.5) * 100); return `<span class="energy${cf < 40 ? ' low' : ''}" title="Confidence ${cf}%"><i style="width:${cf}%"></i></span>`; })()}</td></tr>${detail}`;
    }).join('');
    return `<div class="card"><h2>${esc(t.name)}${ti === managed ? ' (your side)' : ''}</h2>
      <table class="sheet" data-sorts="side${ti}"><thead><tr><th>Player and role (tap for attributes)</th>${POS_TH}<th class="r">CA</th><th class="r" data-name="Energy" title="Energy">${icon('bolt', 'Energy').replace('class="ic"', 'class="ic solo"')}</th><th class="r" title="Bowling confidence: dots, maidens, wickets, edges and LBW shouts build it; boundaries and easy runs drain it">Confidence</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }).join('');
}

const PLAN_NOTES: Record<BattingPlan, string> = {
  attackShort: 'Anything short is pulled, hooked or cut: more runs, and more top edges against a quick with men out.',
  legSide: 'Work the ball off the pads and through midwicket; balls well outside off are left. Playing across the line brings in LBW and leading edges.',
  offSide: 'Drive, punch and cut through the off side, opening the face even to straighter balls. Outside edges are the risk.',
};
/** Roles changed part-way through an over: they start once it's finished. */
let queuedRoles: Pick<Team, 'batRoles' | 'bowlRoles'> | null = null;
const rolesNow = () => queuedRoles ?? match.teams[managed];
function withRoles(s: MatchState, r: Pick<Team, 'batRoles' | 'bowlRoles'>): MatchState {
  return { ...s, teams: s.teams.map((t, i) => (i === managed ? { ...t, batRoles: r.batRoles, bowlRoles: r.bowlRoles } : t)) as [Team, Team] };
}
function setRole(kind: 'bat' | 'bowl', id: string, role: string) {
  const { batRoles, bowlRoles } = rolesNow();
  const r = kind === 'bat' ? { batRoles: { ...batRoles, [id]: role as BatRole }, bowlRoles } : { batRoles, bowlRoles: { ...bowlRoles, [id]: role as BowlRole } };
  if (pending) queuedRoles = r; else match = withRoles(match, r);
}
const rolesOpen = { bat: false, bowl: false };
/** Everyone's role, starting from the first XI planner's and open to change during the match. */
function rolesPanel(t: Team, kind: 'bat' | 'bowl'): string {
  const keeper = keeperOf(t)?.id;
  const set = (kind === 'bat' ? rolesNow().batRoles : rolesNow().bowlRoles) as Record<string, string> | undefined;
  const all = Object.entries(kind === 'bat' ? BAT_ROLES : BOWL_ROLES).map(([k, x]) => [k, x.label] as [string, string]);
  const usual = all[0][0];
  const order = battingOrder(t);
  const list = kind === 'bat' ? order : order.filter((p) => p.id !== keeper && (p.role.bowling || (set?.[p.id] ?? usual) !== usual));
  const n = list.filter((p) => (set?.[p.id] ?? usual) !== usual).length;
  return `<details class="mroles" data-roles="${kind}" ${rolesOpen[kind] ? 'open' : ''}><summary>${kind === 'bat' ? 'Batting' : 'Bowling'} roles${n ? ` (${n} set)` : ''}</summary>
    <p class="note">${kind === 'bat' ? 'These apply while step 1 is Natural game and nothing is set in steps 2 and 3.' : 'The captain follows these when he picks the bowler. A bowler you name yourself wins.'} Changes here are for this match and start from the next over.</p>
    ${list.map((p) => `<div class="order-row"><span>${esc(p.name)}</span><select data-${kind}role="${p.id}" aria-label="${kind === 'bat' ? 'Batting' : 'Bowling'} role for ${esc(p.name)}">${opts(all, set?.[p.id] ?? usual)}</select></div>`).join('')}</details>`;
}

/** Dropdown lists on the right-hand tiles that are open (they stay open as the tile redraws). */
const listsOpen = new Set<string>();
const listPanel = (id: string, title: string, set: number, body: string) => `<details class="mroles" data-list="${id}" ${listsOpen.has(id) ? 'open' : ''}><summary>${title}${set ? ` <span class="count">${set} set</span>` : ''}</summary>${body}</details>`;
const approachChoices = (): [string, string][] => [...(Object.entries(APPROACH_LABELS) as [string, string][]), ['rr:2', 'Target 2 an over'], ['rr:4', 'Target 4 an over']];

/** Step 1 when batting: how the whole side goes about it. */
function teamApproach(): string {
  const target = batOrders.mode === 'target';
  return `<div class="sel"><label for="oMode">Approach</label><select id="oMode">${opts([...Object.entries(APPROACH_LABELS).map(([k, l]) => [`a:${k}`, l] as [string, string]), ['target', 'Target run rate']], target ? 'target' : `a:${batOrders.approach}`)}</select></div>
    ${target ? `<div class="ctl"><label for="oRR">Runs an over</label><input type="range" id="oRR" min="1" max="6" step="0.25" value="${batOrders.target}"><output>${batOrders.target.toFixed(2)}</output></div>` : ''}`;
}
/** Step 1 when bowling: the field everyone bowls to. */
function teamField(): string {
  const mine = match.teams[managed];
  const list: [string, string][] = [['captain', `Captain decides (${mine.players.find((p) => p.id === mine.captainId)?.name ?? ''})`], ...Object.keys(FIELDS).map((k) => [k, k] as [string, string]), ['custom', bowlOrders.customFields.all ? 'Custom field' : 'Custom field (set it up)']];
  return `<div class="sel"><label for="oField">Field</label><div class="lockrow"><select id="oField">${opts(list, bowlOrders.field)}</select><button data-editfield="all">Edit field</button></div></div>`;
}
const whoPicks = () => `<div class="sel"><label>Choosing bowlers</label><div class="seg" role="group" aria-label="Choosing bowlers"><button data-pick="0" aria-pressed="${!bowlOrders.pick}">Captain decides</button><button data-pick="1" aria-pressed="${!!bowlOrders.pick}">I pick each over</button></div></div>`;

/** The right-hand tiles: orders that apply whoever is on strike or bowling. The side in action comes first. */
function renderOrders() {
  const s = match;
  const opp = s.teams[1 - managed];
  const mine = s.teams[managed];
  const batting = teamIndex(s, battingSide(s)) === managed;
  const row = (name: string, sub: string, control: string) => `<div class="order-row"><span>${esc(name)}<span class="role" style="display:block;color:var(--mute);font-size:12px">${esc(sub)}</span></span>${control}</div>`;
  const oppBowlers = opp.players.filter((p) => p.role.bowling || s.summaries.some((x) => x.figures[p.name]));
  const locked = Object.entries(batOrders.locked);
  const byBowler = oppBowlers.filter((p) => batOrders.byBowler[p.name]).length;
  const bat = `${batting ? '<p class="note">These run alongside the plan steps and apply to every batter.</p>' : `<h3>Step 1: whole team</h3>${teamApproach()}`}
    <h3>Always on</h3>
    <div class="sel"><label for="oPlan">Scoring plan</label><select id="oPlan">${opts([['', 'No special plan'], ...(Object.entries(BATTING_PLAN_LABELS) as [string, string][])], batOrders.plan ?? '')}</select></div>
    ${batOrders.plan ? `<p class="note">${esc(PLAN_NOTES[batOrders.plan])}</p>` : ''}
    <div class="sel"><label for="oStance">Stance at the crease</label><select id="oStance">${opts([['own', 'Each batter\u2019s own preference'], ['deep', 'Deep in the crease'], ['balanced', 'Balanced'], ['forward', 'In front of the crease']], batOrders.stance)}</select></div>
    <label class="check"><input type="checkbox" id="oFarm" ${batOrders.farm ? 'checked' : ''}><span>Farm the strike with the tail <span class="muted small" style="display:block">A set batter turns down early singles and pinches one late in the over.</span></span></label>
    <label class="check"><input type="checkbox" id="oCoach" ${coachOn ? 'checked' : ''}><span>Assistant coach alerts <span class="muted small" style="display:block">Points out big changes in how they\u2019re bowling to you.</span></span></label>
    <h3>Player lists</h3>
    ${batting && s.innings.toCome.length ? listPanel('order', `Still to bat (${s.innings.toCome.length})`, batOrders.nightwatch ? 1 : 0, orderPanel(s)) : ''}
    ${rolesPanel(mine, 'bat')}
    ${listPanel('byBowler', 'Step 2 for each bowler', byBowler, `<p class="note">How your batters play each bowler. Beats the whole-team approach.</p>${oppBowlers.map((p) => row(p.name, p.role.bowling || p.role.label, `<select data-tb="${esc(p.name)}" aria-label="Approach against ${esc(p.name)}">${opts([['', 'Follow step 1'], ...approachChoices()], batOrders.byBowler[p.name] ?? '')}</select>`)).join('')}`)}
    ${locked.length ? `<p class="note">Set for every bowler: ${locked.map(([n, v]) => `${esc(n)} (${esc(v ? tempoText(v) : 'follows step 2')})`).join(', ')}.</p>` : ''}
    <p class="note">Batters still put away bad balls and won\u2019t throw their wicket away chasing a target, depending on their Decisions, Teamwork and Aggression.</p>`;

  const myKeeper = keeperOf(mine)?.id;
  const bowlers = mine.players.filter((p) => p.role.bowling && p.id !== myKeeper);
  const bowl = `${batting ? `<h3>Step 1: whole team</h3>${teamField()}${whoPicks()}` : '<p class="note">These run alongside the plan steps.</p>'}
    ${prePlansPanel(s)}
    <h3>Player lists</h3>
    ${rolesPanel(mine, 'bowl')}
    ${listPanel('plans', 'Step 2 for each bowler', bowlers.filter((p) => bowlOrders.plans[p.id]).length, bowlers.map((p) => {
      const list = strategiesFor(asBowler(p)).map((x) => [x.name, x.name] as [string, string]);
      return row(p.name, isSpin(p.bowlStyle) ? 'spin' : 'pace', `<select data-plan="${p.id}" aria-label="Plan for ${esc(p.name)}">${opts([['', 'Captain\u2019s plan'], ...list, [AREA, bowlOrders.plans[p.id] === AREA ? `Target area: ${areaText(bowlOrders.areas[p.id])}` : 'Target area (set it when they bowl)']], bowlOrders.plans[p.id] ?? '')}</select>`);
    }).join(''))}
    <p class="note">${bowlOrders.pick ? 'Simulations stop before each over you bowl so you can pick the bowler. ' : ''}Bowlers with low Teamwork may still go off the plan.</p>`;

  // The side not in action folds away underneath.
  const tile = (id: 'batOrders' | 'bowlOrders', live: boolean, ic: string, title: string, when: string, body: string) => {
    const el = $(id);
    el.style.order = live ? '1' : '2';
    el.innerHTML = live ? `<h2>${ic}${title}</h2>${body}` : `<details class="later" data-list="${id}" ${listsOpen.has(id) ? 'open' : ''}><summary>${ic}<span>${title} <small>${when}</small></span></summary>${body}</details>`;
  };
  tile('batOrders', batting, icon('bat'), 'Batting orders', 'for when you bat', bat);
  tile('bowlOrders', !batting, icon('ball'), 'Bowling orders', 'for when you bowl', bowl);
}
const tempoText = (v: string) => (v.startsWith('rr:') ? `Target ${v.slice(3)} an over` : APPROACH_LABELS[v as BattingApproach] ?? v);

/** The pre-match plans for the opposition batters: what they are, and a switch to follow them or not. */
function prePlansPanel(s: MatchState): string {
  const pp = s.prePlans;
  if (!pp) return '';
  const opp = s.teams[1 - managed];
  const rows = opp.players.filter((p) => !isTailEnder(p, opp)).map((p) => [p.name, describePlan(pp.batters[p.name])]).filter(([, d]) => d);
  const tail = describePlan(pp.tail);
  if (!rows.length && !tail) return '';
  return `<label class="check"><input type="checkbox" id="oPre" ${pp.off ? '' : 'checked'}><span>Follow my pre-match plans <span class="muted small" style="display:block">The captain brings on the bowling you planned for the batter on strike, with your plan and field. Anything you set in step 3 wins over them.</span></span></label>
    ${pp.off ? '' : listPanel('pre', 'Pre-match plans', 0, `<ul class="plain small">${rows.map(([n, d]) => `<li><b>${esc(n)}</b>: ${esc(d)}</li>`).join('')}${tail ? `<li><b>The tail</b>: ${esc(tail)}</li>` : ''}</ul>`)}`;
}

/** Redraw the plan tile and the right-hand tiles after an order changes, keeping the keyboard where it was. */
function redrawPlans() {
  const el = document.activeElement as HTMLElement | null;
  const attrs = el ? [...el.attributes].filter((a) => a.name.startsWith('data-')) : [];
  const same = el?.id ? `#${CSS.escape(el.id)}` : attrs.length ? attrs.map((a) => `[${a.name}="${CSS.escape(a.value)}"]`).join('') : '';
  renderPreview();
  renderOrders();
  if (same && !document.querySelector('dialog[open]')) (document.querySelector(same) as HTMLElement | null)?.focus({ preventScroll: true });
}

/** Who bowls next, and the plan for that over as three steps: whole team, this bowler, each batter. */
function renderPreview() {
  // The next over's field may have changed with the orders.
  if (!anim) drawGround(1e9);
  let s = match;
  const el = $('preview');
  if (s.awaiting === 'followOn' && !pending) {
    el.hidden = false;
    const bi = battingIndex(s);
    const lead = teamTotal(s, 1 - bi) - teamTotal(s, bi);
    el.innerHTML = `<h2>Enforce the follow-on?</h2><p>${esc(s.teams[bi].name)} are all out, ${lead} behind. You can make them bat again straight away, or bat a second time yourselves. ${Math.max(0, oversLeft(s))} overs are left in the match.</p>
      <div class="bar"><button class="go" id="foYes">Enforce the follow-on</button><button id="foNo">Bat again</button></div>`;
    return;
  }
  if (s.result || (pending && pending.shown >= pending.next.lastOver!.balls.length)) { el.hidden = true; return; }
  el.hidden = false;
  const side = bowlingSide(s);
  // Part-way through an over: the same bowler, and the batters in now. Changes apply from the next ball.
  const midBall = pending ? pending.shown : -1;
  const midBowler = pending ? side.players.find((q) => q.name === pending!.next.lastOver!.balls[0].bowler) : undefined;
  if (pending) {
    const names = creaseAfter(pending.next, pending.shown);
    const all = [...s.innings.atCrease, ...s.innings.toCome];
    s = { ...s, innings: { ...s.innings, atCrease: names.map((n) => all.find((b) => b.name === n) ?? { ...s.innings.atCrease[0], name: n }) as typeof s.innings.atCrease } };
  }
  const pickId = pickedBowler(s);
  const ordered = midBowler ?? (pickId ? side.players.find((p) => p.id === pickId) : undefined);
  const planned = ordered ? undefined : plannedBowler(s);
  const p = ordered ?? planned?.player ?? captainsBowler(s);
  const sum = s.summaries[s.inningsNo];
  const f = sum.figures[p.name];
  const energy = Math.round((s.condition[p.id]?.energy ?? 1) * 100);
  const conf = Math.round((s.condition[p.id]?.confidence ?? 0.5) * 100);
  const bw = asBowler(p);
  const captainPlan = suggestStrategy(matchClock(s).ballAge, bw);
  const t = p.bowling;
  const keys = isSpin(p.bowlStyle) ? (['control', 'spin', 'flight'] as const) : (['control', 'pace', 'seam'] as const);
  const legalShown = pending ? pending.next.lastOver!.balls.slice(0, midBall).filter((b) => b.outcome.legal).length : 0;
  const status = pending ? `This over (${s.innings.overs + 1}), ${legalShown} ball${legalShown === 1 ? '' : 's'} bowled. Changes apply from the next ball.` : `Next over (${s.innings.overs + 1})`;
  const why = pending ? '' : ordered ? (bowlOrders.next === 'captain' && bowlOrders.pick ? (pickId === s.endBowlerId ? 'Your pick: same bowler from this end.' : 'Your pick: the captain\u2019s suggestion.') : 'Your choice.') : planned ? `Your pre-match plan: ${ATTACK_LABELS[planned.attack].toLowerCase()} at ${planned.batter}.` : 'Captain\u2019s choice.';
  const weBowl = teamIndex(s, side) === managed;
  const fact = (label: string, value: string) => `<div><span>${label}</span><b>${value}</b></div>`;
  const picker = weBowl ? `<div class="pickbowler">${pending ? '' : `<div class="sel"><label for="pvBowler">Bowler for this over</label><select id="pvBowler">${opts([...(bowlOrders.pick ? [] : [['captain', `Captain\u2019s choice${ordered ? '' : ` (${p.name}, ${bowlingText(p)})`}`] as [string, string]]), ...eligibleBowlers(s).map((q) => [q.id, bowlerOption(s, q)] as [string, string])], bowlOrders.pick || ordered ? p.id : 'captain')}</select></div>`}${whoPicks()}</div>` : '';
  const whoCard = `<div class="bowlstrip"><div class="who"><b>${who(1 - battingIndex(s), p.name)}</b><span>${esc(p.role.bowling || p.role.label)}, ${p.bowlArm}-arm ${esc(BOWLER_STYLE_LABELS[p.bowlStyle].toLowerCase())}. ${esc(why)}</span></div>
    <div class="facts">${keys.map((k) => fact(ATTR_NAMES[k], String(t[k]))).join('')}${fact('Energy', `${energy}%`)}${fact('Confidence', `<span title="Confidence ${conf}%">${conf >= 65 ? 'On a roll' : conf <= 35 ? 'Struggling' : 'Steady'}</span>`)}${fact(pending ? 'Before this over' : 'Figures', f ? `${oversStr(f.balls)}-${f.maidens}-${f.runs}-${f.wickets}` : 'Yet to bowl')}</div>${picker}</div>`;
  const step = (n: number, title: string, rank: string, body: string) => `<section class="step s${n}"><h3><i class="num">${n}</i><span>${title}</span><small>${rank}</small></h3>${body}</section>`;
  const arrow = (dir: 'r' | 'd') => `<div class="flowarrow ${dir}" aria-hidden="true"><span>${dir === 'r' ? '\u2192' : '\u2193'}</span></div>`;
  const outcome = (rows: [string, string, number | string][]) => `<p class="outcome">${rows.map(([label, text, from]) => `<span>${label} <b>${esc(text)}</b> <em>${typeof from === 'number' ? `from step ${from}` : esc(from)}</em></span>`).join('')}</p>`;
  const flow = (one: string, two: string, three: string) => `<div class="flow">${step(1, 'Whole team', 'the starting point', one)}${arrow('r')}${step(2, `${weBowl ? 'When' : 'Against'} ${esc(p.name)}${weBowl ? ' bowls' : ''}`, 'beats step 1', two)}${arrow('d')}${step(3, 'Each batter', 'beats steps 1 and 2', three)}</div>`;
  const bi = battingIndex(s);
  const hand = (name: string) => { const pl = s.teams[bi].players.find((q) => q.name === name); return pl ? (pl.batHand === 'right' ? 'RHB' : 'LHB') : ''; };
  const batterHead = (name: string, i: number, button: string) => `<div class="planhead"><span class="bname">${who(bi, name)} <span class="muted">${hand(name)}${i === 0 ? ', on strike' : ''}</span></span>${button}</div>`;
  const lockText = (on: boolean) => (on ? `${icon('lock')}Every bowler` : `${icon('unlock')}This bowler only`);
  let ctl: string;
  if (weBowl) {
    const plan = bowlOrders.plans[p.id] ?? '';
    const list = strategiesFor(bw).map((x) => [x.name, x.name] as [string, string]);
    // What will really be bowled: your orders with the pre-match plans filled in, then the captain's own ideas.
    const own = orders(s).bowling ?? {};
    const full = withPrePlans(s, { bowling: own }).bowling ?? {};
    const calls = plan ? [] : captainCalls(s, p, fieldIsCaptains(full, p.id));
    const planText = (v: string, a?: TargetArea) => (v === AREA ? `Target area: ${areaText(a)}` : v);
    const fieldText = (c?: FieldChoice) => (!c || c.mode === 'captain' ? 'Captain\u2019s field' : c.mode === 'custom' ? 'Custom field' : c.name);
    const sharing = bowlOrders.sharedFields?.[p.id] !== undefined;
    const pairNames = s.innings.atCrease.map((b) => b.name);
    const shareBtn = `<button class="lock sharefield" data-sharefield="${esc(p.id)}" aria-pressed="${sharing}" aria-label="Same field for both batters" title="${sharing ? 'Same field for both batters. Click to set them separately' : `Use the same field for both batters when ${esc(p.name)} bowls`}">${icon(sharing ? 'lock' : 'unlock')}<span>Same field for both batters</span></button>`;
    const batters = s.innings.atCrease.map((b, i) => {
      const locked = !!bowlOrders.batterLocks?.[b.name];
      const key = `${locked ? '*' : p.id}|${b.name}`;
      const mine = bowlOrders.pairPlans[key];
      const pre = full.strategyByPair?.[`${p.id}|${b.name}`];
      const call = calls.find((c) => c.batter === b.name);
      const bowls: [string, string, number | string] = mine ? ['Plan:', planText(mine, bowlOrders.pairAreas[key]), 3] : pre ? ['Plan:', pre, 'from your pre-match plan'] : plan ? ['Plan:', planText(plan, bowlOrders.areas[p.id]), 2] : ['Plan:', call?.plan ?? captainPlan, 'captain\u2019s choice'];
      // Which side of the wicket: your order, or whatever the plan that applies wants to this batter.
      const mySide = bowlOrders.pairSides[key], side2 = bowlOrders.sides[p.id];
      const used = mine ? (mine === AREA ? '' : mine) : pre ?? (plan ? (plan === AREA ? '' : plan) : call?.plan ?? captainPlan);
      const strat = BOWLING_STRATEGIES[used] ?? GAMBITS[used]?.strategy ?? BOWLING_STRATEGIES['Standard Test plan'];
      const from: [string, string, number | string] = ['Wicket:', (mySide ?? side2 ?? wicketFor(strat, bw, b.hand)) === 'around' ? 'Around' : 'Over', mySide ? 3 : side2 ? 2 : 'from the plan'];
      const fkey = fieldKey(p.id, b.name);
      const ownField = pairField(fkey) ? own.fieldByPair?.[`${p.id}|${b.name}`] ?? own.fieldByPair?.[key] : undefined;
      const preField = full.fieldByPair?.[`${p.id}|${b.name}`];
      const sets: [string, string, number | string] = ownField ? ['Field:', fieldText(ownField), 3] : preField ? ['Field:', fieldText(preField), 'from your pre-match plan'] : ['Field:', fieldText(own.field), 1];
      const fieldOpts: [string, string][] = [['', 'Follow step 1'], ['captain', 'Captain\u2019s field'], ...Object.keys(FIELDS).map((k) => [k, k] as [string, string]), ['custom', bowlOrders.customFields[fkey] ? 'Custom field' : 'Custom field (set it up)']];
      return `<div class="bpair">${batterHead(b.name, i, `<button class="lock" data-block="${esc(b.name)}" data-from="${esc(`${p.id}|${b.name}`)}" aria-pressed="${locked}" title="${locked ? 'Go back to a plan for each bowler' : 'Use this plan, side of the wicket and field for this batter whichever bowler is on'}">${lockText(locked)}</button>`)}
        ${planControl(key, 'pair', 'Plan', [['', 'Follow step 2'], ...list], bowlOrders.pairPlans[key] ?? '', bowlOrders.pairAreas[key])}
        ${sideControl(key, 'pair', mySide, ` to ${b.name}`)}
        <div class="sel fieldsel"><label>Field</label><div class="lockrow"><select data-bf="${esc(fkey)}" data-box="${i}" aria-label="Field against ${esc(b.name)}">${opts(fieldOpts, pairField(fkey))}</select><button data-editfield="${esc(fkey)}" data-title="Field for ${esc(locked && !sharing ? 'every bowler' : p.name)} to ${sharing ? 'both batters' : esc(b.name)}">Edit field</button></div>${i === 0 && pairNames.length > 1 ? shareBtn : ''}</div>
        ${outcome([bowls, from, sets])}</div>`;
    }).join('');
    ctl = flow(`${teamField()}<p class="note">The captain picks the bowling plans until you set one in step 2 or 3.</p>`,
      `${planControl(p.id, 'bowler', 'Plan', [['', `Captain\u2019s plan (${captainPlan})`], ...list], plan, bowlOrders.areas[p.id])}${sideControl(p.id, 'bowler', bowlOrders.sides[p.id], '')}${captainNote(s, p, plan)}`,
      `<div class="pairs sharable${sharing ? ' sharing' : ''}" data-batters="${esc(JSON.stringify(pairNames))}">${batters}</div>`);
  } else {
    const tb = batOrders.byBowler[p.name] ?? '';
    const base = batOrders.mode === 'target' ? `Target ${batOrders.target.toFixed(2)} an over` : APPROACH_LABELS[batOrders.approach];
    const natural = batOrders.mode === 'approach' && batOrders.approach === 'natural';
    const batters = s.innings.atCrease.map((b, i) => {
      const key = `${b.name}|${p.name}`;
      const locked = b.name in batOrders.locked;
      const mine = locked ? batOrders.locked[b.name] : batOrders.byPair[key];
      const id = s.teams[bi].players.find((q) => q.name === b.name)?.id;
      const role = natural && id ? BAT_ROLES[s.teams[bi].batRoles?.[id] ?? 'natural'] : undefined;
      const plays: [string, string, number | string] = mine ? ['Will play:', tempoText(mine), 3] : tb ? ['Will play:', tempoText(tb), 2] : role?.approach ? ['Will play:', APPROACH_LABELS[role.approach], `from their ${role.label} role`] : ['Will play:', base, 1];
      return `<div class="bpair">${batterHead(b.name, i, `<button class="lock" data-lockbtn="${esc(b.name)}" data-key="${esc(key)}" aria-pressed="${locked}" title="${locked ? 'Go back to an approach for each bowler' : 'Keep this approach against every bowler'}">${lockText(locked)}</button>`)}
        <select id="pvPair${i}" aria-label="Approach for ${esc(b.name)}" ${locked ? `data-lock="${esc(b.name)}"` : `data-pair="${esc(key)}"`}>${opts([['', 'Follow step 2'], ...approachChoices()], mine ?? '')}</select>
        ${outcome([plays])}</div>`;
    }).join('');
    ctl = flow(teamApproach(), `<div class="sel"><label for="pvTempo">Approach</label><select id="pvTempo" data-name="${esc(p.name)}">${opts([['', 'Follow step 1'], ...approachChoices()], tb)}</select></div>`, `<div class="pairs">${batters}</div>`);
  }
  // The new ball: due after 80 overs. When you're bowling, take it or hold off.
  const age = matchClock(s).ballAge;
  if (age < 80) bowlOrders.holdNewBall = false;
  const bowlingNow = teamIndex(s, bowlingSide(s)) === managed;
  const br = age >= 80 ? ballReport(match) : null;
  const nb = !pending && br && s.format.inningsPerSide === 2
    ? (bowlingNow
      ? `<div class="newball"><b>New ball available</b> (this one is ${age} overs old). ${bowlOrders.holdNewBall ? 'You\u2019re holding off for now.' : 'It will be taken at the start of the next over.'}
          <button data-newball="${bowlOrders.holdNewBall ? 'take' : 'hold'}">${bowlOrders.holdNewBall ? 'Take the new ball' : 'Hold off for now'}</button>
          <span class="advice ${br.keepOld ? 'keep' : 'take'}">${esc(br.advice)}</span></div>`
      : `<div class="newball"><b>New ball due</b> (this one is ${age} overs old). ${esc(bowlingSide(s).name)} ${br.keepOld ? `are keeping the old ball for now: ${esc(br.advice.replace(/^Keep the old ball[^:]*: /, '').replace(/^Keep the old ball /, ''))}` : 'will take it.'}</div>`)
    : '';
  el.innerHTML = `<h2>${icon(weBowl ? 'ball' : 'bat')}${weBowl ? 'Bowling plan' : 'Batting plan'} <small>${status}</small></h2>${nb}${whoCard}<p class="flowhint">The more detailed step always wins. Leave a step on “Follow” and the one before it applies.</p>${ctl}`;
}

/** What the captain has spotted about the batters in, when you've left this bowler to him. */
function captainNote(s: MatchState, p: Player, plan: string): string {
  if (plan || (pending && pending.shown > 0)) return '';
  const side = bowlingSide(s);
  const cap = side.players.find((q) => q.id === side.captainId) ?? side.players[0];
  const calls = captainCalls(s, p, (b) => fieldIsCaptains(orders(s).bowling, p.id)(b) && !planFor(s, b)?.field).filter((c) => !bowlOrders.pairPlans[`${p.id}|${c.batter}`] && !bowlOrders.pairPlans[`*|${c.batter}`] && !planFor(s, c.batter)?.strategy);
  return calls.length ? `<p class="capcall">${icon('captain')}<span>${calls.map((c) => `<b>${esc(cap.name)}</b> ${c.gambit ? 'has an idea' : 'wants'}${c.gambit ? ':' : ''} "${esc(c.plan)}" to ${esc(c.batter)}${c.gambit ? '. ' : ': '}${esc(c.gambit ? c.why.replace(/^./, (x) => x.toUpperCase()) : c.why)}.${c.gambit ? ` <small>${esc(GAMBITS[c.plan]?.strategy.summary ?? '')}</small>` : ''}`).join('<br>')}</span></p>` : '';
}

/** The Ball box: age, a wear bar, what it's doing, and the reverse-swing evidence. */
function ballTile(s: MatchState): string {
  if (!s.innings) return '';
  const r = ballReport(s);
  const tag = `<em class="btag ${r.state.toLowerCase()}">${r.state}</em>`;
  const wear = Math.round(r.wear * 100);
  const seen = r.seen.paceBalls >= 6
    ? (r.state === 'Reversing' ? `Reversing about ${Math.round(r.seen.reverseCm)} cm for the quicks` : r.seen.conventionalCm >= 3 ? `Swinging about ${Math.round(r.seen.conventionalCm)} cm for the quicks` : 'Not swinging for the quicks')
    : r.seen.overs ? 'Spinners on: no recent swing from the quicks' : 'No overs with this ball yet';
  const hard = Math.round(r.hardness * 100);
  const seenHtml = esc(seen).replace(/(\d+) cm/, (_, n) => `${num(`${n} cm`, `${n} cm of movement in the air`, 'The average for the quicks over the last five overs. More makes edges likelier')}`);
  const states: Record<string, string> = { New: 'Hard and shiny: the best time for the quicks', Swinging: 'Moving in the air for the quicks', Reversing: 'The rough side is making it swing the other way', Soft: 'Comes off the pitch slower, and is harder to hit away', Old: 'Worn, and doing little in the air' };
  return `<div class="balltile t-ball"><span>${s.dayNight ? 'Pink ball' : 'Ball'}</span><b>${num(r.overs, `${count(r.overs, 'over')} old`, `A new ball is available after ${NEW_BALL_OVERS} overs`)} overs old <span class="tagwrap"${tip(`${r.state} ball`, states[r.state] ?? '')}>${tag}</span>${r.newBallDue ? ' &middot; <em class="flag">new ball due</em>' : ''}</b>
    <span class="bwear"><span class="energy wide"${tip(`${wear}% worn`, 'How scuffed the rough side is')}><i style="width:${wear}%"></i></span><small>${num(`${wear}%`, `${wear}% worn`, 'How scuffed the rough side is. A rough side helps reverse swing')} worn, ${num(r.hardness < 0.72 ? 'soft' : r.hardness < 0.85 ? 'softening' : 'hard', `${hard}% hardness`, 'A harder ball bounces more and comes on faster')}</small></span>
    <small class="bseen">${seenHtml}</small></div>`;
}

// ---------------------------------------------------------------- milestones
/** How many of the match's milestones have been shown (older ones aren't shown again on resuming). */
let milestonesSeen = 0;
/** Milestones the viewer has now seen happen: all of a committed over, and only the revealed balls of one being watched. */
function visibleMilestones(): Milestone[] {
  const done = match.milestones ?? [];
  if (!pending) return done;
  const shown = new Set(pending.next.lastOver!.balls.slice(0, pending.shown).map((b) => b.label));
  const fresh = (pending.next.milestones ?? []).slice(done.length).filter((m) => shown.has(m.label));
  return [...done, ...fresh];
}
function milestoneText(m: Milestone): [string, string] {
  const team = match.teams[m.team]?.name ?? '';
  const inns = m.innings + 1;
  switch (m.kind) {
    case 'fifty': return [`Fifty for ${m.name}`, `${team}, innings ${inns}. Raises the bat at ball ${m.label}.`];
    case 'hundred': return [m.value === 100 ? `A hundred for ${m.name}!` : `${m.value} for ${m.name}!`, `${team}, innings ${inns}, at ball ${m.label}. ${m.value === 100 ? 'Helmet off, arms aloft.' : m.value >= 200 ? 'A monumental innings.' : 'Going big.'}`];
    case 'fiveFor': return [`Five wickets for ${m.name}`, `${team}, innings ${inns}. Holds the ball up to the crowd.`];
    case 'tenFor': return [`Ten in the match for ${m.name}`, `${team}. A match-winning effort with the ball.`];
    case 'hatTrick': return [`HAT-TRICK! ${m.name}`, `Three wickets in three balls (${m.label}). The team mobs ${m.name.split(' ')[0]}.`];
  }
}
/** Pop up any milestone that's just happened. Each stays a few seconds, or until closed. */
function popMilestones() {
  const all = visibleMilestones();
  if (all.length < milestonesSeen) milestonesSeen = all.length;
  const fresh = all.slice(milestonesSeen);
  milestonesSeen = all.length;
  const host = document.getElementById('toasts');
  if (!host || !fresh.length) return;
  // A long simulation can pass several: show the latest few.
  for (const m of fresh.slice(-4)) {
    const [title, sub] = milestoneText(m);
    const el = document.createElement('div');
    el.className = `mstone ${m.kind}`;
    el.style.setProperty('--team', teamColour(m.team));
    el.setAttribute('role', 'status');
    el.innerHTML = `<div class="tk">${icon(m.kind === 'fifty' || m.kind === 'hundred' ? 'bat' : m.kind === 'hatTrick' ? 'star' : 'ball')}${esc(MILESTONE_LABELS[m.kind])}${m.team === managed ? ' &middot; yours' : ''}</div><b>${esc(title)}</b><span>${esc(sub)}</span>${m.team !== managed && managed >= 0 ? cfg.playerTools?.(m.team, m.name) ?? '' : ''}<button class="tx" aria-label="Close">${icon('close').replace('class="ic"', 'class="ic solo"')}</button>`;
    el.querySelector('.tx')!.addEventListener('click', () => el.remove());
    host.appendChild(el);
    setTimeout(() => el.remove(), m.kind === 'hatTrick' || m.kind === 'hundred' || m.kind === 'tenFor' ? 9000 : 6000);
  }
}

/** Reviews the viewer has seen: all of a committed over, and only the revealed balls of one being watched. */
function visibleReviews(): UmpireLog[] {
  const done = (match.decisions ?? []).filter((d) => d.review);
  if (!pending) return done;
  const shown = new Set(pending.next.lastOver!.balls.slice(0, pending.shown).filter((b) => b.outcome.umpiring?.review).map((b) => b.label));
  return [...done, ...(pending.next.decisions ?? []).slice((match.decisions ?? []).length).filter((d) => d.review && shown.has(d.label))];
}
let reviewsSeen = 0;
/** A review: who asked, and what the third umpire said. */
function popReviews() {
  const all = visibleReviews();
  const fresh = all.slice(reviewsSeen);
  reviewsSeen = all.length;
  const host = document.getElementById('toasts');
  if (host) for (const d of fresh.slice(-2)) {
    const r = d.review!, team = r.side === 'batting' ? d.team : 1 - d.team;
    const el = document.createElement('div');
    el.className = 'mstone review';
    el.style.setProperty('--team', teamColour(team));
    el.setAttribute('role', 'status');
    const verdict = r.result === 'overturned' ? `Overturned: ${d.out ? 'out' : 'not out'}` : r.result === 'umpires call' ? `Umpire\u2019s call: ${d.out ? 'out' : 'not out'}` : `Decision stands: ${d.out ? 'out' : 'not out'}`;
    const how = d.kind === 'lbw' ? 'LBW' : 'caught behind';
    const why = r.result === 'umpires call' ? 'Too close to change, so the review is kept' : d.why.replace(/^./, (c) => c.toUpperCase());
    el.innerHTML = `<div class="tk">${icon('eye')}Review${team === managed ? ' &middot; yours' : ''}</div><b>${verdict}</b><span>${r.by === d.batter ? `${esc(r.by)} reviewed being given out ${how}` : `${esc(r.by)} reviewed ${esc(d.batter)} being given not out ${how}`}. ${esc(why)}. ${r.left} left.</span><button class="tx" aria-label="Close">${icon('close').replace('class="ic"', 'class="ic solo"')}</button>`;
    el.querySelector('.tx')!.addEventListener('click', () => el.remove());
    host.appendChild(el);
    setTimeout(() => el.remove(), 8000);
  }
}

/** Injuries the viewer has seen happen: they come at the end of an over. */
function visibleHurt() {
  return (pending && pending.shown >= pending.next.lastOver!.balls.length ? pending.next : match).hurt ?? [];
}
let hurtSeen = 0;
/** Say so when somebody goes off injured. */
function popInjuries() {
  const all = visibleHurt();
  const fresh = all.slice(hurtSeen);
  hurtSeen = all.length;
  const host = document.getElementById('toasts');
  if (host) for (const h of fresh.slice(-3)) {
    const el = document.createElement('div');
    el.className = 'mstone injury';
    el.style.setProperty('--team', teamColour(h.team));
    el.setAttribute('role', 'status');
    const cover = h.replacedBy ? `${h.replacedBy} takes over from him.` : `${h.fielder ? `${h.fielder} fields for him` : 'A substitute can only field for him'}${h.player.role.kind === 'batter' ? '.' : ', and the side is a bowler short.'}`;
    el.innerHTML = `<div class="tk">${icon('cross')}Injury${h.team === managed ? ' &middot; yours' : ''}</div><b>${esc(h.name)}: ${esc(INJURIES[h.injury].label)}</b><span>${esc(cover)}</span><button class="tx" aria-label="Close">${icon('close').replace('class="ic"', 'class="ic solo"')}</button>`;
    el.querySelector('.tx')!.addEventListener('click', () => el.remove());
    host.appendChild(el);
    setTimeout(() => el.remove(), 9000);
  }
}

/** A small pop-up in the corner, like the milestones. */
function popUp(cls: string, team: number, ic: string, tag: string, title: string, text: string, ms: number) {
  const host = document.getElementById('toasts');
  if (!host) return;
  const el = document.createElement('div');
  el.className = `mstone ${cls}`;
  el.style.setProperty('--team', teamColour(team));
  el.setAttribute('role', 'status');
  el.innerHTML = `<div class="tk">${icon(ic)}${esc(tag)}</div><b>${esc(title)}</b><span>${esc(text)}</span><button class="tx" aria-label="Close">${icon('close').replace('class="ic"', 'class="ic solo"')}</button>`;
  el.querySelector('.tx')!.addEventListener('click', () => el.remove());
  host.appendChild(el);
  setTimeout(() => el.remove(), ms);
}
let goalsSeen = 0;
/** Say when a goal for the stand has been reached or missed. */
function popGoals() {
  const all: GoalResult[] = match.goals ?? [];
  const g = all.slice(goalsSeen).pop();
  goalsSeen = all.length;
  if (!g || managed < 0) return;
  const names = g.names.map((n) => n.split(' ').pop()).join(' and ');
  popUp(g.met ? 'goal met' : 'goal', managed, 'target', 'Partnership goal', g.met ? `Goal reached: ${g.label}` : `Goal missed: ${g.label}`,
    g.met ? `${names} ${g.names.length > 1 ? 'are' : 'is'} lifted by it.` : names ? `It knocks ${names} a little. It wears off in a few overs.` : 'The innings is over.', 6000);
}
/** Whether the assistant coach speaks up. Remembered on this device. */
const COACH_KEY = 'cricket-manager-coach-alerts';
let coachOn = true;
try { coachOn = localStorage.getItem(COACH_KEY) !== 'off'; } catch { /* storage unavailable */ }
let notesSeen = 0;
/** What the assistant coach has noticed about the bowling side. After a long simulation, only the latest if it still matters. */
function popNotes() {
  const all: CoachNote[] = match.coachNotes ?? [];
  const n = all.slice(notesSeen).pop();
  notesSeen = all.length;
  if (!n || !coachOn || n.innings !== match.inningsNo || match.matchOvers - n.at > 3) return;
  popUp('coachnote', 1 - managed, 'speech', 'Assistant coach', n.title, n.text, 8000);
}

// ---------------------------------------------------------------- shouts and goals
const weBat = () => !match.result && !match.awaiting && battingIndex(match) === managed;
const shownBalls = () => pending?.next.lastOver!.balls.slice(0, pending.shown) ?? [];
/** The match as the viewer has seen it so far: the score, the two in and the stand, part-way through an over or not. */
function matchInView(): MatchState {
  if (!pending) return match;
  const v = viewState(), all = [...match.innings.atCrease, ...match.innings.toCome];
  const inNow = creaseAfter(pending.next, pending.shown).map((n) => all.find((b) => b.name === n)!);
  return { ...match, stand: { innings: match.inningsNo, ...standAfter(match, v.shownBalls) }, innings: { ...match.innings, runs: v.runs, wickets: v.wkts, atCrease: inNow as typeof match.innings.atCrease, toCome: all.filter((b) => !inNow.includes(b)) } };
}
/** After a shout or a goal part-way through an over: the rest of it is played again with that in mind. The balls already seen stay as they were. */
function replayPending() {
  if (!pending) return;
  pending.next = playNextOver(match, pending.opts, pending.changes);
  applyMidOver();
}
/** Who's bowling, or about to. */
const bowlerInView = () => bowlingSide(match).players.find((p) => p.name === (pending?.next.lastOver?.balls[0].bowler ?? fieldPreview?.bowler)) ?? captainsBowler(match);
function shoutScene() {
  const p = bowlerInView(), spin = isSpin(p.bowlStyle);
  return { age: matchClock(match).ballAge, partTimer: partTimer(asBowler(p), spin), spin };
}
function shoutNow(id: ShoutId) {
  const inNow = matchInView().innings.atCrease.map((b) => b.name);
  match = sendShout(match, id, inNow);
  replayPending();
  const heard = liveShout(match)?.heard ?? {};
  const yes = inNow.filter((n) => heard[n]), no = inNow.filter((n) => !heard[n]);
  popUp('shout', managed, 'speech', 'Your shout', SHOUTS[id].label, `${yes.length ? `${yes.join(' and ')} ${yes.length > 1 ? 'take' : 'takes'} it on board.` : ''}${no.length ? ` ${no.join(' and ')} ${no.length > 1 ? 'aren\u2019t' : 'isn\u2019t'} listening.` : ''}`.trim(), 6000);
  renderAll(); changed();
}
function chooseGoal(g: StandGoal | undefined) {
  match = setGoal(match, g && pending ? { ...g, fromBall: pending.shown } : g);
  replayPending();
  renderAll(); changed();
}
const currentGoal = () => (match.goal?.innings === match.inningsNo ? match.goal : undefined);
/** How likely a batter is to take a shout in, in words. */
const listenWord = (c: number) => (c >= 0.65 ? 'is likely to listen' : c >= 0.4 ? 'might listen' : 'is unlikely to listen');

/** Show a small menu by the button that opened it. */
function openMenu(id: string, by: HTMLElement, html: string) {
  const el = $(id);
  el.innerHTML = html;
  (el as HTMLElement & { showPopover(): void }).showPopover();
  const r = by.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight;
  el.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, r.left))}px`;
  el.style.top = `${r.bottom + h + 14 < window.innerHeight ? r.bottom + 6 : Math.max(8, r.top - h - 6)}px`;
  (el.querySelector('button:not(:disabled)') as HTMLElement | null)?.focus();
}
const closeMenu = (id: string) => { const el = $(id) as HTMLElement & { hidePopover(): void }; if (el.matches(':popover-open')) el.hidePopover(); };
function openShouts(by: HTMLElement) {
  const inNow = matchInView().innings.atCrease, scene = shoutScene(), live = liveShout(match);
  const left = live ? SHOUT_OVERS - (match.matchOvers - live.at) : 0;
  const ids = (Object.keys(SHOUTS) as ShoutId[]).sort((a, b) => Number(shoutFits(b, scene)) - Number(shoutFits(a, scene)));
  openMenu('shoutMenu', by, `<h3>Shout to the batters</h3>
    <p class="note">${esc(respectWord(match.respect ?? NEW_COACH_RESPECT))}. ${inNow.map((b) => `${esc(b.name)} ${listenWord(shoutChance(match, b))}`).join(', ')}. Too many shouts and they stop listening.</p>
    ${live ? `<p class="note"><b>\u201c${esc(SHOUTS[live.id].label)}\u201d is still in their heads.</b> You can send another in ${left} over${left === 1 ? '' : 's'}.</p>` : ''}
    <div class="mlist">${ids.map((id) => `<button data-shout="${id}" ${live ? 'disabled' : ''}><b>${esc(SHOUTS[id].label)}</b><small>${esc(SHOUTS[id].effect)}${shoutFits(id, scene) ? '' : '. Won\u2019t help against this bowler and ball'}</small></button>`).join('')}</div>`);
}
function openGoals(by: HTMLElement) {
  const s = matchInView(), c = matchClock(match), days = !!match.format.days, tgt = chaseTarget(match);
  const list = goalOptions(s, { ...(days ? { toBreak: c.toBreak, breakName: breakNames(match)[c.session - 1] } : {}), ...(tgt !== null ? { needed: tgt - s.innings.runs } : {}) });
  goalList = list;
  openMenu('goalMenu', by, `<h3>Goal for these two</h3><p class="note">Reaching it lifts their confidence for a few overs. Falling short dents it.</p>
    <div class="mlist">${list.map((g, i) => `<button data-goal="${i}"><b>${esc(g.label)}</b></button>`).join('')}${currentGoal() ? '<button data-goal="none"><b>No goal</b><small>Drop the current one</small></button>' : ''}</div>`);
}
let goalList: StandGoal[] = [];

/** How a batter has been told to play this bowler: the most detailed order wins, as in the engine. */
function tempoInView(name: string, bowler: string): Tempo {
  const bi = battingIndex(match), side = match.teams[bi];
  const id = side.players.find((p) => p.name === name)?.id;
  const role = id ? BAT_ROLES[side.batRoles?.[id] ?? 'natural']?.approach : undefined;
  const base = bi === managed ? orders(match).batting! : { tempo: aiTempo(match) };
  const o = base.tempoByBatter?.[name] ?? base.tempoByPair?.[`${name}|${bowler}`] ?? base.tempoByBowler?.[bowler];
  if (o) return o;
  const natural = base.tempo?.targetRunRate === undefined && (base.tempo?.approach ?? 'natural') === 'natural';
  return natural && role ? { approach: role } : base.tempo ?? { approach: 'natural' };
}
/** Each batter's mood, and the shout they're carrying. */
function moodHtml(name: string, place: number): string {
  const b = [...match.innings.atCrease, ...match.innings.toCome].find((x) => x.name === name);
  if (!b) return '';
  const p = bowlerInView(), scene = shoutScene();
  const live = weBat() ? liveShout(match) : undefined;
  const heard = live?.heard[name] ? live.id : undefined;
  const nudge = shoutEffect(heard, { age: scene.age, partTimer: scene.partTimer, quick: !scene.spin }).level;
  const m = batterMood(b, viewAfter(match.innings, shownBalls()), { place, tempo: tempoInView(name, p.name), spin: scene.spin, nudge });
  return `<span class="moodline"><span class="mood ${m.tone}"${tip(m.label, m.why)}>${esc(m.label)}</span><span class="mset"${tip(m.mindset, 'How quickly they want to score')}>${m.mindset}</span>${heard ? `<span class="mset told"${tip(SHOUTS[heard].label, SHOUTS[heard].effect)}>${icon('speech')}${esc(SHOUTS[heard].label)}</span>` : ''}</span>`;
}
/** The stand, and the goal for it. */
function standHtml(): string {
  if (match.result && !pending) return '';
  const s = matchInView(), v = viewState();
  const runs = v.runs - (s.stand?.innings === s.inningsNo ? s.stand.runs : 0), balls = v.legal - (s.stand?.innings === s.inningsNo ? s.stand.balls : 0);
  const g = weBat() ? currentGoal() : undefined;
  let goal = '';
  if (g) {
    const pr = goalProgress(g, { stand: runs, runs: v.runs, matchOvers: match.matchOvers + (v.legal - match.innings.overs * 6) / 6 });
    goal = `<span class="goalbar">${icon('target')}<span>${esc(g.label)}</span><span class="energy"${tip(`${Math.round(pr.done * 100)}% of the way`, pr.text)}><i style="width:${Math.round(pr.done * 100)}%"></i></span><small>${esc(pr.text)}</small></span>`;
  }
  const ask = weBat() && !busy ? `<button class="mini" id="bGoal" aria-haspopup="true">${g ? 'Change' : `${icon('target')}Set a goal`}</button>` : '';
  return `<div class="standline"><span class="stand"><span class="lbl">Partnership</span> <b>${num(runs, `Partnership of ${count(runs, 'run')}`, 'Added since the last wicket, extras included')}</b> <small>(${num(balls, count(balls, 'ball'), `Scoring at ${balls ? ((6 * runs) / balls).toFixed(2) : '0.00'} an over together`)} balls)</small></span>${goal}${ask}</div>`;
}

// ---------------------------------------------------------------- declaring
function openDeclare() {
  if (pending) return;
  const s = match, o = declareOutlook(s, battingLead(s), Math.max(0, oversLeft(s)), s.innings.runs);
  const us = battingSide(s).name, them = bowlingSide(s).name;
  const fact = (label: string, value: string) => `<div class="stile"><span>${esc(label)}</span><b>${esc(value)}</b></div>`;
  const overs = Number.isFinite(o.overs) ? String(o.overs) : 'No limit';
  let tiles = '', text = '';
  if (o.kind === 'chase') {
    tiles = `${fact(`${them} need`, String(o.target))}${fact('Overs left', overs)}${o.rate !== undefined ? fact('Rate they need', `${o.rate.toFixed(2)} an over`) : ''}`;
    text = `${them} need ${o.target} to win${o.rate !== undefined ? ` at ${o.rate.toFixed(2)} an over` : ''}. You need 10 wickets${o.oversPerWicket !== undefined ? `, one every ${o.oversPerWicket.toFixed(1)} overs` : ''}. If neither happens, it\u2019s a draw.`;
  } else if (o.kind === 'moreToCome') {
    tiles = `${fact('Your score', teamScore(s.innings.runs, s.innings.wickets))}${s.inningsNo > 0 ? fact(o.lead >= 0 ? 'Lead' : 'Behind by', String(Math.abs(o.lead))) : ''}${fact('Overs left', overs)}${o.followOn ? fact('To avoid the follow-on', String(o.followOn)) : ''}`;
    text = `There\u2019s no run chase yet: ${s.inningsNo === 0 ? 'both sides can still bat again' : `${them} bat again before you do`}.${o.followOn ? ` ${them} need ${o.followOn} to avoid the follow-on.` : ''} To win you need 20 wickets in the match, and it\u2019s a draw if time runs out.`;
  } else if (o.kind === 'gifting') {
    tiles = `${fact('Behind by', String(-o.lead))}${fact('Overs left', overs)}`;
    text = `You\u2019re still ${-o.lead} behind, so declaring now hands ${them} the match.`;
  } else {
    tiles = `${fact('Runs short', String(-o.lead + 1))}${fact('Overs left', overs)}`;
    text = `This is the last innings, so declaring gives up the chase and ${them} win.`;
  }
  $('decBody').innerHTML = `<p>${esc(us)} are ${teamScore(s.innings.runs, s.innings.wickets)}.</p><div class="tiles">${tiles}</div><p${o.kind === 'gifting' || o.kind === 'conceding' ? ' class="decwarn"' : ''}>${esc(text)}</p>`;
  ($('decDlg') as HTMLDialogElement).showModal();
}

function renderAll(flash = false) {
  popMilestones();
  popReviews();
  popInjuries();
  popGoals();
  popNotes();
  maybeSessionSplash();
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
function fit(c: HTMLCanvasElement) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = c.clientWidth, h = c.clientHeight;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
  const g = c.getContext('2d')!;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { g, w, h };
}
/**
 * The field for the next over, worked out before it's bowled (the over is
 * simulated and thrown away; the real one plays out the same way), so the
 * batters can see where the fielders will be.
 */
let fieldPreview: { key: string; fielders: BallRecord['fielders']; hand: 'left' | 'right'; bowler: string; field: string; ball?: boolean } | null = null;
function upcomingField(): typeof fieldPreview {
  if (pending) {
    // Between balls (once the last one has played out): the field set for the next ball.
    if (anim) return null;
    applyMidOver();
    const b = pending.next.lastOver!.balls[pending.shown];
    return b ? { key: '', fielders: b.fielders, hand: b.strikerHand ?? 'right', bowler: b.bowler ?? '', field: pending.next.lastOver?.field?.name ?? '', ball: true } : null;
  }
  if (match.result || !match.innings?.atCrease?.[0]) return null;
  let ord: NextOverOptions;
  try { ord = orders(match); } catch { return null; }
  const key = `${match.inningsNo}|${match.matchOvers}|${match.innings.overs}|${match.innings.runs}|${match.innings.wickets}|${JSON.stringify(ord)}`;
  if (fieldPreview?.key === key) return fieldPreview;
  fieldPreview = { key, fielders: [], hand: 'right', bowler: '', field: '' };
  try {
    const next = playNextOver(match, ord);
    const b = next.lastOver?.balls[0];
    if (b && next.inningsNo === match.inningsNo) fieldPreview = { key, fielders: b.fielders, hand: b.strikerHand ?? 'right', bowler: b.bowler ?? '', field: next.lastOver?.field?.name ?? '' };
  } catch { /* a decision is due first: no preview */ }
  return fieldPreview.fielders.length ? fieldPreview : null;
}

/** In the slip cordon. Leg slip and fly slip stand on their own, so they're named like anyone else. */
const inSlips = (name: string) => /slip/.test(name) && !/leg|fly/.test(name);
/** Where a fielder's dot goes on the chart: always inside the rope, with the keeper and slips far enough apart to count. */
function fieldDots(fielders: BallRecord['fielders'], X: (p: Vec3) => [number, number], cx: number, cy: number, rope: Rope) {
  const dots = fielders.map((f) => {
    let [x, y] = X(f.p);
    const d = Math.hypot(x - cx, y - cy), max = ropeAt(rope, y - cy, x - cx) - 9;
    if (d > max) { x = cx + ((x - cx) * max) / d; y = cy + ((y - cy) * max) / d; }
    return { f, x, y, cordon: !!f.keeper || inSlips(f.name) };
  });
  // The slips stand in a straight line out from the keeper, at least a dot apart.
  const keeper = dots.find((d) => d.f.keeper);
  const slips = dots.filter((d) => !d.f.keeper && d.cordon).sort((a, b) => Math.abs(a.x - cx) - Math.abs(b.x - cx));
  const apart = (from: { x: number; y: number }, to: { x: number; y: number }, n: number) => {
    const dx = to.x - from.x, dy = to.y - from.y, d = Math.hypot(dx, dy) || 1, step = Math.max(12, d / n);
    return { x: (dx / d) * step, y: (dy / d) * step };
  };
  if (slips.length) {
    if (keeper) { const s = apart(keeper, slips[0], 1), was = { ...slips[0] }; for (const d of slips) { d.x += keeper.x + s.x - was.x; d.y += keeper.y + s.y - was.y; } }
    const first = { x: slips[0].x, y: slips[0].y };
    if (slips.length > 1) { const s = apart(first, slips[slips.length - 1], slips.length - 1); slips.forEach((d, i) => { d.x = first.x + s.x * i; d.y = first.y + s.y * i; }); }
    // With the keeper up to a spinner the cordon is tight: gully goes round the end of it.
    const gully = dots.find((d) => d.f.name === 'gully'), end = slips[slips.length - 1];
    if (gully && slips.some((d) => Math.hypot(d.x - gully.x, d.y - gully.y) < 12)) { gully.x = end.x + (end.x >= cx ? 16 : -16); gully.y = end.y; }
  }
  return dots;
}
/** The dots as last drawn, for clicking on. */
let shownDots: ReturnType<typeof fieldDots> = [];
let whoTimer = 0;
const dotAt = (x: number, y: number) => {
  // A fingertip's reach round each dot, and the nearest one wins in a tight cordon.
  let best: (typeof shownDots)[number] | undefined, bd = 18;
  for (const d of shownDots) { const r = Math.hypot(d.x - x, d.y - y); if (r < bd) { bd = r; best = d; } }
  return best;
};
function hideWho() { clearTimeout(whoTimer); const el = document.getElementById('gWho'); if (el) el.hidden = true; }
/** Click a fielder: who it is and where, for a few seconds. */
function wireWho() {
  const c = $('ground') as HTMLCanvasElement;
  const at = (e: MouseEvent) => { const r = c.getBoundingClientRect(); return dotAt(e.clientX - r.left, e.clientY - r.top); };
  c.addEventListener('pointermove', (e) => { c.style.cursor = at(e) ? 'pointer' : ''; });
  c.addEventListener('click', (e) => {
    const d = at(e);
    hideWho();
    if (!d) return;
    const el = $('gWho');
    const pos = d.f.name.replace('the ', '');
    const traits = (d.f.traits ?? []).map((t) => TRAITS[t as TraitId]?.label).filter(Boolean).join(', ');
    el.innerHTML = `<b>${esc(d.f.player ?? 'Stand-in fielder')}</b><span>${esc(pos.charAt(0).toUpperCase() + pos.slice(1))}</span>${traits ? `<span class="gt">${esc(traits)}</span>` : ''}`;
    el.hidden = false;
    // Above the dot, or below it near the top; kept inside the picture.
    const half = el.offsetWidth / 2, x = Math.max(half, Math.min(c.clientWidth - half, d.x));
    const below = d.y - el.offsetHeight - 12 < 0;
    el.style.left = `${c.offsetLeft + x}px`;
    el.style.top = `${c.offsetTop + (below ? d.y + 12 : d.y - el.offsetHeight - 12)}px`;
    whoTimer = window.setTimeout(hideWho, 3000);
  });
}
/** The fielders and their names. Each name takes the first clear spot round its dot: off the other names, the dots, the pitch and the rope. */
function drawFielders(g: CanvasRenderingContext2D, dots: ReturnType<typeof fieldDots>, cx: number, cy: number, rope: Rope, pitch: [number, number, number, number], hot = '') {
  shownDots = dots;
  type Box = [number, number, number, number];
  const taken: Box[] = [pitch, ...dots.map((d): Box => [d.x - 6, d.y - 6, d.x + 6, d.y + 6])];
  for (const { f, x, y } of dots) {
    const isHot = !!hot && f.name === hot;
    g.fillStyle = isHot ? '#ffd34d' : '#f3f1e8'; g.strokeStyle = 'rgba(8,30,16,0.75)'; g.lineWidth = 1.5;
    g.beginPath(); g.arc(x, y, isHot ? 6 : 4.5, 0, Math.PI * 2); g.fill(); g.stroke();
  }
  g.font = '500 12px Barlow, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  const slips = dots.filter((d) => inSlips(d.f.name) && d.f.name !== hot);
  const last = slips.reduce<(typeof slips)[number] | undefined>((a, b) => (!a || Math.abs(b.x - cx) > Math.abs(a.x - cx) ? b : a), undefined);
  for (const d of dots) {
    const { f, x, y } = d;
    const isHot = !!hot && f.name === hot;
    if (d.cordon && !isHot && d !== last) continue;
    const text = d === last && !isHot ? (slips.length > 1 ? `${slips.length} slips` : f.name) : f.name.replace('the ', '');
    const w = g.measureText(text).width / 2 + 2;
    const out = x >= cx ? 1 : -1;
    const under: [number, number] = [x, y + 15], over: [number, number] = [x, y - 15], outer: [number, number] = [x + out * (w + 9), y], inner: [number, number] = [x - out * (w + 9), y];
    const spots = d.cordon ? [under, outer, over, inner] : f.name === 'gully' || Math.hypot(x - cx, y - cy) < rope.square * 0.35 ? [outer, over, under, inner] : y > cy ? [over, under, outer, inner] : [over, outer, under, inner];
    const cost = ([lx, ly]: [number, number]) => {
      const b: Box = [lx - w, ly - 7, lx + w, ly + 7];
      let n = 0;
      for (const [cxx, cyy] of [[b[0], b[1]], [b[2], b[1]], [b[0], b[3]], [b[2], b[3]]]) if (Math.hypot(cxx - cx, cyy - cy) > ropeAt(rope, cyy - cy, cxx - cx) - 3) n += 1;
      for (const o of taken) if (b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1]) n += 2;
      return n;
    };
    const at = spots.reduce((best, p) => (cost(p) < cost(best) ? p : best));
    taken.push([at[0] - w, at[1] - 7, at[0] + w, at[1] + 7]);
    g.fillStyle = isHot ? '#ffd34d' : 'rgba(255,255,255,0.9)';
    g.fillText(text, at[0], at[1]);
  }
  g.textBaseline = 'alphabetic';
}

/** Whether the ground shows the wagon wheel. Hiding it leaves the field easier to see. Remembered on this device. */
const WHEEL_KEY = 'cricket-manager-wagon-wheel';
let wheelOn = true;
try { wheelOn = localStorage.getItem(WHEEL_KEY) !== 'off'; } catch { /* storage unavailable */ }
const wheelText = () => `${wheelOn ? 'Hide' : 'Show'} wagon wheel`;

function drawGround(t: number) {
  { const b3 = document.getElementById('bLast3d'); if (b3) b3.hidden = !lastBall; }
  const c = $('ground') as HTMLCanvasElement;
  if (!c.clientWidth) return;
  const { g, w, h } = fit(c);
  const cx = w / 2, cy = h / 2, rope = match.rope ?? ROUND_ROPE;
  const RX = rope.square + 3, RY = rope.straight + 3;
  const k = Math.min((w / 2 - 8) / RX, (h / 2 - 8) / RY);
  /** The rope in screen pixels: straight is up and down. */
  const edge: Rope = { straight: rope.straight * k, square: rope.square * k };
  const mid = BATTER_STUMPS_X / 2;
  // Looking from behind the bowler: the batter's end at the bottom. Mirror for
  // left-handers so the off side is always on the same side of the screen.
  // Between overs, show where the fielders will be for the next one.
  const preview = upcomingField();
  const off = (preview ? preview.hand === 'left' : lastBall?.strikerHand === 'left') ? -1 : 1;
  const X = (p: Vec3): [number, number] => [cx + off * p.y * k, cy + (p.x - mid) * k];
  shownDots = [];
  g.clearRect(0, 0, w, h);
  paintOval(g, cx, cy, edge.square, edge.straight);
  g.strokeStyle = 'rgba(255,255,255,0.85)'; g.lineWidth = 2; g.stroke(); g.lineWidth = 1.2;
  g.strokeStyle = 'rgba(255,255,255,0.25)'; g.setLineDash([4, 4]);
  g.beginPath(); g.arc(cx, cy, 27.4 * k, 0, Math.PI * 2); g.stroke(); g.setLineDash([]);
  const a = X({ x: 0, y: -1.5, z: 0 }), b = X({ x: BATTER_STUMPS_X, y: 1.5, z: 0 });
  // The pitch runs a little past each set of stumps, with the popping creases and stumps marked.
  const past = 1.6 * k, px = Math.min(a[0], b[0]), pw = Math.abs(b[0] - a[0]);
  const pitch: [number, number, number, number] = [px, a[1] - past, px + pw, b[1] + past];
  g.fillStyle = '#cdb67f'; g.beginPath(); g.roundRect(px, pitch[1], pw, pitch[3] - pitch[1], 2); g.fill();
  g.fillStyle = 'rgba(255,255,255,0.9)';
  for (const [y, d] of [[a[1], 1], [b[1], -1]]) g.fillRect(px, y + d * 1.22 * k - 0.5, pw, 1);
  g.fillStyle = '#4a3418';
  for (const y of [a[1], b[1]]) g.fillRect(cx - pw * 0.16, y - 1, pw * 0.32, 2);
  // Wagon wheel for the innings being shown.
  const inn = pending ? match.inningsNo : match.inningsNo;
  for (const s of wheelOn ? wagon : []) {
    if (s.innings !== inn) continue;
    // Shown from each batter's point of view: off-side shots on the off side, whatever their hand.
    const m = s.hand === 'left' ? -1 : 1;
    const p0 = X({ ...s.from, y: s.from.y * m * off }), p1 = X({ ...s.end, y: s.end.y * m * off });
    g.strokeStyle = RUN_COLOURS[Math.min(s.runs, 6)] ?? RUN_COLOURS[1];
    g.globalAlpha = s.edge ? 0.55 : 0.9;
    g.lineWidth = s.runs >= 4 ? 2 : 1.3;
    g.beginPath(); g.moveTo(p0[0], p0[1]); g.lineTo(p1[0], p1[1]); g.stroke();
  }
  g.globalAlpha = 1;
  // Which side is which, in the corners clear of the rope.
  g.font = '600 13px Barlow, sans-serif'; g.fillStyle = 'rgba(255,255,255,0.8)';
  g.textAlign = 'left'; g.fillText('Leg side', cx - RX * k + 4, cy - RY * k + 14);
  g.textAlign = 'right'; g.fillText('Off side', cx + RX * k - 4, cy - RY * k + 14);
  const what = preview ? `${preview.ball ? 'Next ball' : 'Next over'}: ${preview.bowler}${preview.field ? `. Field: ${preview.field.toLowerCase().replace(': ', ', ')}` : ''}`
    : lastBall ? `Last ball: ${lastBall.label}, ${lastBall.striker}` : 'The field shows here before each over';
  if ($('gWhat').textContent !== what) $('gWhat').textContent = what;
  // The field for the next over, before a ball is bowled.
  if (preview) drawFielders(g, fieldDots(preview.fielders, X, cx, cy, edge), cx, cy, edge, pitch);
  // Field and the last ball.
  if (lastBall) {
    // Between overs the dots are the next over's field (drawn above); the last ball's path still shows.
    if (!preview) drawFielders(g, fieldDots(lastBall.fielders, X, cx, cy, edge), cx, cy, edge, pitch, lastBall.outcome.fielding?.fielder ?? '');
    const s = lastBall.shot.samples;
    if (s.length) {
      const t0 = s[0].t;
      // Drawn from the last batter's point of view, whichever way round the field is shown.
      const lb = (lastBall.strikerHand === 'left' ? -1 : 1) * off;
      const pts = s.filter((q) => q.t - t0 <= t).map((q) => X({ ...q.p, y: q.p.y * lb }));
      g.strokeStyle = '#ffffff'; g.lineWidth = 2.2;
      g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.stroke();
      const cur = pts[pts.length - 1];
      if (cur) { g.fillStyle = '#d4202c'; g.beginPath(); g.arc(cur[0], cur[1], 4.5, 0, Math.PI * 2); g.fill(); }
    }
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
    anim = t < dur ? requestAnimationFrame(frame) : 0;
  };
  anim = requestAnimationFrame(frame);
}

// ---------------------------------------------------------------- replays
function replayFor(innings: number, label: string) {
  const src = pending?.next ?? match;
  return src.replays?.find((r) => r.innings === innings && r.ball.label === label)?.ball ?? null;
}
let replay: ReplayView | null = null;
const fmtT = (t: number) => `${t < 0 ? '\u2212' : ''}${Math.abs(t).toFixed(1)}s`;
function syncReplayUi() {
  if (!replay) return;
  const play = $('rpPlay') as HTMLButtonElement;
  const done = replay.time >= replay.end - 1e-3;
  play.innerHTML = replay.playing ? `${icon('pause')}Pause` : done ? `${icon('replay')}Play again` : `${icon('play')}Play`;
  const sc = $('rpScrub') as HTMLInputElement;
  sc.min = String(replay.start); sc.max = String(replay.end); sc.value = String(replay.time);
  $('rpTime').textContent = fmtT(replay.time);
  syncGraphic();
}
/** The sound button and volume: only the 3D view has sound. */
function syncSoundUi() {
  const { on, volume } = soundSettings;
  $('rpMute').innerHTML = on ? `${icon('sound')}Sound on` : `${icon('mute')}Sound off`;
  ($('rpVol') as HTMLInputElement).value = String(volume);
}
function openReplay(innings: number, label: string) {
  const ball = replayFor(innings, label);
  if (ball) openReplayBall(ball, innings);
}
// ---------------------------------------------------------------- TV graphics over the replay
/** Whether a graphic comes up by itself at the end of a replay. Remembered on this device. */
const TV_KEY = 'cricket-manager-tv-graphics';
let tvAuto = true;
try { tvAuto = localStorage.getItem(TV_KEY) !== 'off'; } catch { /* storage unavailable */ }
/** The ball in the replay window, the graphic asked for with a button, and what's drawn now. */
let tvBall: { ball: BallRecord; innings: number } | null = null;
let tvPick: Graphic | null = null;
let tvShown = '';
/** Taken down by hand: stays down until the ball is played again. */
let tvOff = false;
/** The over highlights mode is showing: it isn't part of `match` until its clips are done. */
let showingOver: MatchState | null = null;

function tvContext() {
  if (!tvBall) return null;
  const s = showingOver ?? pending?.next ?? match, bi = s.inningsTeams[tvBall.innings] ?? 0;
  const side = (t: number) => ({ short: teamShort(t), colour: teamColour(t) });
  // A highlight's own ball only counts once the clip has got to it.
  return graphicContext(s.track, tvBall.innings, tvBall.ball, !show || show.revealed, { rope: match.rope, teams: { batting: side(bi), bowling: side(1 - bi) } });
}
/** Put up whichever graphic was asked for, or the one that suits the ball once it's over. */
function syncGraphic() {
  if (!replay || !tvBall) return;
  const over = replay.time >= replay.end - 1e-3;
  if (!over) tvOff = false;
  // Watching an over live, only the big moments get one: a graphic after every dot ball would slow it down.
  const quiet = !!liveShow?.over && !isHighlight(tvBall.ball, 'big');
  const want = tvPick ?? (tvAuto && over && !tvOff && !quiet ? 'auto' : '');
  const key = want && `${want}|${tvBall.innings}|${tvBall.ball.label}|${!show || show.revealed}`;
  if (key === tvShown) return;
  tvShown = key;
  const c = want ? tvContext() : null;
  const kind = c && (want === 'auto' ? graphicFor(c) : want as Graphic);
  $('rpTv').innerHTML = c && kind ? graphicHtml(kind, c) : '';
  $('rpStage').classList.toggle('hastv', !!kind);
  for (const b of $('rpTvBtns').querySelectorAll<HTMLElement>('[data-tv]')) b.setAttribute('aria-pressed', String(b.dataset.tv === kind));
}
/** A new ball in the replay window: clear the last one's graphic. */
function newGraphic(ball: BallRecord, innings: number) {
  tvBall = { ball, innings }; tvShown = ''; tvPick = null; tvOff = false;
  $('rpTv').innerHTML = '';
  $('rpStage').classList.remove('hastv');
  // A match saved before balls were tracked has nothing to draw from.
  const none = !tvContext();
  for (const b of $('rpTvBtns').querySelectorAll<HTMLButtonElement>('[data-tv]')) { b.disabled = none; b.setAttribute('aria-pressed', 'false'); }
  $('rpTvNone').hidden = !none;
}

/** The ball's commentary, which already opens with its label. */
const ballTitle = (b: BallRecord) => (b.commentary.startsWith(`${b.label} `) ? b.commentary : `${b.label}: ${b.commentary}`);
/** Show any ball in the 3D view. */
function openReplayBall(ball: BallRecord, innings: number, from?: number) {
  const dlg = $('replay') as HTMLDialogElement;
  $('rpTitle').textContent = ballTitle(ball);
  newGraphic(ball, innings);
  if (!dlg.open) dlg.showModal();
  if (!replay) {
    const made = createReplay($('rpCanvas') as HTMLCanvasElement, () => {
      // No WebGL here: swap in a fresh canvas for the flat view.
      const c = document.createElement('canvas');
      c.id = 'rpCanvas';
      $('rpCanvas').replaceWith(c);
      return c;
    });
    replay = made.view;
    if (replay instanceof Replay3D) replay.caption = [$('rpWhat'), $('rpCamName')];
    else { $('rpCap').hidden = true; $('rpHint').hidden = true; $('rpSound').hidden = true; (($('rpCam') as HTMLSelectElement).querySelector('[value=free]') as HTMLOptionElement).disabled = true; }
    replay.onTick = () => { syncReplayUi(); showTick(); };
    replay.onCamera = (c) => { ($('rpCam') as HTMLSelectElement).value = c; };
  }
  (window as unknown as { __replay: ReplayView }).__replay = replay;
  const cam = $('rpCam') as HTMLSelectElement;
  if (cam.value === 'free') cam.value = 'auto';
  replay.camera = cam.value as CameraName;
  replay.speed = Number(($('rpSpeed') as HTMLSelectElement).value);
  const batting = ball.striker && match.teams ? match.teams.findIndex((t) => t.players.some((p) => p.name === ball.striker)) : 0;
  const bi = batting < 0 ? 0 : batting;
  replay.load(ball, match.seed + innings * 1000 + ball.label.length, { rope: match.rope, crowd: match.crowd, cloud: match.weather?.cloudCover ?? 0.3, colours: [teamColour(bi), teamColour(1 - bi)] });
  if (from !== undefined) replay.seek(Math.max(replay.start, from));
  requestAnimationFrame(() => { if (!dlg.open) return; replay!.play(); syncReplayUi(); });
}

// ---------------------------------------------------------------- highlights
/** Every boundary and wicket shown so far in this match, in full, for watching back (kept until the game is closed). */
let reel: Highlight[] = [];
let reelKey = '';
/** Highlights mode: on or off, and what counts. Remembered between matches. */
const HL_KEY = 'cricket-manager.highlights';
const hl: { on: boolean; level: HighlightLevel; speed: string } = { on: false, level: 'big', speed: '1' };
try { Object.assign(hl, JSON.parse(localStorage.getItem(HL_KEY) ?? '{}')); } catch { /* storage unavailable */ }
const saveHl = () => { try { localStorage.setItem(HL_KEY, JSON.stringify(hl)); } catch { /* storage unavailable */ } };

/** Coming back to the same match keeps its reel; any other match starts a new one. */
function keepReel() {
  const key = `${match.seed}|${match.venue ?? ''}|${match.teams.map((t) => t.name).join('|')}`;
  reel = key === reelKey ? reel.filter((h) => h.over < match.matchOvers) : [];
  reelKey = key;
}
const reelFor = (span: ReelSpan) => pickReel(reel, span, pending ? match.matchOvers : match.matchOvers - 1);
function reelButton(span: ReelSpan, label: string, cls = ''): string {
  const n = reelFor(span).length;
  return n ? `<button class="${cls}" data-reel="${span}">${icon('play')}${esc(label)} (${n})</button>` : '';
}
function renderHighlightControls() {
  ($('hlOn') as HTMLInputElement).checked = hl.on;
  ($('hlLevel') as HTMLSelectElement).value = hl.level;
  ($('hlOn') as HTMLInputElement).disabled = ($('hlLevel') as HTMLSelectElement).disabled = busy;
  const two = match.format.inningsPerSide === 2;
  const html = (two ? reelButton('session', 'Session') + reelButton('day', 'Day') : '') + reelButton('match', 'Match');
  $('hlBack').hidden = !html;
  $('hlReels').innerHTML = html;
  $('hlReels').querySelectorAll('button').forEach((b) => { b.disabled = busy; });
  $('finishReel').innerHTML = match.result && !pending ? reelButton('match', 'Watch the match highlights') : '';
}

/** A run of the highlights: one clip at a time while simulating, or a package to watch back. */
interface Show { items: Highlight[]; i: number; timer: number; revealed: boolean; done?: (r: 'next' | 'stop' | 'runOn') => void }
interface LiveShow { stop: boolean; runOn: boolean; /** Every ball of an over, rather than the highlights of a simulation. */ over?: boolean }
let show: Show | null = null;
/** Set while a simulation is running with highlights mode on. */
let liveShow: LiveShow | null = null;
/** The replay speed to go back to afterwards. */
let ownSpeed: string | null = null;
const HOLD_MS = 1300;
/** Longer when there's a graphic to read. */
const TV_HOLD_MS = 3500;
const dialogOpen = () => ($('replay') as HTMLDialogElement).open;

function startClip() {
  const h = show!.items[show!.i];
  clearTimeout(show!.timer); show!.timer = 0;
  show!.revealed = false;
  const speed = $('rpSpeed') as HTMLSelectElement;
  if (ownSpeed === null) ownSpeed = speed.value;
  speed.value = hl.speed;
  const isLive = !!show!.done;
  $('replay').classList.add('reel');
  $('rpReel').hidden = false;
  $('rpFlash').hidden = true;
  $('rpPrev').hidden = isLive;
  ($('rpPrev') as HTMLButtonElement).disabled = show!.i === 0;
  $('rpNext').innerHTML = isLive ? `${icon('step')}${liveShow?.over ? 'Next ball' : 'Skip clip'}` : `${icon('step')}Next`;
  ($('rpNext') as HTMLButtonElement).disabled = !isLive && show!.i === show!.items.length - 1;
  $('rpRunOn').hidden = !isLive;
  $('rpRunOn').innerHTML = `${icon('fast')}${liveShow?.over ? 'Finish the over' : 'Simulate the rest'}`;
  $('rpRunOn').title = liveShow?.over ? 'Play the rest of the over without watching it' : 'Stop showing clips and simulate the rest';
  $('rpPos').textContent = isLive ? '' : `${show!.i + 1} of ${show!.items.length}`;
  scoreStrip(h, false);
  // Highlights skip most of the run-up; a watched over shows it all.
  openReplayBall(h.ball, h.innings, liveShow?.over ? undefined : -1.2);
  $('rpTitle').textContent = `${h.ball.label}: ${h.ball.bowler} to ${h.ball.striker}`; // no spoilers until it happens
}
function scoreStrip(h: Highlight, after: boolean) {
  const s = after ? h.after : h.before;
  $('rpScore').innerHTML = `${badge(h.team)} <b>${teamScore(s.runs, s.wkts)}</b> <span>${oversStr(s.legal)} ov</span>`;
}
/** The clip has got to the moment: say what happened. */
function reveal() {
  if (!show || show.revealed) return;
  show.revealed = true;
  const h = show.items[show.i];
  $('rpTitle').textContent = ballTitle(h.ball);
  scoreStrip(h, true);
  const f = $('rpFlash');
  f.textContent = highlightTag(h.ball);
  f.className = `rpflash ${h.ball.outcome.wicket ? 'w' : ''}`;
  f.hidden = false;
  syncGraphic();
}
/** Follow the replay: reveal the result near the end, then hold for a moment and move on. */
function showTick() {
  if (!show || !replay) return;
  if (replay.time >= replay.end - 0.7) reveal();
  if (replay.time < replay.end - 1e-3 || show.timer) return;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches; // no animation: leave longer to look
  show.timer = window.setTimeout(nextClip, tvShown ? (still ? 4500 : TV_HOLD_MS) : still ? 3000 : HOLD_MS);
}
/** Pausing, scrubbing or playing again calls off the move to the next clip. */
function holdClip() { if (show) { clearTimeout(show.timer); show.timer = 0; } }
function nextClip() {
  if (!show) return;
  holdClip();
  if (show.done) { const { done } = show; replay?.stop(); show = null; done('next'); return; }
  if (show.i < show.items.length - 1) { show.i++; startClip(); }
}
function showLive(h: Highlight): Promise<'next' | 'stop' | 'runOn'> {
  if (liveShow?.stop) return Promise.resolve('stop');
  if (liveShow?.runOn) return Promise.resolve('runOn');
  return new Promise((done) => { show = { items: [h], i: 0, timer: 0, revealed: false, done }; startClip(); });
}
/** Between clips the score runs on over the last picture. */
function liveScore(h: Highlight) {
  if (!dialogOpen()) return;
  scoreStrip(h, true);
  $('rpFlash').hidden = true;
}
function watchReel(span: ReelSpan) {
  const items = reelFor(span);
  if (busy || !items.length) return;
  stopWatch();
  show = { items: [...items], i: 0, timer: 0, revealed: false };
  startClip();
}
/** Put the replay window back to normal, and close it. */
function endShow() {
  holdClip();
  show = null;
  replay?.stop();
  $('replay').classList.remove('reel');
  $('rpReel').hidden = true;
  $('rpFlash').hidden = true;
  if (ownSpeed !== null) { ($('rpSpeed') as HTMLSelectElement).value = ownSpeed; ownSpeed = null; }
  if (dialogOpen()) ($('replay') as HTMLDialogElement).close();
}
/** The window was closed: a simulation stops where it is. */
function replayClosed() {
  replay?.stop();
  if (dialogOpen()) return; // opened again since
  const done = show?.done;
  if (liveShow && !liveShow.runOn) liveShow.stop = true;
  if (show || ownSpeed !== null) endShow();
  done?.('stop');
}
/** Stop showing clips and simulate on to where this was going. */
function runOn() {
  if (!liveShow) return;
  liveShow.runOn = true;
  const done = show?.done;
  endShow();
  done?.('runOn');
}

// ---------------------------------------------------------------- wiring
const TEMPLATE = `
<header class="mch" id="mch">
  <div><p class="kicker" id="mcBadges"></p><h1 id="mcTitle">Match centre</h1><p id="subtitle"></p></div>
  <button id="bExit">${icon('back')}Back</button>
</header>
<main class="mc">
  <section class="stage">
    <div class="card scorecard-main" id="boardCard" aria-live="polite">
      <div class="prior" id="prior"></div>
      <div class="bug">
        <div class="bugteam">
          <div class="crest" id="crest" aria-hidden="true"></div>
          <div class="bugtot"><div class="teamname" id="teamName"></div><div class="scoreline"><span class="tot" id="tot"></span><span class="ov" id="totOvers"></span></div></div>
        </div>
        <div class="bugbat" id="bugBat"></div>
        <div class="bugbowl" id="bugBowl"></div>
        <div class="bugstrip" id="totSub"></div>
      </div>
      <div id="finish" hidden><button class="go" id="bFinish">Continue</button> <span id="finishReel"></span></div>
      <div class="crease" id="crease"></div>
      <div id="clock"></div>
    </div>
    <div class="card playbar" id="playbar">
      <div class="pbscore"><b id="pbScore"></b><span id="pbLabel"></span></div>
      <div class="dots" id="overDots" role="group" aria-label="This over"></div>
      <div class="pbtns">
        <button id="bBall">${icon('ball')}Next ball</button>
        <button id="bWatch">${icon('eye')}Watch over</button>
        <button id="bOver" class="go">${icon('step')}Next over</button>
        <button id="bShout" aria-haspopup="true" title="Send a shout out to the batters">${icon('speech')}Shout</button>
        <button id="bTalk" title="Talk to your players before tomorrow" hidden>${icon('users')}Team talk</button>
        <button id="bDeclare" class="warn">${icon('flag')}Declare</button>
      </div>
      <div class="busy" id="busy"></div>
    </div>
    <div class="card" id="preview" aria-live="polite"></div>
    <div class="card controls">
      <h2>${icon('fast')}Skip ahead</h2>
      <div class="crow"><span class="lbl">Simulate</span>
        <button id="b5">${icon('fast')}5 overs</button>
        <span class="simn"><button id="bN">Simulate</button><input id="nOvers" type="number" min="1" max="90" value="10" aria-label="Overs to simulate"> overs</span>
        <button id="bW" title="Simulate to the next wicket">${icon('wicket')}Wicket</button>
        <button id="bSession" title="Simulate to the end of the session">${icon('cup')}Session</button>
        <button id="bStumps" title="Simulate to stumps">${icon('moon')}Stumps</button>
        <button id="bMatch" title="Simulate to the end of the match">${icon('flag')}End</button>
      </div>
      <div class="crow"><span class="lbl">Highlights</span>
        <label class="switch" title="While simulating, show the big moments in 3D and skip the rest"><input type="checkbox" role="switch" id="hlOn"><span>Highlights mode</span></label>
        <select id="hlLevel" aria-label="What highlights mode shows"><option value="big">Boundaries and wickets</option><option value="runs">Every run and wicket</option></select>
      </div>
      <div class="crow" id="hlBack" hidden><span class="lbl">Watch back</span><span class="bar" id="hlReels"></span></div>
    </div>
    <div class="two">
      <div class="card"><h2>${icon('pulse')}Commentary</h2><div class="commbox"><ul class="comm" id="comm"></ul></div></div>
      <div class="card"><h2>${icon('field')}The ground</h2><p class="gwhat" id="gWhat"></p><div class="gwrap"><canvas id="ground" aria-label="The ground: click a fielder to see who is there"></canvas><div class="gwho" id="gWho" role="status" hidden></div></div><div class="gfoot"><span class="glegend" id="gLegend"${wheelOn ? '' : ' hidden'}><b>Runs</b>${[1, 2, 3, 4, 6].map((r) => `<span><i style="background:${RUN_COLOURS[r]}"></i>${r}</span>`).join('')}</span><span class="gbtns"><button id="bWheel">${wheelText()}</button><button id="bLast3d" hidden>${icon('cube')}Last ball in 3D</button></span></div></div>
    </div>
    <div class="card"><h2>${icon('table')}Scorecards</h2><div class="tabs" id="scTabs"></div><div id="scorecard"></div></div>
    <div class="two" id="sheets"></div>
  </section>
  <aside>
    <div class="card" id="newCard" style="order:3">
      <h2>New match</h2>
      <div class="sel"><label for="pitch">Pitch</label><select id="pitch"></select></div>
      <div class="sel"><label for="manage">You manage</label><select id="manage"></select></div>
      <div class="sel"><label for="seed">Squad seed</label><input id="seed" type="number" value="1"></div>
      <div class="bar"><button id="bNew">New match, same seed</button><button id="bRand">New squads</button></div>
      <p class="note">Players are generated at a current ability (CA) of 100 to 140 out of 200. The game reads each player's attributes to name their role.</p>
    </div>
    <div class="card" id="batOrders"></div>
    <div class="card" id="bowlOrders"></div>
  </aside>
</main>
<div class="mstones" id="toasts" aria-live="polite"></div>
<div class="menu" id="shoutMenu" popover></div>
<div class="menu" id="goalMenu" popover></div>
<dialog id="decDlg" class="pinfo dec" aria-labelledby="decTitle"><h2 id="decTitle">Declare the innings?</h2><div id="decBody"></div>
  <div class="bar"><button id="decNo">Bat on</button><button id="decYes" class="warn">Declare</button></div></dialog>
<dialog id="replay" aria-labelledby="rpTitle">
  <div class="rphead"><h2 id="rpTitle">Replay</h2><button id="rpClose" aria-label="Close replay">${icon('close').replace('class="ic"', 'class="ic solo"')}</button></div>
  <div class="rpstage" id="rpStage"><canvas id="rpCanvas"></canvas><div class="rpscore" id="rpScore"></div><div class="rpflash" id="rpFlash" role="status" hidden></div><div class="rpcap" id="rpCap"><span id="rpWhat"></span><b id="rpCamName"></b></div><div class="rptv" id="rpTv"></div></div>
  <div class="bar rpreel" id="rpReel" hidden>
    <button id="rpPrev">${icon('back')}Previous</button><button id="rpNext" class="go">Next</button>
    <button id="rpRunOn"></button>
    <span class="note" id="rpPos"></span>
  </div>
  <div class="rpscrub"><input id="rpScrub" type="range" step="0.01" aria-label="Replay position"><span id="rpTime"></span></div>
  <div class="bar">
    <button id="rpPlay" class="go">Play</button>
    <div class="sel inline"><label for="rpCam">Camera</label><select id="rpCam">${Object.entries(CAMERA_LABELS).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></div>
    <div class="sel inline"><label for="rpSpeed">Speed</label><select id="rpSpeed"><option value="1">Real time</option><option value="0.5" selected>Half speed</option><option value="0.2">Slow motion</option></select></div>
    <div class="sel inline rpsound" id="rpSound"><button id="rpMute"></button><input type="range" id="rpVol" min="0" max="1" step="0.05" aria-label="Sound volume"></div>
    <span class="note" id="rpHint">Drag to look around, scroll to zoom.</span>
  </div>
  <div class="bar rptvbar"><span class="lbl">Graphics</span>
    <span class="seg" id="rpTvBtns" role="group" aria-label="Show a graphic">${Object.entries(GRAPHICS).map(([k, l]) => `<button data-tv="${k}" aria-pressed="false">${l}</button>`).join('')}</span>
    <label class="switch" title="Bring up the graphic that suits the ball when its replay ends"><input type="checkbox" role="switch" id="rpTvAuto"><span>Show automatically</span></label>
    <span class="note" id="rpTvNone" hidden>No graphics for this ball: it was bowled before the game kept the data for them.</span>
  </div>
</dialog>`;

/** Every attribute of a player, grouped. */
export function attrsHtml(p: Player): string {
  return `<div class="attrs">
        <div style="display:block"><h3>Batting</h3>${attr('Technique', p.batting.technique)}${attr('Footwork', p.batting.footwork)}
          <h3>Front foot</h3>${FRONT_FOOT_KEYS.map((k) => attr(FRONT_FOOT_LABELS[k], p.batting.shots.frontFoot[k])).join('')}
          <h3>Back foot</h3>${BACK_FOOT_KEYS.map((k) => attr(BACK_FOOT_LABELS[k], p.batting.shots.backFoot[k])).join('')}</div>
        <div style="display:block"><h3>Bowling (${esc(BOWLER_STYLE_LABELS[p.bowlStyle].toLowerCase())})</h3>${bowlingAttrsFor(p.bowlStyle).map((k) => attr(ATTR_NAMES[k] ?? k, p.bowling[k])).join('')}</div>
        <div style="display:block"><h3>Fielding (${esc(p.role.fielding.toLowerCase())})</h3>${FIELDING_KEYS.map((k) => attr(FIELDING_LABELS[k], p.fielding[k])).join('')}</div>
        <div style="display:block"><h3>Mental</h3>${MENTAL_KEYS.map((k) => attr(MENTAL_LABELS[k], p.mental[k])).join('')}</div>
        <div style="display:block"><h3>Physical</h3>${attr('Running speed', p.physical.runningSpeed)}${attr('Strength', p.physical.strength)}${attr('Stamina', p.physical.stamina)}
          <div><span>Height</span><span>${p.heightM.toFixed(2)} m</span></div><div><span>Age</span><span>${p.age}</span></div><div><span>Form</span><span class="${band(p.form)}">${p.form}</span></div><div><span>Stance</span><span>${stanceOf(p)}</span></div></div>
      </div>`;
}

let resizeWired = false;
let whoWired = false;
function wire() {
  if (!whoWired) whoWired = true, document.addEventListener('click', (e) => {
    const rl = (e.target as HTMLElement).closest('[data-reel]');
    if (rl) { watchReel(rl.getAttribute('data-reel') as ReelSpan); return; }
    const stab = (e.target as HTMLElement).closest('[data-sesstab]');
    if (stab) {
      sessTab = stab.getAttribute('data-sesstab')!;
      for (const b of document.querySelectorAll('.tabs [data-sesstab]')) b.setAttribute('aria-pressed', String(b.getAttribute('data-sesstab') === sessTab));
      for (const c of document.querySelectorAll<HTMLElement>('.talkcue')) c.hidden = sessTab === 'talk' || !talkDue(match);
      for (const p of document.querySelectorAll<HTMLElement>('[data-sesspane]')) p.hidden = p.dataset.sesspane !== sessTab;
      return;
    }
    const say = (e.target as HTMLElement).closest<HTMLElement>('[data-talk]');
    if (say) {
      if (busy || pending || !talkDue(match)) return;
      match = giveTalk(match, say.dataset.talk as TalkId);
      const pane = document.querySelector('[data-sesspane="talk"]');
      if (pane) pane.innerHTML = talkHtml(match);
      setButtons(); renderAll(); changed();
      return;
    }
    const el = (e.target as HTMLElement).closest('[data-who]');
    if (!el) return;
    const [t, ...rest] = el.getAttribute('data-who')!.split('|');
    const team = Number(t); const name = rest.join('|');
    const p = playerIn(match, team, name);
    const html = cfg.playerInfo?.(team, name) ?? (p ? `<p class="muted">${esc(p.role.label)} &middot; ${esc(handLabel(p))} &middot; CA ${p.ca}, age ${p.age}</p>${attrsHtml(p)}` : '');
    if (html) openPlayerDialog(`${name}${p ? ` (${match.teams[team].name})` : ''}`, html);
  });
  const quickNew = (rand: boolean) => {
    if (!cfg.quick) return;
    let sd = Math.max(1, Math.floor(Number(($('seed') as HTMLInputElement).value) || 1));
    if (rand) sd = 1 + Math.floor(Math.random() * 99999);
    cfg.quick.onNew(($('pitch') as HTMLSelectElement).value, sd, Number(($('manage') as HTMLSelectElement).value));
  };
  $('bNew').addEventListener('click', () => quickNew(false));
  $('bRand').addEventListener('click', () => quickNew(true));
  $('manage').addEventListener('change', (e) => { managed = Number((e.target as HTMLSelectElement).value); match = { ...match, managed }; renderAll(); });
  $('bExit').addEventListener('click', () => { stopWatch(); if (pending) commitPending(); cfg.onExit?.(match); });
  $('bFinish').addEventListener('click', () => { stopWatch(); cfg.onExit?.(match); });
  $('bBall').addEventListener('click', () => { stopWatch(); nextBall(); changed(); });
  $('bWatch').addEventListener('click', watchOver);
  $('bOver').addEventListener('click', () => { stopWatch(); simulate(1); });
  $('b5').addEventListener('click', () => simulate(5));
  $('bW').addEventListener('click', () => simulate(90, true));
  $('bN').addEventListener('click', () => simulate(Math.max(1, Math.min(90, Math.floor(Number(($('nOvers') as HTMLInputElement).value) || 1)))));
  $('bSession').addEventListener('click', () => simulate(OVERS_PER_DAY, false, 'session', false));
  $('bStumps').addEventListener('click', () => simulate(OVERS_PER_DAY, false, 'stumps', false));
  $('bMatch').addEventListener('click', () => simulate(10000, false, 'match', false));
  $('bDeclare').addEventListener('click', openDeclare);
  $('decNo').addEventListener('click', () => ($('decDlg') as HTMLDialogElement).close());
  $('bTalk').addEventListener('click', openTalk);
  $('bShout').addEventListener('click', (e) => { stopWatch(); openShouts(e.currentTarget as HTMLElement); });
  $('shoutMenu').addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest('[data-shout]'); if (b) { closeMenu('shoutMenu'); shoutNow(b.getAttribute('data-shout') as ShoutId); } });
  liveTips($('boardCard')); liveTips($('playbar'));
  $('crease').addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest('#bGoal') as HTMLElement | null; if (b) { stopWatch(); openGoals(document.getElementById('bGoal') ?? b); } });
  $('goalMenu').addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest('[data-goal]'); if (b) { closeMenu('goalMenu'); const i = b.getAttribute('data-goal')!; chooseGoal(i === 'none' ? undefined : goalList[Number(i)]); } });
  $('decYes').addEventListener('click', () => {
    ($('decDlg') as HTMLDialogElement).close();
    if (pending) commitPending();
    match = declare(match);
    setBusy(`${battingSide(match).name === match.teams[managed].name ? 'You' : match.teams[managed].name} declared.`);
    scTab = match.summaries.length - 1;
    renderAll(); changed();
  });
  $('scTabs').addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest('[data-sc]'); if (b) { scTab = Number(b.getAttribute('data-sc')); renderScorecards(); } });
  $('comm').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('[data-rp]');
    if (!b) return;
    const [inn, label] = b.getAttribute('data-rp')!.split('|');
    openReplay(Number(inn), label);
  });
  $('busy').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('[data-rp]');
    if (!b) return;
    const [inn, label] = b.getAttribute('data-rp')!.split('|');
    openReplay(Number(inn), label);
  });
  $('rpClose').addEventListener('click', () => { replay?.stop(); ($('replay') as HTMLDialogElement).close(); });
  $('replay').addEventListener('close', replayClosed);
  $('rpPrev').addEventListener('click', () => { if (show && show.i > 0) { show.i--; startClip(); } });
  $('rpNext').addEventListener('click', nextClip);
  $('rpRunOn').addEventListener('click', runOn);
  $('hlOn').addEventListener('change', (e) => { hl.on = (e.target as HTMLInputElement).checked; saveHl(); });
  $('hlLevel').addEventListener('change', (e) => { hl.level = (e.target as HTMLSelectElement).value as HighlightLevel; hl.on = true; saveHl(); renderHighlightControls(); });
  $('rpPlay').addEventListener('click', () => {
    if (!replay) return;
    holdClip();
    if (replay.playing) replay.stop(); else { if (replay.time >= replay.end - 1e-3) replay.seek(replay.start); replay.play(); }
    syncReplayUi();
  });
  $('rpScrub').addEventListener('input', (e) => { if (!replay) return; holdClip(); replay.stop(); replay.seek(Number((e.target as HTMLInputElement).value)); syncReplayUi(); });
  ($('rpTvAuto') as HTMLInputElement).checked = tvAuto;
  $('rpTvAuto').addEventListener('change', (e) => { tvAuto = (e.target as HTMLInputElement).checked; try { localStorage.setItem(TV_KEY, tvAuto ? 'on' : 'off'); } catch { /* storage unavailable */ } syncGraphic(); });
  $('rpTvBtns').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-tv]');
    if (!b) return;
    // Pressing the one that's up takes it down; reading one calls off the move to the next clip.
    const off = b.getAttribute('aria-pressed') === 'true';
    holdClip();
    tvPick = off ? null : b.dataset.tv as Graphic;
    tvOff = off;
    syncGraphic();
  });
  $('rpMute').addEventListener('click', () => { setSound({ on: !soundSettings.on }); syncSoundUi(); });
  $('rpVol').addEventListener('input', (e) => { setSound({ on: true, volume: Number((e.target as HTMLInputElement).value) }); syncSoundUi(); });
  syncSoundUi();
  $('bLast3d').addEventListener('click', () => { if (lastBall) openReplayBall(lastBall, (pending?.next ?? match).inningsNo); });
  $('rpCam').addEventListener('change', (e) => { if (replay) { replay.camera = (e.target as HTMLSelectElement).value as CameraName; replay.draw(); } });
  $('rpSpeed').addEventListener('change', (e) => { if (show) { hl.speed = (e.target as HTMLSelectElement).value; saveHl(); } if (replay) replay.speed = Number((e.target as HTMLSelectElement).value); });
  $('sheets').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('[data-pl]');
    if (!b) return;
    const id = b.getAttribute('data-pl')!;
    if (open.has(id)) open.delete(id); else open.add(id);
    renderSheets();
    (document.querySelector(`[data-pl="${id}"]`) as HTMLElement | null)?.focus();
  });
  // Step 1 and who picks the bowler sit in the plan tile for the side in action, and on the right for the other.
  for (const id of ['preview', 'batOrders', 'bowlOrders']) {
    $(id).addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      const ef = t.closest('[data-editfield]') as HTMLElement | null;
      if (ef) editField(ef.dataset.editfield!, ef.dataset.title ?? 'Your field');
      const pk = t.closest('[data-pick]');
      if (pk) { bowlOrders.pick = pk.getAttribute('data-pick') === '1'; bowlOrders.next = 'captain'; redrawPlans(); changed(); }
    });
    $(id).addEventListener('input', (e) => {
      const el = e.target as HTMLInputElement;
      if (el.id === 'oRR') { batOrders.target = Number(el.value); (el.nextElementSibling as HTMLOutputElement).textContent = batOrders.target.toFixed(2); }
    });
    $(id).addEventListener('change', (e) => {
      const el = e.target as HTMLSelectElement;
      if (el.id === 'oMode') {
        if (el.value === 'target') batOrders.mode = 'target';
        else { batOrders.mode = 'approach'; batOrders.approach = el.value.slice(2) as BattingApproach; }
        redrawPlans();
      } else if (el.id === 'oRR') redrawPlans();
      else if (el.id === 'oField') {
        bowlOrders.field = el.value;
        if (el.value === 'custom' && !bowlOrders.customFields.all) editField('all', 'Your field');
        redrawPlans();
      }
    });
  }
  const afterRole = (focus: string) => { renderPreview(); renderOrders(); (document.querySelector(focus) as HTMLElement | null)?.focus({ preventScroll: true }); changed(); };
  for (const id of ['batOrders', 'bowlOrders']) $(id).addEventListener('toggle', (e) => {
    const d = e.target as HTMLDetailsElement;
    if (d.isConnected && d.dataset.roles) rolesOpen[d.dataset.roles as 'bat' | 'bowl'] = d.open;
    if (d.isConnected && d.dataset.list) { if (d.open) listsOpen.add(d.dataset.list); else listsOpen.delete(d.dataset.list); }
  }, true);
  $('batOrders').addEventListener('change', (e) => {
    const el = e.target as HTMLSelectElement | HTMLInputElement;
    if (el.id === 'oStance') batOrders.stance = el.value as Stance | 'own';
    else if (el.id === 'oPlan') { batOrders.plan = (el.value || undefined) as BattingPlan | undefined; renderOrders(); drawGround(1e9); }
    else if (el.id === 'oCoach') { coachOn = (el as HTMLInputElement).checked; try { localStorage.setItem(COACH_KEY, coachOn ? 'on' : 'off'); } catch { /* storage unavailable */ } }
    else if (el.id === 'oFarm') batOrders.farm = (el as HTMLInputElement).checked;
    else if (el.dataset.tb) { batOrders.byBowler[el.dataset.tb] = el.value; redrawPlans(); }
    else if (el.dataset.batrole) { setRole('bat', el.dataset.batrole, el.value); afterRole(`[data-batrole="${el.dataset.batrole}"]`); }
    else if (el.id === 'oNight') { batOrders.nightwatch = el.value || undefined; renderOrders(); }
  });
  $('batOrders').addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const names = match.innings.toCome.map((b) => b.name);
    const up = t.closest('[data-up]'), down = t.closest('[data-down]'), nx = t.closest('[data-nextin]');
    if (!up && !down && !nx) return;
    if (pending) commitPending();
    if (nx) match = setNextIn(match, nx.getAttribute('data-nextin')!);
    else {
      const i = Number((up ?? down)!.getAttribute(up ? 'data-up' : 'data-down'));
      const j = up ? i - 1 : i + 1;
      [names[i], names[j]] = [names[j], names[i]];
      match = reorderToCome(match, names);
    }
    renderAll();
    changed();
  });
  $('scorecard').addEventListener('click', (e) => {
    if (!(e.target as HTMLElement).closest('#bScores')) return;
    setScoreOrder(scoreOrder() === 'wickets' ? 'runs' : 'wickets');
    renderBoard();
    renderCommentary();
    renderScorecards();
    $('bScores').focus();
  });
  $('bWheel').addEventListener('click', () => {
    wheelOn = !wheelOn;
    try { localStorage.setItem(WHEEL_KEY, wheelOn ? 'on' : 'off'); } catch { /* storage unavailable */ }
    $('bWheel').textContent = wheelText();
    $('gLegend').hidden = !wheelOn;
    // A ball on its way redraws the ground itself.
    if (!anim) drawGround(1e9);
  });
  $('bowlOrders').addEventListener('change', (e) => {
    const el = e.target as HTMLSelectElement;
    if (el.id === 'oPre' && match.prePlans) { match = { ...match, prePlans: { ...match.prePlans, off: !(el as unknown as HTMLInputElement).checked } }; fieldPreview = null; renderPreview(); renderOrders(); changed(); return; }
    if (el.dataset.bowlrole) { setRole('bowl', el.dataset.bowlrole, el.value); afterRole(`[data-bowlrole="${el.dataset.bowlrole}"]`); return; }
    if (el.dataset.plan) { bowlOrders.plans[el.dataset.plan] = el.value; redrawPlans(); }
  });
  $('preview').addEventListener('click', (e) => {
    const id = (e.target as HTMLElement).id;
    if (id === 'foYes' || id === 'foNo') {
      match = chooseFollowOn(match, id === 'foYes');
      scTab = match.summaries.length - 1;
      setBusy(id === 'foYes' ? 'Follow-on enforced.' : 'You bat again.');
      renderAll(); changed();
    }
  });
  $('preview').addEventListener('click', (e) => {
    const pm = (e.target as HTMLElement).closest('[data-pmode]') as HTMLElement | null;
    if (pm) {
      const plans = pm.dataset.kind === 'pair' ? bowlOrders.pairPlans : bowlOrders.plans;
      const key = pm.dataset.key!;
      if (pm.dataset.pmode === 'area') plans[key] = AREA;
      else if (plans[key] === AREA) plans[key] = '';
      renderPreview(); renderOrders();
      return;
    }
    const sd = (e.target as HTMLElement).closest('[data-side]') as HTMLElement | null;
    if (sd) {
      const sides = sd.dataset.kind === 'pair' ? bowlOrders.pairSides : bowlOrders.sides;
      if (sd.dataset.side) sides[sd.dataset.key!] = sd.dataset.side as WicketSide;
      else delete sides[sd.dataset.key!];
      redrawPlans();
      return;
    }
    const bl = (e.target as HTMLElement).closest('[data-block]') as HTMLElement | null;
    if (bl) {
      const name = bl.dataset.block!;
      const locks = (bowlOrders.batterLocks ??= {});
      if (locks[name]) delete locks[name];
      else {
        // Carry what was set for this bowler across to every bowler.
        const from = bl.dataset.from!;
        const field = fieldKey(from.split('|')[0], name);
        locks[name] = true;
        const to = `*|${name}`;
        if (bowlOrders.pairPlans[from] && !bowlOrders.pairPlans[to]) bowlOrders.pairPlans[to] = bowlOrders.pairPlans[from];
        if (bowlOrders.pairAreas[from] && !bowlOrders.pairAreas[to]) bowlOrders.pairAreas[to] = bowlOrders.pairAreas[from];
        if (bowlOrders.pairSides[from] && !bowlOrders.pairSides[to]) bowlOrders.pairSides[to] = bowlOrders.pairSides[from];
        if (pairField(field) && !bowlOrders.pairFields[to]) copyField(field, to);
      }
      renderPreview(); renderOrders();
      return;
    }
    const sf = (e.target as HTMLElement).closest('[data-sharefield]') as HTMLElement | null;
    if (sf) {
      toggleSharedField(sf.dataset.sharefield!, JSON.parse((sf.closest('[data-batters]') as HTMLElement).dataset.batters!) as string[]);
      redrawPlans();
      return;
    }
    const lk = (e.target as HTMLElement).closest('[data-lockbtn]') as HTMLElement | null;
    if (lk) {
      const name = lk.dataset.lockbtn!;
      if (name in batOrders.locked) delete batOrders.locked[name];
      else batOrders.locked[name] = batOrders.byPair[lk.dataset.key!] ?? '';
      renderPreview(); renderOrders();
      return;
    }
    const b = (e.target as HTMLElement).closest('[data-newball]');
    if (!b) return;
    bowlOrders.holdNewBall = b.getAttribute('data-newball') === 'hold';
    renderPreview();
  });
  $('preview').addEventListener('change', (e) => {
    const el = e.target as HTMLSelectElement;
    const pair = el.dataset.kind === 'pair';
    const plans = pair ? bowlOrders.pairPlans : bowlOrders.plans;
    const areas = pair ? bowlOrders.pairAreas : bowlOrders.areas;
    if (el.id === 'pvBowler') bowlOrders.next = el.value;
    else if (el.dataset.pplan !== undefined) plans[el.dataset.pplan] = el.value;
    else if (el.dataset.alen !== undefined) areas[el.dataset.alen] = { ...areas[el.dataset.alen], length: (el.value || undefined) as TargetLength | undefined };
    else if (el.dataset.aline !== undefined) areas[el.dataset.aline] = { ...areas[el.dataset.aline], line: (el.value || undefined) as TargetLine | undefined };
    else if (el.id === 'pvTempo' && el.dataset.name) batOrders.byBowler[el.dataset.name] = el.value;
    else if (el.dataset.pair) batOrders.byPair[el.dataset.pair] = el.value;
    else if (el.dataset.lock) batOrders.locked[el.dataset.lock] = el.value;
    else if (el.dataset.bf) {
      setPairField(el.dataset.bf, el.value);
      if (el.value === 'custom' && !bowlOrders.customFields[el.dataset.bf]) editField(el.dataset.bf, 'Your field');
    } else return;
    redrawPlans();
  });
  wireWho();
  if (!resizeWired) { resizeWired = true; window.addEventListener('resize', () => { if (document.getElementById('ground')) { drawGround(1e9); fitCommentary(); } }); }
}

// Exposed for quick checks from the console.
(window as unknown as { __match: () => MatchState }).__match = () => match;
export type { Player };
