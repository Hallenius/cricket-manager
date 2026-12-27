// The second XI's screens: the squad with its season figures and promote
// buttons, its results, and a short card for the overview.
import {
  LAST_YOUTH_AGE, ROOKIE_SALARY, SENIOR_CEILING, STATES, battingRating, bowlingRating, displayName, money, paRange, promoteBlock, secondBatAvg, secondBowlAvg, sendBlock, sentDown, isFinalYear, playedShare,
  type Player, type Season, type SecondResult, type SecondStats,
} from '../src/engine/index.ts';
import { icon } from './icons.ts';
import { POS_TH, posTd } from './sorttable.ts';
import { handLabel } from './stats.ts';

export interface SecondUi { open: string | null; note: string }
const esc = (s: string) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const one = (v: number | null | undefined) => (v === null || v === undefined ? '-' : v.toFixed(1));

/** Round, opponent, result and the best of our performances. */
function resultLine(s: Season, r: SecondResult): string {
  const us = r.home === s.managed ? 0 : 1, them = STATES[us ? r.home : r.away];
  const tag = r.winner < 0 ? 'D' : r.winner === us ? 'W' : 'L';
  const score = (side: number) => r.innings.filter((i) => i.side === side).map((i) => `${i.runs}${i.wickets < 10 ? `/${i.wickets}` : ''}${i.declared ? 'd' : ''}`).join(' & ');
  return `<li><span class="form ${tag.toLowerCase()}">${tag}</span> <b>R${r.round}</b> ${us ? 'at' : 'v'} ${esc(them.name)}: ${esc(score(us))} v ${esc(score(1 - us))}. <span class="muted">${esc(r.text)}.${r.best[us].length ? ` Best: ${r.best[us].map(esc).join(', ')}.` : ''}</span></li>`;
}
const mine = (s: Season) => (s.second?.results ?? []).filter((r) => r.home === s.managed || r.away === s.managed);

/** The last result, for the overview. */
export function secondCard(s: Season): string {
  const last = mine(s).at(-1);
  if (!last) return '';
  return `<div class="card"><h2>${icon('up')}Second XI</h2><ul class="plain">${resultLine(s, last)}</ul><div class="bar small"><button data-second>${icon('users')}See the second XI</button></div></div>`;
}

/** First-squad players in the second XI for game time, and the way to send more. */
function downCard(s: Season, live: boolean): string {
  const down = sentDown(s, s.managed), side = s.second!.sides[s.managed];
  const share = (p: Player) => playedShare(s, s.managed, p);
  // The ones who play least first.
  const free = s.squads[s.managed].players.filter((p) => !down.includes(p) && !sendBlock(s, s.managed, p.id)).sort((a, b) => (share(a) ?? 1) - (share(b) ?? 1) || a.ca - b.ca);
  const line = (p: Player) => {
    const x = side.stats[p.id];
    const f = x ? `${x.matches} match${x.matches === 1 ? '' : 'es'}${x.inns ? `, ${x.runs} runs at ${one(secondBatAvg(x))}` : ''}${x.balls ? `, ${x.wickets} wickets at ${one(secondBowlAvg(x))}` : ''}` : 'yet to play for them this season';
    return `<li><span><button class="pl" data-cpl="${p.id}">${esc(displayName(p))}</button> <span class="muted">CA ${p.ca}, ${esc(p.role.label.toLowerCase())}: ${f}</span></span><button data-back="${p.id}" ${live ? 'disabled' : ''}>Bring back</button></li>`;
  };
  return `<div class="card"><h2>${icon('down')}Sent down from the first squad</h2>
    <p class="muted small">Give someone you aren\u2019t using a game. They find form and keep developing, but can\u2019t play for the first XI until you bring them back. Their contract carries on, and players in their final season still notice they aren\u2019t getting first XI cricket. Everyone comes back at the end of the season.</p>
    ${down.length ? `<ul class="plain offers">${down.map(line).join('')}</ul>` : '<p class="muted">Nobody at the moment.</p>'}
    ${live ? '<p class="muted small">Finish your match before moving players.</p>' : free.length ? `<div class="offerform"><label>Send down<select id="sendWho">${free.map((p) => `<option value="${p.id}">${esc(p.name)} (CA ${p.ca}${share(p) === null ? '' : `, played ${Math.round(share(p)! * 100)}%`})</option>`).join('')}</select></label><button id="sendGo">Send to the second XI</button></div>` : '<p class="muted small">Nobody else can go down right now.</p>'}</div>`;
}

