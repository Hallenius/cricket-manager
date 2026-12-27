// The Finance tab: the bank balance and where it's heading, ticket prices and
// crowds, marketing, the ground, and the home pitch editor.
import { icon } from './icons.ts';
import {
  AFFLUENCE, CAMPAIGNS, DEFAULT_PRICE, GRANT, GROUNDS, MAX_PRICE, NEW_SOIL_COST, PRIZES, RECIPE_COST, SOILS, STADIUM_LEVELS, STADIUM_WORDS, STATES,
  affluenceOf, buy, campaignBlock, crowdFor, designOf, groundFor, homeToCome, interestWord, modeOf, money, nativeSoil, ordinal, outlook, pitchCost, pitchFeel, pitchOpen, preparePitchAs, priceOf,
  renovate, renovationCost, runCampaign, seasonLabel, setPrice, sideOf, stadiumLevel, surfaceFrom, usualDesign, youthLean,
  type CampaignId, type Fixture, type PitchDesign, type Purchase, type Season, type SoilId, type SpendResult,
} from '../src/engine/index.ts';

const esc = (s: string) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const num = (n: number) => n.toLocaleString('en-AU');
/** "$640k", or "\u2212$40k" when it's owed. */
export const cashText = (n: number): string => `${n < 0 ? '\u2212' : ''}${money(Math.abs(n))}`;
const signed = (n: number) => `${n < 0 ? '\u2212' : '+'}${money(Math.abs(n))}`;
const pct = (n: number) => `${n < 0 ? '\u2212' : '+'}${Math.round(Math.abs(n) * 100)}%`;
const seasonName = (s: Season, year: number) => (s.startYear ? seasonLabel(s.startYear + year - (s.year ?? 1)) : `Season ${year}`);
const badge = (t: number) => `<span class="badge" style="--team:${sideOf(t).colour}">${sideOf(t).short}</span>`;
const yearOf = (s: Season) => s.year ?? 1;

// ---------------------------------------------------------------- the bank
function bankCard(s: Season): string {
  const f = s.finance!, o = outlook(s), over = s.market?.paidYear === yearOf(s);
  const row = (label: string, n: number, sub = '') => `<tr><td>${label}${sub ? ` <span class="muted small">${sub}</span>` : ''}</td><td class="r ${n < 0 ? 'worse' : 'better'}">${signed(n)}</td></tr>`;
  const lines = f.ledger.slice(-9).reverse().map((l) => `<tr><td class="muted small">${esc(seasonName(s, l.year))}</td><td>${esc(l.text)}</td><td class="r ${l.amount < 0 ? 'worse' : 'better'}">${signed(l.amount)}</td></tr>`).join('');
  return `<div class="card bank"><div class="bankhead"><div class="balance"><span>${icon('cup')}Money in the bank</span><b class="${f.cash < 0 ? 'worse' : ''}">${cashText(f.cash)}</b><small>${f.cash < 0 ? 'Overdrawn: you can\u2019t buy anything until it\u2019s paid off.' : 'Yours to spend on anything on this page.'}</small></div>
      <div class="tiles">${[['In this season', o.in ? signed(o.in) : money(0), o.in ? 'better' : ''], ['Out this season', o.out ? signed(-o.out) : money(0), o.out ? 'worse' : ''], ...(over ? [] : [['Expected at season\u2019s end', cashText(o.end), o.end < 0 ? 'worse' : '']])].map(([l, v, c]) => `<div class="stile"><span>${l}</span><b class="${c}">${v}</b></div>`).join('')}</div></div>
    <div class="grid2 snug bankrows"><div><h3>${over ? 'The season is settled' : 'Still to come this season'}</h3>${over ? '<p class="muted small">The grant, prize money and staff wages have all been paid. What\u2019s left carries over.</p>' : `<table class="sheet"><tbody>${row('State grant', o.grant)}${row('Prize money', o.prize, `for finishing ${ordinal(o.place)}`)}${o.matches ? row('Gate takings', o.gates, `about, from ${o.matches} home match${o.matches === 1 ? '' : 'es'}`) : ''}${o.staff ? row('Coaches\u2019 and scouts\u2019 wages', -o.staff) : ''}</tbody></table>`}
      <p class="muted small">Every state gets a ${money(GRANT)} grant after the final. Prize money: ${PRIZES.map((p, i) => `${ordinal(i + 1)} ${money(p)}`).join(', ')}. Players\u2019 wages come out of the salary cap below, not from here.</p></div>
      <div><h3>Latest money in and out</h3>${lines ? `<table class="sheet"><tbody>${lines}</tbody></table>` : '<p class="muted small">Nothing yet. The first money arrives after your first home match.</p>'}</div></div></div>`;
}

