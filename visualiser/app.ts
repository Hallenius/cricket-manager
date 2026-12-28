// Cricket Manager: the start screen, the quick five-a-side match and the
// Sheffield Shield style season (squads, selection, fixtures, the table,
// the final), with the match centre for every match the manager plays.
import { mountMatch } from './matchcentre.ts';
import { installGrass } from './grass.ts';
import { icon } from './icons.ts';
import { type ScoreOrder, scoreOrder, setScoreOrder, teamScore } from './scores.ts';
import { mountPlanner } from './planner.ts';
import { POS_TH, posCell, posTd, watchTables } from './sorttable.ts';
import { devNews, type DevNews } from './devnews.ts';
import { positionsHtml, prefersLine } from './positionui.ts';
import { batFileHtml, coachCardHtml, planCardHtml, staffHtml, viewsHtml } from './insightsui.ts';
import { statsHtml, wireStats, scoutNotesHtml, playerProfileHtml, openPlayerDialog, handLabel, type StatsUi } from './stats.ts';
import {
  ensureClub, startOffSeason, nextWeek, closeWindow, windowOpen, teamOf, FULLY_KNOWN, WINDOW_WEEKS,
  STATES, GROUNDS, newSeason, setupFor, tossFor, callToss, aiTossCall, tossDecision, aiXI, lastSide, matchDayLineup, keepSide, startFixture, resultFrom, recordResult, table, involves, simulateFixture,
  type DayNight, clockText, ensurePinkRound, describePitch, describeWeather, pickXI, teamFromXI, defaultOrder, spinnersFor, battingRating, bowlingRating, playNextOver,
  giveTactical, pickUmpires, generateFiveAside, newMatch, PITCH_PRESETS, DEFAULT_WEATHER, BOWLER_STYLE_LABELS, MENTAL_KEYS, MENTAL_LABELS, FIELDING_KEYS, FIELDING_LABELS,
  seasonStats, scoutBowler, scoutingPlan, withSuggestions, statKey, keeperOf, isTailEnder, fitsAttack, strategiesForAttack, fieldsForAttack, ATTACK_LABELS, BOWLING_STRATEGIES, renameOldPlans,
  type PreMatchPlans, type BatterPlan, type AttackType, type FieldName,
  ensureSeasonDev, nextSeason, paRange, personalityLabel, careerBatAvg, careerBowlAvg, lastFiveBat, lastFiveBowl, teachTrait, clashes, stanceOf, autoDiscipline, getAttr, disciplinesFor, disciplineAttrs, allAttrKeys,
  DISCIPLINE_LABELS, TRAITS, type Discipline, type TraitId,
  COACH_AREAS, COACH_AREA_LABELS, COACH_AREA_BOOST, COACH_SPECIALTY_BOOST, MAX_COACH_SLOTS, coachesUnlocked, emptyStaff, freeAreas, moveCoach, areaOf,
  STAFF_YEARS, MIN_STAFF_WAGE, USUAL_COACH, pitchOpen, areaBoost, specialtyBoost, findStaff, staffBlock, staffWages, talkOf, money, type Coach, type Ground, type CoachArea, type CoachingStaff, type CoachProfile,
  FRONT_FOOT_KEYS, BACK_FOOT_KEYS, FRONT_FOOT_LABELS, BACK_FOOT_LABELS, bowlingAttrsFor, isSpin,
  type CoinFace, type Season, type Fixture, type FixtureResult, type MatchState, type Player, type Team, type InningsSummary, type TechnicalAttributes,
  displayName, nicknameOf, NICKNAMES,
  modeOf, leagueRounds, seasonLabel, seasonDate, seasonStart, finalDates, formatDate, formatRange, datesOf, daysBetween, addDays, absenceFor, unavailableFor, FIRST_SEASON_YEAR,
  fillLineup, lineupIds, lineupCaptain, lineupKeeper, BAT_ROLES, BOWL_ROLES, type Lineup, type LineupChange,
  type SeasonMode, type Absence, type DateRange,
  INJURIES, injuredNow, riskReport, RISK_LABELS, pickReserves, type RiskReport,
  AUS_TEAM, ensureInternational, toursIn, isNation, nationOf, ordinal, sideOf, squadOf, findFixture, nextStep, testsDue, testView, seriesNames, seriesScore, seriesWindow, fixturesDuring, canTakeAustralia, takeAustraliaJob, SQUAD_MIN,
  moraleOf, promote, sendDown, sendBlock, bringBack, sentDown, youthOf,
} from '../src/engine/index.ts';
import {
  attrRange, caText, contractLine, financeHtml, knowOf, marketNewsHtml, youthCard, movesHtml, paText, playerTools, refreshTools, reportHtml, scoutUi, scoutingHtml, summaryHtml, toolClick, windowHtml, wireClub,
} from './clubui.ts';
import { cashText, crowdLine, ownPitch } from './financeui.ts';
import { type StaffNote, dealLine, releaseButton, skillText, staffActions, wireStaff } from './staffui.ts';
import { type SecondUi, secondCard, secondHtml } from './secondui.ts';
import { mediaHtml, moraleTag, mountPress, pressCard, wirePressCard } from './pressui.ts';
import { type RecordsUi, recordsHtml, wireRecords } from './recordsui.ts';
import { type RankingsUi, type SelectUi, rankingsHtml, nationHtml, selectionHtml, wireSelection } from './national.ts';

installGrass();

declare const __WORKER_SRC__: string;