export function secondHtml(s: Season, ui: SecondUi, detail: (p: Player) => string, youth: string, live: boolean): string {
  const side = s.second?.sides[s.managed];
  if (!side) return '';
  const results = mine(s);
  // Before the first match of a season, last season's figures are what there is to go on.
  const old = !results.length;
  const figures = (p: Player): SecondStats | undefined => (old ? side.last : side.stats)[p.id];
  const block = promoteBlock(s, s.managed);
  const players = [...side.players].sort((a, b) => Number(a.age > LAST_YOUTH_AGE) - Number(b.age > LAST_YOUTH_AGE) || b.ca - a.ca);
  const short = 11 - side.players.length;
  const row = (p: Player) => {
    const x = figures(p), [lo, hi] = paRange(p), d = p.ca - (p.dev?.caStart ?? p.ca);
    const old1 = p.age > LAST_YOUTH_AGE;
    const tag = old1 ? 'Older club player' : p.age === LAST_YOUTH_AGE ? isFinalYear(s, p.id) ? 'Youth contract ends this season' : 'Last season on a youth contract' : '';
    return `<tr><td><button class="pl" data-secpl="${p.id}" aria-expanded="${ui.open === p.id}">${esc(displayName(p))}</button><span class="role">${esc(p.role.label)}</span><span class="role">${esc(handLabel(p))}</span>${tag ? `<span class="role${old1 ? '' : ' warnline'}">${tag}</span>` : ''}</td>${posTd(p)}
      <td class="r">${p.age}</td><td class="r">${battingRating(p).toFixed(1)}</td><td class="r">${bowlingRating(p).toFixed(1)}</td><td class="r" data-v="${p.ca}"><b>${p.ca}</b>${d ? `<span class="${d > 0 ? 'up' : 'down'}">${d > 0 ? '\u25B2' : '\u25BC'}${Math.abs(d)}</span>` : ''}</td><td class="r">${lo === hi ? lo : `${lo}-${hi}`}</td>
      <td class="r">${x?.matches ?? '-'}</td><td class="r">${x?.runs ?? '-'}</td><td class="r">${one(x && secondBatAvg(x))}</td><td class="r">${x?.inns ? `${x.hs}${x.hsNotOut ? '*' : ''}` : '-'}</td><td class="r">${x ? `${x.hundreds}/${x.fifties}` : '-'}</td>
      <td class="r">${x?.balls ? x.wickets : '-'}</td><td class="r">${one(x && secondBowlAvg(x))}</td><td class="r">${x?.wickets ? `${x.bestW}/${x.bestR}` : '-'}</td>
      <td><button data-promote="${p.id}" ${block ? `disabled title="${esc(block)}"` : ''}>Promote</button></td></tr>
      ${ui.open === p.id ? `<tr><td colspan="16">${detail(p)}</td></tr>` : ''}`;
  };
  return `<div class="card"><h2>${esc(STATES[s.managed].name)} second XI</h2>
    ${ui.note ? `<p class="up" role="status"><b>${esc(ui.note)}</b></p>` : ''}
    <p class="muted">Your grade side. Most won\u2019t make it, so look for the few who can: potential, and who is making runs or taking wickets. They develop faster here than on your first squad\u2019s bench. A new intake arrives each off-season, and youth contracts end after the season in which a player is ${LAST_YOUTH_AGE}: sign them as professionals then, or let them go. The older players never get past ${SENIOR_CEILING}, but they can fill a hole.</p>
    <p class="small">Promoting someone puts them on a ${money(ROOKIE_SALARY)} rookie deal for this season and next, outside the salary cap. It ends sooner if they turn ${LAST_YOUTH_AGE + 1} first.${block ? ` <b>${esc(block)}</b>` : ''}${short > 0 ? ` ${short} place${short === 1 ? ' is' : 's are'} empty until the next intake.` : ''}</p>
    <div class="scroll"><table class="sheet squad" data-sorts="second"><thead><tr><th>Player</th>${POS_TH}<th class="r" data-dir="asc">Age</th><th class="r" title="Batting rating">Bat</th><th class="r" title="Bowling rating">Bowl</th><th class="r">CA</th><th class="r" title="Potential ability: the coaches\u2019 estimate">PA</th><th class="r" title="Second XI matches${old ? ' last season' : ' this season'}">M</th><th class="r">Runs</th><th class="r" data-name="Batting average" title="Batting average">Avg</th><th class="r" title="Highest score">HS</th><th class="r" title="Hundreds / fifties">100/50</th><th class="r">Wkts</th><th class="r" data-name="Bowling average" title="Bowling average">Avg</th><th class="r" title="Best bowling in an innings">Best</th><th data-nosort></th></tr></thead><tbody>${players.map(row).join('')}</tbody></table></div>
    <p class="muted small">Figures are from second XI matches ${old ? 'last season' : 'this season'} and don\u2019t count as first-class.</p></div>
    ${youth}${downCard(s, live)}
    <div class="card"><h2>${icon('calendar')}Second XI results</h2>${results.length ? `<ul class="plain">${[...results].reverse().map((r) => resultLine(s, r)).join('')}</ul>` : '<p class="muted">They play the other states\u2019 second XIs in every league round. No matches yet this season.</p>'}</div>`;
}