// ---------------------------------------------------------------- crowds
const WEALTH = ['', 'careful with money', 'fairly well off', 'well off'];
/** What a price would mean at the next home match. */
function priceLine(s: Season, price: number): string {
  const next = homeToCome(s)[0];
  if (!next) return '<p class="muted small">No home matches left this season. The price carries over to the next.</p>';
  const c = crowdFor(s, next, { price }), usual = crowdFor(s, next, { price: DEFAULT_PRICE });
  const change = usual.day ? c.day / usual.day - 1 : 0;
  return `<div class="tiles"><div class="stile"><span>Expected crowd a day</span><b>${num(c.day)}</b></div><div class="stile"><span>Gate for the match</span><b>${money(c.revenue)}</b></div><div class="stile"><span>Against a $${DEFAULT_PRICE} ticket</span><b class="${change < -0.005 ? 'worse' : change > 0.005 ? 'better' : ''}">${Math.abs(change) < 0.005 ? 'Same' : pct(change)}</b></div></div>
    <p class="small">${price > DEFAULT_PRICE ? `About <b>${num(c.pricedOut)}</b> people a day stay away because of the price.` : price < DEFAULT_PRICE ? 'Cheaper tickets bring a few more people in. A bigger crowd lifts your players a little.' : 'The usual price around the states.'}</p>`;
}
function crowdCard(s: Season): string {
  const f = s.finance!, next = homeToCome(s)[0], aff = affluenceOf(s.managed);
  const c = next && crowdFor(s, next);
  const gates = f.gates.slice(-6).reverse();
  return `<div class="card"><h2>${icon('users')}Crowds and tickets</h2>
    <div class="meter" role="img" aria-label="Interest in the side ${Math.round(f.interest)} of 100"><span>Interest in the side: <b>${interestWord(f.interest)}</b></span><i><em style="width:${Math.round(f.interest)}%"></em></i></div>
    <p class="muted small">Winning, quick scoring, sixes, hundreds, big hauls and close finishes all raise it. Dull cricket and defeats let it slip.</p>
    <label class="price" for="ticket"><span>Day ticket: <b id="ticketNow">$${f.price}</b></span><input type="range" id="ticket" min="0" max="${MAX_PRICE}" step="1" value="${f.price}"></label>
    <div id="priceLine">${priceLine(s, f.price)}</div>
    <p class="muted small">${esc(STATES[s.managed].name)} crowds are ${WEALTH[aff]} (${aff} of 3 for affluence)${aff === 3 ? ', so they\u2019ll put up with dearer tickets better than most' : aff === 1 ? ', so dearer tickets put them off quickly' : ''}. Members and children get in free.</p>
    ${c && c.because.length ? `<h3>Next at home: ${esc(STATES[next.away]?.name ?? '')}</h3><ul class="plain because">${c.because.map((x) => `<li><span>${esc(x.text)}</span><b class="${x.by < 0 ? 'worse' : 'better'}">${pct(x.by)}</b></li>`).join('')}</ul>` : ''}
    ${gates.length ? `<h3>Your last home matches</h3><table class="sheet"><thead><tr><th>Against</th><th class="r">A day</th><th class="r">Match</th><th class="r">Ticket</th><th class="r">Gate</th></tr></thead><tbody>${gates.map((g) => `<tr><td>${badge(g.opponent)}</td><td class="r">${num(g.day)}</td><td class="r">${num(g.total)}</td><td class="r">$${g.price}</td><td class="r"><b>${money(g.revenue)}</b></td></tr>`).join('')}</tbody></table>` : ''}</div>`;
}