const $ = (id: string) => document.getElementById(id)!;
const root = () => $('app');
const esc = (s: string) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const MONTHS = ['', 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const oversStr = (o: number) => String(o);

// ---------------------------------------------------------------- saving
/** The short season and the full-length one are saved apart, so both can be on the go. */
const SAVE_KEYS: Record<SeasonMode, string> = { short: 'cricket-manager.season.v1', full: 'cricket-manager.full-season.v1' };
/** The manager's toss for the next fixture: kept once the coin is down, so it can't be called again. */
interface TossRecord { fixtureId: string; coin: CoinFace; call: CoinFace; winner: 0 | 1; choice?: 'bat' | 'bowl' }
interface Save { season: Season; live?: { fixtureId: string; match: MatchState }; toss?: TossRecord; news?: DevNews; plans?: { fixtureId: string; plans: PreMatchPlans } }

/** The save being played. */
let save: Save | null = null;
/** The latest save in each mode, as last played or loaded. */
const saves: Partial<Record<SeasonMode, Save>> = {};

function strip(m: MatchState): MatchState {
  return { ...m, lastOver: undefined, replays: [] };
}
/** Older saves: give every player potential, personality and a career record. */
function upgrade(s: Save): Save {
  // From before Tactical awareness: every player gets theirs, those in a match in progress included.
  giveTactical(s);
  return { ...s, season: ensureClub(ensureInternational(ensurePinkRound(ensureSeasonDev(s.season), s.live?.fixtureId ?? s.toss?.fixtureId), s.live?.fixtureId)) };
}
function persist() {
  if (!save) return;
  const mode = modeOf(save.season);
  saves[mode] = save;
  try { localStorage.setItem(SAVE_KEYS[mode], JSON.stringify(save)); } catch { /* storage unavailable: use Download save */ }
}
function savedIn(mode: SeasonMode): Save | null {
  if (saves[mode]) return saves[mode]!;
  try { const t = localStorage.getItem(SAVE_KEYS[mode]); return t ? (saves[mode] = upgrade(JSON.parse(t, renameOldPlans) as Save)) : null; } catch { return null; }
}
function downloadSave() {
  if (!save) return;
  const full = modeOf(save.season) === 'full';
  const blob = new Blob([JSON.stringify(save)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `cricket-manager-${sideOf(save.season.managed).short.toLowerCase()}-${full ? 'full-season' : 'season'}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------------------------------------------------------------- background matches
/** Results of the other matches in the round, simulated off the main thread, by season and fixture (every season has an r1m1). */
const bg = new Map<string, FixtureResult>();
const bgRunning = new Set<string>();
let workerFailed = false;
const bgListeners = new Set<() => void>();
/** Who is away counts too: a new Australia squad means a different match. */
const bgKey = (s: Season, id: string) => { const f = findFixture(s, id); return `${s.seed}|${id}|${f ? unavailableIn(s, f).join() : ''}`; };
/** Only the two sides' own absentees change a match: another state's new injury mustn't. */
const unavailableIn = (s: Season, f: Fixture) => { const out = new Set(unavailableFor(s, f)); return [f.home, f.away].flatMap((t) => squadOf(s, t).players.filter((p) => out.has(p.id)).map((p) => p.id)).sort(); };

/** Matches waiting for a free worker: a Test and a Shield round together shouldn't swamp the computer. */
const bgQueue: { season: Season; id: string }[] = [];
const MAX_WORKERS = Math.max(2, Math.min(4, (navigator.hardwareConcurrency || 4) - 1));
let bgBusy = 0;
let workerUrl = '';

function startBackground(season: Season, fixtures: Fixture[]) {
  const ids = fixtures.map((f) => f.id).filter((id) => !bg.has(bgKey(season, id)) && !bgRunning.has(bgKey(season, id)));
  ids.forEach((id) => bgRunning.add(bgKey(season, id)));
  if (workerFailed) { if (ids.length) void simulateOnMainThread(season, ids); return; }
  bgQueue.push(...ids.map((id) => ({ season, id })));
  pump();
}

/** One worker per match, so a round's matches are played side by side. */
function pump() {
  while (bgBusy < MAX_WORKERS && bgQueue.length) {
    const { season, id } = bgQueue.shift()!;
    try {
      const w = new Worker(workerUrl ||= URL.createObjectURL(new Blob([__WORKER_SRC__], { type: 'text/javascript' })));
      bgBusy++;
      const over = () => { w.terminate(); bgBusy--; };
      w.onmessage = (e: MessageEvent<{ id: string; result: FixtureResult }>) => {
        over();
        bg.set(bgKey(season, id), e.data.result); bgRunning.delete(bgKey(season, id));
        bgListeners.forEach((f) => f());
        pump();
      };
      w.onerror = () => { over(); workerFailed = true; void simulateOnMainThread(season, [id]); pump(); };
      w.postMessage({ season, ids: [id] });
    } catch {
      workerFailed = true;
      void simulateOnMainThread(season, [id]);
    }
  }
}

/** Play these matches in the background and wait for them all; `tell` hears how many are in. */
function whenPlayed(season: Season, fixtures: Fixture[], tell: (done: number) => void): Promise<void> {
  return new Promise((resolve) => {
    const check = () => {
      const done = fixtures.filter((x) => bg.has(bgKey(season, x.id))).length;
      tell(done);
      if (done === fixtures.length) { bgListeners.delete(check); resolve(); }
    };
    bgListeners.add(check);
    startBackground(season, fixtures);
    check();
  });
}

/** Fallback when workers aren't allowed: play the match a few overs at a time. */
async function simulateOnMainThread(season: Season, ids: string[]) {
  for (const id of ids) {
    const f = findFixture(season, id)!;
    const teams: [Team, Team] = [aiXI(season, f, f.home), aiXI(season, f, f.away)];
    let m = startFixture(season, f, teams, tossFor(season, f));
    for (let i = 0; i < 700 && !m.result; i++) {
      m = playNextOver(m, {});
      if (i % 4 === 0) await new Promise((r) => setTimeout(r, 0));
    }
    bg.set(bgKey(season, id), resultFrom(m));
    bgRunning.delete(bgKey(season, id));
    bgListeners.forEach((fn) => fn());
  }
}
void simulateFixture;

// ---------------------------------------------------------------- screens
let screen: () => void = home;
function go(s: () => void) { screen = s; window.scrollTo(0, 0); s(); }

/** Paint the app in a team's colours (buttons, tabs, banners); null for the neutral home screens. */
function teamTheme(colour: string | null) {
  const st = document.documentElement.style;
  if (!colour) { for (const k of ['--brand', '--brand-ink', '--brand-deep']) st.removeProperty(k); delete document.documentElement.dataset.team; return; }
  const n = parseInt(colour.slice(1), 16);
  const lin = (c: number) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  const lum = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  st.setProperty('--brand', colour);
  // Dark ink on light kits (NSW sky blue, WA gold), white on the rest.
  st.setProperty('--brand-ink', lum > 0.3 ? '#10221a' : '#ffffff');
  st.setProperty('--brand-deep', `color-mix(in srgb, ${colour} 70%, #000)`);
  document.documentElement.dataset.team = '';
}

function home() {
  teamTheme(null);
  /** Continue, start and download buttons for one length of season. */
  const buttons = (mode: SeasonMode) => {
    const sv = savedIn(mode);
    const who = sv ? esc(sideOf(sv.season.managed).name) : '';
    const cont = !sv ? '' : sv.season.champion === undefined ? `<button class="go" data-cont="${mode}">${icon('play')}Continue as ${who}</button>` : `<button data-cont="${mode}">View finished season (${who})</button>`;
    return `<div class="bar">${cont}<button ${sv ? '' : 'class="go"'} data-new="${mode}">${icon('star')}New ${mode === 'full' ? 'full season' : 'short season'}</button></div>
        ${sv ? `<div class="bar small"><button data-down="${mode}">${icon('save')}Download save file</button></div>` : ''}`;
  };
  root().innerHTML = `
  <div class="home">
    <div class="stripes" aria-hidden="true">${STATES.map((s) => `<i style="background:${s.colour}"></i>`).join('')}</div>
    <header class="hero"><p class="kicker">Cricket Manager</p><h1>Pick your game</h1><p class="lede">Run a state side through a first-class season, take on the Test nations with Australia, or try the engine in a quick five-a-side match.</p></header>
    <div class="modes">
      <section class="mode card">
        <h2>Full Shield season</h2>
        <p>The real length: ten rounds from October to March, everyone home and away, with a summer break for the Big Bash and the home Tests. Every match has its dates. The top two meet in a five-day final. Manage a state, or Australia\u2019s Test side.</p>
        ${buttons('full')}
      </section>
      <section class="mode card">
        <h2>Short Shield season</h2>
        <p>Half the length: five rounds, every side plays the others once over four days, then the top two meet in a five-day final.</p>
        ${buttons('short')}
      </section>
      <section class="mode card">
        <h2>Quick match</h2>
        <p>Five-a-side, one innings each: five batters against five bowlers on a pitch of your choice. Good for testing the engine.</p>
        <div class="bar"><button id="hQuick">${icon('ball')}Play a quick match</button></div>
      </section>
    </div>
    <div class="bar small"><button id="hLoad">${icon('up')}Load a save file</button><input type="file" id="hFile" accept="application/json" hidden></div>
    <section class="card homeset"><h2>Settings</h2><div class="sel"><label for="hScores">Team scores</label><select id="hScores">${([['wickets', 'Wickets first, 3/245 (Australian)'], ['runs', 'Runs first, 245/3']] as const).map(([v, l]) => `<option value="${v}" ${v === scoreOrder() ? 'selected' : ''}>${l}</option>`).join('')}</select></div></section>
  </div>`;
  $('hScores').addEventListener('change', (e) => setScoreOrder((e.target as HTMLSelectElement).value as ScoreOrder));
  root().querySelectorAll('[data-new]').forEach((b) => b.addEventListener('click', () => { newMode = b.getAttribute('data-new') as SeasonMode; go(newSeasonScreen); }));
  const onSave = (attr: string, f: () => void) => root().querySelectorAll(`[${attr}]`).forEach((b) => b.addEventListener('click', () => { save = savedIn(b.getAttribute(attr) as SeasonMode); f(); }));
  onSave('data-cont', () => { recordsUi.scope = undefined; hubTab = 'overview'; go(hub); });
  onSave('data-down', downloadSave);
  $('hQuick').addEventListener('click', () => quickMatch('Balanced (day 1)', 1 + Math.floor(Math.random() * 99999), 0));
  $('hLoad').addEventListener('click', () => ($('hFile') as HTMLInputElement).click());
  $('hFile').addEventListener('change', async (e) => {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (!f) return;
    try { save = upgrade(JSON.parse(await f.text(), renameOldPlans) as Save); persist(); recordsUi.scope = undefined; hubTab = 'overview'; go(hub); } catch { alertLine('That file is not a Cricket Manager save.'); }
  });
}
function alertLine(t: string) {
  const el = document.createElement('p');
  el.className = 'toast'; el.setAttribute('role', 'status'); el.textContent = t;
  document.body.append(el); setTimeout(() => el.remove(), 4000);
}

function quickMatch(pitch: string, seed: number, managed: number) {
  const teams = generateFiveAside(seed);
  const m = newMatch(teams, PITCH_PRESETS[pitch], DEFAULT_WEATHER, seed * 7 + 3, { brand: 'Dukes', managed, keepReplays: true, umpires: pickUmpires(seed) });
  screen = () => quickMatch(pitch, seed, managed);
  mountMatch(root(), {
    match: m, managed, title: 'Quick match', subtitle: `${teams[0].name} v ${teams[1].name}: five-a-side, one innings each, ${pitch.toLowerCase()} pitch.`,
    quick: { pitch, seed, onNew: (p, s, mg) => quickMatch(p, s, mg) }, onExit: () => go(home), exitLabel: 'Main menu',
  });
}

/** The length of season being set up. */
let newMode: SeasonMode = 'full';
function newSeasonScreen() {
  teamTheme(null);
  root().innerHTML = `
  <header class="top"><div><p class="kicker">${newMode === 'full' ? `Full Shield season, ${seasonLabel(FIRST_SEASON_YEAR)}` : 'Short Shield season'}</p><h1>Choose your ${newMode === 'full' ? 'side' : 'state'}</h1></div><button id="back">${icon('back')}Back</button></header>
  <p class="lede wrap">You'll manage one side: pick the XI, set the batting order and give orders on the field. The other five are run by their own selectors and captains.</p>
  ${newMode === 'full' ? `<div class="states wrap ausrow"><button class="state" data-st="${AUS_TEAM}" style="--team:${sideOf(AUS_TEAM).colour}"><span class="badge">AUS</span><b>Australia</b><span>Test cricket: a home summer and an overseas tour</span><span class="muted">Pick your squad from all six states and play the Tests. The Shield is played for you to watch for form. Or start with a state: win the Shield and you can take this job later.</span></button></div>` : ''}
  <div class="states wrap">${STATES.map((s, i) => {
    const g = GROUNDS[s.ground];
    return `<button class="state" data-st="${i}" style="--team:${s.colour}"><span class="badge">${s.short}</span><b>${esc(s.name)}</b><span>${esc(g.name)}, ${esc(g.city)}</span><span class="muted">${esc(g.character)}</span></button>`;
  }).join('')}</div>`;
  $('back').addEventListener('click', () => go(home));
  root().querySelectorAll('[data-st]').forEach((b) => b.addEventListener('click', () => {
    const managed = Number(b.getAttribute('data-st'));
    const old = savedIn(newMode);
    if (old && old.season.champion === undefined && !confirm(`Start a new season? Your current ${newMode} season will be replaced.`)) return;
    save = { season: newSeason(1 + Math.floor(Math.random() * 999999), managed, { mode: newMode }) };
    bg.clear();
    recordsUi.scope = undefined;
    squadView = managed === AUS_TEAM ? 'select' : 'list';
    hubTab = 'overview';
    persist();
    go(hub);
  }));
}

// ---------------------------------------------------------------- the hub
type HubTab = 'overview' | 'squad' | 'fixtures' | 'table' | 'stats' | 'records' | 'rankings' | 'media' | 'coaches' | 'finance' | 'scouting';
const TAB_ICONS: Record<HubTab, string> = { overview: 'home', squad: 'users', fixtures: 'calendar', table: 'table', stats: 'chart', records: 'medal', rankings: 'star', media: 'speech', coaches: 'dumbbell', finance: 'cup', scouting: 'eye' };
/** Coaches, money and scouts belong to a state, and rankings need the full season's Tests. */
const tabsFor = (s: Season): HubTab[] => ['overview', 'squad', 'fixtures', 'table', 'stats', 'records', ...(s.intl ? ['rankings' as const] : []), 'media', ...(isAus(s) ? [] : ['coaches' as const, 'finance' as const, 'scouting' as const])];
/** Is the manager in charge of Australia? */
const isAus = (s: Season) => s.managed === AUS_TEAM;
const statsUi: StatsUi = { view: 'overview', team: 'all', player: null };
/** The Records tab. The choice of side goes back to the manager's own with each save opened. */
const recordsUi: RecordsUi = { view: 'headlines' };
let hubTab: HubTab = 'overview';
/** The squad page: the list, the first XI planner, a state's second XI or, for Australia, picking the squad. */
let squadView: 'list' | 'planner' | 'select' | 'second' = 'list';
const secondUi: SecondUi = { open: null, note: '' };
const selectUi: SelectUi = { state: 'all', kind: 'all', search: '' };
const rankUi: RankingsUi = { open: null };
/** Which matches the fixtures page lists. */
type FixtureFilter = 'all' | 'domestic' | 'international';
let fixtureFilter: FixtureFilter = 'all';
/** Australia's stats page: the Shield (who's in form) or the Tests. */
let statsFor: 'shield' | 'tests' = 'shield';
let openPlayer: string | null = null;
let openResult: string | null = null;

const myNext = (s: Season) => (isAus(s) ? s.intl!.tests : s.fixtures).find((f) => !f.result && involves(f, s.managed));
/** "Round 3", "The final" or "2nd Test". */
const stageOf = (f: Fixture) => (f.test ? `${ordinal(f.test.no)} Test` : f.final ? 'The final' : `Round ${f.round}`);
const nameOf = (i: number) => sideOf(i).name;
/** "2026-27" in the full-length mode, "season 1" in the short one. */
const yearName = (s: Season, year: number) => (s.startYear ? seasonLabel(s.startYear - ((s.year ?? 1) - year)) : `season ${year}`);

function hub() {
  if (!save) return go(home);
  const s = save.season;
  const aus = isAus(s);
  // The matches the manager isn't in are played while they plan theirs.
  const between = windowOpen(s);
  if (aus) { const step = nextStep(s); if (step?.kind === 'shield') startBackground(s, step.fixtures); }
  const next = myNext(s);
  // Squads are still changing in the off-season window, so nothing is played until it shuts.
  if (next && !aus && !between) startBackground(s, s.fixtures.filter((f) => f.round === next.round && !f.result && !involves(f, s.managed)));
  startBackground(s, testsDue(s));
  const st = sideOf(s.managed);
  teamTheme(st.colour);
  const today = seasonDate(s);
  const step = aus ? nextStep(s) : undefined;
  const round = between ? `Off-season window, week ${s.market!.window!.week} of ${WINDOW_WEEKS}` : aus ? (!step ? 'Season over' : step.kind === 'test' ? `${stageOf(step.fixture)} next` : step.final ? 'Shield final next' : `Shield round ${step.round} next`)
    : next ? (next.final ? 'The final' : `Round ${next.round} of ${leagueRounds(s)}`) : s.champion !== undefined ? 'Season over' : 'Final to come';
  const tabs = tabsFor(s);
  if (!tabs.includes(hubTab)) hubTab = 'overview';
  if ((squadView === 'select' && !aus) || (squadView === 'second' && aus)) squadView = 'list';
  if (hubTab !== 'squad' || squadView !== 'second') secondUi.note = '';
  root().innerHTML = `
  <header class="top" style="--team:${st.colour}"><div><p class="kicker"><span class="badge">${st.short}</span> ${esc(st.name)} &middot; ${s.startYear ? seasonLabel(s.startYear) : `Season ${s.year ?? 1}`} &middot; ${round}${today && !between && (step || s.champion === undefined) ? ` &middot; ${formatDate(today)}` : ''}</p><h1>${aus ? 'Test cricket' : 'Sheffield Shield'}</h1></div>
    <div class="bar"><button id="hDown2" title="Download save">${icon('save')}Save</button><button id="menu" title="Main menu">${icon('home')}Menu</button></div></header>
  <nav class="tabs wrap" aria-label="Season">${tabs.map((t) => { const locked = t === 'coaches' && !coachesUnlocked(s.year); return `<button aria-pressed="${t === hubTab}" data-tab="${t}"${locked ? ' class="locked" title="Unlocks after your first season"' : ''}>${icon(locked ? 'lock' : TAB_ICONS[t])}${t === 'table' && aus ? 'Shield table' : t[0].toUpperCase() + t.slice(1)}${t === 'finance' && s.finance ? ` <span class="tabcash">${cashText(s.finance.cash)}</span>` : ''}</button>`; }).join('')}</nav>
  <div class="wrap" id="hubBody"></div>`;
  $('menu').addEventListener('click', () => go(home));
  $('hDown2').addEventListener('click', downloadSave);
  root().querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { hubTab = b.getAttribute('data-tab') as HubTab; hub(); }));
  const body = $('hubBody');
  if (hubTab === 'overview') body.innerHTML = overviewHtml(s);
  if (hubTab === 'squad') {
    body.innerHTML = `<div class="bar squadviews" role="group" aria-label="Squad page">${aus ? `<button data-sqview="select" aria-pressed="${squadView === 'select'}">${icon('swap')}Pick the squad</button>` : ''}<button data-sqview="list" aria-pressed="${squadView === 'list'}">${icon('users')}Players</button><button data-sqview="planner" aria-pressed="${squadView === 'planner'}">${icon('field')}First XI planner</button>${aus ? '' : `<button data-sqview="second" aria-pressed="${squadView === 'second'}">${icon('up')}Second XI</button>`}</div>${squadView === 'list' ? squadHtml(s) : squadView === 'second' ? secondHtml(s, secondUi, (p) => `${devPanel(s, p, true)}${playerDetail(p)}`, youthCard(s, true), !!save?.live) : `<div id="${squadView === 'select' ? 'selectSquad' : 'planner'}"></div>`}`;
    if (squadView === 'select') mountSelection();
    if (squadView === 'planner') mountPlanner($('planner'), plannerContext);
  }
  if (hubTab === 'fixtures') body.innerHTML = fixturesHtml(s);
  if (hubTab === 'table') body.innerHTML = `<div class="card">${tableHtml(s)}</div>`;
  if (hubTab === 'media') body.innerHTML = mediaHtml(s, !!save.live);
  if (hubTab === 'coaches') body.innerHTML = coachesHtml(s);
  if (hubTab === 'finance') body.innerHTML = financeHtml(s);
  if (hubTab === 'scouting') body.innerHTML = scoutingHtml(s, scoutUi);
  if (hubTab === 'rankings') {
    const draw = () => {
      body.innerHTML = rankingsHtml(s, rankUi);
      body.querySelectorAll<HTMLElement>('[data-nation]').forEach((b) => b.addEventListener('click', () => { const t = Number(b.dataset.nation); rankUi.open = rankUi.open === t ? null : t; draw(); body.querySelector<HTMLElement>(`[data-nation="${t}"]`)?.focus(); }));
      body.querySelectorAll<HTMLElement>('[data-natpl]').forEach((b) => b.addEventListener('click', () => openSeasonPlayer(s, rankUi.open!, b.dataset.natpl!)));
      wireJob();
    };
    draw();
  }
  if (hubTab === 'records') {
    const draw = () => { body.innerHTML = recordsHtml(s, recordsUi); wireRecords(body, s, recordsUi, draw, (team, id) => openSeasonPlayer(s, team, id)); };
    draw();
  }
  if (hubTab === 'stats') {
    const draw = () => {
      const view = aus && statsFor === 'tests' ? testView(s) : s;
      const pick = aus ? `<div class="bar squadviews" role="group" aria-label="Competition">${(['shield', 'tests'] as const).map((k) => `<button data-comp="${k}" aria-pressed="${statsFor === k}">${k === 'shield' ? 'Sheffield Shield' : 'Tests'}</button>`).join('')}</div>` : '';
      body.innerHTML = pick + statsHtml(view, seasonStats(view), statsUi);
      wireStats(body, statsUi, draw);
      body.querySelectorAll<HTMLElement>('[data-comp]').forEach((b) => b.addEventListener('click', () => { statsFor = b.dataset.comp as typeof statsFor; statsUi.team = 'all'; statsUi.player = null; draw(); }));
    };
    draw();
  }
  wireHub(s);
}

/** A press conference, and back to where it was opened from. */
function pressRoom(back: () => void) {
  if (!save) return go(home);
  teamTheme(sideOf(save.season.managed).colour);
  mountPress(root(), { season: () => save!.season, save: (season) => { save = { ...save!, season }; persist(); }, leave: () => go(back) });
}
const wirePress = (back: () => void) => wirePressCard(root(), { season: () => save!.season, save: (season) => { save = { ...save!, season }; persist(); }, open: () => go(() => pressRoom(back)), redraw: back });

function wireHub(s: Season) {
  wirePress(hub);
  root().querySelectorAll<HTMLElement>('[data-presspl]').forEach((b) => b.addEventListener('click', () => openSeasonPlayer(s, s.managed, b.dataset.presspl!)));
  $('goMatch')?.addEventListener('click', () => go(matchDay));
  $('resume')?.addEventListener('click', () => resumeLive());
  $('simFinal')?.addEventListener('click', () => simulateRemaining());
  $('playRound')?.addEventListener('click', () => void playShield(false));
  $('toTest')?.addEventListener('click', () => void playShield(true));
  root().querySelectorAll('[data-goselect]').forEach((b) => b.addEventListener('click', () => { hubTab = 'squad'; squadView = 'select'; hub(); }));
  wireJob();
  root().querySelectorAll<HTMLElement>('[data-fixfilter]').forEach((b) => b.addEventListener('click', () => { fixtureFilter = b.dataset.fixfilter as FixtureFilter; hub(); document.querySelector<HTMLElement>(`[data-fixfilter="${fixtureFilter}"]`)?.focus(); }));
  root().querySelectorAll('[data-sqview]').forEach((b) => b.addEventListener('click', () => { squadView = b.getAttribute('data-sqview') as typeof squadView; hub(); (document.querySelector(`[data-sqview="${squadView}"]`) as HTMLElement | null)?.focus(); }));
  root().querySelectorAll('[data-pl]').forEach((b) => b.addEventListener('click', () => { const id = b.getAttribute('data-pl')!; openPlayer = openPlayer === id ? null : id; hub(); (document.querySelector(`[data-pl="${id}"]`) as HTMLElement | null)?.focus(); }));
  root().querySelectorAll('[data-res]').forEach((b) => b.addEventListener('click', () => { const id = b.getAttribute('data-res')!; openResult = openResult === id ? null : id; hub(); }));
  root().querySelectorAll('[data-second]').forEach((b) => b.addEventListener('click', () => { hubTab = 'squad'; squadView = 'second'; hub(); }));
  root().querySelectorAll<HTMLElement>('[data-secpl]').forEach((b) => b.addEventListener('click', () => { const id = b.dataset.secpl!; secondUi.open = secondUi.open === id ? null : id; hub(); (document.querySelector(`[data-secpl="${id}"]`) as HTMLElement | null)?.focus(); }));
  root().querySelectorAll<HTMLButtonElement>('[data-promote]').forEach((b) => b.addEventListener('click', () => {
    // The contract can't be undone, so it takes a second click.
    if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Sure? Click again'; return; }
    const id = b.dataset.promote!, p = save?.season.second?.sides[s.managed]?.players.find((x) => x.id === id);
    if (!save || !p) return;
    const season = promote(save.season, s.managed, id);
    if (season === save.season) return;
    save = { ...save, season };
    // Match day picks from the bigger squad.
    selection = null;
    persist();
    secondUi.note = `${p.name} has joined your first squad.`;
    hub();
  }));
  const move = (season: Season, note: string) => {
    if (!save || season === save.season) return;
    save = { ...save, season };
    selection = null;
    persist();
    secondUi.note = note;
    hub();
  };
  const nameIn = (id: string) => s.squads[s.managed]?.players.find((p) => p.id === id)?.name ?? '';
  const down = (id: string) => move(sendDown(save!.season, s.managed, id), `${nameIn(id)} will play for the second XI.`);
  root().querySelectorAll<HTMLElement>('[data-down1]').forEach((b) => b.addEventListener('click', () => down(b.dataset.down1!)));
  $('sendGo')?.addEventListener('click', () => { const v = ($('sendWho') as HTMLSelectElement).value; if (v) down(v); });
  root().querySelectorAll<HTMLElement>('[data-back]').forEach((b) => b.addEventListener('click', () => move(bringBack(save!.season, b.dataset.back!), `${nameIn(b.dataset.back!)} is back with the first squad.`)));
  wireDev(() => hub());
  wireCoaches();
  root().querySelectorAll('#hubBody [data-tab]').forEach((b) => b.addEventListener('click', () => { hubTab = b.getAttribute('data-tab') as HubTab; hub(); }));
  if (hubTab === 'finance' || hubTab === 'scouting' || (hubTab === 'squad' && squadView === 'second')) wireClub($('hubBody'), { season: () => save!.season, save: (season) => { save = { ...save!, season }; persist(); }, redraw: hub, openPlayer: (team, id) => openSeasonPlayer(save!.season, team, id) });
  $('toSummary')?.addEventListener('click', () => go(seasonSummary));
  $('nextWeek')?.addEventListener('click', () => moveWindow(false));
  $('skipWindow')?.addEventListener('click', () => moveWindow(true));
  root().querySelectorAll<HTMLElement>('[data-report]').forEach((b) => b.addEventListener('click', () => { const f = findFixture(s, b.dataset.report!); if (f) go(() => matchReport(f, false)); }));
  $('closeNews')?.addEventListener('click', () => { if (!save) return; save = { ...save, news: undefined }; persist(); hub(); });
  root().querySelectorAll('[data-newspl]').forEach((b) => b.addEventListener('click', () => { openPlayer = b.getAttribute('data-newspl'); hubTab = 'squad'; squadView = 'list'; hub(); (document.querySelector(`[data-pl="${openPlayer}"]`) as HTMLElement | null)?.focus(); }));
  $('closeReview')?.addEventListener('click', () => { if (!save) return; save = { ...save, season: { ...save.season, review: undefined } }; persist(); hub(); });
  const upd = () => { if (screen === hub && applyReadyTests() && ['overview', 'fixtures', 'rankings'].includes(hubTab)) return hub(); if (screen === hub && hubTab === 'overview' && document.getElementById('bgStatus')) $('bgStatus').innerHTML = bgStatusHtml(s); };
  bgListeners.clear();
  bgListeners.add(upd);
  // A Test that finished while the manager was in the middle of a match.
  if (testsDue(s).some((f) => bg.has(bgKey(s, f.id)))) setTimeout(upd, 0);
}

/** Record Australia's Tests that have been played in the background, in order. True if there were any. */
function applyReadyTests(): boolean {
  let any = false;
  for (;;) {
    const f = save && testsDue(save.season)[0];
    const r = f && bg.get(bgKey(save!.season, f.id));
    if (!f || !r) break;
    save = { ...save!, season: recordResult(save!.season, f.id, r) };
    any = true;
  }
  if (any) persist();
  return any;
}

/** On to next season, once Australia's winter tour is over. */
async function startNextSeason() {
  if (!save) return;
  const due = testsDue(save.season);
  if (due.length) {
    waiting('Australia are on tour', '');
    const s = save.season;
    await whenPlayed(s, due, (n) => waitLine(`Waiting for the last Tests of the season (${n} of ${due.length} played)\u2026`));
    applyReadyTests();
  }
  // A state's manager gets the off-season window; Australia's goes straight on.
  save = { season: isAus(save.season) ? nextSeason(save.season) : startOffSeason(save.season) };
  selection = null;
  persist();
  hubTab = 'overview';
  go(hub);
}

/** The next week of the off-season window, or all that are left. */
function moveWindow(all: boolean) {
  if (!save || !windowOpen(save.season)) return;
  let season = nextWeek(save.season);
  if (all || season.market!.window!.week > WINDOW_WEEKS) season = closeWindow(season);
  save = { ...save, season };
  selection = null;
  persist();
  hubTab = 'overview';
  go(hub);
}

/** The report on one of the manager's matches: straight after it, or from the results list. */
function matchReport(f: Fixture, fresh: boolean) {
  if (!save) return go(home);
  const s = save.season;
  teamTheme(sideOf(s.managed).colour);
  root().innerHTML = reportHtml(s, f, { title: `${stageOf(f)}${f.test ? `, ${f.test.series}` : ''}`, venue: `${GROUNDS[f.ground].name}, ${GROUNDS[f.ground].city}`, fresh, extra: fresh ? `${pressCard(s, { only: 'post' })}${newsHtml(s, false)}${injuriesHtml(s)}${marketNewsHtml(s)}` : '' });
  wirePress(() => matchReport(f, fresh));
  root().querySelectorAll('#reportDone,[data-reportdone]').forEach((b) => b.addEventListener('click', () => {
    // The development news has been read here.
    if (fresh && save) { save = { ...save, news: undefined }; persist(); }
    go(fresh && save?.season.champion !== undefined && !myNext(save.season) ? seasonSummary : hub);
  }));
  root().querySelectorAll<HTMLElement>('[data-rpl]').forEach((b) => b.addEventListener('click', () => { const [t, ...n] = b.dataset.rpl!.split('|'); const p = squadOf(save!.season, Number(t))?.players.find((q) => q.name === n.join('|')); if (p) openSeasonPlayer(save!.season, Number(t), p.id); }));
  root().querySelectorAll<HTMLElement>('.report [data-tab]').forEach((b) => b.addEventListener('click', () => { hubTab = b.dataset.tab as HubTab; save = { ...save!, news: undefined }; persist(); go(hub); }));
  root().querySelectorAll<HTMLElement>('[data-newspl]').forEach((b) => b.addEventListener('click', () => openSeasonPlayer(save!.season, save!.season.managed, b.dataset.newspl!)));
}

/** The end of the season: how it went, the money, and contracts to settle before the off-season. */
function seasonSummary() {
  if (!save || save.season.champion === undefined) return go(hub);
  const s = save.season;
  teamTheme(sideOf(s.managed).colour);
  root().innerHTML = summaryHtml(s);
  $('sumBack').addEventListener('click', () => go(hub));
  root().querySelectorAll<HTMLElement>('[data-sumtab]').forEach((b) => b.addEventListener('click', () => { hubTab = b.dataset.sumtab as HubTab; go(hub); }));
  $('nextSeason').addEventListener('click', () => {
    const b = $('nextSeason');
    if (b.dataset.ask && b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = `Lose ${b.dataset.ask} player${b.dataset.ask === '1' ? '' : 's'}? Click again`; return; }
    void startNextSeason();
  });
}

// Shortlist and scout buttons work wherever they're shown: lists, pop-ups and in the middle of a match.
document.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-short],[data-watch]');
  if (!b || !save?.season.scouting) return;
  save = { ...save, season: toolClick(save.season, b) };
  persist();
  refreshTools(save.season);
});

