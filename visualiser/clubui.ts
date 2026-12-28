// The manager's club off the field: the Finance and Scouting tabs, the
// off-season window, the post-match report and the end-of-season summary.
import { icon } from './icons.ts';
import { handLabel } from './stats.ts';
import { POS_TH, posCell, posTd } from './sorttable.ts';
import {
  UMPIRE_WORDS, type UmpireLog,
  AUS_TEAM, GROUNDS, LOWEST_OFFER, MAX_PRECONTRACTS, MAX_SCOUT_SLOTS, MAX_SQUAD, MAX_TOP_UP, SALARY_CAP, STATES, WINDOW_WEEKS,
  ATTR_FUZZ, FULLY_KNOWN, askingSalary, battingRating, bowlingRating, capSheet, contractOf, displayName, finalPlaces, findAnyone, fuzzy, fuzzyCa, involves, isFinalYear, isSpin,
  knowledge, leaning, makeOffer, modeOf, money, offerBlock, offerToAll, ordinal, oversText, paRange, planYear, playedShare, preContracts,
  scoutsUnlocked, seasonLabel, seasonStats, setBeat, setTopUp, sideOf, statKey, table, teamOf, testView, youthEnding, youthOf, secondBatAvg, secondBowlAvg, LAST_YOUTH_AGE, toggleShortlist, toggleWatch, findStaff, needsDeal, wagesNow, windowOpen, withdrawOffer,
  type Fixture, type FixtureResult, type InningsSummary, type LedgerKind, type Move, type Player, type PlayerSeasonStats, type Season,
} from '../src/engine/index.ts';
import { cashText, gateLine, moneyHtml, wireMoney } from './financeui.ts';
import { dealLine, releaseButton, skillText, staffActions, wireStaff } from './staffui.ts';

const esc = (s: string) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const badge = (t: number, cls = '') => `<span class="badge ${cls}" style="--team:${sideOf(t).colour}">${sideOf(t).short}</span>`;
const name = (t: number) => sideOf(t).name;
const KIND = { batter: 'Batter', bowler: 'Bowler', allRounder: 'All-rounder' } as const;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** The season's name: "2027-28", or "season 2" in the short mode. */
const seasonName = (s: Season, year: number) => (s.startYear ? seasonLabel(s.startYear + year - (s.year ?? 1)) : `season ${year}`);

// ---------------------------------------------------------------- what the manager can see
/** The state a player belongs to, whichever team they were opened from. */
const homeOf = (s: Season, team: number, p: Player) => (team === AUS_TEAM ? teamOf(s, p.id) : team);
export const knowOf = (s: Season, team: number, p: Player): number => { const t = homeOf(s, team, p); return t < 0 && s.market?.freeAgents.some((f) => f.player.id === p.id && f.from === s.managed) ? 1 : knowledge(s, t < 0 ? (s.managed + 1) % STATES.length : t, p); };
const span = ([lo, hi]: [number, number]) => (lo === hi ? String(lo) : `${lo}\u2013${hi}`);
/** "132", or "118\u2013144" for someone the manager doesn't know well. */
export const caText = (s: Season, team: number, p: Player): string => span(fuzzyCa(p, knowOf(s, team, p)));
export function paText(s: Season, team: number, p: Player): string {
  const [lo, hi] = paRange(p), k = knowOf(s, team, p);
  if (k >= FULLY_KNOWN) return span([lo, hi]);
  const w = Math.round(30 * (1 - k)), ca = fuzzyCa(p, k);
  return span([Math.max(ca[0], lo - w), Math.min(200, hi + w)]);
}
export const attrRange = (p: Player, key: string, v: number, know: number): [number, number] => fuzzy(p.id, key, v, know, ATTR_FUZZ);
const rating = (s: Season, team: number, p: Player, key: 'bat' | 'bowl') => {
  const v = key === 'bat' ? battingRating(p) : bowlingRating(p), k = knowOf(s, team, p);
  return k >= FULLY_KNOWN ? v.toFixed(1) : span(fuzzy(p.id, key, Math.round(v), k, 7));
};
const mid = ([a, b]: [number, number]) => (a + b) / 2;
/** What they'd cost: rough for a player who isn't well known. */
function askText(s: Season, team: number, p: Player): string {
  const ask = askingSalary(s, p), k = knowOf(s, team, p);
  if (k >= 0.7) return money(ask);
  const [lo, hi] = fuzzy(p.id, 'ask', ask, k, ask * 0.5, 60, 2000).map((x) => Math.round(x / 10) * 10);
  return lo === hi ? money(lo) : `${money(lo)}\u2013${hi}k`;
}
function guessAsk(s: Season, team: number, p: Player): number {
  const ask = askingSalary(s, p), k = knowOf(s, team, p);
  return k >= 0.7 ? ask : Math.round(mid(fuzzy(p.id, 'ask', ask, k, ask * 0.5, 60, 2000)) / 5) * 5;
}
function contractText(s: Season, id: string): string {
  const c = contractOf(s, id), y = c ? undefined : youthOf(s, id);
  if (y) return y.player.age > LAST_YOUTH_AGE ? 'Second XI, no contract' : `Youth contract, ${isFinalYear(s, id) ? 'final season' : `until they\u2019re ${LAST_YOUTH_AGE}`}`;
  if (!c) return windowOpen(s) ? 'Free agent' : '-';
  const left = c.until - (s.year ?? 1);
  return `${money(c.salary)}, ${left <= 0 ? 'final season' : `${left} more season${left === 1 ? '' : 's'}`}${c.rookie ? ' (rookie deal)' : ''}`;
}
/** How contracts sort: the first to end, then the cheapest. */
const contractRank = (s: Season, id: string) => { const c = contractOf(s, id); return c ? c.until * 10000 + c.salary : ''; };
/** What the manager has offered a player, for sorting. */
const offered$ = (s: Season, id: string) => s.market!.offers.find((o) => o.playerId === id && o.team === s.managed)?.salary ?? '';
const knowBar = (k: number) => `<span class="energy" title="How well you know them: ${Math.round(k * 100)}%"><i style="width:${Math.round(k * 100)}%"></i></span>`;

/** Shortlist and scout buttons for another state's player. They work wherever they're shown (see the click handler in app.ts). */
export function playerTools(s: Season, team: number, id: string, compact = false): string {
  if (!s.scouting || team === s.managed || team >= STATES.length) return '';
  const p = findAnyone(s, id);
  if (!p) return '';
  const inList = s.scouting.shortlist.includes(id), on = s.scouting.watch.includes(id);
  const known = knowOf(s, team, p) >= FULLY_KNOWN;
  return `<span class="ptools"><button data-short="${id}" aria-pressed="${inList}" aria-label="Shortlist ${esc(p.name)}">${icon('star')}<span>${inList ? 'Shortlisted' : 'Shortlist'}</span></button>${scoutsUnlocked(s.year) && !known ? `<button data-watch="${id}" aria-pressed="${on}" aria-label="Scout ${esc(p.name)}">${icon('eye')}<span>${on ? 'Being scouted' : compact ? 'Scout' : 'Scout this player'}</span></button>` : ''}</span>`;
}
/** Bring every shortlist and scout button on the page (and in pop-ups) up to date. */
export function refreshTools(s: Season): void {
  document.querySelectorAll<HTMLElement>('[data-short]').forEach((b) => { const on = s.scouting!.shortlist.includes(b.dataset.short!); b.setAttribute('aria-pressed', String(on)); b.querySelector('span')!.textContent = on ? 'Shortlisted' : 'Shortlist'; });
  document.querySelectorAll<HTMLElement>('[data-watch]').forEach((b) => { const on = s.scouting!.watch.includes(b.dataset.watch!); b.setAttribute('aria-pressed', String(on)); b.querySelector('span')!.textContent = on ? 'Being scouted' : 'Scout'; });
}
/** For the top of a player's pop-up. */
export function contractLine(s: Season, team: number, p: Player): string {
  const t = homeOf(s, team, p);
  if (!s.finance || t >= STATES.length) return '';
  const k = knowOf(s, t, p);
  return `<div class="bar between pcontract"><p class="small"><b>Contract:</b> ${esc(contractText(s, p.id))}${isFinalYear(s, p.id) ? ` &middot; asking about <b>${askText(s, t, p)}</b>` : ''}${k < FULLY_KNOWN ? `<br><span class="muted">You know them ${Math.round(k * 100)}%: ranges narrow as you play against them or scout them.</span>` : ''}</p>${playerTools(s, t, p.id)}</div>`;
}

