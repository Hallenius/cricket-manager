// The media: the card that says the press are waiting, the press conference
// itself, the Media tab, and how morale is shown on a player.
import { icon } from './icons.ts';
import {
  answerPress, closePress, displayName, matchRecaps, newsItems, transferRumours, mediaOf, moraleOf, moraleWord, openPress, personalityLabel, pressAt, pressDue, respectWord, coachRespect, managerResults, sendAssistant, sideOf, squadMorale, squadOf,
  type Conference, type Recap, type RumourKind, type Player, type Question, type Reaction, type Season,
} from '../src/engine/index.ts';

const esc = (s: string) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

/** A player's morale as a pill. */
export function moraleTag(s: Season, p: Player): string {
  const w = moraleWord(moraleOf(s, p.id));
  return `<span class="mood ${w.tone}" title="Morale: what they make of what you say, in the press and at stumps. It carries into their form on match day, and settles back after each match.">${w.label}</span>`;
}

/** The squad's morale in a word. An average moves less than any one player, so it takes less to say so. */
const squadMood = (s: Season) => moraleWord(2 * squadMorale(s));

/** The press are waiting: for the overview, the match report and match day. Empty when there is nobody to talk to. */
export function pressCard(s: Season, opts: { only?: 'pre' | 'post'; empty?: string } = {}): string {
  const due = pressDue(s);
  if (!due || (opts.only && due.kind !== opts.only)) return opts.empty ?? '';
  const started = mediaOf(s).open?.id === due.id && pressAt(mediaOf(s).open!) !== 0;
  const opp = sideOf(due.fixture.home === s.managed ? due.fixture.away : due.fixture.home).name;
  return `<div class="card press"><h2>${icon('speech')}The press are waiting</h2>
    <p>${due.kind === 'post' ? `Reporters want your thoughts on the match against ${esc(opp)}.` : `Reporters have questions before you play ${esc(opp)}.`} <span class="muted">Your players will hear what you say.</span></p>
    <div class="bar"><button class="go" data-press>${icon('speech')}${started ? 'Go back in' : 'Face the press'}</button>${started ? '' : '<button data-pressaway title="Nothing is said, and nothing changes">Send your assistant</button>'}</div></div>`;
}

const feeling = (d: number) => (d >= 0.12 ? 'delighted' : d >= 0.05 ? 'pleased' : d > 0 ? 'quietly pleased' : d > -0.05 ? 'a bit put out' : d > -0.12 ? 'not happy' : 'furious');
function reactionHtml(q: Question, x: Reaction): string {
  const about = q.player && x.who.find((w) => w.id === q.player!.id);
  const rest = x.who.filter((w) => w !== about && Math.abs(w.delta) >= 0.03).slice(0, 3);
  const line = (w: Reaction['who'][number]) => `<li class="${w.delta > 0 ? 'good' : 'bad'}">${icon(w.delta > 0 ? 'up' : 'down')}<span><b>${esc(w.name)}</b> is ${feeling(w.delta)}.</span></li>`;
  const others = (n: number, k: 1 | -1) => n - (about && Math.sign(about.delta) === k && Math.abs(about.delta) >= 0.01 ? 1 : 0);
  const up = others(x.up, 1), down = others(x.down, -1);
  const squad = [up ? `${up} ${about ? 'teammate' : 'player'}${up === 1 ? '' : 's'} lifted` : '', down ? `${down} ${about ? 'teammate' : 'player'}${down === 1 ? '' : 's'} took it badly` : ''].filter(Boolean).join(', ');
  const none = q.player && !about ? `<li><span>${esc(q.player.name)} isn\u2019t bothered either way.</span></li>` : '';
  return `<div class="pressreact"><h3>How it went down</h3><ul class="plain">${about ? line(about) : none}${rest.map(line).join('')}
      <li><span>${squad ? `${squad}.` : 'The rest of the squad barely noticed.'}</span></li>
      ${x.standing >= 0.005 ? '<li><span>They respect you a little more for it.</span></li>' : x.standing <= -0.01 ? '<li><span>It cost you a little respect in the dressing room.</span></li>' : ''}
      ${x.stale ? '<li><span class="muted">They\u2019ve heard you say this sort of thing a lot lately, so it means less.</span></li>' : ''}</ul></div>`;
}