const waitLine = (t: string) => { const el = document.getElementById('waitMsg'); if (el) el.textContent = t; };
function waiting(title: string, line: string) {
  screen = () => {};
  root().innerHTML = `<div class="wrap waiting card"><h2>${esc(title)}</h2><p id="waitMsg" role="status">${esc(line)}</p></div>`;
}

/** Australia's manager lets the Shield play: one round, or every round before the next Test. */
async function playShield(untilTest: boolean) {
  if (!save) return;
  waiting('Sheffield Shield', '');
  do {
    let season: Season = save.season;
    const step = nextStep(season);
    if (step?.kind !== 'shield') break;
    const name = step.final ? 'The final' : `Round ${step.round}`;
    await whenPlayed(season, step.fixtures, (n) => waitLine(`${name}: ${n} of ${step.fixtures.length} finished\u2026`));
    const before = season;
    for (const f of step.fixtures) season = recordResult(season, f.id, bg.get(bgKey(before, f.id))!);
    save = { ...save, season };
    persist();
  } while (untilTest);
  hubTab = 'overview';
  go(hub);
}

/** The offer to leave a state for Australia: asked twice, since there is no way back. */
function wireJob() {
  const b = document.getElementById('takeAus') as HTMLButtonElement | null;
  b?.addEventListener('click', () => {
    if (!save || save.live) return;
    if (b.dataset.confirm !== '1') { b.dataset.confirm = '1'; b.textContent = `Leave ${nameOf(save.season.managed)} for good? Click again`; return; }
    save = { season: takeAustraliaJob(save.season) };
    selection = null; squadView = 'select'; hubTab = 'overview';
    persist();
    go(hub);
  });
}

/** Picking Australia's squad. The page is redrawn in place, so the filters stay put. */
function mountSelection() {
  const el = $('selectSquad');
  const draw = () => {
    const s = save!.season;
    el.innerHTML = selectionHtml(s, selectUi, !!save!.live);
    wireSelection(el, selectUi, draw, {
      season: () => save!.season,
      save: (season) => { save = { ...save!, season }; selection = null; persist(); },
      openPlayer: (team, id) => openSeasonPlayer(save!.season, team, id),
    });
  };
  draw();
}

function bgStatusHtml(s: Season) {
  const next = myNext(s);
  if (!next || isAus(s)) return '';
  const others = s.fixtures.filter((f) => f.round === next.round && !f.result && !involves(f, s.managed));
  if (!others.length) return '';
  const done = others.filter((f) => bg.has(bgKey(s, f.id))).length;
  return `<p class="muted">Other round ${next.round} matches: ${done === others.length ? 'played, results after your match' : `being played (${done} of ${others.length} done)`}.</p>`;
}

function overviewHtml(s: Season): string {
  const next = myNext(s);
  const step = isAus(s) ? nextStep(s) : undefined;
  let nextHtml = '';
  if (windowOpen(s)) nextHtml = windowHtml(s);
  else if (save?.live) {
    const f = findFixture(s, save.live.fixtureId)!;
    const m = save.live.match;
    nextHtml = `<div class="card next"><h2>Match in progress</h2><p><b>${esc(nameOf(f.home))} v ${esc(nameOf(f.away))}</b> at ${esc(GROUNDS[f.ground].name)}</p>
      <p>${m.summaries.map((x) => `${esc(m.teams[x.battingTeam].name)} ${teamScore(x.runs, x.wickets)}${x.declared ? 'd' : ''}`).join(' &middot; ')}</p>
      <div class="bar"><button class="go" id="resume">${icon('play')}Resume the match</button></div></div>`;
  } else if (isAus(s) && step?.kind !== 'test') {
    nextHtml = shieldStepHtml(s, step);
  } else if (next) {
    const opp = next.home === s.managed ? next.away : next.home;
    const setup = setupFor(s, next);
    nextHtml = `<div class="card next" style="--team:${sideOf(opp).colour}"><h2>${next.test ? `Next: ${stageOf(next)}, ${esc(next.test.series)}` : next.final ? 'The final' : `Next: round ${next.round}`}</h2>
      <div class="fixture"><span class="side" style="--team:${sideOf(next.home).colour}"><span class="badge lg">${sideOf(next.home).short}</span><b>${esc(nameOf(next.home))}</b><span class="muted small">Home</span></span><span class="vsx">v</span><span class="side" style="--team:${sideOf(next.away).colour}"><span class="badge lg">${sideOf(next.away).short}</span><b>${esc(nameOf(next.away))}</b><span class="muted small">Away</span></span></div>
      <p>${esc(GROUNDS[next.ground].name)}, ${esc(GROUNDS[next.ground].city)}, ${whenOf(next)}. ${next.home === s.managed ? 'At home.' : 'Away.'} ${setup.format.days} days.${nightTag(next)}</p>
      <p class="muted">Pitch: ${esc(describePitch(setup.pitch))}. Day 1: ${esc(describeWeather(setup.weather[1]))}.</p>
      ${crowdLine(s, next) ? `<p>${icon('users')}${crowdLine(s, next)}</p>` : ''}
      ${!isAus(s) && pitchOpen(s) ? `<p class="small">${icon('field')}You can still change your home pitch for this season. <button class="pl" data-tab="finance">Open the pitch editor</button></p>` : ''}
      ${absentLine(s, next)}${squadShort(s)}<div class="bar"><button class="go" id="goMatch" ${squadShort(s) ? 'disabled' : ''}>${icon('play')}Go to match day</button>${isAus(s) ? `<button data-goselect>${icon('users')}Change the squad</button>` : ''}</div><div id="bgStatus">${bgStatusHtml(s)}</div></div>`;
  } else if (s.champion !== undefined) {
    nextHtml = `<div class="card next" style="--team:${sideOf(s.champion).colour}"><h2>${s.champion === s.managed ? 'Champions!' : 'Season over'}</h2><p><b>${esc(nameOf(s.champion))}</b> won the Sheffield Shield.</p>
      <p class="muted">Look back on the season and settle your contracts, then go into the off-season.</p>
      <div class="bar"><button class="go" id="toSummary">${icon('star')}Season summary</button></div></div>`;
  } else {
    nextHtml = `<div class="card next"><h2>The final</h2><p>Your side didn't make the final. ${esc(s.fixtures.find((f) => f.final) ? `${nameOf(s.fixtures.find((f) => f.final)!.home)} host ${nameOf(s.fixtures.find((f) => f.final)!.away)}.` : '')}</p><div class="bar"><button class="go" id="simFinal">Play the final</button></div></div>`;
  }
  const recent = [...s.fixtures, ...(s.intl?.tests ?? [])].filter((f) => f.result).sort((a, b) => (a.end ?? '').localeCompare(b.end ?? '')).slice(s.intl ? -4 : -3).reverse();
  const side = isAus(s) ? `<div class="card"><h2>${icon('star')}World rankings</h2>${rankingsHtml(s, rankUi, true)}</div>` : `<div class="card"><h2>${icon('table')}Table</h2>${tableHtml(s, true)}</div>`;
  const between = windowOpen(s);
  return `${between ? '' : reviewHtml(s)}${newsHtml(s)}<div class="grid2">${nextHtml}${side}</div>${save?.live ? '' : pressCard(s)}${between ? reviewHtml(s) : marketNewsHtml(s)}${injuriesHtml(s)}${isAus(s) || between ? '' : secondCard(s)}${isAus(s) ? '' : nationHtml(s, !!save?.live)}
    <div class="card"><h2>${icon('calendar')}Latest results</h2>${recent.length ? recent.map((f) => resultRow(f)).join('') : '<p class="muted">No matches played yet.</p>'}</div>`;
}

/** It takes eleven to play. */
const squadShort = (s: Season) => {
  const next = myNext(s), players = squadOf(s, s.managed).players;
  const fit = next ? players.filter((p) => !absenceFor(s, next, p.id)).length : players.length;
  if (fit < SQUAD_MIN && !isAus(s)) return `<p class="warnline">You have only ${fit} ${fit < players.length ? 'available ' : ''}players and need ${SQUAD_MIN}. Promote someone from your second XI to play this match. <button class="linkish" data-second>Go to the second XI</button></p>`;
  return fit < SQUAD_MIN ? `<p class="warnline">Your squad has only ${fit} ${fit < players.length ? 'fit ' : ''}players. Call up enough for at least ${SQUAD_MIN} before the Test.</p>` : '';
};

/** Australia's overview when the Shield is next (or the year is done). */
function shieldStepHtml(s: Season, step: ReturnType<typeof nextStep>): string {
  if (step?.kind !== 'shield') {
    return `<div class="card next"><h2>The year is done</h2>${s.champion === undefined ? '' : `<p><b>${esc(nameOf(s.champion))}</b> won the Sheffield Shield.</p>`}${s.intl!.series.filter((x) => x.year === (s.year ?? 1)).map((x) => `<p>${esc(x.name)}: <b>${esc(x.text)}</b>.</p>`).join('')}
      <p class="muted">Next: the off-season. Everyone turns a year older, some veterans retire, and every country finds new players.</p>
      <div class="bar"><button class="go" id="${s.champion === undefined ? 'nextSeason' : 'toSummary'}">${icon('star')}${s.champion === undefined ? `Start ${seasonLabel(s.startYear! + 1)}` : 'Season summary'}</button></div></div>`;
  }
  const test = myNext(s);
  const span = { from: step.fixtures.map((f) => f.start!).sort()[0], to: step.fixtures.map((f) => f.end!).sort().at(-1)! };
  const picked = squadOf(s, AUS_TEAM).players.length;
  let tour = '';
  if (test) {
    const w = seriesWindow(s.intl!.tests, test.test!.series);
    const missed = [...new Set(fixturesDuring(s, w).filter((f) => !f.result).map((f) => f.round))];
    tour = `<p>Your next Test is against <b>${esc(nameOf(test.home === AUS_TEAM ? test.away : test.home))}</b> on ${formatDate(test.start!)}. ${test.test!.no === 1 && w.from < test.start! ? `The squad leaves on ${formatDate(w.from)}. ` : ''}You have picked ${picked}.${missed.length ? ` They miss Shield round${missed.length === 1 ? '' : 's'} ${missed.join(', ')}.` : ''}</p>`;
  }
  return `<div class="card next"><h2>${step.final ? 'Next: the Shield final' : `Next: Shield round ${step.round}`}</h2>
    <p class="muted">${formatRange(span)}: ${step.fixtures.map((f) => `${esc(nameOf(f.home))} v ${esc(nameOf(f.away))}`).join(', ')}.</p>${tour}${squadShort(s)}
    <div class="bar"><button class="go" id="playRound">${icon('play')}Play ${step.final ? 'the final' : `round ${step.round}`}</button>${step.final ? '' : `<button id="toTest">${test ? 'Play on to the next Test' : 'Play the rest of the Shield'}</button>`}<button data-goselect>${icon('users')}Pick the squad</button></div></div>`;
}

/** The areas of the game the development alert sorts gains into, by attribute key prefix. */
const NEWS_GROUPS: [string, string[]][] = [['Batting', ['bat', 'ff', 'bf']], ['Bowling', ['bowl']], ['Fielding', ['field']], ['Mental', ['mental']], ['Physical', ['phys']]];

/** The post-match development alert: who improved and which traits were learned. */
function newsHtml(s: Season, dismiss = true): string {
  const n = save?.news;
  if (!n) return '';
  const squad = squadOf(s, s.managed).players;
  const pts = n.players.reduce((t, x) => t + x.ups.reduce((u, a) => u + a.to - a.from, 0), 0);
  const traits = n.players.reduce((t, x) => t + x.learned.length, 0);
  const summary = [pts ? `${pts} attribute point${pts === 1 ? '' : 's'} gained across ${n.players.filter((x) => x.ups.length).length} player${n.players.filter((x) => x.ups.length).length === 1 ? '' : 's'}` : '', traits ? `${traits} trait${traits === 1 ? '' : 's'} learned` : ''].filter(Boolean).join(', ');
  const row = (x: DevNews['players'][number]) => {
    const p = squad.find((q) => q.id === x.id);
    const label = (k: string) => (p ? attrLabel(p, k) : k);
    const gained = x.ups.reduce((t, a) => t + a.to - a.from, 0);
    const cell = (a: typeof x.ups[number]) => `<span class="devup" title="${esc(label(a.key))}: ${a.from} \u2192 ${a.to}"><span>${esc(label(a.key))}</span><b>${a.to}</b><span class="up">+${a.to - a.from}</span></span>`;
    // One line per area of the game, so a long list can be scanned down as well as across.
    const groups = NEWS_GROUPS.map(([title, prefixes]) => {
      const ups = x.ups.filter((a) => prefixes.includes(a.key.split('.')[0]));
      return ups.length ? `<div class="devgrp"><span class="devarea">${title}</span><div class="devups">${ups.map(cell).join('')}</div></div>` : '';
    }).join('');
    const learned = x.learned.map((t) => `<span class="trait" title="${esc(TRAITS[t].detail)}">${icon('star')}Learned ${esc(TRAITS[t].label.toLowerCase())}</span>`).join(' ');
    const missed = x.missed.map((t) => `<span class="muted">The ${esc(TRAITS[t].label.toLowerCase())} lesson didn\u2019t take.</span>`).join(' ');
    const nick = x.nickname ? `<span class="trait" title="${esc(NICKNAMES[x.nickname].detail)}">${icon('star')}Now known as \u201C${esc(NICKNAMES[x.nickname].label)}\u201D</span>` : '';
    const notes = [nick, learned, missed].filter(Boolean).join(' ');
    return `<li><div class="devwho"><button class="linkish" data-newspl="${esc(x.id)}"><b>${esc(x.name)}</b></button><span class="muted small">${[p ? kindLabel[p.role.kind] : '', gained ? `${gained} point${gained === 1 ? '' : 's'}` : ''].filter(Boolean).join(', ')}</span></div>
      <div class="devwhat">${notes ? `<div>${notes}</div>` : ''}${groups}</div></li>`;
  };
  return `<div class="card review news" role="status" style="--team:${sideOf(s.managed).colour}"><h2>${icon('up')}Player development: ${esc(n.title.toLowerCase())}</h2>
    ${summary ? `<p class="muted">${summary}.</p>` : ''}<ul class="plain newslist">${n.players.map(row).join('')}</ul>
    ${dismiss ? '<div class="bar"><button id="closeNews">Done</button></div>' : ''}</div>`;
}

/** The off-season review: your squad's improvers, decliners, retirements and the second XI's new intake. */
function reviewHtml(s: Season): string {
  const rv = s.review;
  if (!rv || s.fixtures.some((f) => f.result)) return '';
  // Australia's manager watches the whole country.
  const all = <K extends 'improved' | 'declined' | 'retired' | 'arrivals'>(k: K) => rv.squads.flatMap((q) => q[k] as unknown[]) as typeof rv.squads[number][K];
  const mine = isAus(s) ? {
    improved: all('improved').filter((x) => x.to >= 125).sort((a, b) => b.to - b.from - (a.to - a.from)), declined: all('declined').filter((x) => x.from >= 135).sort((a, b) => a.to - a.from - (b.to - b.from)),
    retired: all('retired').filter((x) => x.ca >= 135).sort((a, b) => b.ca - a.ca), arrivals: all('arrivals').sort((a, b) => b.ca - a.ca).slice(0, 8),
  } : rv.squads[s.managed];
  const row = (x: { name: string; age: number; from: number; to: number }) => `<li><b>${esc(x.name)}</b> <span class="muted">age ${x.age}</span> CA ${x.from} \u2192 <b>${x.to}</b> <span class="${x.to > x.from ? 'up' : 'down'}">${x.to > x.from ? '+' : ''}${x.to - x.from}</span></li>`;
  const champ = rv.champion !== undefined ? `${esc(nameOf(rv.champion))} won ${yearName(s, rv.year)}.` : '';
  const leagueRet = rv.squads.reduce((n, q) => n + q.retired.length, 0);
  const cands = s.coaching?.candidates.filter((c) => c.status === 'open').length ?? 0;
  const coachTip = !isAus(s) && cands && coachesUnlocked(s.year) ? ` <button class="linkish" data-tab="coaches">${cands} of them could join your coaching staff: see the Coaches tab.</button>` : '';
  return `<div class="card review" style="--team:${sideOf(s.managed).colour}"><h2>${yearName(s, rv.year).replace(/^s/, 'S')} review</h2><p class="muted">${champ} Across the league ${leagueRet} player${leagueRet === 1 ? '' : 's'} retired.${coachTip}</p>
    <div class="grid3">
      <div><h3>${icon('up')}Most improved</h3>${mine.improved.length ? `<ul class="plain">${mine.improved.slice(0, 6).map(row).join('')}</ul>` : '<p class="muted">Nobody moved much.</p>'}</div>
      <div><h3>${icon('down')}Slipping</h3>${mine.declined.length ? `<ul class="plain">${mine.declined.slice(0, 6).map(row).join('')}</ul>` : '<p class="muted">Nobody went backwards.</p>'}
        <h3>Retired</h3>${mine.retired.length ? `<ul class="plain">${mine.retired.map((x) => `<li><b>${esc(x.name)}</b> <span class="muted">at ${x.age}, CA ${x.ca}</span></li>`).join('')}</ul>` : '<p class="muted">No retirements.</p>'}</div>
      <div><h3>New in the second XI${isAus(s) ? 's' : ''}</h3>${mine.arrivals.length ? `<ul class="plain">${mine.arrivals.map((x) => { const p = [...s.squads, ...(s.second?.sides ?? [])].flatMap((q) => q.players).find((q) => q.id === x.id); const pr = p ? paRange(p) : [x.ca, x.ca]; return `<li><b>${esc(x.name)}</b> <span class="muted">age ${x.age}, CA ${x.ca}, PA ${pr[0]}-${pr[1]}${p ? `, ${esc(p.role.label.toLowerCase())}` : ''}</span></li>`; }).join('')}</ul>` : '<p class="muted">Nobody new this year.</p>'}${isAus(s) ? '' : `<p><button class="linkish" data-second>See your second XI</button></p>`}
        ${!isAus(s) && rv.squads[s.managed].secondLeft?.length ? `<h3>Left the second XI</h3><ul class="plain">${rv.squads[s.managed].secondLeft!.map((x) => `<li><b>${esc(x.name)}</b> <span class="muted">at ${x.age}, CA ${x.ca}</span></li>`).join('')}</ul>` : ''}</div>
    </div>
    ${movesHtml(s)}
    ${windowOpen(s) ? '' : '<div class="bar"><button id="closeReview">Done</button></div>'}</div>`;
}

/** How far it is to the rope at a ground. */
const ropeLine = (g: Ground) => `The rope is ${Math.round(g.rope.straight)} m away straight and ${Math.round(g.rope.square)} m square of the wicket.`;

// ---------------------------------------------------------------- coaches
/** The last offer's answer, shown on the Coaches tab until the next offer. */
let coachNote: StaffNote | null = null;
const staffOf = (s: Season): CoachingStaff => s.coaching ?? emptyStaff();
const pct = (m: number) => `+${Math.round((m - 1) * 100)}%`;
/** A coach's specialty, named ("Outswing 17"). */
const specialtyLabel = (c: CoachProfile) => `${attrLabel(c as unknown as Player, c.specialty)} ${c.specialtyValue}`;