// ---------------------------------------------------------------- offers
/** The boxes for making a player an offer, with what they and others make of it. */
function offerForm(s: Season, p: Player): string {
  const block = offerBlock(s, p.id);
  if (block) return `<p class="muted small">${esc(block)}</p>`;
  const team = teamOf(s, p.id);
  const mine = s.market!.offers.find((o) => o.playerId === p.id && o.team === s.managed);
  const ask = guessAsk(s, team, p);
  return `<div class="offerform"><label>Salary ($k a season)<input type="number" min="60" max="900" step="5" value="${mine?.salary ?? ask}" data-osal="${p.id}"></label>
    <label>Years<select data-oyrs="${p.id}">${[1, 2, 3].map((y) => `<option ${y === (mine?.years ?? 2) ? 'selected' : ''}>${y}</option>`).join('')}</select></label>
    <button class="go" data-ogo="${p.id}">${mine ? 'Change offer' : 'Make offer'}</button>${mine ? `<button data-oout="${p.id}">Withdraw</button>` : ''}</div>`;
}
/** Who else is in for them, and which way they're leaning. */
function offerState(s: Season, p: Player): string {
  const at = teamOf(s, p.id);
  const rivals = s.market!.offers.filter((o) => o.playerId === p.id && o.team !== s.managed);
  const mine = s.market!.offers.some((o) => o.playerId === p.id && o.team === s.managed);
  const l = leaning(s, p);
  // Figures are known for your own players: they tell you what they've been offered.
  const list = rivals.map((o) => (at === s.managed ? `${badge(o.team)} ${money(o.salary)}, ${plural(o.years, 'year')}` : `${badge(o.team)}${o.team === at ? ' new deal' : ''}`)).join(' &middot; ');
  const lean = !mine && at !== s.managed ? '' : l.team === undefined ? '<b class="warn">No offers yet</b>'
    : l.close ? '<b>Too close to call</b>' : l.team === s.managed ? `<b class="better">Leaning towards ${at === s.managed ? 'staying' : 'you'}</b>` : `<b class="worse">Leaning towards ${esc(name(l.team))}</b>`;
  return `<div class="ostate">${lean}${list ? `<span class="small">${at === s.managed ? 'Offers' : 'Also in for them'}: ${list}</span>` : ''}${l.notes.length ? `<span class="muted small">${esc(l.notes.join(' '))}</span>` : ''}</div>`;
}

// ---------------------------------------------------------------- finance
let note: { text: string; bad: boolean } | null = null;
const noteHtml = () => (note ? `<p class="${note.bad ? 'warnline' : 'okline'}" role="status">${esc(note.text)}</p>` : '');

function capCard(s: Season): string {
  const c = capSheet(s, s.managed);
  const total = c.cap + c.topUp;
  const w = (n: number) => `${Math.max(0, Math.min(100, (100 * n) / total)).toFixed(1)}%`;
  return `<div class="card"><h2>${icon('chart')}Wage budget for ${esc(seasonName(s, planYear(s)))}</h2>
    <div class="capbar" role="img" aria-label="${money(c.signed)} signed and ${money(c.offered)} on offer, of ${money(total)}"><i style="width:${w(c.signed)}"></i><i class="off" style="width:${w(c.offered)}"></i></div>
    <div class="tiles">${[['Salary cap', money(c.cap)], ['Your top-up', money(c.topUp)], ['Signed', money(c.signed)], ['Offers out', money(c.offered)], ['Room left', money(c.room)], ['Players', `${c.players} of ${MAX_SQUAD}`]].map(([l, v]) => `<div class="stile"><span>${l}</span><b class="${l === 'Room left' && c.room < 0 ? 'worse' : ''}">${v}</b></div>`).join('')}</div>
    <p class="muted small">Every state has the same ${money(SALARY_CAP)} cap. Offers hold their money back until the player decides. Rookie deals don\u2019t count.${windowOpen(s) ? '' : ` This season\u2019s wages: ${money(wagesNow(s, s.managed))}.`}</p>
    <div class="offerform"><label>Top up from the bank ($k, up to ${MAX_TOP_UP})<input type="number" id="topUp" min="0" max="${MAX_TOP_UP}" step="10" value="${c.topUp}"></label><button id="topUpGo">Set</button></div></div>`;
}

/** The manager's youngsters whose youth contracts end this season: sign them as professionals or let them go. */
export function youthCard(s: Season, notes = false): string {
  const list = youthEnding(s, s.managed);
  if (!list.length) return '';
  return `${notes ? noteHtml() : ''}<div class="card"><h2>${icon('up')}Youth contracts ending <span class="muted small">${plural(list.length, 'player')}</span></h2>
    <p class="muted small">They\u2019re ${LAST_YOUTH_AGE}, so it\u2019s a professional contract, inside the salary cap, or goodbye. They decide after the final and would rather stay with you, but another state may come in for a good one. Make no offer to let someone go.</p>
    <div class="scroll"><table class="sheet contracts" data-sorts="youth" data-sort0="Current ability"><thead><tr><th>Player</th>${POS_TH}<th class="r" data-name="Current ability">CA</th><th class="r" data-name="Potential">PA</th><th class="r">Asking</th><th>Where they stand</th><th data-dir="desc">Your offer</th></tr></thead><tbody>
    ${list.map((p) => `<tr><td><button class="pl" data-cpl="${p.id}">${esc(displayName(p))}</button><span class="role">${esc(p.role.label)}</span></td>${posTd(p)}<td class="r"><b>${p.ca}</b></td><td class="r">${span(paRange(p))}</td><td class="r" data-v="${askingSalary(s, p)}"><b>${money(askingSalary(s, p))}</b></td><td>${offerState(s, p)}</td><td data-v="${offered$(s, p.id)}">${offerForm(s, p)}</td></tr>`).join('')}</tbody></table></div></div>`;
}

export function financeHtml(s: Season): string {
  const sq = s.squads[s.managed];
  const open = windowOpen(s);
  const ending = sq.players.filter((p) => isFinalYear(s, p.id)).sort((a, b) => b.ca - a.ca);
  const share = (p: Player) => { const x = playedShare(s, s.managed, p); return x === null ? '-' : `${Math.round(x * 100)}%`; };
  const endingHtml = open ? '' : `<div class="card"><h2>${icon('calendar')}Contracts ending this season <span class="muted small">${plural(ending.length, 'player')}</span></h2>
    ${ending.length ? `<p class="muted small">Everyone here decides after the final. They weigh money, how much they play, how the side is going and their loyalty to you. You can match or beat a rival\u2019s offer at any time before then. No offer means they leave. They won\u2019t look at less than ${Math.round(LOWEST_OFFER * 100)}% of what they\u2019re asking.</p>
    <div class="bar small"><button id="offerAll">${icon('star')}Offer everyone what they\u2019re asking</button></div>
    <div class="scroll"><table class="sheet contracts" data-sorts="ending" data-sort0="Current ability"><thead><tr><th>Player</th>${POS_TH}<th class="r" data-dir="asc">Age</th><th class="r" data-name="Current ability">CA</th><th class="r" title="Share of your league matches this season">Played</th><th class="r">Now</th><th class="r">Asking</th><th>Where they stand</th><th data-dir="desc">Your offer</th></tr></thead><tbody>
    ${ending.map((p) => `<tr><td><button class="pl" data-cpl="${p.id}">${esc(displayName(p))}</button><span class="role">${esc(p.role.label)}</span></td>${posTd(p)}<td class="r">${p.age}</td><td class="r"><b>${p.ca}</b></td><td class="r">${share(p)}</td><td class="r" data-v="${contractOf(s, p.id)!.salary}">${money(contractOf(s, p.id)!.salary)}</td><td class="r" data-v="${askingSalary(s, p)}"><b>${money(askingSalary(s, p))}</b></td><td>${offerState(s, p)}</td><td data-v="${offered$(s, p.id)}">${offerForm(s, p)}</td></tr>`).join('')}</tbody></table></div>`
    : '<p class="muted">Nobody\u2019s contract is up this season.</p>'}</div>`;
  const signed = sq.players.filter((p) => !isFinalYear(s, p.id)).sort((a, b) => (contractOf(s, b.id)?.salary ?? 0) - (contractOf(s, a.id)?.salary ?? 0));
  return `${noteHtml()}${moneyHtml(s, capCard(s))}${open ? freeAgentsCard(s) : endingHtml + youthCard(s)}
    <details class="card"><summary>Under contract (${signed.length})</summary><table class="sheet" data-sorts="signed"><thead><tr><th>Player</th>${POS_TH}<th class="r" data-dir="asc">Age</th><th class="r" data-name="Current ability">CA</th><th title="Sorts by when it ends, then salary">Contract</th></tr></thead><tbody>${signed.map((p) => `<tr><td><button class="pl" data-cpl="${p.id}">${esc(displayName(p))}</button><span class="role">${esc(p.role.label)}</span></td>${posTd(p)}<td class="r">${p.age}</td><td class="r">${p.ca}</td><td data-v="${contractRank(s, p.id)}">${esc(contractText(s, p.id))}</td></tr>`).join('')}</tbody></table></details>`;
}