/** Who the question is about, so the manager can judge how he'll take it. */
function subject(s: Season, q: Question): string {
  const p = q.player && squadOf(s, s.managed).players.find((x) => x.id === q.player!.id);
  if (!p) return '';
  const form = p.role.kind === 'bowler' ? p.dev?.bowlForm ?? p.form : p.form;
  return `<p class="presswho"><b>${esc(displayName(p))}</b> <span class="muted">${esc(p.role.label)}, age ${p.age}. ${p.dev ? `Personality: ${esc(personalityLabel(p.dev.personality))}. ` : ''}Determination ${p.mental.determination}, form ${form}.</span> ${moraleTag(s, p)}</p>`;
}

export interface PressHooks {
  season(): Season;
  save(s: Season): void;
  /** Leave the room. */
  leave(): void;
}
/** The press conference: one question at a time, then the headline. */
export function mountPress(el: HTMLElement, h: PressHooks): void {
  h.save(openPress(h.season()));
  if (!mediaOf(h.season()).open) return h.leave();
  /** The question whose reaction is showing. */
  let shown = -1;
  let over: Conference | undefined;
  const draw = () => {
    const s = h.season(), c = over ?? mediaOf(s).open!;
    const at = pressAt(c), i = shown >= 0 ? shown : at < 0 ? c.questions.length - 1 : at;
    const q = c.questions[i];
    const head = `<header class="top" style="--team:${sideOf(s.managed).colour}"><div><p class="kicker">${esc(c.title)}</p><h1>Press conference</h1></div>${over ? '' : `<button id="pressBack">${icon('back')}Back</button>`}</header>`;
    if (over) {
      const m = squadMood(s);
      el.innerHTML = `${head}<div class="wrap"><div class="card presscard"><p class="cap">Tomorrow in ${esc(c.outlet ?? '')}</p><p class="headline">${esc(c.headline ?? '')}</p>
        <p>The mood in the squad: <span class="mood ${m.tone}">${m.label}</span></p>
        <div class="bar"><button class="go" id="pressDone">Done</button></div></div></div>`;
      document.getElementById('pressDone')!.addEventListener('click', () => h.leave());
      document.getElementById('pressDone')!.focus();
      return;
    }
    const answered = q.chosen !== undefined;
    el.innerHTML = `${head}<div class="wrap"><div class="card presscard">
      <p class="cap">Question ${i + 1} of ${c.questions.length} &middot; ${esc(q.reporter)}, ${esc(q.outlet)}</p>
      <p class="pressq">\u201C${esc(q.text).replace(/[\u201C]/g, '\u2018').replace(/[\u201D]/g, '\u2019')}\u201D</p>${subject(s, q)}
      ${answered ? `<div class="pressa said"><b>${esc(q.answers[q.chosen!].label)}</b><span>\u201C${esc(q.answers[q.chosen!].text)}\u201D</span></div><div role="status">${reactionHtml(q, q.reaction!)}</div>
        <div class="bar"><button class="go" id="pressNext">${at < 0 ? 'Finish' : 'Next question'}</button></div>`
        : `<div class="pressas" role="group" aria-label="Your answer">${q.answers.map((a, k) => `<button class="pressa" data-answer="${k}"><b>${esc(a.label)}</b><span>\u201C${esc(a.text)}\u201D</span></button>`).join('')}</div>`}
    </div></div>`;
    document.getElementById('pressBack')!.addEventListener('click', () => h.leave());
    el.querySelectorAll<HTMLElement>('[data-answer]').forEach((b) => b.addEventListener('click', () => {
      h.save(answerPress(h.season(), Number(b.dataset.answer)));
      shown = i;
      draw();
    }));
    const next = document.getElementById('pressNext');
    next?.addEventListener('click', () => {
      shown = -1;
      if (at < 0) { h.save(closePress(h.season())); over = mediaOf(h.season()).past.at(-1); }
      draw();
      window.scrollTo(0, 0);
    });
    (next ?? el.querySelector<HTMLElement>('[data-answer]'))?.focus({ preventScroll: true });
  };
  draw();
}

/** Make the waiting card's buttons work. */
export function wirePressCard(el: ParentNode, h: { season(): Season; save(s: Season): void; open(): void; redraw(): void }): void {
  el.querySelectorAll('[data-press]').forEach((b) => b.addEventListener('click', () => h.open()));
  el.querySelectorAll('[data-pressaway]').forEach((b) => b.addEventListener('click', () => { h.save(sendAssistant(h.season())); h.redraw(); }));
}

const RUMOUR: Record<RumourKind, [string, string]> = {
  offer: ['Offer made', 'There is a real offer on the table'], talk: ['Paper talk', 'A fair reading of the contract and the games they\u2019ve had'], gossip: ['Gossip', 'Don\u2019t bet on it'],
};
const recapHtml = (r: Recap) => `<li${r.yours ? ' class="yours"' : ''}><b>${esc(r.headline)}</b><span class="muted small">${esc(r.title)}</span><p>${esc(r.text)}</p>${r.star ? `<p class="small"><span class="muted">Best player:</span> ${esc(r.star)}</p>` : ''}${r.yours ? `<button class="linkish small" data-report="${esc(r.fixture)}">Match report</button>` : ''}</li>`;