function coachesHtml(s: Season): string {
  if (!coachesUnlocked(s.year)) {
    return `<div class="card coaches-locked">${icon('lock')}<h2>Coaches unlock after your first season</h2>
      <p>When players retire at the end of the season, you can offer them a job on your coaching staff. Most say yes, but it depends on the person.</p>
      <p class="muted">You start with ${staffOf(s).slots} coaching slots: batting, pace bowling, spin bowling or fielding. An ordinary coach speeds up growth in their area by ${pct(COACH_AREA_BOOST)}, and their specialty (their best skill as a player) by ${pct(COACH_SPECIALTY_BOOST)} more for anyone training it. Your own retired players start on the minimum wage. Coaches at other states have to be talked round.</p></div>`;
  }
  const st = staffOf(s);
  const free = freeAreas(st);
  const full = st.coaches.length >= st.slots;
  const slot = (i: number) => {
    const c = st.coaches[i];
    if (i >= st.slots) return `<div class="slot locked">${icon('lock')}<b>Slot ${i + 1}</b><span class="muted small">Buy it on the Finance tab.</span></div>`;
    if (!c) return `<div class="slot empty"><b>Slot ${i + 1}</b><span class="muted small">Empty. Offer someone a job below.</span></div>`;
    return `<div class="slot" style="--team:${sideOf(c.team).colour}"><div class="slothead"><span class="badge">${sideOf(c.team).short}</span><b>${esc(c.name)}</b></div>
      <label class="small">Coaching <select data-coach-area="${esc(c.id)}">${COACH_AREAS.filter((a) => a === c.area || free.includes(a)).map((a) => `<option value="${a}" ${a === c.area ? 'selected' : ''}>${esc(COACH_AREA_LABELS[a])}</option>`).join('')}</select></label>
      <p class="small">Coaching skill <b>${skillText(c.skill ?? USUAL_COACH)}</b>: area ${pct(areaBoost(c.skill))}, specialty ${pct(specialtyBoost(c.skill))} more</p>
      <p class="small">Specialty: <b>${esc(specialtyLabel(c))}</b></p>
      ${dealLine(s, findStaff(s, 'coach', c.id)!)}
      <p class="muted small">${esc(c.roleLabel)}. Retired at ${c.age} (CA ${c.ca}). ${esc(c.personality)}. Joined in ${yearName(s, c.hired)}.</p>
      ${staffActions(s, 'coach', c.id)}<div class="bar">${releaseButton('coach', c.id)}</div></div>`;
  };
  const note = coachNote?.text ? `<p class="${coachNote.bad ? 'warnline' : 'okline'}" role="status">${esc(coachNote.text)}</p>` : '';
  const cand = st.candidates;
  const areaPick = (c: CoachProfile) => (staffBlock(s, findStaff(s, 'coach', c.id)!) || talkOf(s, c.id)?.state === 'walked' ? '' : `<select data-offer-area="${esc(c.id)}" aria-label="Area for ${esc(c.name)}">${free.map((a) => `<option value="${a}" ${a === suggestArea(c, free) ? 'selected' : ''}>${esc(COACH_AREA_LABELS[a])}</option>`).join('')}</select> `);
  const row = (c: CoachingStaff['candidates'][number]) => {
    const action = c.status === 'accepted' ? '<span class="up">Joined your staff</span>'
      : c.status === 'declined' ? '<span class="muted">Turned you down</span>'
      : `${areaPick(c)}${staffActions(s, 'coach', c.id)}`;
    return `<tr class="${c.team === s.managed ? 'me' : ''}" style="--team:${sideOf(c.team).colour}"><td><b>${esc(c.name)}</b><div class="muted small">${esc(c.roleLabel)}</div></td>${posCell(c.position)}<td><span class="dot" style="background:${sideOf(c.team).colour}"></span>${esc(sideOf(c.team).short)}</td><td class="r">${c.age}</td><td class="r"><b>${skillText(c.skill ?? USUAL_COACH)}</b></td><td>${esc(specialtyLabel(c))}</td><td>${esc(c.personality)}</td><td class="offer">${action}</td></tr>`;
  };
  const rivals = [...(s.rivalStaff ?? [])].sort((a, b) => (b.skill ?? 0) - (a.skill ?? 0));
  const rivalRow = (c: Coach) => `<tr style="--team:${sideOf(c.employer!).colour}"><td><b>${esc(c.name)}</b><div class="muted small">${esc(COACH_AREA_LABELS[c.area])} coach</div></td><td><span class="dot" style="background:${sideOf(c.employer!).colour}"></span>${esc(sideOf(c.employer!).short)}</td><td class="r"><b>${skillText(c.skill ?? USUAL_COACH)}</b></td><td>${esc(specialtyLabel(c))}</td><td class="r">${money(c.deal!.salary)}</td><td class="offer">${areaPick(c)}${staffActions(s, 'coach', c.id)}</td></tr>`;
  return `<div class="card"><h2>${icon('dumbbell')}Coaching staff <span class="muted small">${st.coaches.length} of ${st.slots} slots filled</span></h2>
      <p class="muted small">A coach speeds up growth of every attribute in their area, and their specialty again for players training it, through their training discipline or individual focus. The more skilled the coach, the bigger the boost, and skill grows a little every season. One coach per area.</p>
      <p class="small">Your coaches and scouts cost <b>${money(staffWages(s))}</b> in wages at the end of this season. Contracts last ${STAFF_YEARS} seasons.</p>${note}
      <div class="slots">${Array.from({ length: MAX_COACH_SLOTS }, (_, i) => slot(i)).join('')}</div></div>
    ${coachCardHtml(s)}
    <div class="card"><h2>Retired this off-season</h2>
      ${cand.length ? `<p class="muted small">Players who retired at the end of last season, your own club first. Your own take the minimum wage of ${money(MIN_STAFF_WAGE)} if they fancy the job. The rest name their price. Offers lapse when this season ends.</p>
      <table class="sheet coachcands" data-sorts="coaches"><thead><tr><th>Name</th>${POS_TH}<th>Club</th><th class="r" data-dir="asc">Age</th><th class="r" data-name="Coaching skill">Skill</th><th>Specialty</th><th>Personality</th><th></th></tr></thead><tbody>${cand.map(row).join('')}</tbody></table>`
      : '<p class="muted">Nobody retired last off-season. Check back after this season.</p>'}</div>
    ${rivals.length ? `<div class="card"><h2>Coaches at other states</h2><p class="muted small">They have jobs already, so they want more than they\u2019re worth on the open market. Offer too little and they\u2019ll stop talking for the season.</p>
      <table class="sheet coachcands" data-sorts="rivalcoaches"><thead><tr><th>Name</th><th>Club</th><th class="r" data-name="Coaching skill">Skill</th><th>Specialty</th><th class="r">Paid now</th><th></th></tr></thead><tbody>${rivals.map(rivalRow).join('')}</tbody></table></div>` : ''}`;
}

/** The area a retiree fits best, among the free ones. */
function suggestArea(c: CoachProfile, free: CoachArea[]): CoachArea | undefined {
  const want = (c as Partial<Coach>).area ?? areaOf(c.specialty, c) ?? 'batting';
  return free.includes(want) ? want : free[0];
}

function updateStaff(fn: (st: CoachingStaff) => CoachingStaff) {
  if (!save) return;
  const s = save.season;
  save = { ...save, season: { ...s, coaching: fn(staffOf(s)) } };
  persist();
}

function wireCoaches() {
  root().querySelectorAll<HTMLSelectElement>('[data-coach-area]').forEach((el) => el.addEventListener('change', () => {
    updateStaff((st) => moveCoach(st, el.dataset.coachArea!, el.value as CoachArea)); hub();
  }));
  if (hubTab === 'coaches') {
    wireStaff($('hubBody'), { season: () => save!.season, save: (season) => { save = { ...save!, season }; persist(); }, redraw: (n) => { const y = window.scrollY; coachNote = n; hub(); coachNote = null; window.scrollTo(0, y); if (n.text) document.querySelector('[role=status]')?.scrollIntoView({ block: 'nearest' }); } });
  }
}

/** What the coaching staff does for this player's training (shown under Training). */
function coachingLine(s: Season, p: Player, trained: string[]): string {
  const st = s.coaching;
  if (!st?.coaches.length) return '';
  const areas = st.coaches.map((c) => c.area).filter((a) => trained.some((k) => areaOf(k, p) === a));
  const spec = st.coaches.filter((c) => trained.includes(c.specialty) || p.dev?.training.focus === c.specialty);
  if (!areas.length && !spec.length) return '';
  const parts = [
    areas.length ? `${[...new Set(areas)].map((a) => COACH_AREA_LABELS[a].toLowerCase()).join(' and ')} coaching (${pct(Math.max(...st.coaches.filter((c) => areas.includes(c.area)).map((c) => areaBoost(c.skill))))})` : '',
    ...spec.map((c) => `${c.name}\u2019s specialty, ${attrLabel(p, c.specialty).toLowerCase()} (${pct(specialtyBoost(c.skill))} more)`),
  ].filter(Boolean);
  return `<p class="small coaching">${icon('dumbbell')}Coaching boost: ${esc(parts.join('; '))}.</p>`;
}

function tableHtml(s: Season, compact = false): string {
  const rows = table(s);
  return `<table class="sheet league"><thead><tr><th>#</th><th>Team</th><th class="r">P</th><th class="r">W</th><th class="r">L</th><th class="r">D</th>${compact ? '' : '<th class="r" title="Batting bonus points">Bat</th><th class="r" title="Bowling bonus points">Bowl</th><th class="r" title="Runs per wicket for, divided by runs per wicket against">Quotient</th>'}<th class="r">Pts</th></tr></thead><tbody>
  ${rows.map((r, i) => `<tr class="${r.team === s.managed ? 'me' : ''}${i === 1 ? ' cut' : ''}" style="--team:${sideOf(r.team).colour}"><td class="pos">${i + 1}</td><td><span class="dot" style="background:${sideOf(r.team).colour}"></span>${esc(compact ? sideOf(r.team).short : sideOf(r.team).name)}</td><td class="r">${r.played}</td><td class="r">${r.won}</td><td class="r">${r.lost}</td><td class="r">${r.drawn}</td>${compact ? '' : `<td class="r">${r.batBonus.toFixed(2)}</td><td class="r">${r.bowlBonus.toFixed(1)}</td><td class="r">${r.quotient.toFixed(3)}</td>`}<td class="r"><b>${r.points.toFixed(2)}</b></td></tr>`).join('')}
  </tbody></table>${compact ? '' : '<p class="note">6 points for a win, 1 for a draw, 3 for a tie. Bonus points from each first innings, over its first 100 overs: 0.01 a run past 200 for the batting side, 0.1 a wicket for the bowling side. The top two play the final, where a draw goes to the side on top of the table.</p>'}`;
}

function inningsLine(r: FixtureResult, f: Fixture) {
  return r.innings.map((x) => `${sideOf(x.battingTeam === 0 ? f.home : f.away).short} ${x.runs}${x.wickets < 10 ? `/${x.wickets}` : ''}${x.declared ? 'd' : ''}`).join(', ');
}
function topPerformers(inn: InningsSummary[]) {
  const bats: [string, number, number][] = [];
  const bowls: [string, number, number][] = [];
  for (const x of inn) {
    for (const [n, c] of Object.entries(x.card)) bats.push([n, c.runs, c.balls]);
    for (const [n, f] of Object.entries(x.figures)) bowls.push([n, f.wickets, f.runs]);
  }
  bats.sort((a, b) => b[1] - a[1]);
  bowls.sort((a, b) => b[1] - a[1] || a[2] - b[2]);
  return { bats: bats.slice(0, 3), bowls: bowls.slice(0, 3) };
}
/** "Thu 8 Oct" */
const dayDate = (iso: string) => formatDate(iso).slice(0, -5);
/** "Thu 8 Oct to Sun 11 Oct 2026" for dated fixtures, the month otherwise. */
const whenOf = (f: Fixture) => { const d = datesOf(f); return d ? `${dayDate(d.from)} to ${formatDate(d.to)}` : MONTHS[f.month]; };
const awayWhy = (a: Absence) => (a.reason === 'second' ? 'With the second XI' : a.reason === 'injury' ? `Injured: ${a.note}, ${backOn(a)}` : `${{ international: 'With the national team', rested: 'Rested' }[a.reason]}${a.note ? `, ${a.note}` : ''} (${formatRange(a)})`);
/** "back 14 Nov 2026" or "back for round 4"; past the last round, "out for the season". */
const backOn = (a: Absence) => (a.rounds ? (a.rounds[1] >= 6 ? 'out for the season' : `back for round ${a.rounds[1] + 1}`) : `back ${formatDate(addDays(a.to, 1)).slice(4)}`);
/** The next match a side has, for how fit its players will be. */
const nextFor = (s: Season, team: number) => [...s.fixtures, ...(s.intl?.tests ?? [])].filter((f) => !f.result && involves(f, team)).sort((a, b) => (a.start ?? '').localeCompare(b.start ?? '') || a.round - b.round)[0];
const riskTip = (r: RiskReport) => `${Math.round(r.chance * 100)}% chance of an injury if picked. ${Math.round(r.workload.season)} overs this season${r.workload.last ? `, ${Math.round(r.workload.last)} in the last match` : ''}.${r.back ? ' Only just back from injury.' : ''}`;
/** Injured, or how likely they are to be: for the squad lists. */
function fitnessTag(s: Season, f: Fixture | undefined, p: Player): string {
  const hurt = injuryToday(s, p.id);
  if (hurt) return `<span class="inj out" title="${esc(awayWhy(hurt))}">${icon('cross')}Injured</span><span class="role">${esc(hurt.note ?? '')}, ${esc(backOn(hurt))}</span>`;
  if (sentDown(s, s.managed).some((x) => x.id === p.id)) return '<span class="muted">With the second XI</span>';
  if (!f) return '<span class="muted">Fit</span>';
  const r = riskReport(s, f, p);
  return `<span class="inj ${r.level}" title="${esc(riskTip(r))}">${RISK_LABELS[r.level]} risk</span>${r.workload.last ? `<span class="role">${Math.round(r.workload.last)} overs last match</span>` : ''}`;
}
/** The injury a player is carrying now. */
function injuryToday(s: Season, id: string): Absence | undefined {
  const today = seasonDate(s), round = s.fixtures.find((f) => !f.result)?.round ?? Infinity;
  return s.absences?.filter((a) => a.reason === 'injury' && a.playerId === id && (a.rounds ? a.rounds[1] >= round : a.to >= today!)).at(-1);
}
/** The injury list on the overview: who is out and for how long, and the quicks close to breaking down. */
function injuriesHtml(s: Season): string {
  const list = injuredNow(s, s.managed);
  const f = nextFor(s, s.managed);
  const out = new Set(list.map((x) => x.player.id));
  const risky = f ? squadOf(s, s.managed).players.filter((p) => !out.has(p.id) && !absenceFor(s, f, p.id)).map((p) => ({ p, r: riskReport(s, f, p) })).filter((x) => x.r.level === 'high' || x.r.level === 'veryHigh').sort((a, b) => b.r.chance - a.r.chance) : [];
  const latest = [...s.fixtures, ...(s.intl?.tests ?? [])].filter((x) => x.result && involves(x, s.managed)).sort((a, b) => (a.end ?? '').localeCompare(b.end ?? '') || a.round - b.round).at(-1)?.id;
  if (!list.length && !risky.length && !latest) return '';
  return `<div class="card"><h2>${icon('cross')}Injuries</h2>
    ${list.length ? `<ul class="plain injlist">${list.map(({ player: p, absence: a, misses }) => `<li><b>${esc(p.name)}</b> <span class="muted small">${esc(p.role.label)}</span>${a.match === latest ? ' <span class="inj out">New</span>' : ''}<br>${esc((a.note ?? '').replace(/^./, (c) => c.toUpperCase()))}, ${esc(backOn(a))}. <span class="muted">${misses ? `Misses ${misses} match${misses === 1 ? '' : 'es'}.` : 'Should be fit for the next match.'}</span></li>`).join('')}</ul>` : '<p class="muted">Everyone is fit.</p>'}
    ${risky.length ? `<p class="warnline small">Need a rest: ${risky.slice(0, 5).map(({ p, r }) => `${esc(p.name)} (${Math.round(r.workload.last)} overs last match, ${Math.round(r.chance * 100)}% risk)`).join(', ')}.</p>` : ''}</div>`;
}
/** How long until the next match, and who the manager can't pick for it. */
function absentLine(s: Season, f: Fixture): string {
  const d = datesOf(f), today = seasonDate(s);
  const days = d && today ? daysBetween(today, d.from) : null;
  const out = squadOf(s, s.managed).players.map((p) => ({ p, a: absenceFor(s, f, p.id) })).filter((x) => x.a);
  return `${days === null ? '' : `<p class="muted">${days > 0 ? `${days} day${days === 1 ? '' : 's'} away.` : 'Starts today.'}</p>`}
    ${out.length ? `<p class="warnline">Unavailable: ${out.map(({ p, a }) => `${esc(p.name)} (${esc(awayWhy(a!).replace(/^./, (c) => c.toLowerCase()))})`).join('; ')}.</p>` : ''}`;
}
/** Marks a day-night match in a list. */
const nightTag = (f: Fixture) => (f.dayNight ? ' <span class="dntag">Day-night</span>' : '');
/** What the pink ball means for the match, with the times on day one. */
function nightNote(dn: DayNight): string {
  return `Play starts at ${clockText(dn.start)} and the sun sets at about ${clockText(dn.sunset)}. The pink ball swings for longer than the red one, but hardly reverses and gives the spinners less grip. The middle session is the best time to bat. It is hardest from twilight on, so think about when you declare and when the new ball is due.`;
}
const tagOf = (f: Fixture) => (f.test ? `T${f.test.no}` : f.final ? 'Final' : `R${f.round}`);
function resultRow(f: Fixture): string {
  const r = f.result!;
  const open = openResult === f.id;
  const tp = topPerformers(r.innings);
  const detail = open ? `<div class="resdetail">
    ${r.innings.map((x, i) => `<div><b>${esc(sideOf(x.battingTeam === 0 ? f.home : f.away).name)} ${i < 2 ? '1st' : '2nd'} innings: ${teamScore(x.runs, x.wickets)}${x.declared ? ' dec' : ''} (${oversStr(x.overs)} ov)</b>
      <span class="muted">${x.order.filter((n) => x.card[n]).map((n) => `${esc(n)} ${x.card[n].runs}${x.card[n].out ? '' : '*'}`).join(', ')}</span>
      <span class="muted">Bowling: ${x.bowlingOrder.map((n) => `${esc(n)} ${x.figures[n].wickets}-${x.figures[n].runs}`).join(', ')}</span></div>`).join('')}
    ${r.injuries?.length ? `<p class="muted">Injuries: ${r.injuries.map((h) => `${esc(h.name)} (${esc(INJURIES[h.injury].label)}${h.replacedBy ? `, replaced by ${esc(h.replacedBy)}` : ''})`).join(', ')}.</p>` : ''}
    ${f.test ? '' : `<p class="muted">Bonus points: ${esc(sideOf(f.home).short)} ${(r.bonus[0].bat + r.bonus[0].bowl).toFixed(2)}, ${esc(sideOf(f.away).short)} ${(r.bonus[1].bat + r.bonus[1].bowl).toFixed(2)}.</p>`}${save && involves(f, save.season.managed) ? `<div class="bar small"><button data-report="${f.id}">${icon('table')}Match report</button></div>` : ''}</div>` : '';
  return `<div class="res"><button class="resbtn" data-res="${f.id}" aria-expanded="${open}"><span class="rd">${tagOf(f)}</span><span><b>${esc(nameOf(f.home))} v ${esc(nameOf(f.away))}</b><span class="muted"> at ${esc(GROUNDS[f.ground].name)}${datesOf(f) ? `, ${formatRange(datesOf(f)!)}` : ''}</span>${nightTag(f)}<br>${esc(r.text)}. <span class="muted">${esc(inningsLine(r, f))}</span><br><span class="muted">Top: ${tp.bats.map(([n, runs]) => `${esc(n)} ${runs}`).join(', ')}; ${tp.bowls.map(([n, w, rr]) => `${esc(n)} ${w}-${rr}`).join(', ')}</span></span></button>${detail}</div>`;
}