// ---------------------------------------------------------------- things to spend on
const buyButton = (attr: string, label: string, cost: number, cash: number) => `<button ${attr} data-label="${label}: ${money(cost)}" ${cost > cash ? 'disabled title="You can\u2019t afford it yet"' : ''}>${label}: ${money(cost)}</button>`;
function marketingCard(s: Season): string {
  const f = s.finance!, next = homeToCome(s)[0];
  return `<div class="card"><h2>${icon('flag')}Marketing</h2><p class="muted small">Campaigns run until the end of the season, so the earlier you buy one the more it\u2019s worth.</p>
    <div class="shop">${(Object.keys(CAMPAIGNS) as CampaignId[]).map((id) => { const c = CAMPAIGNS[id], block = campaignBlock(s, id); return `<div class="slot"><b>${esc(c.name)}</b><p class="small">${esc(c.text)}${id === 'push' && next ? ` <span class="muted">Next: ${esc(STATES[next.away].name)}.</span>` : ''}</p><div class="bar">${block ? `<span class="${block === 'Running' ? 'better' : 'muted'} small">${block === 'Running' ? '\u2713 Running' : block}</span>` : buyButton(`data-campaign="${id}"`, 'Buy', c.cost, f.cash)}</div></div>`; }).join('')}</div></div>`;
}
function groundCard(s: Season): string {
  const f = s.finance!, level = stadiumLevel(f.stadium), cost = renovationCost(f.stadium), g = GROUNDS[STATES[s.managed].ground];
  const drop = Math.max(1, Math.ceil((f.stadium - (level - 1)) / 0.2 - 1e-6));
  const places: { id: Purchase; title: string; now: number }[] = [{ id: 'coachSlot', title: 'Coaching places', now: s.coaching?.slots ?? 3 }, { id: 'scoutSlot', title: 'Scouting places', now: s.scouting?.slots ?? 2 }];
  return `<div class="card"><h2>${icon('home')}${esc(g.name)}</h2>
    <div class="slots two"><div class="slot"><b>Condition: ${STADIUM_WORDS[level]}</b><span class="pips" role="img" aria-label="Level ${level} of ${STADIUM_LEVELS}">${Array.from({ length: STADIUM_LEVELS }, (_, i) => `<i class="${i < level ? 'on' : ''}"></i>`).join('')}</span>
      <p class="small">A fresh ground draws more people: about 9% for each level.${level > 1 ? ` Without work it drops to level ${level - 1} in ${drop === 1 ? 'the next off-season' : `about ${drop} seasons`}.` : ''}</p>
      <div class="bar">${cost === undefined ? '<span class="better small">\u2713 As good as new</span>' : f.renovated === yearOf(s) ? '<span class="muted small">Renovated this season</span>' : buyButton('data-renovate', level === STADIUM_LEVELS ? 'Freshen up' : `Renovate to level ${level + 1}`, cost, f.cash)}</div></div>
      ${places.map((x) => { const price = priceOf(s, x.id); return `<div class="slot"><b>${x.title}: ${x.now}</b><p class="small">Room for one more ${x.id === 'coachSlot' ? 'coach' : 'scout'}.</p><div class="bar">${price === undefined ? '<span class="muted small">Nothing more to add</span>' : buyButton(`data-buy="${x.id}"`, 'Add one', price, f.cash)}</div></div>`; }).join('')}</div></div>`;
}