function freeAgentsCard(s: Season): string {
  const list = [...s.market!.freeAgents].sort((a, b) => mid(fuzzyCa(b.player, knowOf(s, -1, b.player))) - mid(fuzzyCa(a.player, knowOf(s, -1, a.player))));
  return `<div class="card"><h2>${icon('users')}Free agents <span class="muted small">${list.length} without a club</span></h2>
    ${list.length ? `<p class="muted small">They choose week by week among the offers they have. Asking prices come down each week, but another state may get in first.</p><div class="scroll"><table class="sheet contracts" data-sorts="agents" data-sort0="Current ability"><thead><tr><th>Player</th>${POS_TH}<th>From</th><th class="r" data-dir="asc">Age</th><th class="r" data-name="Current ability">CA</th><th class="r">PA</th><th class="r">Bat</th><th class="r">Bowl</th><th class="r">Asking</th><th>Where they stand</th><th data-dir="desc">Your offer</th></tr></thead><tbody>
    ${list.map(({ player: p, from }) => `<tr><td><button class="pl" data-cpl="${p.id}">${esc(displayName(p))}</button><span class="role">${esc(p.role.label)}</span></td>${posTd(p)}<td>${badge(from)}</td><td class="r">${p.age}</td><td class="r"><b>${caText(s, -1, p)}</b></td><td class="r">${paText(s, -1, p)}</td><td class="r">${rating(s, -1, p, 'bat')}</td><td class="r">${rating(s, -1, p, 'bowl')}</td><td class="r" data-v="${guessAsk(s, -1, p)}">${askText(s, -1, p)}</td><td>${offerState(s, p)}</td><td data-v="${offered$(s, p.id)}">${offerForm(s, p)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">Everyone has found a club.</p>'}</div>`;
}

// ---------------------------------------------------------------- scouting
type Kind = 'all' | 'batter' | 'keeper' | 'allRounder' | 'pace' | 'spin' | 'young';
const KINDS: Record<Kind, string> = { all: 'Everyone', batter: 'Batters', keeper: 'Wicket-keepers', allRounder: 'All-rounders', pace: 'Pace bowlers', spin: 'Spinners', young: '23 and under' };
const FITS: Record<Kind, (p: Player) => boolean> = {
  all: () => true, batter: (p) => p.role.kind === 'batter' && p.fielding.keeping < 13, keeper: (p) => p.fielding.keeping >= 13, allRounder: (p) => p.role.kind === 'allRounder',
  pace: (p) => p.role.kind !== 'batter' && !isSpin(p.bowlStyle), spin: (p) => p.role.kind !== 'batter' && isSpin(p.bowlStyle), young: (p) => p.age <= 23,
};
export interface ScoutUi { view: 'search' | 'shortlist' | 'scouts'; state: 'all' | number; kind: Kind; ending: boolean; second: boolean; search: string; open: string | null }
export const scoutUi: ScoutUi = { view: 'search', state: 'all', kind: 'all', ending: false, second: false, search: '', open: null };

function playerRows(s: Season, list: { p: Player; t: number }[], stats: Map<string, PlayerSeasonStats>, ui: ScoutUi): string {
  return `<div class="scroll"><table class="sheet contracts" data-sorts="${ui.view}" ${ui.view === 'search' ? 'data-sort0="Current ability"' : ''}><thead><tr><th>Player</th>${POS_TH}<th>State</th><th class="r" data-dir="asc">Age</th><th class="r" data-name="Current ability">CA</th><th class="r" data-name="Potential">PA</th><th class="r" data-name="Batting">Bat</th><th class="r" data-name="Bowling">Bowl</th><th class="r" data-name="Runs this season">Runs</th><th class="r" data-name="Wickets this season">Wkts</th><th title="Sorts by when it ends, then salary">Contract</th><th data-name="Best known" data-dir="desc">Known</th><th></th></tr></thead><tbody>
    ${list.map(({ p, t }) => {
      const st = stats.get(statKey(t, p.name));
      // Second XI figures for a youngster: this season's, or last season's before it starts.
      const kid = youthOf(s, p.id) ? s.second!.sides[t] : undefined, k2 = kid && (kid.stats[p.id] ?? kid.last[p.id]);
      const final = isFinalYear(s, p.id), offered = s.market!.offers.some((o) => o.playerId === p.id && o.team === s.managed);
      return `<tr><td><button class="pl" data-cpl="${p.id}">${esc(displayName(p))}</button><span class="role">${esc(p.role.label)}</span><span class="role">${KIND[p.role.kind]}, ${esc(handLabel(p))}</span>${kid ? '<span class="role">Second XI</span>' : ''}</td>${posTd(p)}<td>${badge(t)}</td><td class="r">${p.age}</td><td class="r"><b>${caText(s, t, p)}</b></td><td class="r">${paText(s, t, p)}</td><td class="r">${rating(s, t, p, 'bat')}</td><td class="r">${rating(s, t, p, 'bowl')}</td>
        <td class="r">${k2?.inns ? `${k2.runs}<span class="role">${secondBatAvg(k2)?.toFixed(1) ?? '-'}</span>` : st?.bat.inns ? `${st.bat.runs}<span class="role">${st.bat.average?.toFixed(1) ?? '-'}</span>` : '-'}</td><td class="r">${k2?.balls ? `${k2.wickets}<span class="role">${secondBowlAvg(k2)?.toFixed(1) ?? '-'}</span>` : st?.bowl.balls ? `${st.bowl.wickets}<span class="role">${st.bowl.average?.toFixed(1) ?? '-'}</span>` : '-'}</td>
        <td data-v="${contractRank(s, p.id)}">${final ? '<b>Final season</b>' : esc(contractText(s, p.id).split(', ')[1] ?? '-')}<span class="role">${kid ? (p.age > LAST_YOUTH_AGE ? '' : 'Youth contract') : money(contractOf(s, p.id)?.salary ?? 0)}</span></td><td data-v="${knowOf(s, t, p)}">${knowBar(knowOf(s, t, p))}</td>
        <td class="acts">${playerTools(s, t, p.id, true)}${final ? `<button data-oopen="${p.id}" aria-expanded="${ui.open === p.id}">${offered ? 'Your offer' : 'Make offer'}</button>` : ''}</td></tr>
        ${ui.open === p.id && final ? `<tr class="offerrow"><td colspan="13"><div class="grid2"><div><p class="small">Asking about <b>${askText(s, t, p)}</b> a season. If ${esc(p.name)} agrees, they join you when their contract ends after the final.</p>${offerForm(s, p)}</div>${offerState(s, p)}</div></td></tr>` : ''}`;
    }).join('') || '<tr><td colspan="13" class="muted">Nobody fits.</td></tr>'}</tbody></table></div>`;
}

export function scoutingHtml(s: Season, ui: ScoutUi): string {
  const sc = s.scouting!;
  const stats = seasonStats(s);
  const first = s.squads.flatMap((q, t) => (t === s.managed ? [] : q.players.map((p) => ({ p, t }))));
  const kids = (s.second?.sides ?? []).flatMap((q, t) => (t === s.managed ? [] : q.players.map((p) => ({ p, t }))));
  const all = [...first, ...kids];
  const out = preContracts(s);
  const unlocked = scoutsUnlocked(s.year);
  const tabs = `<div class="bar squadviews" role="group" aria-label="Scouting page">${([['search', 'Find players', 'eye'], ['shortlist', `Shortlist (${sc.shortlist.length})`, 'star'], ['scouts', 'Scouts', unlocked ? 'users' : 'lock']] as const).map(([k, l, ic]) => `<button data-scview="${k}" aria-pressed="${ui.view === k}">${icon(ic)}${l}</button>`).join('')}</div>`;
  const offers = out.length ? `<div class="card"><h2>${icon('swap')}Your offers to other states\u2019 players <span class="muted small">${out.length} of ${MAX_PRECONTRACTS}</span></h2><ul class="plain offers">${out.map((o) => { const p = findAnyone(s, o.playerId)!; return `<li><span>${badge(teamOf(s, p.id))} <button class="pl" data-cpl="${p.id}">${esc(p.name)}</button> <span class="muted">${money(o.salary)}, ${plural(o.years, 'year')}</span></span>${offerState(s, p)}<button data-oout="${p.id}">Withdraw</button></li>`; }).join('')}</ul></div>` : '';
  const free = windowOpen(s) ? freeAgentsCard(s) : '';
  let body = '';
  if (ui.view === 'scouts') body = scoutsHtml(s);
  else if (ui.view === 'shortlist') {
    const list = sc.shortlist.map((id) => all.find((x) => x.p.id === id)).filter((x) => !!x);
    const agents = s.market!.freeAgents.filter((f) => sc.shortlist.includes(f.player.id)).length;
    body = `<div class="card"><h2>${icon('star')}Your shortlist</h2>${agents ? `<p class="note">${plural(agents, 'player')} on your list ${agents === 1 ? 'is a free agent' : 'are free agents'}: see above.</p>` : ''}${list.length ? playerRows(s, list, stats, ui) : '<p class="muted">Nobody yet. Add players from the search, from their pop-up during a match, or from the report after one.</p>'}</div>`;
  } else {
    const q = ui.search.trim().toLowerCase();
    const list = (ui.second ? kids : first).filter((x) => (ui.state === 'all' || x.t === ui.state) && FITS[ui.kind](x.p) && (!ui.ending || isFinalYear(s, x.p.id)) && (!q || x.p.name.toLowerCase().includes(q))).map((x) => ({ ...x, v: mid(fuzzyCa(x.p, knowOf(s, x.t, x.p))) })).sort((a, b) => b.v - a.v);
    const opt = <K extends string>(o: Record<K, string>, v: string) => (Object.keys(o) as K[]).map((k) => `<option value="${k}" ${k === v ? 'selected' : ''}>${esc(o[k])}</option>`).join('');
    body = `<div class="card"><h2>${icon('eye')}Players at other states <span class="muted small">${list.length} shown</span></h2>
      <p class="muted small">Ranges show what you can\u2019t be sure of. They narrow when you play against someone or a scout watches them. ${windowOpen(s) ? 'Everyone here is under contract; free agents are above.' : 'Players in their final season can be made an offer now, and decide after the final.'}</p>
      <div class="selfilters"><label>State<select id="scState"><option value="all">All states</option>${STATES.map((x, i) => (i === s.managed ? '' : `<option value="${i}" ${ui.state === i ? 'selected' : ''}>${esc(x.name)}</option>`)).join('')}</select></label>
        <label>Type<select id="scKind">${opt(KINDS, ui.kind)}</select></label><label>Sort by<select id="scSort" data-sortfor="search"></select></label><label>Name<input id="scSearch" type="search" value="${esc(ui.search)}" autocomplete="off"></label></div>
      <label class="check"><input type="checkbox" id="scSecond" ${ui.second ? 'checked' : ''}>Second XI players: shortlist the good ones, and offer a professional deal when their youth contract ends at ${LAST_YOUTH_AGE}</label>
      ${windowOpen(s) ? '' : `<label class="check"><input type="checkbox" id="scEnding" ${ui.ending ? 'checked' : ''}>Only players in their final season</label>`}
      ${playerRows(s, list, stats, ui)}</div>`;
  }
  return `${noteHtml()}${tabs}${free}${offers}${body}`;
}

function scoutsHtml(s: Season): string {
  const sc = s.scouting!;
  if (!scoutsUnlocked(s.year)) {
    return `<div class="card coaches-locked">${icon('lock')}<h2>Scouts unlock after your first season</h2><p>When players retire at the end of the season, those who read the game better than they played it can join you as scouts, from your own side or any other.</p><p class="muted">Until then you can search, build a shortlist and make offers, and you learn about players by facing them.</p></div>`;
  }
  const slot = (i: number) => {
    const x = sc.scouts[i];
    if (i >= sc.slots) return `<div class="slot locked">${icon('lock')}<b>Place ${i + 1}</b><span class="muted small">Buy it on the Finance tab.</span></div>`;
    if (!x) return `<div class="slot empty"><b>Place ${i + 1}</b><span class="muted small">Empty. Offer a retired player a job below.</span></div>`;
    const on = sc.watch[i] && findAnyone(s, sc.watch[i]);
    return `<div class="slot" style="--team:${sideOf(x.team).colour}"><div class="slothead">${badge(x.team)}<b>${esc(x.name)}</b></div><p class="small">Judgement <b>${skillText(x.judgement)}</b></p>${dealLine(s, findStaff(s, 'scout', x.id)!)}
      <p class="small">${on ? `Watching <b>${esc(on.name)}</b>` : `Keeping an eye on ${esc(name(x.beat))}`}</p>
      <label class="small">When the list is empty, watch <select data-beat="${esc(x.id)}">${STATES.map((st, t) => (t === s.managed ? '' : `<option value="${t}" ${t === x.beat ? 'selected' : ''}>${esc(st.name)}</option>`)).join('')}</select></label>
      ${staffActions(s, 'scout', x.id)}<div class="bar">${releaseButton('scout', x.id)}</div></div>`;
  };
  const watching = sc.watch.map((id) => ({ id, p: findAnyone(s, id) })).filter((x) => x.p);
  const full = sc.scouts.length >= sc.slots;
  const hired = new Set(s.coaching?.coaches.map((c) => c.id));
  return `<div class="card"><h2>${icon('eye')}Your scouts <span class="muted small">${sc.scouts.length} of ${sc.slots} places filled</span></h2>
      <p class="muted small">Each scout takes the next player on the watch list, and moves on once you know them fully. Better judgement means quicker reports, and it grows a little every season. They also give their opinion on opposing batters, and two or more scouts will suggest a bowling plan before each match. Contracts last three seasons. Your own retired players start on the minimum wage; anyone else has to be talked round.</p><div class="slots">${Array.from({ length: MAX_SCOUT_SLOTS }, (_, i) => slot(i)).join('')}</div>
      <h3>Watch list</h3>${watching.length ? `<ol class="plain offers">${watching.map(({ id, p }) => { const t = teamOf(s, id); return `<li><span>${t < 0 ? 'Free agent' : badge(t)} <button class="pl" data-cpl="${id}">${esc(p!.name)}</button> <span class="muted">CA ${caText(s, t, p!)}</span></span>${knowBar(knowOf(s, t, p!))}<button data-unwatch="${id}">Take off</button></li>`; }).join('')}</ol>${sc.scouts.length ? '' : '<p class="note">Hire a scout to start work on this list.</p>'}` : '<p class="muted">Nobody. Press Scout beside a player to add them.</p>'}</div>
    <div class="card"><h2>Retired players who could scout</h2>${sc.candidates.length ? `<table class="sheet coachcands" data-sorts="scoutcands"><thead><tr><th>Name</th>${POS_TH}<th>Club</th><th class="r" data-dir="asc">Age</th><th class="r">Judgement</th><th>Personality</th><th></th></tr></thead><tbody>${sc.candidates.map((c) => `<tr class="${c.team === s.managed ? 'me' : ''}"><td><b>${esc(c.name)}</b><div class="muted small">${esc(c.roleLabel)}</div></td>${posCell(c.position)}<td>${badge(c.team)}</td><td class="r">${c.age}</td><td class="r"><b>${skillText(c.judgement)}</b></td><td>${esc(c.personality)}</td><td class="offer">${c.status === 'accepted' ? '<span class="better">Joined you</span>' : c.status === 'declined' ? '<span class="muted">Turned you down</span>' : hired.has(c.id) ? '<span class="muted">On your coaching staff</span>' : full ? '<span class="muted small">No free place</span>' : staffActions(s, 'scout', c.id)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Nobody from last off-season. There will be more after this season.</p>'}</div>`;
}

// ---------------------------------------------------------------- wiring
export interface ClubHooks { season(): Season; save(s: Season): void; redraw(): void; openPlayer(team: number, id: string): void }
export function wireClub(el: HTMLElement, h: ClubHooks): void {
  const on = (sel: string, f: (b: HTMLElement) => void, ev = 'click') => el.querySelectorAll<HTMLElement>(sel).forEach((b) => b.addEventListener(ev, () => f(b)));
  const again = (focus?: string) => { const y = window.scrollY; h.redraw(); window.scrollTo(0, y); if (focus) document.querySelector<HTMLElement>(focus)?.focus({ preventScroll: true }); };
  const done = (r: { season: Season; error?: string }, ok: string, focus?: string) => {
    note = { text: r.error ?? ok, bad: !!r.error };
    if (!r.error) h.save(r.season);
    again(focus);
    // Only this redraw shows it.
    note = null;
    document.querySelector('[role=status].warnline,[role=status].okline')?.scrollIntoView({ block: 'nearest' });
  };
  on('[data-cpl]', (b) => h.openPlayer(teamOf(h.season(), b.dataset.cpl!), b.dataset.cpl!));
  on('[data-ogo]', (b) => {
    const id = b.dataset.ogo!, p = findAnyone(h.season(), id)!;
    const sal = Number(el.querySelector<HTMLInputElement>(`[data-osal="${id}"]`)!.value), yrs = Number(el.querySelector<HTMLSelectElement>(`[data-oyrs="${id}"]`)!.value);
    done(makeOffer(h.season(), id, sal, yrs), `Offer made to ${p.name}. ${windowOpen(h.season()) ? 'They\u2019ll think it over this week.' : 'They\u2019ll decide after the final.'}`, `[data-ogo="${id}"]`);
  });
  on('[data-oout]', (b) => { const p = findAnyone(h.season(), b.dataset.oout!); done({ season: withdrawOffer(h.season(), b.dataset.oout!) }, `Offer to ${p?.name} withdrawn.`); });
  on('#offerAll', () => {
    const s = h.season(), next = offerToAll(s);
    const made = next.market!.offers.length - s.market!.offers.length;
    const left = next.squads[next.managed].players.filter((p) => isFinalYear(next, p.id) && !next.market!.offers.some((o) => o.team === next.managed && o.playerId === p.id)).length;
    done({ season: next }, `${plural(made, 'offer')} made.${left ? ` There wasn\u2019t room for ${plural(left, 'player')}.` : ''}`);
  });
  on('#topUpGo', () => done(setTopUp(h.season(), Number(el.querySelector<HTMLInputElement>('#topUp')!.value)), 'Wage budget updated.', '#topUp'));
  wireMoney(el, h.season, done);
  // Scouting
  const ui = scoutUi;
  on('[data-scview]', (b) => { ui.view = b.dataset.scview as ScoutUi['view']; again(`[data-scview="${ui.view}"]`); });
  on('[data-oopen]', (b) => { const id = b.dataset.oopen!; ui.open = ui.open === id ? null : id; again(`[data-oopen="${id}"]`); });
  const change = (sel: string, f: (e: HTMLInputElement) => void) => on(sel, (b) => { f(b as HTMLInputElement); again(sel); }, 'change');
  change('#scState', (e) => { ui.state = e.value === 'all' ? 'all' : Number(e.value); });
  change('#scKind', (e) => { ui.kind = e.value as Kind; });
  change('#scEnding', (e) => { ui.ending = e.checked; });
  change('#scSecond', (e) => { ui.second = e.checked; });
  el.querySelector<HTMLInputElement>('#scSearch')?.addEventListener('input', (e) => {
    const i = e.target as HTMLInputElement, at = i.selectionStart;
    ui.search = i.value; again('#scSearch');
    document.querySelector<HTMLInputElement>('#scSearch')?.setSelectionRange(at, at);
  });
  on('[data-beat]', (b) => { h.save(setBeat(h.season(), b.dataset.beat!, Number((b as HTMLSelectElement).value))); again(); }, 'change');
  on('[data-unwatch]', (b) => { h.save(toggleWatch(h.season(), b.dataset.unwatch!)); again(); });
  wireStaff(el, { season: h.season, save: h.save, redraw: (n) => { note = n.text ? n : null; again(); note = null; } });
}
/** One click on a shortlist or scout button, from anywhere in the game. */
export function toolClick(s: Season, b: HTMLElement): Season {
  return b.dataset.short ? toggleShortlist(s, b.dataset.short) : toggleWatch(s, b.dataset.watch!);
}

// ---------------------------------------------------------------- overview cards
/** What's new in the market, for the overview and the match report. */
export function marketNewsHtml(s: Season): string {
  if (!s.finance || !s.market) return '';
  const n = s.market.news;
  const ending = windowOpen(s) || s.champion !== undefined ? [] : s.squads[s.managed].players.filter((p) => isFinalYear(s, p.id));
  const open = ending.filter((p) => !s.market!.offers.some((o) => o.team === s.managed && o.playerId === p.id));
  const kids = s.champion !== undefined ? [] : youthEnding(s, s.managed).filter((p) => !s.market!.offers.some((o) => o.team === s.managed && o.playerId === p.id));
  const targets = s.champion !== undefined ? [] : (s.scouting?.shortlist ?? []).filter((id) => youthOf(s, id) && isFinalYear(s, id) && !s.market!.offers.some((o) => o.team === s.managed && o.playerId === id)).map((id) => youthOf(s, id)!);
  const staff = staffEnding(s);
  if (!n.length && !open.length && !kids.length && !targets.length && !staff.length) return '';
  return `<div class="card"><h2>${icon('swap')}Contracts and scouting</h2>${n.length ? `<ul class="plain mnews">${n.slice(0, 10).map((x) => `<li class="${x.tone}">${esc(x.text)}</li>`).join('')}</ul>` : ''}
    ${open.length ? `<p class="small">${plural(open.length, 'player')} in the final season of a contract ${open.length === 1 ? 'has' : 'have'} no offer from you: ${open.slice(0, 5).map((p) => esc(p.name)).join(', ')}${open.length > 5 ? ` and ${open.length - 5} more` : ''}.</p>` : ''}
    ${kids.length ? `<p class="small">Youth contract${kids.length === 1 ? '' : 's'} ending this season, with no professional offer from you: ${kids.map((p) => esc(p.name)).join(', ')}.</p>` : ''}
    ${targets.length ? `<p class="small">On your shortlist and nearly out of a youth contract: ${targets.map((x) => `${esc(x.player.name)} (${STATES[x.team].short})`).join(', ')}. You can offer a professional deal now.</p>` : ''}
    ${staff.length ? `<p class="small">On your staff and in the final season of their contract: ${staff.map((x) => esc(x.name)).join(', ')}. They leave without a new one.</p>` : ''}
    <div class="bar small"><button data-tab="finance">Finance</button><button data-tab="scouting">Scouting</button>${staff.some((x) => 'area' in x) ? '<button data-tab="coaches">Coaches</button>' : ''}</div></div>`;
}

const moveLine = (s: Season, m: Move): string => {
  const terms = m.salary ? ` <span class="muted">${money(m.salary)}, ${plural(m.years!, 'year')}</span>` : '';
  const why = ` <span class="muted">(${esc(m.why)})</span>`;
  const me = s.managed, pro = m.youth ? ' <span class="muted">First professional deal.</span>' : '';
  if (m.kind === 'stayed') return `<li>${badge(m.from)} <b>${esc(m.name)}</b> stayed${terms}${m.from === me || m.yours ? why : ''}${pro}</li>`;
  if (m.kind === 'moved') return `<li>${badge(m.from)} <b>${esc(m.name)}</b> to ${badge(m.to!)}${terms}${why}${pro}</li>`;
  if (m.kind === 'signed') return `<li>${badge(m.to!)} <b>${esc(m.name)}</b> signed as a free agent${terms}</li>`;
  return `<li>${badge(m.from)} <b>${esc(m.name)}</b> ${m.kind === 'gone' ? 'left the first-class game' : m.youth ? 'was let go from the second XI' : 'was released'}</li>`;
};
/** Who came, went and stayed, for the review. */
export function movesHtml(s: Season): string {
  const all = s.market?.moves ?? [];
  if (!all.length) return '';
  const me = s.managed;
  const done = all.filter((m) => m.kind !== 'released' || !all.some((x) => x !== m && x.playerId === m.playerId));
  const col = (title: string, list: Move[], none: string) => `<div><h3>${title}</h3>${list.length ? `<ul class="plain">${list.map((m) => moveLine(s, m)).join('')}</ul>` : `<p class="muted">${none}</p>`}</div>`;
  const others = done.filter((m) => m.from !== me && m.to !== me && !m.yours && (m.kind === 'moved' || m.kind === 'signed')).sort((a, b) => b.ca - a.ca).slice(0, 8);
  if (me >= STATES.length) return `<h3>Player movement</h3>${others.length ? `<ul class="plain">${others.map((m) => moveLine(s, m)).join('')}</ul>` : '<p class="muted">Nobody changed states.</p>'}`;
  const missed = done.filter((m) => m.yours && m.to !== me && m.from !== me);
  return `<div class="grid3">${col('In', done.filter((m) => m.to === me && m.kind !== 'stayed'), 'Nobody joined from another state.')}
    ${col('Out', done.filter((m) => m.from === me && m.to !== me), 'Nobody left.')}${col('New deals', done.filter((m) => m.from === me && m.kind === 'stayed'), 'No contracts were renewed.')}</div>
    ${missed.length ? `<h3>Turned you down</h3><ul class="plain">${missed.map((m) => moveLine(s, m)).join('')}</ul>` : ''}${others.length ? `<h3>Around the league</h3><ul class="plain cols">${others.map((m) => moveLine(s, m)).join('')}</ul>` : ''}`;
}

/** The off-season window on the overview. */
export function windowHtml(s: Season): string {
  const w = s.market!.window!, c = capSheet(s, s.managed), n = s.squads[s.managed].players.length;
  const out = s.market!.offers.filter((o) => o.team === s.managed);
  return `<div class="card next" style="--team:${sideOf(s.managed).colour}"><h2>Off-season window: week ${w.week} of ${WINDOW_WEEKS}</h2>
    <div class="weeks" aria-hidden="true">${Array.from({ length: WINDOW_WEEKS }, (_, i) => `<i class="${i < w.week ? 'on' : ''}"></i>`).join('')}</div>
    <p>${plural(s.market!.freeAgents.length, 'free agent')} looking for a club. You have <b>${money(c.room)}</b> of wage budget left and ${plural(n, 'player')}.${n < 16 ? ` <b>${n < 11 ? 'That isn\u2019t enough for a side.' : 'That\u2019s thin for a whole season.'}</b>` : ''} Nobody fills the gaps for you: sign free agents or promote from your second XI.</p>
    ${out.length ? `<p class="small">Your offers: ${out.map((o) => `${esc(findAnyone(s, o.playerId)?.name ?? '')} (${money(o.salary)})`).join(', ')}.</p>` : ''}
    ${s.market!.news.length ? `<ul class="plain mnews">${s.market!.news.map((x) => `<li class="${x.tone}">${esc(x.text)}</li>`).join('')}</ul>` : ''}
    <div class="bar"><button class="go" id="nextWeek">${icon('play')}${w.week >= WINDOW_WEEKS ? 'Finish the window' : 'Next week'}</button><button data-tab="finance">${icon('users')}See the free agents</button><button data-second>${icon('up')}Second XI</button><button id="skipWindow">Skip to the season</button></div></div>`;
}

// ---------------------------------------------------------------- the match report
interface Line { name: string; team: 0 | 1; score: number; bat: string; bowl: string }
/** Every player's match on one scale: runs, and 22 a wicket, with something for keeping it tight. */
export function impacts(r: FixtureResult): Line[] {
  const out: Line[] = [];
  r.teams.forEach((names, side) => names.forEach((n) => {
    let score = 0;
    const bat: string[] = [], bowl: string[] = [];
    for (const inn of r.innings) {
      if (inn.battingTeam === side) { const c = inn.card[n]; if (c && (c.balls || c.out)) { score += c.runs + (c.runs >= 100 ? 20 : c.runs >= 50 ? 8 : 0); bat.push(`${c.runs}${c.out ? '' : '*'}`); } }
      else { const f = inn.figures[n]; if (f?.balls) { score += f.wickets * 22 + (f.wickets >= 5 ? 15 : 0) + Math.max(-15, Math.min(15, (3.1 - (f.runs / f.balls) * 6) * (f.balls / 30))); bowl.push(`${f.wickets}/${f.runs}`); } }
    }
    out.push({ name: n, team: side as 0 | 1, score, bat: bat.join(' & '), bowl: bowl.join(' & ') });
  }));
  return out.sort((a, b) => b.score - a.score);
}
const lineText = (l: Line) => [l.bat, l.bowl].filter(Boolean).join(', ') || 'Did not bat or bowl';

function scorecard(f: Fixture, inn: InningsSummary, i: number): string {
  const t = [f.home, f.away][inn.battingTeam], other = [f.home, f.away][1 - inn.battingTeam];
  return `<details class="scard"><summary>${badge(t)} ${esc(name(t))} ${i < 2 ? '1st' : '2nd'} innings <b>${inn.runs}${inn.wickets < 10 ? `/${inn.wickets}` : ''}${inn.declared ? 'd' : ''}</b></summary><div class="scroll">
    <table class="sheet"><thead><tr><th>Batter</th><th></th><th class="r">R</th><th class="r">B</th><th class="r">4s</th><th class="r">6s</th></tr></thead><tbody>${inn.order.filter((n) => inn.card[n]).map((n) => { const c = inn.card[n]; return `<tr><td><button class="pl" data-rpl="${t}|${esc(n)}">${esc(n)}</button></td><td class="muted small">${esc(c.out || 'not out')}</td><td class="r"><b>${c.runs}</b></td><td class="r">${c.balls}</td><td class="r">${c.fours}</td><td class="r">${c.sixes}</td></tr>`; }).join('')}</tbody></table>
    <table class="sheet"><thead><tr><th>Bowler</th><th class="r">O</th><th class="r">M</th><th class="r">R</th><th class="r">W</th></tr></thead><tbody>${inn.bowlingOrder.map((n) => { const b = inn.figures[n]; return `<tr><td><button class="pl" data-rpl="${other}|${esc(n)}">${esc(n)}</button></td><td class="r">${oversText(b.balls)}</td><td class="r">${b.maidens}</td><td class="r">${b.runs}</td><td class="r"><b>${b.wickets}</b></td></tr>`; }).join('')}</tbody></table></div></details>`;
}

/** Who stood, what they got wrong, and how each side's reviews went. */
function umpiresHtml(r: FixtureResult): string {
  if (!r.umpires) return '';
  const ds = r.decisions ?? [];
  const wrong = ds.filter((d) => d.mistake), put = wrong.filter((d) => d.review?.result === 'overturned').length, reviews = ds.filter((d) => d.review);
  const line = (d: UmpireLog) => `<li><b>${esc(d.batter)}</b> ${d.given ? 'given out' : 'given not out'} ${d.kind === 'lbw' ? 'LBW' : 'caught behind'} off ${esc(d.bowler)} (${esc(d.umpire)}): ${esc(d.why)}.${d.review ? ` <span class="muted">${d.review.result === 'overturned' ? 'Put right on review.' : 'Not put right.'}</span>` : ''}</li>`;
  return `<div class="card"><h2>${icon('eye')}The umpires</h2><p>${r.umpires.map((u) => `<b>${esc(u.name)}</b> (${u.rating} out of 3, ${UMPIRE_WORDS[u.rating]})`).join(' and ')}.
      ${wrong.length ? `${wrong.length} mistake${wrong.length === 1 ? '' : 's'}${put ? `, ${put} put right by a review` : ''}.` : 'No mistakes.'}${reviews.length ? ` ${reviews.length} review${reviews.length === 1 ? '' : 's'}, ${reviews.filter((d) => d.review!.result === 'overturned').length} successful.` : ''}</p>
    ${wrong.length ? `<ul class="plain">${wrong.map(line).join('')}</ul>` : ''}</div>`;
}

/** The report after a match: the story, who stood out on both sides, and the chance to follow up on theirs. `extra` is the development (and any other) news. */
export function reportHtml(s: Season, f: Fixture, opts: { title: string; venue: string; extra: string; fresh: boolean }): string {
  const r = f.result!;
  const my = f.home === s.managed ? 0 : 1, opp = [f.home, f.away][1 - my];
  const lines = impacts(r);
  const won = r.winner === my, lost = r.winner >= 0 && !won;
  // Player of the match: someone from the winning side unless another was well clear.
  const pom = [...lines].sort((a, b) => b.score * (b.team === r.winner ? 1.25 : 1) - a.score * (a.team === r.winner ? 1.25 : 1))[0];
  const side = (i: 0 | 1) => { const t = [f.home, f.away][i]; return `<span class="side" style="--team:${sideOf(t).colour}">${badge(t, 'lg')}<b>${esc(name(t))}</b><span class="rscore">${r.innings.filter((x) => x.battingTeam === i).map((x) => `${x.runs}${x.wickets < 10 ? `/${x.wickets}` : ''}${x.declared ? 'd' : ''}`).join(' & ') || '-'}</span></span>`; };
  const find = (n: string) => s.squads[opp]?.players.find((p) => p.name === n);
  const theirs = lines.filter((l) => l.team === 1 - my);
  const row = (l: Line) => {
    const p = find(l.name);
    if (!p) return '';
    return `<tr><td><button class="pl" data-rpl="${opp}|${esc(l.name)}">${esc(displayName(p))}</button><span class="role">${esc(p.role.label)}, age ${p.age}</span></td>${posTd(p)}<td data-v="${l.score}"><b>${esc(lineText(l))}</b></td><td class="r">${caText(s, opp, p)}</td><td data-v="${contractRank(s, p.id)}">${isFinalYear(s, p.id) ? '<b>Final season</b>' : esc(contractText(s, p.id).split(', ')[1] ?? '-')}</td><td class="acts">${playerTools(s, opp, p.id, true)}</td></tr>`;
  };
  const head = `<thead><tr><th>Player</th>${POS_TH}<th data-dir="desc">This match</th><th class="r" data-name="Current ability">CA</th><th title="Sorts by when it ends, then salary">Contract</th><th></th></tr></thead>`;
  const scout = s.scouting && opp < STATES.length ? `<div class="card" style="--team:${sideOf(opp).colour}"><h2>${icon('eye')}Who hurt you: ${esc(name(opp))}</h2><p class="muted small">Playing them has narrowed the ranges you see. Add anyone you like to your shortlist${scoutsUnlocked(s.year) ? ', or send a scout for the full picture' : '. Scouts can be hired after your first season'}.</p>
      <div class="scroll"><table class="sheet contracts" data-sorts="report">${head}<tbody>${theirs.slice(0, 4).map(row).join('')}</tbody></table></div><details><summary>The rest of their side</summary><table class="sheet contracts" data-sorts="report">${head}<tbody>${theirs.slice(4).map(row).join('')}</tbody></table></details></div>`
    : `<div class="card"><h2>${icon('star')}Their best</h2><ul class="plain">${theirs.slice(0, 4).map((l) => `<li><b>${esc(l.name)}</b> ${esc(lineText(l))}</li>`).join('')}</ul></div>`;
  const rows = f.test ? [] : table(s);
  const round = f.test || f.final ? [] : s.fixtures.filter((x) => x.round === f.round && x !== f && x.result);
  const pts = (i: 0 | 1) => { const b = r.bonus[i]; return (r.tie ? 3 : r.winner === -1 ? 1 : r.winner === i ? 6 : 0) + b.bat + b.bowl; };
  return `<header class="top" style="--team:${sideOf(s.managed).colour}"><div><p class="kicker">${esc(opts.title)} &middot; ${esc(opts.venue)}</p><h1>${r.tie ? 'Match tied' : won ? 'You won' : lost ? 'You lost' : 'Match drawn'}</h1></div><button class="go" id="reportDone">${opts.fresh ? 'Continue' : 'Back'}</button></header>
  <div class="wrap report"><div class="card next"><div class="fixture">${side(0)}<span class="vsx">v</span>${side(1)}</div><p class="tossres">${esc(r.text)}.</p>
      ${pom ? `<p>${icon('star')}<b>Player of the match: ${esc(pom.name)}</b> (${esc(sideOf([f.home, f.away][pom.team]).short)}), ${esc(lineText(pom))}</p>` : ''}
      ${gateLine(s, f)}${f.test || f.final ? '' : `<p class="muted">You took ${pts(my).toFixed(2)} points from the match (${r.bonus[my].bat.toFixed(2)} batting bonus, ${r.bonus[my].bowl.toFixed(1)} bowling bonus). ${esc(name(opp))} took ${pts((1 - my) as 0 | 1).toFixed(2)}.</p>`}</div>
    <div class="grid2"><div class="card"><h2>${icon('users')}Your best</h2><ul class="plain">${lines.filter((l) => l.team === my).slice(0, 5).map((l) => `<li><button class="pl" data-rpl="${s.managed}|${esc(l.name)}">${esc(l.name)}</button> ${esc(lineText(l))}</li>`).join('')}</ul></div>
      <div class="card"><h2>${icon('table')}Scorecards</h2>${r.innings.map((x, i) => scorecard(f, x, i)).join('')}</div></div>
    ${umpiresHtml(r)}${scout}${opts.extra}
    ${rows.length ? `<div class="grid2"><div class="card"><h2>${icon('table')}Table</h2><table class="sheet league"><tbody>${rows.map((x, i) => `<tr class="${x.team === s.managed ? 'me' : ''}"><td class="pos" style="--team:${sideOf(x.team).colour}">${i + 1}</td><td>${esc(name(x.team))}</td><td class="r">${x.played}</td><td class="r"><b>${x.points.toFixed(2)}</b></td></tr>`).join('')}</tbody></table></div>
      <div class="card"><h2>${icon('calendar')}${round.length ? 'Around the grounds' : 'What\u2019s next'}</h2>${round.length ? `<ul class="plain">${round.map((x) => `<li><b>${esc(name(x.home))} v ${esc(name(x.away))}</b>, ${esc(GROUNDS[x.ground].city)}<br><span class="muted">${esc(x.result!.text)}</span></li>`).join('')}</ul>` : `<p class="muted">${f.final ? 'That\u2019s the season. The summary is next.' : 'The other results come next.'}</p>`}</div></div>` : ''}
    <div class="bar"><button class="go" data-reportdone>${opts.fresh ? 'Continue' : 'Back'}</button></div></div>`;
}

// ---------------------------------------------------------------- the end of the season
const LEDGER_LABELS: Record<LedgerKind, string> = { grant: 'State grant', prize: 'Prize money', gate: 'Gate takings', staff: 'Coaches\u2019 and scouts\u2019 wages', marketing: 'Marketing', ground: 'The ground and pitch', places: 'Extra staff places', wages: 'Moved to the wage budget', other: 'Other' };
/** Coaches and scouts who go when the season ends, unless they get a new contract. */
const staffEnding = (s: Season) => [...(s.coaching?.coaches ?? []), ...(s.scouting?.scouts ?? [])].filter((x) => needsDeal(s, x.deal));
export function summaryHtml(s: Season): string {
  const me = s.managed, state = me < STATES.length;
  const places = finalPlaces(s);
  const stats = [...seasonStats(s).values()];
  const top = <K>(list: PlayerSeasonStats[], f: (x: PlayerSeasonStats) => K extends never ? never : number, n = 1) => [...list].sort((a, b) => f(b) - f(a)).slice(0, n);
  const value = (x: PlayerSeasonStats) => x.bat.runs + 22 * x.bowl.wickets;
  const mine = stats.filter((x) => x.team === me);
  const who = (x: PlayerSeasonStats) => `<b>${esc(x.name)}</b> ${badge(x.team)}`;
  const runs = (x: PlayerSeasonStats) => `${x.bat.runs} runs at ${x.bat.average?.toFixed(1) ?? '-'}`, wkts = (x: PlayerSeasonStats) => `${x.bowl.wickets} wickets at ${x.bowl.average?.toFixed(1) ?? '-'}`;
  const award = (label: string, x: PlayerSeasonStats | undefined, text: (x: PlayerSeasonStats) => string) => (x ? `<div class="award"><span>${label}</span><div>${who(x)}</div><small>${text(x)}</small></div>` : '');
  const both = (x: PlayerSeasonStats) => [x.bat.runs ? `${x.bat.runs} runs` : '', x.bowl.wickets ? `${x.bowl.wickets} wickets` : ''].filter(Boolean).join(', ');
  const league = stats.filter((x) => x.team < STATES.length);
  const squad = state ? s.squads[me].players : [];
  const improved = squad.map((p) => ({ p, d: p.ca - (p.dev?.caStart ?? p.ca) })).filter((x) => x.d > 0).sort((a, b) => b.d - a.d).slice(0, 5);
  const matches = s.fixtures.filter((f) => f.result && involves(f, me));
  const rec = matches.reduce((a, f) => { const i = f.home === me ? 0 : 1, w = f.result!.winner; a[w === -1 ? 'd' : w === i ? 'w' : 'l']++; return a; }, { w: 0, l: 0, d: 0 });
  const rows = table(s);
  const place = places[me];
  const ending = state ? squad.filter((p) => isFinalYear(s, p.id)).sort((a, b) => b.ca - a.ca) : [];
  const mineOut = state ? preContracts(s) : [];
  const has = (p: Player) => s.market!.offers.find((o) => o.team === me && o.playerId === p.id);
  const bare = ending.filter((p) => !has(p));
  // The year's money, added up by what it was for.
  const money0 = Object.entries(LEDGER_LABELS).map(([kind, text]) => ({ text, amount: (s.finance?.ledger ?? []).filter((l) => l.year === (s.year ?? 1) && (l.kind ?? 'other') === kind).reduce((n, l) => n + l.amount, 0) })).filter((l) => l.amount);
  const tests = s.intl && me === AUS_TEAM ? [...seasonStats(testView(s)).values()].filter((x) => x.team === AUS_TEAM) : [];
  const nextName = s.startYear ? seasonLabel(s.startYear + 1) : `season ${(s.year ?? 1) + 1}`;
  return `<header class="top" style="--team:${sideOf(me).colour}"><div><p class="kicker">${badge(me)} ${esc(seasonName(s, s.year ?? 1).replace(/^s/, 'S'))} summary</p><h1>${s.champion === me ? 'Sheffield Shield champions' : state ? `You finished ${ordinal(place)}` : 'The year in review'}</h1></div><button id="sumBack">${icon('back')}Overview</button></header>
  <div class="wrap report"><div class="grid2">
    <div class="card next" style="--team:${sideOf(s.champion!).colour}"><h2>${icon('cup')}${esc(name(s.champion!))} won the Shield</h2>
      ${state ? `<p>Your record: <b>${rec.w}</b> won, <b>${rec.l}</b> lost, <b>${rec.d}</b> drawn or tied.</p>` : s.intl!.series.filter((x) => x.year === (s.year ?? 1)).map((x) => `<p>${esc(x.name)}: <b>${esc(x.text)}</b>.</p>`).join('')}
      <table class="sheet league"><thead><tr><th>#</th><th>Team</th><th class="r">W</th><th class="r">L</th><th class="r">D</th><th class="r">Pts</th></tr></thead><tbody>${rows.map((x, i) => `<tr class="${x.team === me ? 'me' : ''}"><td class="pos" style="--team:${sideOf(x.team).colour}">${i + 1}</td><td>${esc(name(x.team))}${s.champion === x.team ? ` ${icon('cup', 'Champions')}` : ''}</td><td class="r">${x.won}</td><td class="r">${x.lost}</td><td class="r">${x.drawn}</td><td class="r"><b>${x.points.toFixed(2)}</b></td></tr>`).join('')}</tbody></table></div>
    <div class="card"><h2>${icon('star')}Shield awards</h2><div class="awards">${award('Player of the season', top(league, value)[0], both)}${award('Most runs', top(league, (x) => x.bat.runs)[0], runs)}${award('Most wickets', top(league, (x) => x.bowl.wickets)[0], wkts)}</div>
      ${state ? `<h2 style="margin-top:14px">Your side</h2><div class="awards">${award('Your player of the season', top(mine, value)[0], both)}${award('Your top scorer', top(mine, (x) => x.bat.runs)[0], runs)}${award('Your top wicket taker', top(mine, (x) => x.bowl.wickets)[0], wkts)}</div>
        ${improved.length ? `<h3>Most improved</h3><ul class="plain">${improved.map(({ p, d }) => `<li><b>${esc(p.name)}</b> <span class="muted">age ${p.age}</span> CA ${p.ca - d} \u2192 <b>${p.ca}</b> <span class="up">+${d}</span></li>`).join('')}</ul>` : ''}`
      : tests.length ? `<h2 style="margin-top:14px">Your Test side</h2><div class="awards">${award('Most Test runs', top(tests, (x) => x.bat.runs)[0], runs)}${award('Most Test wickets', top(tests, (x) => x.bowl.wickets)[0], wkts)}</div>` : ''}</div></div>
    ${state && s.finance ? `<div class="grid2 snug"><div class="card"><h2>${icon('chart')}Money <span class="muted small">${cashText(s.finance.cash)} in the bank</span></h2>${money0.length ? `<table class="sheet"><tbody>${money0.map((l) => `<tr><td>${esc(l.text)}</td><td class="r ${l.amount < 0 ? 'worse' : 'better'}">${l.amount < 0 ? '\u2212' : '+'}${money(Math.abs(l.amount))}</td></tr>`).join('')}</tbody></table>` : ''}<p class="muted small">Spend it on the Finance tab: next season\u2019s wages, the home pitch, the ground, or places for coaches and scouts.</p><div class="bar small"><button data-sumtab="finance">Open Finance</button></div></div>
      <div class="card"><h2>${icon('swap')}Contracts to settle</h2><p class="muted small">This is the last chance to make, match or raise an offer. Everyone decides when you go into the off-season.</p>
        ${ending.length ? `<ul class="plain offers">${ending.map((p) => { const o = has(p); return `<li><span><b>${esc(p.name)}</b> <span class="muted">CA ${p.ca}, ${o ? `your offer ${money(o.salary)}, ${plural(o.years, 'year')}` : 'no offer from you'}</span></span>${offerState(s, p)}</li>`; }).join('')}</ul>` : '<p>None of your players are out of contract.</p>'}
        ${staffEnding(s).length ? `<p class="warnline">${staffEnding(s).map((x) => esc(x.name)).join(', ')} will leave your staff without a new contract. Talk to ${staffEnding(s).length === 1 ? 'them' : 'each of them'} first.</p><div class="bar small">${s.coaching?.coaches.some((x) => needsDeal(s, x.deal)) ? '<button data-sumtab="coaches">Open Coaches</button>' : ''}${s.scouting?.scouts.some((x) => needsDeal(s, x.deal)) ? '<button data-sumtab="scouting">Open Scouting</button>' : ''}</div>` : ''}
        ${youthEnding(s, me).length ? `<h3>Youth contracts ending</h3><p class="muted small">No offer means they go. Make one on the Finance tab.</p><ul class="plain offers">${youthEnding(s, me).map((p) => { const o = has(p); return `<li><span><b>${esc(p.name)}</b> <span class="muted">CA ${p.ca}, PA ${span(paRange(p))}, ${o ? `your offer ${money(o.salary)}, ${plural(o.years, 'year')}` : 'no offer from you'}</span></span>${offerState(s, p)}</li>`; }).join('')}</ul>` : ''}
        ${mineOut.length ? `<h3>Your offers elsewhere</h3><ul class="plain offers">${mineOut.map((o) => { const p = findAnyone(s, o.playerId)!; return `<li><span>${badge(teamOf(s, p.id))} <b>${esc(p.name)}</b> <span class="muted">${money(o.salary)}</span></span>${offerState(s, p)}</li>`; }).join('')}</ul>` : ''}</div></div>` : ''}
    <div class="card"><h2>${icon('calendar')}Next: ${state ? 'the off-season' : esc(nextName)}</h2><p>${state ? `Contracts are decided, players finish their training and turn a year older, and some veterans retire. Then the window opens for ${WINDOW_WEEKS} weeks: sign free agents before ${esc(nextName)} begins.` : 'Everyone turns a year older, some veterans retire, players change states, and every country finds new players.'}</p>
      ${bare.length ? `<p class="warnline">${plural(bare.length, 'player')} out of contract ${bare.length === 1 ? 'has' : 'have'} no offer from you and will leave.</p>` : ''}
      <div class="bar"><button class="go" id="nextSeason" ${bare.length ? `data-ask="${bare.length}"` : ''}>${icon('star')}${state ? 'Go into the off-season' : `Start ${esc(nextName)}`}</button>${bare.length ? '<button data-sumtab="finance">Sort out contracts first</button>' : ''}</div></div></div>`;
}
void modeOf;