/** The season from October to March on one line: rounds, your matches, breaks and today. */
function seasonStrip(s: Season): string {
  const y = s.startYear!;
  const from = `${y}-10-01`, total = daysBetween(from, `${y + 1}-04-01`);
  const pct = (iso: string) => (100 * daysBetween(from, iso)) / total;
  const box = (r: DateRange) => `left:${pct(r.from).toFixed(2)}%;width:${((100 * (daysBetween(r.from, r.to) + 1)) / total).toFixed(2)}%`;
  const months = ['10', '11', '12', '01', '02', '03'].map((m) => { const iso = `${Number(m) > 6 ? y : y + 1}-${m}-01`; return `<span class="mon" style="left:${pct(iso).toFixed(2)}%">${MONTHS[Number(m)].slice(0, 3)}</span>`; }).join('');
  const events = (s.events ?? []).map((e) => `<span class="ev ${e.kind}" style="${box(e)}" title="${esc(`${e.name}, ${formatRange(e)}`)}">${isAus(s) ? '' : `<span>${esc(e.name)}</span>`}</span>`).join('');
  const winter = `${y + 1}-04-01`;
  // Australia's series, on a line of their own under a state's matches.
  const tours = !s.intl || isAus(s) ? '' : seriesNames(s.intl).map((n) => ({ n, w: seriesWindow(s.intl!.tests, n) })).filter((x) => x.w.to < winter).map(({ n, w }) => `<span class="tour" style="${box(w)}" title="${esc(`${n}, ${formatRange(w)}`)}"></span>`).join('');
  const mine = (isAus(s) ? s.intl!.tests.filter((f) => f.end! < winter) : s.fixtures).filter((f) => involves(f, s.managed) && !f.final).map((f) => {
    const d = datesOf(f)!, opp = f.home === s.managed ? f.away : f.home;
    return `<span class="rnd${f.result ? ' done' : ''}${f.home === s.managed ? '' : ' away'}" style="${box(d)}" title="${esc(`${stageOf(f)} ${f.home === s.managed ? 'v' : 'at'} ${nameOf(opp)}, ${formatRange(d)}`)}"><b>${f.round}</b></span>`;
  }).join('');
  const fin = finalDates(y);
  const now = seasonDate(s)!;
  return `<div class="card"><h2>${icon('calendar')}${seasonLabel(y)} calendar</h2><p class="muted small">${formatDate(seasonStart(y))} to ${formatDate(fin.to)}. ${isAus(s) ? 'Your Tests: filled at home, outlined away. F is the Shield final.' : `Your matches by round: filled at home, outlined away, F for the final.${tours ? ' The gold bars are Australia\u2019s Tests.' : ''}`} The line is today, ${formatDate(now)}.</p>
    <div class="strip" role="img" aria-label="Season timeline from October to March">${months}${events}${tours}${mine}<span class="rnd fin" style="${box(fin)}" title="Final, ${formatRange(fin)}"><b>F</b></span><i class="now" style="left:${Math.max(0, Math.min(100, pct(now))).toFixed(2)}%"></i></div></div>`;
}

function fixturesHtml(s: Season): string {
  const full = modeOf(s) === 'full';
  // Only the full season has Tests to filter; the calendar strip above the list always shows everything.
  const show = s.intl ? fixtureFilter : 'all';
  const domestic = show !== 'international', international = show !== 'domestic';
  const rounds = domestic ? [...new Set(s.fixtures.map((f) => f.round))] : [];
  const cards = rounds.map((r) => {
    const fs = s.fixtures.filter((f) => f.round === r);
    const span = full ? { from: fs.map((f) => f.start!).sort()[0], to: fs.map((f) => f.end!).sort().at(-1)! } : null;
    const html = `<div class="card"><h2>${fs[0].final ? 'Final' : `Round ${r}`} <span class="muted small">${span ? formatRange(span) : MONTHS[fs[0].month]}</span></h2>${fs.map((f) => f.result ? resultRow(f) : `<div class="res"><div class="resbtn static"><span class="rd">${f.final ? 'Final' : `R${f.round}`}</span><span><b>${esc(nameOf(f.home))} v ${esc(nameOf(f.away))}</b><span class="muted"> at ${esc(GROUNDS[f.ground].name)}${datesOf(f) ? `, ${dayDate(f.start!)} to ${dayDate(f.end!)}` : ''}${involves(f, s.managed) ? ' (your match)' : ''}</span>${nightTag(f)}</span></div></div>`).join('')}</div>`;
    return { at: span?.from ?? '', html };
  });
  if (full) {
    for (const e of domestic ? s.events ?? [] : []) cards.push({ at: e.from, html: `<div class="card break"><h2>${esc(e.name)} <span class="muted small">${formatRange(e)}</span></h2><p class="muted">No Shield cricket.</p></div>` });
    for (const n of s.intl && international ? seriesNames(s.intl) : []) {
      const ts = s.intl!.tests.filter((f) => f.test!.series === n);
      const score = seriesScore(ts, n);
      cards.push({ at: ts[0].start!, html: `<div class="card testcard" style="--team:${sideOf(AUS_TEAM).colour}"><h2>${esc(n)} <span class="muted small">${formatRange({ from: ts[0].start!, to: ts.at(-1)!.end! })}${score ? ` &middot; ${esc(score)}` : ''}</span></h2>${ts.map((f) => (f.result ? resultRow(f) : `<div class="res"><div class="resbtn static"><span class="rd">${tagOf(f)}</span><span><b>${esc(nameOf(f.home))} v ${esc(nameOf(f.away))}</b><span class="muted"> at ${esc(GROUNDS[f.ground].name)}, ${dayDate(f.start!)} to ${dayDate(f.end!)}${isAus(s) ? ' (your match)' : ''}</span>${nightTag(f)}</span></div></div>`)).join('')}</div>` });
    }
    if (domestic && !s.fixtures.some((f) => f.final)) cards.push({ at: finalDates(s.startYear!).from, html: `<div class="card"><h2>Final <span class="muted small">${formatRange(finalDates(s.startYear!))}</span></h2><p class="muted">The top two after round ${leagueRounds(s)}, over five days at the top side\u2019s ground.</p></div>` });
    cards.sort((a, b) => a.at.localeCompare(b.at));
  }
  const toCome = full || s.fixtures.some((f) => f.final) ? '' : '<p class="muted">The final (top two, at the top side\u2019s ground, five days) is added when the round robin is finished.</p>';
  const filter = s.intl ? `<div class="bar squadviews" role="group" aria-label="Show fixtures">${(['all', 'domestic', 'international'] as const).map((k) => `<button data-fixfilter="${k}" aria-pressed="${show === k}">${k[0].toUpperCase() + k.slice(1)}</button>`).join('')}</div>` : '';
  return (full ? seasonStrip(s) : '') + filter + cards.map((c) => c.html).join('') + toCome + (s.intl && international ? futureTours(s.startYear!) : '');
}

/** Australia's Test series over the next few seasons. */
function futureTours(startYear: number): string {
  const seasons = [1, 2, 3, 4, 5].map((k) => startYear + k);
  const list = (y: number) => toursIn(y).map((t) => `${esc(t.series)} <span class="muted small">(${t.tests} Test${t.tests === 1 ? '' : 's'})</span>`).join(', ');
  return `<div class="card" style="--team:${sideOf(AUS_TEAM).colour}"><h2>${icon('flag')}Australia\u2019s future tours</h2><ul class="plain">${seasons.map((y) => `<li><b>${seasonLabel(y)}</b>: ${list(y)}</li>`).join('')}</ul></div>`;
}

const ATTR_NAMES: Partial<Record<keyof TechnicalAttributes, string>> = {
  control: 'Control', pace: 'Pace', bounce: 'Bounce', seam: 'Seam', yorker: 'Yorker', bouncer: 'Bouncer', outswing: 'Outswing',
  inswing: 'Inswing', legCutter: 'Leg cutter', offCutter: 'Off cutter', slowerBall: 'Slower ball', spin: 'Spin', flight: 'Flight',
  legBreak: 'Leg break', wrongUn: "Wrong'un", slider: 'Slider', offBreak: 'Off break', doosra: 'Doosra', armBall: 'Arm ball', topSpinner: 'Top spinner',
};
const band = (v: number) => (v <= 5 ? 'a1' : v <= 10 ? 'a2' : v <= 15 ? 'a3' : 'a4');
/** The other state's player being shown, and how well the manager knows them (attributes show as ranges). */
let viewed: { p: Player; know: number } | null = null;
const attr = (label: string, v: number, key?: string, ctx?: { trained: Set<string>; focus?: string; changes: Record<string, number> }) => {
  if (key && viewed) { const [lo, hi] = attrRange(viewed.p, key, v, viewed.know); if (lo !== hi) return `<div><span>${esc(label)}</span><span class="${band(Math.round((lo + hi) / 2))}">${lo}\u2013${hi}</span></div>`; return `<div><span>${esc(label)}</span><span class="${band(v)}">${v}</span></div>`; }
  const ch = key ? ctx?.changes[key] ?? 0 : 0;
  const cls = key && ctx?.focus === key ? 'tr focus' : key && ctx?.trained.has(key) ? 'tr' : '';
  const tip = cls ? ` title="${ctx?.focus === key ? 'Individual focus' : 'Trained'}"` : '';
  return `<div class="${cls}"${tip}><span>${esc(label)}</span><span>${ch ? `<em class="${ch > 0 ? 'up' : 'down'}">${ch > 0 ? '+' : ''}${ch}</em>` : ''}<span class="${band(v)}">${v}</span></span></div>`;
};
/** Every attribute, with the ones in training highlighted and this season's changes (+1, -1) beside them. */
export function playerDetail(p: Player, know = 1): string {
  viewed = know < FULLY_KNOWN ? { p, know } : null;
  try { return playerAttrs(p); } finally { viewed = null; }
}
function playerAttrs(p: Player): string {
  const d = viewed ? undefined : p.dev;
  const ctx = d ? { trained: new Set(Object.keys(disciplineAttrs(p, d.training.discipline))), focus: d.training.focus, changes: d.changes ?? {} } : undefined;
  const legend = d ? `<p class="muted small attrlegend"><span class="tr sw"></span> trained by ${esc(d.training.discipline === 'auto' ? `General (${DISCIPLINE_LABELS[autoDiscipline(p)].toLowerCase()})` : DISCIPLINE_LABELS[d.training.discipline])}${d.training.focus ? ` &middot; <span class="tr focus sw"></span> individual focus` : ''} &middot; <em class="up">+1</em> changes since last season</p>` : '';
  return `${legend}<div class="attrs">
    <div class="grp"><h3>${icon('bat')}Batting</h3>${attr('Technique', p.batting.technique, 'bat.technique', ctx)}${attr('Footwork', p.batting.footwork, 'bat.footwork', ctx)}
      <h3>Front foot</h3>${FRONT_FOOT_KEYS.map((k) => attr(FRONT_FOOT_LABELS[k], p.batting.shots.frontFoot[k], `ff.${k}`, ctx)).join('')}
      <h3>Back foot</h3>${BACK_FOOT_KEYS.map((k) => attr(BACK_FOOT_LABELS[k], p.batting.shots.backFoot[k], `bf.${k}`, ctx)).join('')}</div>
    <div class="grp"><h3>${icon('ball')}Bowling (${esc(BOWLER_STYLE_LABELS[p.bowlStyle].toLowerCase())})</h3>${bowlingAttrsFor(p.bowlStyle).map((k) => attr(ATTR_NAMES[k] ?? k, p.bowling[k], `bowl.${k}`, ctx)).join('')}</div>
    <div class="grp"><h3>${icon('gloves')}Fielding (${esc(p.role.fielding.toLowerCase())})</h3>${FIELDING_KEYS.map((k) => attr(FIELDING_LABELS[k], p.fielding[k], `field.${k}`, ctx)).join('')}</div>
    <div class="grp"><h3>${icon('target')}Mental</h3>${MENTAL_KEYS.map((k) => attr(MENTAL_LABELS[k], p.mental[k], `mental.${k}`, ctx)).join('')}</div>
    <div class="grp"><h3>${icon('dumbbell')}Physical</h3>${attr('Running speed', p.physical.runningSpeed, 'phys.runningSpeed', ctx)}${attr('Strength', p.physical.strength, 'phys.strength', ctx)}${attr('Stamina', p.physical.stamina, 'phys.stamina', ctx)}
      <div><span>Height</span><span>${p.heightM.toFixed(2)} m</span></div><div><span>Form</span><span class="${band(p.form)}">${p.form}</span></div><div><span>Stance</span><span>${stanceOf(p)}</span></div></div>
  </div>${viewed ? '' : partnershipsHtml(p)}`;
}
/** The team-mates this player works best with: batting partners and bowling partners, kept apart. */
function partnershipsHtml(p: Player): string {
  const season = save?.season;
  if (!season) return '';
  // Australians can be partners across state lines.
  const mates = season.squads.flatMap((x) => x.players);
  if (!mates.some((q) => q.id === p.id)) return '';
  const section = (from: Record<string, number> | undefined, ic: string, title: string, lift: string) => {
    const list = Object.entries(from ?? {})
      .filter(([k, v]) => v >= 0.15 && k.split('|').includes(p.id))
      .map(([k, v]) => ({ other: mates.find((q) => q.id === k.split('|').find((x) => x !== p.id)), v }))
      .filter((x) => x.other)
      .sort((a, b) => b.v - a.v).slice(0, 5);
    if (!list.length) return '';
    return `<div class="partners"><h3>${icon(ic)}${title}</h3>${list.map(({ other, v }) => `<div><span>${esc(other!.name)}</span><span class="energy${v >= 0.8 ? '' : ' low'}" title="${Math.round(v * 100)}%"><i style="width:${Math.round(v * 100)}%"></i></span><span class="${v >= 0.8 ? 'up' : 'muted'}">${Math.round(v * 100)}% ${v >= 0.8 ? `(${lift})` : v >= 0.5 ? '(good understanding)' : '(building)'}</span></div>`).join('')}</div>`;
  };
  return section(season.rapport, 'bat', 'Batting partnerships', 'lifts both when batting together')
    + section(season.bowlRapport, 'ball', 'Bowling partnerships', 'lifts both when bowling in tandem');
}
const kindLabel = { batter: 'Batter', bowler: 'Bowler', allRounder: 'All-rounder' } as const;

/** Career average beside the last five matches, batting and (for bowlers) bowling. */
function formLine(p: Player): string {
  const d = p.dev;
  if (!d || !d.career.matches) return '<span class="formline muted">No first-class record yet</span>';
  const ba = careerBatAvg(p);
  const bwa = careerBowlAvg(p);
  const bat = d.career.inns ? `<span>Bat avg <b>${ba === null ? '-' : ba.toFixed(1)}</b> &middot; last 5: ${esc(lastFiveBat(p))}</span>` : '';
  const bowl = p.role.kind !== 'batter' && d.career.bowlBalls ? `<span>Bowl avg <b>${bwa === null ? '-' : bwa.toFixed(1)}</b> &middot; last 5: ${esc(lastFiveBowl(p))}</span>` : '';
  return `<span class="formline">${bat}${bowl}</span>`;
}

/** A name for an attribute key ("ff.drive" -> "Front-foot drive"). */
function attrLabel(p: Player, key: string): string {
  const [g, k] = key.split('.');
  if (g === 'bat') return k === 'technique' ? 'Technique' : 'Footwork';
  if (g === 'ff') return `Front-foot ${FRONT_FOOT_LABELS[k as keyof typeof FRONT_FOOT_LABELS].toLowerCase()}`;
  if (g === 'bf') return `Back-foot ${BACK_FOOT_LABELS[k as keyof typeof BACK_FOOT_LABELS].toLowerCase()}`;
  if (g === 'bowl') return ATTR_NAMES[k as keyof TechnicalAttributes] ?? k;
  if (g === 'field') return FIELDING_LABELS[k as keyof typeof FIELDING_LABELS];
  if (g === 'mental') return MENTAL_LABELS[k as keyof typeof MENTAL_LABELS];
  return k === 'runningSpeed' ? 'Running speed' : k[0].toUpperCase() + k.slice(1);
}

/** What the coaches can tell you about a player's character (the numbers stay hidden). */
function coachNotes(p: Player): string[] {
  const pe = p.dev?.personality;
  if (!pe) return [];
  const n: string[] = [];
  if (pe.professionalism >= 15) n.push('Works hard: will get the most out of their talent.');
  else if (pe.professionalism <= 6) n.push('Coasts in training: may not reach their potential.');
  if (pe.pressure >= 15) n.push('Thrives under pressure.');
  else if (pe.pressure <= 6) n.push('Can freeze when the pressure is on.');
  if (pe.bigMoments >= 15) n.push('Rises to the big moments.');
  else if (pe.bigMoments <= 6) n.push('Tends to shrink in the big moments.');
  if (pe.consistency >= 15) n.push('Very consistent: rarely has a bad day.');
  else if (pe.consistency <= 6) n.push('Inconsistent: brilliant one day, poor the next.');
  if (pe.versatility >= 15) n.push('Picks up new skills quickly.');
  if (pe.injuryProneness >= 15) n.push('The physios worry about their body.');
  return n;
}

/** Fit or not, and the bowling in their legs. */
function fitnessLine(s: Season, p: Player): string {
  const hurt = injuryToday(s, p.id);
  if (hurt) return `<p class="small warnline">${icon('cross')}${esc(awayWhy(hurt))}</p>`;
  const team = s.squads.findIndex((q) => q.players.some((x) => x.id === p.id));
  const f = nextFor(s, team >= 0 ? team : s.managed);
  return f ? `<p class="small"><b>Fitness:</b> ${esc(riskTip(riskReport(s, f, p)))}</p>` : '';
}