// ---------------------------------------------------------------- the pitch editor
/** The recipe being tried out, until it's paid for. */
let draft: { key: string; d: PitchDesign } | null = null;
const draftOf = (s: Season): PitchDesign => { const key = `${s.seed}-${s.managed}-${yearOf(s)}`; if (draft?.key !== key) draft = { key, d: { ...designOf(s) } }; return draft.d; };
const SETTINGS: { key: 'grass' | 'moisture' | 'rolling'; label: string; low: string; high: string }[] = [
  { key: 'grass', label: 'Grass length', low: 'Shaved', high: 'Long' }, { key: 'moisture', label: 'Moisture', low: 'Bone dry', high: 'Damp' }, { key: 'rolling', label: 'Rolling', low: 'Light', high: 'Heavy' },
];
const YOUTH_LABEL = { batter: 'batters', pace: 'quicks', spin: 'spinners' } as const;
function youthLine(p: Parameters<typeof youthLean>[0]): string {
  const b = youthLean(p).boost;
  const good = (Object.keys(b) as (keyof typeof b)[]).filter((k) => b[k] >= 1).sort((x, y) => b[y] - b[x]);
  return good.length ? `Youngsters who grow up on it: slightly better ${good.map((k) => YOUTH_LABEL[k]).join(' and ')} than other states.` : 'Youngsters who grow up on it: an even mix.';
}
function pitchPreview(s: Season, d: PitchDesign): string {
  const p = surfaceFrom(s.managed, d), now = pitchFeel(surfaceFrom(s.managed, designOf(s))), f = pitchFeel(p), cost = pitchCost(s, d);
  const bars = ([['pace', 'Pace and bounce'], ['seam', 'Help for the seamers'], ['spin', 'Turn later on'], ['batting', 'Ease of batting']] as const).map(([k, l]) => `<div class="meter"><span>${l}</span><i><em style="width:${Math.round(f[k] * 100)}%"></em>${cost ? `<u style="left:${Math.round(now[k] * 100)}%"></u>` : ''}</i></div>`).join('');
  return `${bars}${cost ? '<p class="muted small">The line marks how your pitch plays now.</p>' : ''}<p class="small">${youthLine(p)}</p>`;
}
const pitchButton = (s: Season, d: PitchDesign) => { const c = pitchCost(s, d); return c ? buyButton('id="pitchGo"', d.soil === designOf(s).soil ? 'Prepare it this way' : 'Relay the square', c, s.finance!.cash) : '<span class="muted small">This is your pitch now.</span>'; };
function pitchCard(s: Season): string {
  const open = pitchOpen(s), d = open ? draftOf(s) : designOf(s), own = nativeSoil(s.managed);
  const level = (v: number) => (v < 0.2 ? 0 : v < 0.4 ? 1 : v < 0.6 ? 2 : v < 0.8 ? 3 : 4);
  const word = ['very low', 'low', 'medium', 'high', 'very high'];
  if (!open) return `<div class="card"><h2>${icon('field')}Home pitch <span class="muted small">${icon('lock')}Set for this season</span></h2>
    <p>${SOILS[d.soil].name}. Grass ${word[level(d.grass)]}, moisture ${word[level(d.moisture)]}, rolling ${word[level(d.rolling)]}.</p><div class="pitchfeel">${pitchPreview(s, d)}</div><p class="muted small">You can change it before the first match of next season.</p></div>`;
  return `<div class="card"><h2>${icon('field')}Home pitch editor <span class="muted small">Open until your first match</span></h2>
    <p class="muted small">New settings cost ${money(RECIPE_COST)}. Different soil means digging up the square, for ${money(NEW_SOIL_COST)} more. It stays this way until you change it, and the weather still has its say.</p>
    <div class="grid2 snug"><div><div class="soils" role="group" aria-label="Soil">${(Object.keys(SOILS) as SoilId[]).map((id) => `<button data-soil="${id}" aria-pressed="${d.soil === id}"><b>${SOILS[id].name}${id === own ? ' <span class="muted">(local)</span>' : ''}</b><span>${SOILS[id].text}</span></button>`).join('')}</div>
      ${SETTINGS.map((x) => `<label class="price"><span>${x.label}</span><input type="range" data-pitch="${x.key}" min="5" max="90" step="5" value="${Math.round(d[x.key] * 100)}"><small><span>${x.low}</span><span>${x.high}</span></small></label>`).join('')}
      <div class="bar small"><button id="pitchUsual">Usual ${esc(GROUNDS[STATES[s.managed].ground].city)} pitch</button><button id="pitchNow">Undo changes</button></div></div>
      <div><h3>How it will play</h3><div class="pitchfeel" id="pitchFeel">${pitchPreview(s, d)}</div><div class="bar" id="pitchBuy">${pitchButton(s, d)}</div></div></div></div>`;
}

/** The top of the Finance tab: the bank first, then the ways money comes in and goes out. `wages` is the wage budget card. */
export const moneyHtml = (s: Season, wages: string): string => `${bankCard(s)}<div class="grid2 snug"><div>${crowdCard(s)}${wages}</div><div>${marketingCard(s)}${groundCard(s)}</div></div>${pitchCard(s)}`;