/** Match recaps, transfer talk and other news. There whether or not the manager talks to the press. */
function newsHtml(s: Season): string {
  const [latest, ...older] = matchRecaps(s), rumours = transferRumours(s), news = newsItems(s);
  return `<div class="grid2 snug"><div class="card"><h2>${icon('flag')}Match recaps</h2>${latest ? `<h3>${esc(latest.title)}</h3><ul class="plain headlines recaps">${latest.recaps.map(recapHtml).join('')}</ul>
      ${older.map((g) => `<details class="older"><summary>${esc(g.title)}</summary><ul class="plain headlines recaps">${g.recaps.map(recapHtml).join('')}</ul></details>`).join('')}` : '<p class="muted">No matches played yet this season.</p>'}</div>
  <div><div class="card"><h2>${icon('speech')}In the news</h2>${news.length ? `<ul class="plain headlines">${news.map((n) => `<li><b>${esc(n.headline)}</b><span class="small">${esc(n.text)}</span></li>`).join('')}</ul>` : '<p class="muted">A quiet day.</p>'}</div>
    ${s.market ? `<div class="card"><h2>${icon('swap')}Transfer rumours</h2>${rumours.length ? `<ul class="plain headlines">${rumours.map((r) => `<li><span class="rumour ${r.kind}" title="${RUMOUR[r.kind][1]}">${RUMOUR[r.kind][0]}</span>${r.yours ? '<span class="rumour yours">Your player</span>' : ''}<p>${esc(r.text)}</p></li>`).join('')}</ul>` : '<p class="muted">Nobody is talking at the moment.</p>'}</div>` : ''}</div></div>`;
}

/** The Media tab: who is waiting, your headlines, the news, and how the squad feels. */
export function mediaHtml(s: Season, live: boolean): string {
  const m = mediaOf(s), players = squadOf(s, s.managed).players;
  const mine = m.past.filter((c) => c.headline).reverse();
  const moved = players.map((p) => ({ p, v: moraleOf(s, p.id) })).filter((x) => Math.abs(x.v) >= 0.15).sort((a, b) => b.v - a.v);
  const all = squadMood(s);
  const list = (xs: typeof moved) => `<ul class="plain">${xs.map(({ p }) => `<li><button class="pl" data-presspl="${esc(p.id)}">${esc(displayName(p))}</button> ${moraleTag(s, p)}</li>`).join('')}</ul>`;
  const happy = moved.filter((x) => x.v > 0), low = moved.filter((x) => x.v < 0).reverse();
  const standing = Math.min(0.97, Math.max(0.1, coachRespect(managerResults(s)) + m.standing));
  return `${live ? '' : pressCard(s, { empty: `<div class="card press"><h2>${icon('speech')}Press conferences</h2><p class="muted">Nobody is waiting for you at the moment. The press want a word before and after each of your matches.</p></div>` })}
  <div class="grid2 snug"><div class="card"><h2>${icon('speech')}Your headlines</h2>${mine.length ? `<ul class="plain headlines">${mine.map((c) => `<li><b>${esc(c.headline!)}</b><span class="muted small">${esc(c.outlet ?? '')} &middot; ${esc(c.title)}</span>
      <details><summary>What you said</summary>${c.questions.map((q) => `<p class="small"><span class="muted">${esc(q.text)}</span><br>\u201C${esc(q.answers[q.chosen!].text)}\u201D</p>`).join('')}</details></li>`).join('')}</ul>` : '<p class="muted">You haven\u2019t made the papers yet.</p>'}</div>
  <div><div class="card"><h2>${icon('users')}The dressing room</h2><p>Squad morale: <span class="mood ${all.tone}">${all.label}</span></p><p>${esc(respectWord(standing))}.</p>
      ${happy.length ? `<h3>In good spirits</h3>${list(happy.slice(0, 6))}` : ''}${low.length ? `<h3>Not happy</h3>${list(low.slice(0, 6))}` : ''}
      <p class="muted small">What you say in press conferences and team talks changes how players feel. A happy player starts a match in better form, by up to two points, and bowlers start surer of themselves. An unhappy one goes the other way. It settles back after each match. Determined and ambitious players can take a public challenge; others take it badly.</p></div></div></div>
  ${newsHtml(s)}`;
}