/** Potential, training, traits and career record. */
function devPanel(s: Season, p: Player, editable: boolean, scouted = false, know = 1): string {
  const d = p.dev;
  if (!d) return '';
  const [lo, hi] = paRange(p);
  const team = scouted ? teamOf(s, p.id) : s.managed;
  const fuzzyNow = know < FULLY_KNOWN;
  const disc = d.training.discipline;
  const trained = Object.keys(disciplineAttrs(p, disc));
  const keys = allAttrKeys(p);
  const year = s.year ?? 1;
  const teachable = (Object.keys(TRAITS) as TraitId[]).filter((t) => !TRAITS[t].born && !d.traits.includes(t) && !clashes(p, t) && (TRAITS[t].kind !== 'bowl' || p.role.kind !== 'batter'));
  const canTeach = !d.learning && d.taughtSeason !== year;
  const ba = careerBatAvg(p);
  const bwa = careerBowlAvg(p);
  const c = d.career;
  const career = c.matches ? `<p><b>Career:</b> ${c.matches} match${c.matches === 1 ? '' : 'es'}${c.inns ? `, ${c.runs} runs at ${ba === null ? '-' : ba.toFixed(1)} (HS ${c.hs}${c.hsNotOut ? '*' : ''}, ${c.hundreds} hundred${c.hundreds === 1 ? '' : 's'}, ${c.fifties} fifties)` : ''}${c.wickets || c.bowlBalls ? `, ${c.wickets} wickets${bwa === null ? '' : ` at ${bwa.toFixed(1)}`} (best ${c.bestW}/${c.bestR})` : ''}.</p>
    <p class="muted small">Last 5 batting: ${esc(lastFiveBat(p))}${c.bowlBalls ? ` &middot; Last 5 bowling: ${esc(lastFiveBowl(p))}` : ''}</p>` : '<p class="muted small">No first-class matches yet.</p>';
  const notes = scouted ? [] : coachNotes(p);
  return `<div class="devpanel">
    <div class="devhead"><span><b>CA ${fuzzyNow ? caText(s, team, p) : p.ca}</b>${!fuzzyNow && p.ca !== d.caStart ? ` <span class="${p.ca > d.caStart ? 'up' : 'down'}">(${p.ca > d.caStart ? '+' : ''}${p.ca - d.caStart} this season)</span>` : ''}</span>
      <span><b>PA ${fuzzyNow ? paText(s, team, p) : lo === hi ? lo : `${lo}-${hi}`}</b> <span class="muted small">${scouted ? 'scouts\u2019 estimate' : d.seasons >= 3 ? 'well known to the coaches' : 'the range narrows the longer they\u2019re with you'}</span></span>
      <span>Age ${p.age}</span><span>Personality: <b>${know < 0.5 ? 'not known yet' : esc(personalityLabel(d.personality))}</b></span>
      <span>Form: <b class="${band(p.form)}">${p.form}</b>${p.role.kind !== 'batter' ? ` &middot; bowling form <b class="${band(d.bowlForm)}">${d.bowlForm}</b>` : ''}</span></div>
    ${nicknameOf(p) ? `<p class="small"><b>Nickname:</b> <span class="trait" title="${esc(NICKNAMES[d.nickname!].detail)}">${icon('star')}${esc(nicknameOf(p)!)}</span> <span class="muted">${esc(NICKNAMES[d.nickname!].detail)}</span></p>` : ''}
    ${positionsHtml(p)}
    ${career}
    ${fitnessLine(s, p)}
    ${notes.length ? `<ul class="plain small notes">${notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
    <p class="small"><b>Traits:</b> ${d.traits.length ? d.traits.map((t) => `<span class="trait" title="${esc(TRAITS[t].detail)}">${esc(TRAITS[t].label)}</span>`).join(' ') : '<span class="muted">none</span>'}${d.learning ? ` <span class="muted">(learning ${esc(TRAITS[d.learning.trait].label.toLowerCase())}: ${Math.round((100 * d.learning.blocks) / 4)}% through)</span>` : ''}${d.lastLesson ? ` <span class="muted">Last lesson: ${esc(TRAITS[d.lastLesson.trait].label.toLowerCase())}, ${d.lastLesson.learned ? 'learned' : 'didn\u2019t take'}.</span>` : ''}</p>
    ${editable ? `<div class="train">
      <label>Training <select data-train="${p.id}">${disciplinesFor(p).map((k) => `<option value="${k}" ${k === disc ? 'selected' : ''}>${esc(k === 'auto' ? `General (${DISCIPLINE_LABELS[autoDiscipline(p)].toLowerCase()})` : DISCIPLINE_LABELS[k])}</option>`).join('')}</select></label>
      <label>Individual focus <select data-focus="${p.id}"><option value="">None</option>${keys.map((k) => `<option value="${k}" ${k === d.training.focus ? 'selected' : ''}>${esc(attrLabel(p, k))} (${getAttrVal(p, k)})</option>`).join('')}</select></label>
      <label>Teach a trait <select data-trait="${p.id}" ${canTeach ? '' : 'disabled'}>${teachable.map((t) => `<option value="${t}">${esc(TRAITS[t].label)}</option>`).join('')}</select></label>
      <button data-teach="${p.id}" ${canTeach && teachable.length ? '' : 'disabled'}>Teach</button>
      ${coachingLine(s, p, trained)}<p class="muted small">Trains: ${trained.map((k) => esc(attrLabel(p, k))).join(', ') || 'a bit of everything'}. ${canTeach ? `One trait a season; it takes about ${modeOf(s) === 'full' ? 'eight rounds' : 'four rounds'} and may not take.` : d.learning ? 'Already learning a trait.' : 'Already taught a trait this season.'}</p>
    </div>` : ''}
  </div>`;
}
const getAttrVal = (p: Player, key: string) => getAttr(p, key);
// The coach's suggestions turn up on several screens, the player pop-up included.
document.addEventListener('click', (e) => {
  const b = (e.target as Element).closest?.<HTMLButtonElement>('[data-setfocus]');
  if (!b || !save) return;
  const [id, focus] = b.dataset.setfocus!.split('|');
  updateMine(id, (p) => ({ ...p, dev: { ...p.dev!, training: { ...p.dev!.training, focus } } }));
  const y = window.scrollY;
  if (screen === hub) { hub(); window.scrollTo(0, y); }
  // The pop-up isn't redrawn with the page.
  if (b.isConnected) { b.disabled = true; b.textContent = 'In training'; }
});
/** Change a player of the managed squad or its second XI. */
function updateMine(id: string, fn: (p: Player) => Player) {
  if (!save) return;
  const s = save.season;
  const change = <T extends { players: Player[] }>(xs: T[]): T[] => xs.map((sq, i) => (i === s.managed ? { ...sq, players: sq.players.map((p) => (p.id === id ? fn(p) : p)) } : sq));
  save = { ...save, season: { ...s, squads: change(s.squads), ...(s.second ? { second: { ...s.second, sides: change(s.second.sides) } } : {}) } };
  persist();
}
function wireDev(rerender: () => void) {
  root().querySelectorAll<HTMLSelectElement>('[data-train]').forEach((el) => el.addEventListener('change', () => {
    updateMine(el.dataset.train!, (p) => ({ ...p, dev: { ...p.dev!, training: { ...p.dev!.training, discipline: el.value as Discipline } } })); rerender();
  }));
  root().querySelectorAll<HTMLSelectElement>('[data-focus]').forEach((el) => el.addEventListener('change', () => {
    updateMine(el.dataset.focus!, (p) => ({ ...p, dev: { ...p.dev!, training: { ...p.dev!.training, focus: el.value || undefined } } })); rerender();
  }));
  root().querySelectorAll<HTMLButtonElement>('[data-teach]').forEach((b) => b.addEventListener('click', () => {
    const id = b.dataset.teach!;
    const sel = root().querySelector<HTMLSelectElement>(`[data-trait="${id}"]`);
    if (!sel?.value || !save) return;
    const year = save.season.year ?? 1;
    updateMine(id, (p) => teachTrait(p, sel.value as TraitId, year)); rerender();
  }));
}

/** What the first XI planner needs to know, read afresh after every change. */
function plannerContext() {
  const s = save!.season;
  const live = !!save!.live;
  // During a match the planning is for the one after.
  const f = (isAus(s) ? s.intl!.tests : s.fixtures).find((x) => !x.result && involves(x, s.managed) && x.id !== save!.live?.fixtureId);
  const opp = f && (f.home === s.managed ? f.away : f.home);
  return {
    squad: squadOf(s, s.managed), others: isAus(s) ? s.intl!.squads : s.squads.filter((_, i) => i !== s.managed), league: isAus(s) ? 'nations' : 'states', lineups: s.lineups, last: lastSide(s), live,
    spinners: f ? spinnersFor(setupFor(s, f).pitch) : undefined, unavailable: f ? unavailableFor(s, f) : [],
    fitness: Object.fromEntries(f ? squadOf(s, s.managed).players.map((p) => { const a = absenceFor(s, f, p.id), r = riskReport(s, f, p); return [p.id, { out: a && awayWhy(a), injured: a?.reason === 'injury', risk: r.level, tip: riskTip(r) }]; }) : []),
    next: f ? `${f.test ? `the ${stageOf(f)}` : f.final ? 'the final' : `round ${f.round}`} against ${nameOf(opp!)}` : undefined,
    save: (lineups: NonNullable<Season['lineups']>) => {
      save = { ...save!, season: { ...save!.season, lineups: lineups.list.length ? lineups : undefined } };
      // Match day picks the change up.
      selection = null;
      persist();
    },
    openPlayer: (id: string) => openSeasonPlayer(save!.season, s.managed, id),
    attrLabel, band,
  };
}

/** Send a player down to the second XI, or bring them back. */
function sendHtml(s: Season, p: Player): string {
  if (sentDown(s, s.managed).some((x) => x.id === p.id)) return `<div class="bar small"><button data-back="${p.id}" ${save?.live ? 'disabled title="Finish the match first"' : ''}>${icon('up')}Bring back from the second XI</button></div>`;
  const why = save?.live ? 'Finish the match first.' : sendBlock(s, s.managed, p.id);
  return `<div class="bar small"><button data-down1="${p.id}" ${why ? `disabled title="${esc(why)}"` : ''}>${icon('down')}Send to the second XI</button>${why ? `<span class="muted small">${esc(why)}</span>` : ''}</div>`;
}

function squadHtml(s: Season): string {
  const sq = squadOf(s, s.managed);
  const order = { batter: 0, allRounder: 1, bowler: 2 } as const;
  const players = [...sq.players].sort((a, b) => order[a.role.kind] - order[b.role.kind] || b.ca - a.ca);
  const counts = { batter: 0, allRounder: 0, bowler: 0 };
  sq.players.forEach((p) => counts[p.role.kind]++);
  const ages = sq.players.map((p) => p.age).sort((a, b) => a - b);
  const nextUp = nextFor(s, s.managed);
  return `<div class="card"><h2>${esc(sq.name)} squad</h2>
    <p class="muted">${counts.batter} batters, ${counts.allRounder} all-rounders, ${counts.bowler} bowlers. Median age ${ages[ages.length >> 1] ?? '-'}. Tap a player for their attributes.${isAus(s) ? ' Their states look after training.' : ''}</p>
    <div class="bar small">Sort by ${[['Role', ''], ['Position', 'Position'], ['CA', 'Current ability'], ['Age', 'Age'], ['Name', 'Player']].map(([label, col]) => `<button data-sortset="squad:${col}">${label}</button>`).join('')}</div>
    <div class="scroll"><table class="sheet squad" data-sorts="squad"><thead><tr><th>Player</th>${POS_TH}<th>Type</th><th>Bats / bowls</th><th class="r" data-dir="asc">Age</th><th class="r">Bat</th><th class="r">Bowl</th><th class="r" data-name="Current ability">CA</th><th class="r" title="Potential ability: the coaches' estimate, narrowing the longer the player is with you">PA</th><th class="r">Form</th><th data-dir="desc" title="What they make of what you say, in the press and at stumps. It carries into their form on match day">Morale</th><th data-dir="desc" title="Injuries, and the risk of one in the next match from recent bowling, age and stamina">Fitness</th><th>Training</th></tr></thead><tbody>
    ${players.map((p) => {
      const d = p.dev;
      const delta = d ? p.ca - d.caStart : 0;
      const [lo, hi] = paRange(p);
      const train = d ? (d.training.discipline === 'auto' ? `General (${DISCIPLINE_LABELS[autoDiscipline(p)].toLowerCase()})` : DISCIPLINE_LABELS[d.training.discipline]) : '';
      return `<tr><td><button class="pl" data-pl="${p.id}" aria-expanded="${openPlayer === p.id}">${esc(displayName(p))}</button>${p.id === sq.captainId ? ` <span class="capt" title="Captain">${icon('captain', 'Captain').replace('class="ic"', 'class="ic solo"')}</span>` : ''}<span class="role">${esc(p.role.label)}</span><span class="role">In the field: ${esc(p.role.fielding.toLowerCase())}</span>${d?.traits.length ? `<span class="role traits">${d.traits.map((t) => esc(TRAITS[t].label)).join(' &middot; ')}</span>` : ''}</td>
      ${posTd(p)}<td>${kindLabel[p.role.kind]}</td><td>${esc(handLabel(p))}</td><td class="r">${p.age}</td><td class="r">${battingRating(p).toFixed(1)}</td><td class="r">${bowlingRating(p).toFixed(1)}</td><td class="r"><b>${p.ca}</b>${delta ? `<span class="${delta > 0 ? 'up' : 'down'}">${delta > 0 ? '\u25B2' : '\u25BC'}${Math.abs(delta)}</span>` : ''}</td>
      <td class="r">${lo === hi ? lo : `${lo}-${hi}`}</td><td class="r"><span class="${band(p.form)}">${p.form}</span></td><td data-v="${moraleOf(s, p.id)}">${moraleTag(s, p)}</td><td class="small" data-v="${injuryToday(s, p.id) ? 100 : nextUp ? riskReport(s, nextUp, p).chance : 0}">${fitnessTag(s, nextUp, p)}</td><td class="small">${esc(train)}${d?.training.focus ? `<br><span class="muted">Focus: ${esc(attrLabel(p, d.training.focus))}</span>` : ''}${d?.learning ? `<br><span class="muted">Learning: ${esc(TRAITS[d.learning.trait].label.toLowerCase())}</span>` : ''}</td></tr>
      ${openPlayer === p.id ? `<tr><td colspan="13">${isAus(s) ? '' : sendHtml(s, p)}${devPanel(s, p, !isAus(s))}${p.role.kind !== 'bowler' ? staffHtml(s, s.managed, p) : ''}${batFileHtml(s, p)}${playerDetail(p)}</td></tr>` : ''}`;
    }).join('')}
    </tbody></table></div></div>`;
}

/** A player's season profile, scouting report and attributes, for the pop-up. */
function seasonPlayerHtml(s: Season, squad: number, name: string): string | null {
  // -1: a free agent.
  const p = squad < 0 ? s.market?.freeAgents.find((x) => x.player.name === name)?.player : squadOf(s, squad)?.players.find((q) => q.name === name) ?? s.second?.sides[squad]?.players.find((q) => q.name === name);
  if (!p) return null;
  if (squad < 0) { const know = knowOf(s, -1, p); return `${contractLine(s, -1, p)}${devPanel(s, p, false, true, know)}${batFileHtml(s, p)}<details class="allattrs" open><summary>All attributes</summary>${playerDetail(p, know)}</details>`; }
  const view = isNation(squad) ? testView(s) : s;
  const st = seasonStats(view).get(statKey(squad, name));
  const scout = p.role.kind !== 'bowler' || (st?.bat.inns ?? 0) > 0;
  const prof = st ? playerProfileHtml(view, st, true) : '';
  // The profile carries the dismissals and the staff's view when there are stats; otherwise show them on their own.
  const extra = !st && scout ? staffHtml(view, squad, p) + batFileHtml(view, p) : '';
  const know = knowOf(s, squad, p);
  return `${contractLine(s, squad, p)}${devPanel(s, p, false, squad !== s.managed, know)}${prof}${extra}<details class="allattrs"><summary>All attributes</summary>${playerDetail(p, know)}</details>`;
}
function openSeasonPlayer(s: Season, squad: number, id: string) {
  const p = squad < 0 ? s.market?.freeAgents.find((x) => x.player.id === id)?.player : squadOf(s, squad).players.find((q) => q.id === id) ?? youthOf(s, id)?.player;
  const html = p && seasonPlayerHtml(s, squad, p.name);
  if (p && html) openPlayerDialog(`${displayName(p)} (${squad < 0 ? 'free agent' : `${squadOf(s, squad).name}${youthOf(s, id) ? ' second XI' : ''}`})`, html);
}

// ---------------------------------------------------------------- match day
interface Selection { ids: string[]; order: string[]; captainId?: string; keeperId?: string; batRoles?: Lineup['batRoles']; bowlRoles?: Lineup['bowlRoles']; reserves?: Lineup['reserves']; from?: string; /** Built from a cleared side, not a line-up. */ own?: boolean; changes?: LineupChange[] }
/** A side for match day from a planned line-up, with anyone missing replaced. */
function selectionFrom(l: Lineup, sq: Season['squads'][number], opts: { spinners?: number; unavailable?: string[] }): Selection {
  const { lineup, changes } = fillLineup(l, sq, opts);
  const ids = lineupIds(lineup);
  return { ids, order: [...ids], captainId: lineupCaptain(lineup, sq)?.id, keeperId: lineupKeeper(lineup, sq)?.id, batRoles: l.batRoles, bowlRoles: l.bowlRoles, reserves: l.reserves, from: l.id, changes };
}
let selection: Selection | null = null;
let selFixture = '';
/** Match day: picking the side, or the plans for the opposition batters. */
let mdTab: 'selection' | 'plans' = 'selection';

/** The manager's pre-match plans for this fixture (kept in the save until the match starts). */
function plansFor(f: Fixture): PreMatchPlans {
  if (save!.plans?.fixtureId !== f.id) save!.plans = { fixtureId: f.id, plans: { batters: {} } };
  return save!.plans.plans;
}
const TAIL = '__tail';

/** The three plan controls for one batter (or the tail): type of bowling, bowling plan, field. */
function planEditor(key: string, label: string, plan: BatterPlan, xi: Player[]): string {
  const k = esc(key);
  const id = key.replace(/\W/g, '_');
  const count = (a: AttackType) => xi.filter((p) => fitsAttack(p, a)).length;
  const attackOpts: [string, string][] = [['', 'Captain decides'], ...(Object.keys(ATTACK_LABELS) as AttackType[]).map((a) => {
    const n = count(a);
    return [a, `${ATTACK_LABELS[a]} (${n ? `${n} in your XI` : 'none in your XI'})`] as [string, string];
  })];
  const a = plan.attack;
  const strat = plan.strategy ? BOWLING_STRATEGIES[plan.strategy] : undefined;
  const o = (list: [string, string][], v?: string) => list.map(([val, l]) => `<option value="${esc(val)}"${val === (v ?? '') ? ' selected' : ''}>${esc(l)}</option>`).join('');
  const none = a && !count(a);
  return `<div class="planbox"><p class="cap">${esc(label)}</p>
    <div class="sel"><label for="pa-${id}">Target with</label><select id="pa-${id}" data-pa="${k}">${o(attackOpts, a)}</select></div>
    ${a ? `<div class="sel"><label for="ps-${id}">${esc(ATTACK_LABELS[a])} plan</label><select id="ps-${id}" data-ps="${k}">${o([['', 'The bowler\u2019s usual plan'], ...strategiesForAttack(a).map((n) => [n, n] as [string, string])], plan.strategy)}</select></div>` : ''}
    ${strat ? `<p class="note">${esc(strat.summary)}</p>` : ''}
    <div class="sel"><label for="pf-${id}">Field when they come in</label><select id="pf-${id}" data-pf="${k}">${o([['', 'Captain\u2019s field'], ...fieldsForAttack(a).map((n) => [n, n] as [string, string])], plan.field)}</select></div>
    ${none ? `<p class="warnline">No ${esc(ATTACK_LABELS[a!].toLowerCase())} bowler in your XI: the captain will choose.</p>` : ''}</div>`;
}

function matchDay() {
  if (!save) return go(home);
  const s = save.season;
  teamTheme(sideOf(s.managed).colour);
  const f = myNext(s);
  if (!f) return go(hub);
  const sq = squadOf(s, s.managed);
  const setup = setupFor(s, f);
  const isHome = f.home === s.managed;
  const oppIdx = isHome ? f.away : f.home;
  const oppXI = aiXI(s, f, oppIdx);
  const view = f.test ? testView(s) : s;
  const oppStats = seasonStats(view);
  const pickOpts = { spinners: spinnersFor(setup.pitch), unavailable: unavailableFor(s, f) };
  if (!selection || selFixture !== f.id) {
    // Last match's side, unless the manager has changed the planner since; the selectors only pick the first one.
    const planned = matchDayLineup(s);
    if (planned) selection = selectionFrom(planned, sq, pickOpts);
    else {
      const t = pickXI(sq, pickOpts);
      selection = { ids: t.players.map((p) => p.id), order: t.order ?? defaultOrder(t.players) };
    }
    if (selFixture !== f.id) mdTab = 'selection';
    selFixture = f.id;
  }
  const sel = selection;
  const last = lastSide(s);
  // Anyone called away since the XI was picked drops out.
  const away = new Set(unavailableFor(s, f));
  if (sel.ids.some((id) => away.has(id))) { sel.ids = sel.ids.filter((id) => !away.has(id)); sel.order = sel.order.filter((id) => !away.has(id)); }
  // Captain and keeper: as last match if they're in the XI, otherwise the squad captain and best gloveman.
  const inXI = (id?: string) => !!id && sel.ids.includes(id);
  const xiPlayers = sel.ids.map((id) => sq.players.find((p) => p.id === id)!).filter(Boolean);
  const capId = inXI(sel.captainId) ? sel.captainId! : inXI(s.roles?.captainId) ? s.roles!.captainId! : inXI(sq.captainId) ? sq.captainId : [...xiPlayers].sort((a, b) => b.mental.leadership - a.mental.leadership)[0]?.id;
  const keepId = inXI(sel.keeperId) ? sel.keeperId! : inXI(s.roles?.keeperId) ? s.roles!.keeperId! : [...xiPlayers].sort((a, b) => b.fielding.keeping - a.fielding.keeping)[0]?.id;
  sel.captainId = capId; sel.keeperId = keepId;
  // The 12th man and a second reserve: the manager's, or the selectors' choice.
  const reserves = pickReserves(sq, sel.ids, [...away], sel.reserves);
  sel.reserves = reserves.map((p) => p.id);
  const tossDone = save.toss?.fixtureId === f.id ? save.toss : null;
  const chosen = sel.order.map((id) => sq.players.find((p) => p.id === id)!).filter(Boolean);
  const keepers = chosen.filter((p) => p.fielding.keeping >= 13).length;
  const bowlers = chosen.filter((p) => p.role.kind !== 'batter').length;
  const spinners = chosen.filter((p) => isSpin(p.bowlStyle) && p.role.kind !== 'batter').length;
  const warn: string[] = [];
  if (!sel.ids.length) warn.push('Nobody picked yet. Choose eleven from the squad list.');
  else if (sel.ids.length !== 11) warn.push(`Pick exactly 11 (you have ${sel.ids.length}).`);
  if (sel.ids.length && !keepers) warn.push('No specialist wicket-keeper: your best gloveman will keep.');
  const tiring = chosen.filter((p) => ['high', 'veryHigh'].includes(riskReport(s, f, p).level));
  if (tiring.length) warn.push(`High injury risk: ${tiring.map((p) => p.name).join(', ')}. Consider a rest.`);
  if (sel.ids.length && bowlers < 4) warn.push(`Only ${bowlers} bowler${bowlers === 1 ? '' : 's'} or all-rounder${bowlers === 1 ? '' : 's'}.`);
  // Their best bowlers this season (or on paper): one or two for the match-ups.
  const keeperOpp = keeperOf(oppXI)?.id;
  const keyBowlers = oppXI.players.filter((p) => p.role.bowling && p.id !== keeperOpp)
    .map((p) => ({ p, st: oppStats.get(statKey(oppIdx, p.name)) }))
    .sort((a, b) => (b.st?.bowl.wickets ?? 0) - (a.st?.bowl.wickets ?? 0) || bowlingRating(b.p) - bowlingRating(a.p))
    .slice(0, 2);
  const bowlersHtml = `<div class="wrap"><div class="card"><h2>${icon('ball')}Their key bowlers</h2>
    <p class="muted">The two to plan your batting around, from this season's record and our scouts. Season stats: wickets, average, economy.</p>
    <div class="scoutgrid">${keyBowlers.map(({ p, st }) => {
      const w = st?.bowl;
      const line = w && w.balls ? `${w.wickets} wkts, avg ${w.average === null ? '-' : w.average.toFixed(1)}, econ ${w.economy === null ? '-' : w.economy.toFixed(2)}` : 'Yet to bowl this season';
      return `<div class="scoutcard"><h3><button class="pl pi" data-pi="${oppIdx}|${p.id}">${esc(displayName(p))}</button> <span class="muted">${esc(handLabel(p))}</span></h3><p class="muted small">${esc(p.role.label)}, CA ${caText(s, oppIdx, p)} &middot; ${line}</p>${scoutNotesHtml(scoutBowler(p, st))}</div>`;
    }).join('')}</div></div></div>`;
  // Form guide: their recent results and leading players this season.
  const played = s.fixtures.filter((x) => x.result && involves(x, oppIdx));
  const recent = f.test ? s.intl!.results.filter((x) => x.home === oppIdx || x.away === oppIdx).slice(-5).reverse().map((x) => {
    const side = x.home === oppIdx ? 0 : 1;
    const tag = x.winner === -1 ? 'D' : x.winner === side ? 'W' : 'L';
    return `<li><span class="form ${tag.toLowerCase()}">${tag}</span> ${side ? 'at' : 'v'} ${esc(nameOf(side ? x.home : x.away))} <span class="muted small">${formatDate(x.end)}</span></li>`;
  }).join('') : played.slice(-5).reverse().map((x) => {
    const r = x.result!;
    const side = x.home === oppIdx ? 0 : 1;
    const other = side === 0 ? x.away : x.home;
    const tag = r.winner === -1 ? (r.tie ? 'T' : 'D') : r.winner === side ? 'W' : 'L';
    const score = (i: number) => r.innings.filter((n) => n.battingTeam === i).map((n) => `${n.runs}${n.wickets < 10 ? `/${n.wickets}` : ''}`).join(' & ');
    return `<li><span class="form ${tag.toLowerCase()}">${tag}</span> ${x.final ? 'Final' : `R${x.round}`} v ${esc(nameOf(other))} <span class="muted small">${esc(score(side))} v ${esc(score(1 - side))}</span></li>`;
  }).join('');
  const theirs = [...oppStats.values()].filter((x) => x.team === oppIdx);
  const topBat = [...theirs].filter((x) => x.bat.runs > 0).sort((a, b) => b.bat.runs - a.bat.runs).slice(0, 3);
  const topBowl = [...theirs].filter((x) => x.bowl.wickets > 0).sort((a, b) => b.bowl.wickets - a.bowl.wickets || (a.bowl.average ?? 99) - (b.bowl.average ?? 99)).slice(0, 3);
  const formGuide = `<div class="wrap"><div class="card"><h2>${icon('chart')}Form guide: ${esc(nameOf(oppIdx))}</h2>
    <div class="formgrid">
      <div><p class="cap">Recent results</p>${recent ? `<ul class="plain">${recent}</ul>` : '<p class="muted">No matches yet this season.</p>'}</div>
      <div><p class="cap">Top run scorers</p>${topBat.length ? `<ol class="plain">${topBat.map((x) => `<li><b>${esc(x.name)}</b> ${x.bat.runs} runs <span class="muted small">avg ${x.bat.average === null ? '-' : x.bat.average.toFixed(1)}, ${x.bat.inns} inns</span></li>`).join('')}</ol>` : '<p class="muted">No runs yet.</p>'}</div>
      <div><p class="cap">Top wicket takers</p>${topBowl.length ? `<ol class="plain">${topBowl.map((x) => `<li><b>${esc(x.name)}</b> ${x.bowl.wickets} wkts <span class="muted small">avg ${x.bowl.average === null ? '-' : x.bowl.average.toFixed(1)}</span></li>`).join('')}</ol>` : '<p class="muted">No wickets yet.</p>'}</div>
    </div></div></div>`;
  const oppOut = squadOf(s, oppIdx).players.map((p) => ({ p, a: absenceFor(s, f, p.id)! })).filter((x) => x.a);
  const plans = plansFor(f);
  const oppOrder = (oppXI.order ?? []).map((id) => oppXI.players.find((p) => p.id === id)!).filter(Boolean);
  const oppBatters = oppOrder.filter((p) => !isTailEnder(p, oppXI));
  const oppTail = oppOrder.filter((p) => isTailEnder(p, oppXI));
  const planned = [...oppBatters.filter((p) => describeBatterPlan(plans.batters[p.name])), ...(describeBatterPlan(plans.tail) ? [null] : [])].length;
  const teamPlan = mdTab === 'plans' ? scoutingPlan(s, oppIdx, oppBatters, xiPlayers, setup.pitch) : undefined;
  const samePlan = (a: BatterPlan | undefined, b: BatterPlan) => !!a && a.attack === b.attack && a.strategy === b.strategy && a.field === b.field;
  const plansTab = `
  <div class="wrap"><div class="card"><h2>${icon('eye')}Plans for the ${esc(nameOf(oppIdx))} batters</h2>
    <p class="muted">Their batters in order (season stats: innings, runs, average). Tap a name to see how they\u2019ve been getting out. Under each, you can set how to go after them when you bowl: the type of bowling to bring on when they're on strike, the plan for those bowlers, and the field. All of it is optional. Anything you order during the match overrides these, and you can switch them off in the match centre.</p>
    ${planCardHtml(s, teamPlan, (n) => samePlan(plans.batters[n], teamPlan![n].plan))}
    <div class="bar"><button id="clearPlans" ${planned ? '' : 'disabled'}>Clear all plans</button></div>
    <div class="scoutgrid">${oppBatters.map((p) => {
      const st = oppStats.get(statKey(oppIdx, p.name));
      const line = st && st.bat.inns ? `${st.bat.inns} inns, ${st.bat.runs} runs, avg ${st.bat.average === null ? '-' : st.bat.average.toFixed(1)}` : 'No innings yet';
      return `<div class="scoutcard"><h3><button class="pl pi" data-pi="${oppIdx}|${p.id}">${esc(displayName(p))}</button> <span class="muted">${esc(handLabel(p))}</span></h3><p class="muted small">${esc(p.role.label)} &middot; ${line}</p>${viewsHtml(s, oppIdx, p)}
        ${planEditor(p.name, `Your plan for ${p.name}`, plans.batters[p.name] ?? {}, xiPlayers)}</div>`;
    }).join('')}
      <div class="scoutcard"><h3>The tail</h3><p class="muted small">${oppTail.length ? oppTail.map((p) => `<button class="pl pi" data-pi="${oppIdx}|${p.id}">${esc(displayName(p))}</button>`).join(', ') : 'No specialist bowlers in their XI'}</p>
        <p class="muted small">One plan for everyone in their side who is mainly a bowler. Leave it and the captain decides.</p>
        ${planEditor(TAIL, 'Your plan for the tail', plans.tail ?? {}, xiPlayers)}</div>
    </div>
  </div></div>${bowlersHtml}`;
  const forecast = Array.from({ length: setup.format.days ?? 4 }, (_, d) => `<li><b>Day ${d + 1}</b> ${esc(describeWeather(setup.weather[d * 3 + 1]))}${setup.dayNight ? `. <span class="muted">Under lights: ${esc(describeWeather({ ...setup.weather[d * 3 + 2], light: 'night' }))}</span>` : ''}</li>`).join('');
  root().innerHTML = `
  <header class="top" style="--team:${sideOf(s.managed).colour}"><div><p class="kicker">${stageOf(f)}${f.test ? `, ${esc(f.test.series)}` : ''} &middot; ${esc(GROUNDS[f.ground].name)}, ${esc(GROUNDS[f.ground].city)} &middot; ${whenOf(f)}</p><h1>${esc(nameOf(f.home))} v ${esc(nameOf(f.away))}</h1></div><button id="back">${icon('back')}Back</button></header>
  <nav class="tabs wrap" aria-label="Match day"><button data-mdtab="selection" aria-pressed="${mdTab === 'selection'}">${icon('users')}Selection</button><button data-mdtab="plans" aria-pressed="${mdTab === 'plans'}">${icon('eye')}Opposition and plans${planned ? ` (${planned})` : ''}</button></nav>
  ${mdTab === 'plans' ? plansTab : `${tossDone ? '' : `<div class="wrap">${pressCard(s, { only: 'pre' })}</div>`}<div class="wrap grid2">
    <div class="card"><h2>${icon('sun')}Conditions</h2>
      <p><b>Pitch report.</b> ${esc(describePitch(setup.pitch))}. <span class="muted">${esc(ownPitch(s, f) || GROUNDS[f.ground].character)} ${esc(ropeLine(GROUNDS[f.ground]))}</span></p>
      ${crowdLine(s, f) ? `<p><b>Crowd.</b> ${crowdLine(s, f)}</p>` : ''}
      <p><b>Forecast (afternoons)</b></p><ul class="plain">${forecast}</ul>
      <p class="muted">Suggested spinners for this pitch: ${spinnersFor(setup.pitch)}. Ball: ${setup.dayNight ? 'pink ' : ''}${f.test ? nationOf(f.home).ball : 'Kookaburra'}.</p>
      ${setup.dayNight ? `<p><b>Day-night ${f.test ? 'Test' : 'match'}.</b> ${nightNote(setup.dayNight)}</p>` : ''}
    </div>
    <div class="card"><h2>${icon('swap')}The toss</h2>
      ${tossDone ? `<p>${esc(tossLine(tossDone, f, s.managed))}</p>`
        : `<p>The captains toss once you've named your XI. ${isHome ? `You're the home side, so you toss and ${esc(nameOf(oppIdx))} call.` : `You're the away side, so you call heads or tails.`}</p>`}
      <h2 style="margin-top:14px">${esc(nameOf(oppIdx))} XI</h2>
      <ol class="xi">${(oppXI.order ?? []).map((id) => oppXI.players.find((p) => p.id === id)!).map((p) => `<li><button class="pl pi" data-pi="${oppIdx}|${p.id}">${esc(displayName(p))}</button> <span class="muted">${esc(handLabel(p))} &middot; ${esc(p.role.label)}, age ${p.age}, CA ${caText(s, oppIdx, p)}</span></li>`).join('')}</ol>
      ${oppOut.length ? `<p class="muted small">Missing: ${oppOut.map((x) => `${esc(x.p.name)} (${esc(x.a.reason === 'injury' ? x.a.note ?? 'injured' : 'with Australia')})`).join(', ')}.</p>` : ''}
    </div>
  </div>
  ${formGuide}
  <div class="wrap grid2">
    <div class="card"><h2>${icon('users')}Your XI and batting order</h2>
      <p class="muted">${sel.ids.length} picked &middot; ${keepers} keeper${keepers === 1 ? '' : 's'} &middot; ${bowlers} who bowl (${spinners} spin)</p>
      <div class="bar small" style="margin-bottom:10px"><button id="clearXI" ${sel.ids.length ? '' : 'disabled'}>${icon('close')}Clear XI</button></div>
      ${s.lineups?.list.length || last ? `<div class="sel"><label for="selLine">Line-up</label><select id="selLine">${sel.own ? '<option value="own" selected disabled>Your own pick</option>' : ''}${last ? `<option value="last" ${sel.from === 'last' ? 'selected' : ''}>Last match\u2019s side</option>` : ''}<option value="" ${sel.from || sel.own ? '' : 'selected'}>Selectors\u2019 pick</option>${(s.lineups?.list ?? []).map((l) => `<option value="${esc(l.id)}" ${l.id === sel.from ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select></div>` : '<p class="muted small">Plan line-ups and give out roles in the first XI planner, on the Squad page.</p>'}
      ${sel.changes?.length ? `<p class="note">${sel.changes.map((c) => (c.out ? `${esc(c.out.name)} is ${absenceFor(s, f, c.out.id)?.reason === 'injury' ? 'injured' : 'away'}, so ${esc(c.in.name)} comes in.` : `${esc(c.in.name)} fills an open place.`)).join(' ')}</p>` : ''}
      ${warn.length ? `<p class="warnline">${warn.map(esc).join(' ')}</p>` : ''}
      <ol class="xi order" role="list">${chosen.map((p, i) => `<li><span class="no">${i + 1}</span><span><button class="pl pi" data-pi="${s.managed}|${p.id}"><b>${esc(displayName(p))}</b></button> <span class="muted">${esc(handLabel(p))} &middot; ${esc(p.role.label)}, age ${p.age}, batting ${battingRating(p).toFixed(1)}/20</span>${rolesLine(sel, p, keepId)}${prefersLine(p, i + 1)}${formLine(p)}</span>
        <span class="mv"><button data-up="${i}" aria-label="Move ${esc(p.name)} up" ${i === 0 ? 'disabled' : ''}>\u2191</button><button data-down="${i}" aria-label="Move ${esc(p.name)} down" ${i === chosen.length - 1 ? 'disabled' : ''}>\u2193</button><button data-drop="${p.id}" aria-label="Leave out ${esc(p.name)}">Leave out</button></span></li>`).join('')}</ol>
      ${sel.ids.length ? `<div class="grid2" style="gap:10px;margin-top:10px">
        <div class="sel"><label for="selCap">Captain</label><select id="selCap">${xiPlayers.map((p) => `<option value="${p.id}" ${p.id === capId ? 'selected' : ''}>${esc(p.name)} (Leadership ${p.mental.leadership}, Tactical awareness ${p.mental.tactical ?? 10}${p.dev?.traits.includes('tactician') ? ', Tactician' : ''})</option>`).join('')}</select></div>
        <div class="sel"><label for="selKeep">Wicket-keeper</label><select id="selKeep">${[...xiPlayers].sort((a, b) => b.fielding.keeping - a.fielding.keeping).map((p) => `<option value="${p.id}" ${p.id === keepId ? 'selected' : ''}>${esc(p.name)} (Keeping ${p.fielding.keeping})</option>`).join('')}</select></div>
      </div>` : ''}
      ${sel.ids.length === 11 ? `<div class="grid2" style="gap:10px;margin-top:10px">${reserves.map((r, i) => `<div class="sel"><label for="selRes${i}">${i ? 'Second reserve' : '12th man'}</label><select id="selRes${i}" data-reserve="${i}">${sq.players.filter((p) => !sel.ids.includes(p.id) && !away.has(p.id)).sort((a, b) => b.ca - a.ca).map((p) => `<option value="${p.id}" ${p === r ? 'selected' : ''}>${esc(p.name)} (${esc(p.role.label)})</option>`).join('')}</select></div>`).join('')}</div>
      <p class="muted small">${f.test ? 'In a Test a reserve can only field for an injured player, unless it\u2019s concussion.' : `If someone is injured by stumps on day ${f.final ? 'three' : 'two'}, a reserve of the same kind takes over from him completely (one a match). After that a reserve can only field, and you\u2019re a bowler or a batter short.`}</p>` : ''}
      ${sel.ids.length ? `<p class="muted small">The keeper won't bowl. This side, its order, captain and keeper stay the same next match unless you change them.</p>` : ''}
      <div class="bar"><button id="auto">${icon('star')}Pick for me</button><button class="go" id="start" ${sel.ids.length === 11 ? '' : 'disabled'}>${icon('swap')}${tossDone ? 'Back to the toss' : 'Go out for the toss'}</button></div>
    </div>
    <div class="card"><h2>Squad</h2>
      <table class="sheet" data-sorts="matchday" data-sort0="Current ability"><thead><tr><th>Player</th>${POS_TH}<th class="r">Bat</th><th class="r">Bowl</th><th class="r" data-name="Current ability">CA</th><th class="r">Form</th><th></th></tr></thead><tbody>
      ${[...sq.players].sort((a, b) => b.ca - a.ca).map((p) => {
        const inXI = sel.ids.includes(p.id);
        const absent = absenceFor(s, f, p.id);
        return `<tr class="${inXI ? 'me' : ''}"><td><button class="pl" data-pl2="${p.id}" aria-expanded="${openPlayer === p.id}">${esc(displayName(p))}</button><span class="role">${esc(p.role.label)}, age ${p.age}</span><span class="role">${esc(handLabel(p))}</span>${absent ? `<span class="role warnline">${esc(awayWhy(absent))}</span>` : `<span class="role">${fitnessTag(s, f, p)}</span>`}${absent ? '' : `<span class="role">Morale: ${moraleTag(s, p)}</span>`}${formLine(p)}</td>${posTd(p)}<td class="r">${battingRating(p).toFixed(1)}</td><td class="r">${bowlingRating(p).toFixed(1)}</td><td class="r">${p.ca}</td><td class="r"><span class="${band(p.form)}">${p.form}</span></td>
          <td class="r"><button data-${inXI ? 'drop' : 'add'}="${p.id}" ${absent || (!inXI && sel.ids.length >= 11) ? 'disabled' : ''}>${absent ? (absent.reason === 'injury' ? 'Injured' : absent.reason === 'second' ? 'Second XI' : 'Away') : inXI ? 'Leave out' : 'Pick'}</button></td></tr>${openPlayer === p.id ? `<tr><td colspan="7">${playerDetail(p)}</td></tr>` : ''}`;
      }).join('')}</tbody></table>
    </div>
  </div>`}`;
  $('back').addEventListener('click', () => go(hub));
  wirePress(matchDay);
  root().querySelectorAll('[data-mdtab]').forEach((b) => b.addEventListener('click', () => { mdTab = b.getAttribute('data-mdtab') as typeof mdTab; matchDay(); }));
  $('clearPlans')?.addEventListener('click', () => { save!.plans = { fixtureId: f.id, plans: { batters: {} } }; persist(); matchDay(); });
  const useSuggested = (names?: string[]) => {
    save!.plans = { fixtureId: f.id, plans: withSuggestions(plans, teamPlan!, names) };
    persist();
    const y = window.scrollY;
    matchDay();
    window.scrollTo(0, y);
  };
  $('usePlan')?.addEventListener('click', () => useSuggested());
  root().querySelectorAll<HTMLElement>('[data-useplan]').forEach((b) => b.addEventListener('click', () => useSuggested([b.dataset.useplan!])));
  root().querySelectorAll('[data-pa],[data-ps],[data-pf]').forEach((el) => el.addEventListener('change', () => {
    const sel = el as HTMLSelectElement;
    const key = sel.dataset.pa ?? sel.dataset.ps ?? sel.dataset.pf!;
    const cur: BatterPlan = { ...(key === TAIL ? plans.tail : plans.batters[key]) };
    if (sel.dataset.pa !== undefined) {
      cur.attack = (sel.value || undefined) as AttackType | undefined;
      // Keep the plan and field only if they suit the new type of bowling.
      if (cur.strategy && !(cur.attack && strategiesForAttack(cur.attack).includes(cur.strategy))) cur.strategy = undefined;
      if (cur.field && !fieldsForAttack(cur.attack).includes(cur.field)) cur.field = undefined;
    } else if (sel.dataset.ps !== undefined) cur.strategy = sel.value || undefined;
    else cur.field = (sel.value || undefined) as FieldName | undefined;
    if (key === TAIL) plans.tail = cur; else plans.batters[key] = cur;
    persist();
    const y = window.scrollY;
    matchDay();
    window.scrollTo(0, y);
    (document.getElementById(sel.id) as HTMLElement | null)?.focus();
  }));
  root().querySelectorAll('[data-up],[data-down]').forEach((b) => b.addEventListener('click', () => {
    const up = b.hasAttribute('data-up');
    const i = Number(b.getAttribute(up ? 'data-up' : 'data-down'));
    const j = up ? i - 1 : i + 1;
    [sel.order[i], sel.order[j]] = [sel.order[j], sel.order[i]];
    matchDay();
  }));
  root().querySelectorAll('[data-drop]').forEach((b) => b.addEventListener('click', () => { const id = b.getAttribute('data-drop')!; sel.ids = sel.ids.filter((x) => x !== id); sel.order = sel.order.filter((x) => x !== id); matchDay(); }));
  root().querySelectorAll('[data-add]').forEach((b) => b.addEventListener('click', () => { const id = b.getAttribute('data-add')!; if (sel.ids.length < 11) { sel.ids.push(id); sel.order.push(id); } matchDay(); }));
  root().querySelectorAll('[data-pi]').forEach((b) => b.addEventListener('click', () => { const [t, id] = b.getAttribute('data-pi')!.split('|'); openSeasonPlayer(s, Number(t), id); }));
  root().querySelectorAll('[data-pl2]').forEach((b) => b.addEventListener('click', () => { const id = b.getAttribute('data-pl2')!; openPlayer = openPlayer === id ? null : id; matchDay(); }));
  root().querySelectorAll<HTMLSelectElement>('[data-reserve]').forEach((el) => el.addEventListener('change', () => {
    const i = Number(el.dataset.reserve), now = sel.reserves ?? [];
    // Picking the other reserve swaps the two.
    sel.reserves = now.map((id, k) => (k === i ? el.value : id === el.value ? now[i] : id));
    matchDay(); $(el.id)?.focus();
  }));
  $('selCap')?.addEventListener('change', (e) => { sel.captainId = (e.target as HTMLSelectElement).value; });
  $('selKeep')?.addEventListener('change', (e) => { sel.keeperId = (e.target as HTMLSelectElement).value; });
  $('selLine')?.addEventListener('change', (e) => {
    const v = (e.target as HTMLSelectElement).value;
    const l = v === 'last' ? last : s.lineups?.list.find((x) => x.id === v);
    if (l) selection = selectionFrom(l, sq, pickOpts);
    else { const t = pickXI(sq, pickOpts); selection = { ids: t.players.map((p) => p.id), order: t.order! }; }
    matchDay();
    $('selLine')?.focus();
  });
  // Only this match's side is emptied: the saved line-ups stay as they are.
  $('clearXI')?.addEventListener('click', () => { selection = { ids: [], order: [], own: true }; matchDay(); $('auto')?.focus({ preventScroll: true }); });
  $('auto')?.addEventListener('click', () => { const t = pickXI(sq, pickOpts); selection = { ids: t.players.map((p) => p.id), order: t.order! }; matchDay(); });
  $('start')?.addEventListener('click', () => {
    save!.season = { ...save!.season, roles: { captainId: sel.captainId, keeperId: sel.keeperId } };
    persist();
    go(tossScreen);
  });
}

/** The roles a player has been given in the planner. */
function rolesLine(sel: Selection, p: Player, keeperId?: string): string {
  const bat = sel.batRoles?.[p.id], bowl = p.id === keeperId ? undefined : sel.bowlRoles?.[p.id];
  const out = [bat && bat !== 'natural' ? BAT_ROLES[bat].label : '', bowl && bowl !== 'auto' ? BOWL_ROLES[bowl].label : ''].filter(Boolean);
  return out.length ? ` ${out.map((x) => `<span class="trait">${esc(x)}</span>`).join('')}` : '';
}

/** Is anything set in this plan? */
function describeBatterPlan(p?: BatterPlan): boolean { return !!(p && (p.attack || p.strategy || p.field)); }

/** "You called heads: it's tails. Victoria won the toss and chose to bat." */
function tossLine(t: TossRecord, f: Fixture, managed: number): string {
  const winnerIdx = t.winner === 0 ? f.home : f.away;
  const callerIsMe = f.away === managed;
  const caller = callerIsMe ? 'You' : nameOf(f.away);
  const won = winnerIdx === managed ? 'You won the toss' : `${nameOf(winnerIdx)} won the toss`;
  const chose = t.choice ? ` and chose to ${t.choice} first` : '';
  return `${caller} called ${t.call}, and it's ${t.coin}. ${won}${chose}.`;
}

let tossSpinning = false;
/** The toss: the home captain tosses, the away captain calls, and the winner bats or bowls. */
function tossScreen() {
  if (!save) return go(home);
  const s = save.season;
  const f = myNext(s);
  if (!f) return go(hub);
  const sel = selection;
  if (!sel || selFixture !== f.id || sel.ids.length !== 11) return go(matchDay);
  teamTheme(sideOf(s.managed).colour);
  const setup = setupFor(s, f);
  const isHome = f.home === s.managed;
  const myIdx: 0 | 1 = isHome ? 0 : 1;
  const oppIdx = isHome ? f.away : f.home;
  const t = save.toss?.fixtureId === f.id ? save.toss : null;
  const iWon = !!t && t.winner === myIdx;
  // The AI captain who wins chooses straight away.
  if (t && !iWon && !t.choice) { t.choice = tossDecision(setup); persist(); }
  const suggestion = tossDecision(setup);
  const why = suggestion === 'bowl' ? 'There is grass and moisture about and cloud overhead: most captains would bowl.' : setup.dayNight ? 'It\u2019s a day-night match: most captains bat first, so as to bowl under the lights.' : 'It looks a good batting surface: most captains would bat.';
  const faceUp = t?.coin ?? 'heads';
  let body: string;
  if (!t) {
    body = isHome
      ? `<p>You're the home captain, so you toss the coin and ${esc(nameOf(oppIdx))}'s captain calls.</p>
         <div class="bar tossbar"><button class="go" id="tossFlip">${icon('swap')}Toss the coin</button></div>`
      : `<p>${esc(nameOf(oppIdx))}'s captain tosses the coin. You're the away captain: make the call.</p>
         <div class="bar tossbar"><button class="go" data-call="heads">Heads</button><button class="go" data-call="tails">Tails</button></div>`;
  } else if (iWon && !t.choice) {
    body = `<p class="tossres">${esc(tossLine(t, f, s.managed))}</p>
      <p>Will you bat or bowl first?</p>
      <p class="muted small">Pitch: ${esc(describePitch(setup.pitch))}. Day 1: ${esc(describeWeather(setup.weather[0]))}. ${esc(why)}</p>
      <div class="bar tossbar"><button class="go" data-choose="bat">${icon('bat')}Bat first</button><button class="go" data-choose="bowl">${icon('ball')}Bowl first</button></div>`;
  } else {
    const weBat = (t.winner === myIdx) === (t.choice === 'bat');
    body = `<p class="tossres">${esc(tossLine(t, f, s.managed))}</p>
      <p>${weBat ? `You'll bat first.` : `You'll bowl first.`}</p>
      <div class="bar tossbar"><button class="go" id="tossStart">${icon('play')}Start the match</button></div>`;
  }
  root().innerHTML = `
  <header class="top" style="--team:${sideOf(s.managed).colour}"><div><p class="kicker">${stageOf(f)}${f.test ? `, ${esc(f.test.series)}` : ''} &middot; ${esc(GROUNDS[f.ground].name)}, ${esc(GROUNDS[f.ground].city)}</p><h1>The toss</h1></div><button id="back">${icon('back')}Back to selection</button></header>
  <div class="wrap"><div class="card tosscard">
    <div class="coinstage"><div class="coin" id="coin" data-face="${faceUp}" aria-hidden="true"><div class="face heads"><span>H</span><small>Heads</small></div><div class="face tails"><span>T</span><small>Tails</small></div></div></div>
    <div class="tossbody" id="tossBody" aria-live="polite">${body}</div>
  </div></div>`;
  $('back').addEventListener('click', () => go(matchDay));
  // Flip, then show the result. The result is settled before the coin lands.
  const flip = (call: CoinFace) => {
    if (tossSpinning || save!.toss?.fixtureId === f.id) return;
    tossSpinning = true;
    const r = callToss(s, f, call);
    save!.toss = { fixtureId: f.id, ...r };
    persist();
    root().querySelectorAll('.tossbar button').forEach((b) => ((b as HTMLButtonElement).disabled = true));
    $('tossBody').insertAdjacentHTML('afterbegin', `<p class="muted">${isHome ? `${esc(nameOf(oppIdx))} call ${call}…` : `You call ${call}…`}</p>`);
    const coin = $('coin');
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    coin.dataset.face = r.coin;
    if (reduce) { tossSpinning = false; tossScreen(); return; }
    coin.classList.add('spin', r.coin);
    setTimeout(() => { tossSpinning = false; if (screen === tossScreen) tossScreen(); }, 1700);
  };
  $('tossFlip')?.addEventListener('click', () => flip(aiTossCall(s, f)));
  root().querySelectorAll('[data-call]').forEach((b) => b.addEventListener('click', () => flip(b.getAttribute('data-call') as CoinFace)));
  root().querySelectorAll('[data-choose]').forEach((b) => b.addEventListener('click', () => {
    save!.toss = { ...save!.toss!, choice: b.getAttribute('data-choose') as 'bat' | 'bowl' };
    persist();
    tossScreen();
  }));
  $('tossStart')?.addEventListener('click', () => {
    const toss = save!.toss!;
    const sq = squadOf(s, s.managed);
    const mine = teamFromXI(sq, sel.ids, sel.order, { captainId: sel.captainId, keeperId: sel.keeperId, batRoles: sel.batRoles, bowlRoles: sel.bowlRoles, reserves: pickReserves(sq, sel.ids, unavailableFor(s, f), sel.reserves) });
    const oppXI = aiXI(s, f, oppIdx);
    const teams: [Team, Team] = isHome ? [mine, oppXI] : [oppXI, mine];
    const m = startFixture(s, f, teams, { winner: toss.winner, choice: toss.choice! }, { managedIndex: myIdx, keepReplays: true });
    if (save!.plans?.fixtureId === f.id) m.prePlans = save!.plans.plans;
    delete save!.plans;
    save!.season = keepSide(save!.season, mine);
    save!.live = { fixtureId: f.id, match: m };
    delete save!.toss;
    persist();
    playLive(f, m);
  });
}

function resumeLive() {
  if (!save?.live) return;
  const f = findFixture(save.season, save.live.fixtureId)!;
  playLive(f, save.live.match);
}

let saveTimer = 0;
function playLive(f: Fixture, m: MatchState) {
  const s = save!.season;
  teamTheme(sideOf(s.managed).colour);
  screen = resumeLive;
  window.scrollTo(0, 0);
  mountMatch(root(), {
    match: { ...m, replays: m.replays ?? [], keepReplays: true }, managed: m.managed,
    title: `${nameOf(f.home)} v ${nameOf(f.away)}`,
    subtitle: `${f.test ? `${stageOf(f)} of ${f.test.of}, ${f.test.series}` : f.final ? 'Sheffield Shield final' : `Sheffield Shield, round ${f.round}`}. ${GROUNDS[f.ground].name}, ${GROUNDS[f.ground].city}. ${datesOf(f) ? `${formatRange(datesOf(f)!)}, ` : ''}${m.format.days} days.${m.dayNight ? ' Day-night, pink ball.' : ''}`,
    // Their players, as well as you know them.
    ...(f.test ? {} : { abilityOf: (team: number, p: Player) => (save ? caText(save.season, team === 0 ? f.home : f.away, p) : String(p.ca)), playerTools: (team: number, name: string) => { const t = team === 0 ? f.home : f.away; const p = save?.season.squads[t]?.players.find((q) => q.name === name); return save && p ? playerTools(save.season, t, p.id, true) : ''; } }),
    playerInfo: (team, name) => save ? seasonPlayerHtml(save.season, team === 0 ? f.home : f.away, name) : null,
    colours: [sideOf(f.home).colour, sideOf(f.away).colour], shorts: [sideOf(f.home).short, sideOf(f.away).short],
    onChange: (mm) => {
      clearTimeout(saveTimer);
      saveTimer = window.setTimeout(() => { if (save) { save.live = { fixtureId: f.id, match: strip(mm) }; persist(); } }, 400);
    },
    onExit: (mm) => {
      clearTimeout(saveTimer);
      if (mm.result) void finishMatch(f, mm);
      else { save!.live = { fixtureId: f.id, match: strip(mm) }; persist(); go(hub); }
    },
    exitLabel: 'Back to the season',
  });
  if (!f.test) startBackground(s, s.fixtures.filter((x) => x.round === f.round && !x.result && !involves(x, s.managed)));
}

/** Record the manager's result, wait for the rest of the round, then show the hub. */
async function finishMatch(f: Fixture, m: MatchState) {
  const before = save!.season;
  let season = recordResult(before, f.id, resultFrom(m));
  save = { season };
  persist();
  const others = f.test ? [] : season.fixtures.filter((x) => x.round === f.round && !x.result);
  if (others.length) {
    startBackground(season, others);
    root().innerHTML = `<div class="wrap waiting card"><h2>${esc(m.result ?? '')}</h2><p id="waitMsg">Waiting for the other round ${f.round} results\u2026</p></div>`;
    await new Promise<void>((resolve) => {
      const check = () => {
        const done = others.filter((x) => bg.has(bgKey(season, x.id))).length;
        const el = document.getElementById('waitMsg');
        if (el) el.textContent = `Waiting for the other round ${f.round} results (${done} of ${others.length} in)\u2026`;
        if (done === others.length) { bgListeners.delete(check); resolve(); }
      };
      bgListeners.add(check);
      check();
    });
    const start = season;
    for (const x of others) season = recordResult(season, x.id, bg.get(bgKey(start, x.id))!);
    save = { season };
    persist();
  }
  const news = devNews(before, season, f.test ? `After the ${stageOf(f)}` : f.final ? 'After the final' : `After round ${f.round}`);
  if (news) { save = { season, news }; persist(); }
  hubTab = 'overview';
  const played = findFixture(season, f.id);
  go(played?.result ? () => matchReport(played, true) : hub);
}

/** The manager's side is out of it: play the remaining matches (the final). */
async function simulateRemaining() {
  if (!save) return;
  let season = save.season;
  const before = season;
  const left = season.fixtures.filter((x) => !x.result);
  startBackground(season, left);
  root().innerHTML = `<div class="wrap waiting card"><h2>Playing the final\u2026</h2><p>This takes a few seconds.</p></div>`;
  await new Promise<void>((resolve) => {
    const check = () => { if (left.every((x) => bg.has(bgKey(season, x.id)))) { bgListeners.delete(check); resolve(); } };
    bgListeners.add(check);
    check();
  });
  for (const x of left) season = recordResult(season, x.id, bg.get(bgKey(before, x.id))!);
  const news = devNews(before, season, 'After the final');
  save = news ? { season, news } : { season };
  persist();
  go(seasonSummary);
}

watchTables(document.body);
home();