/** `done` saves a result (or shows its error) and draws the page again. */
export function wireMoney(el: HTMLElement, season: () => Season, done: (r: SpendResult, ok: string, focus?: string) => void): void {
  const on = (sel: string, fn: (b: HTMLElement) => void) => el.querySelectorAll<HTMLElement>(sel).forEach((b) => b.addEventListener('click', () => fn(b)));
  /** Spending takes a second click. */
  const twice = (b: HTMLElement, go: () => void) => {
    if (b.dataset.confirm === '1') return go();
    b.dataset.confirm = '1'; b.textContent = 'Click again to pay';
    b.addEventListener('blur', () => { b.dataset.confirm = ''; b.textContent = b.dataset.label ?? ''; }, { once: true });
  };
  const ticket = el.querySelector<HTMLInputElement>('#ticket');
  ticket?.addEventListener('input', () => { el.querySelector('#ticketNow')!.textContent = `$${ticket.value}`; el.querySelector('#priceLine')!.innerHTML = priceLine(season(), Number(ticket.value)); });
  ticket?.addEventListener('change', () => done({ season: setPrice(season(), Number(ticket.value)) }, `Day tickets are now $${ticket.value}.`, '#ticket'));
  on('[data-campaign]', (b) => twice(b, () => done(runCampaign(season(), b.dataset.campaign as CampaignId), `${CAMPAIGNS[b.dataset.campaign as CampaignId].name}: paid for and running.`)));
  on('[data-renovate]', (b) => twice(b, () => done(renovate(season()), 'The ground has been renovated.')));
  on('[data-buy]', (b) => twice(b, () => done(buy(season(), b.dataset.buy as Purchase), 'Place added.')));
  // The pitch: try things out for free, pay once.
  const redraw = () => {
    const s = season(), d = draftOf(s);
    el.querySelectorAll<HTMLElement>('[data-soil]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.soil === d.soil)));
    el.querySelectorAll<HTMLInputElement>('[data-pitch]').forEach((i) => { i.value = String(Math.round(d[i.dataset.pitch as 'grass'] * 100)); });
    el.querySelector('#pitchFeel')!.innerHTML = pitchPreview(s, d);
    el.querySelector('#pitchBuy')!.innerHTML = pitchButton(s, d);
    wireGo();
  };
  const wireGo = () => on('#pitchGo', (b) => twice(b, () => { const r = preparePitchAs(season(), draftOf(season())); draft = r.error ? draft : null; done(r, 'The groundstaff are on to it: your new pitch is ready for the season.'); }));
  on('[data-soil]', (b) => { draftOf(season()).soil = b.dataset.soil as SoilId; redraw(); });
  el.querySelectorAll<HTMLInputElement>('[data-pitch]').forEach((i) => i.addEventListener('input', () => { draftOf(season())[i.dataset.pitch as 'grass'] = Number(i.value) / 100; redraw(); }));
  on('#pitchUsual', () => { Object.assign(draftOf(season()), usualDesign(season().managed)); redraw(); });
  on('#pitchNow', () => { draft = null; redraw(); });
  wireGo();
}

// ---------------------------------------------------------------- around the game
/** The expected crowd, for the next match card and match day (home matches only). */
export function crowdLine(s: Season, f: Fixture): string {
  if (!s.finance || f.test || f.home !== s.managed) return '';
  const c = crowdFor(s, f);
  return `Expected crowd: about <b>${num(c.day)}</b> a day at $${c.price}, for a ${money(c.revenue)} gate.`;
}
/** The crowd that came, for the match report. */
export function gateLine(s: Season, f: Fixture): string {
  const g = s.finance?.gates.find((x) => x.fixture === f.id && x.year === yearOf(s));
  return g ? `<p>${icon('users')}<b>${num(g.total)}</b> came over the match, about ${num(g.day)} a day. The gate was worth <b>${money(g.revenue)}</b>.</p>` : '';
}
/** What the manager's own pitch is like, if it isn't the ground's usual one. */
export const ownPitch = (s: Season, f: Fixture): string => (groundFor(s, f) === GROUNDS[f.ground] ? '' : `Your own pitch: ${SOILS[designOf(s).soil].name.toLowerCase()}, prepared to your recipe.`);
