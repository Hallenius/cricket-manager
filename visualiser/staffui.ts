// Contracts with coaches and scouts: the terms on their card, and the talks
// over a new one. Shown on the Coaches tab and with the scouts.
import { type CoachArea, type Season, type StaffKind, type StaffPerson, MIN_STAFF_WAGE, STAFF_YEARS, STATES, findStaff, luredBy, money, needsDeal, offerStaff, releaseStaff, staffBlock, startTalks, talkOf } from '../src/engine/index.ts';

const esc = (s: string) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const ref = (p: StaffPerson) => `${p.kind}|${esc(p.id)}`;
/** A skill as a whole number (it's kept to a tenth). */
export const skillText = (n: number): string => String(Math.round(n));

/** "$75k a season, two more seasons", for someone on the staff. */
export function dealLine(s: Season, p: StaffPerson): string {
  if (!p.deal) return '';
  const left = p.deal.until - (s.year ?? 1);
  const when = left <= 0 ? '<b class="warn">final season</b>' : `${left} more season${left === 1 ? '' : 's'}`;
  return `<p class="small"><b>${money(p.deal.salary)}</b> a season, ${when}.${p.deal.next === undefined ? '' : ` <span class="better">Then ${money(p.deal.next)} for ${STAFF_YEARS} more.</span>`}</p>`;
}

/** What the manager can do about someone: offer a job, open talks, or make the next offer. */
export function staffActions(s: Season, kind: StaffKind, id: string): string {
  const p = findStaff(s, kind, id);
  if (!p) return '';
  const t = talkOf(s, id);
  if (t?.state === 'walked') return `<p class="talk small"><q>${esc(t.said)}</q> <span class="muted">No more talks this season.</span></p>`;
  if (p.status === 'mine' && !needsDeal(s, p.deal)) return '';
  const block = staffBlock(s, p);
  if (block) return `<span class="muted small">${esc(block)}</span>`;
  if (p.status === 'ownRetiree') return `<button class="go" data-staffoffer="${ref(p)}" data-pay="${MIN_STAFF_WAGE}">Offer ${money(MIN_STAFF_WAGE)}</button>`;
  if (!t) {
    const rival = luredBy(s, p);
    return `${p.status === 'mine' && rival !== undefined ? `<p class="small warnline">${esc(STATES[rival].name)} want them.</p>` : ''}<button class="go" data-stafftalk="${ref(p)}">${p.status === 'mine' ? 'Talk about a new contract' : 'Open talks'}</button>`;
  }
  return `<div class="talk"><p class="small"><q>${esc(t.said)}</q></p><p class="small">Asking for <b>${money(t.ask)}</b> a season, for ${STAFF_YEARS} seasons. <span class="muted">Patience: ${t.patience >= 3 ? 'plenty' : t.patience === 2 ? 'wearing thin' : 'last chance'}.</span></p>
    <div class="offerform"><label>Your offer ($k)<input type="number" min="${MIN_STAFF_WAGE}" max="400" step="5" value="${t.ask}" data-staffpay="${ref(p)}"></label><button class="go" data-staffoffer="${ref(p)}">Offer</button></div></div>`;
}

/** What came of the last talks, kept for one redraw by whoever draws the page. */
export interface StaffNote { text: string; bad: boolean }
export function wireStaff(el: HTMLElement, h: { season(): Season; save(s: Season): void; redraw(note: StaffNote): void }): void {
  const split = (v: string): [StaffKind, string] => { const [k, ...rest] = v.split('|'); return [k as StaffKind, rest.join('|')]; };
  const area = (id: string) => [...el.querySelectorAll<HTMLSelectElement>('[data-offer-area]')].find((x) => x.dataset.offerArea === id)?.value as CoachArea | undefined;
  const after = (r: ReturnType<typeof offerStaff>, name: string, agreed: string) => {
    if (r.season !== h.season()) h.save(r.season);
    h.redraw(r.error ? { text: r.error, bad: true } : r.outcome === 'agreed' ? { text: agreed, bad: false } : r.outcome === 'walked' ? { text: `${name} turned you down.`, bad: true } : { text: '', bad: false });
  };
  el.querySelectorAll<HTMLElement>('[data-stafftalk]').forEach((b) => b.addEventListener('click', () => { const [k, id] = split(b.dataset.stafftalk!), p = findStaff(h.season(), k, id); if (p) after(startTalks(h.season(), k, id), p.name, ''); }));
  el.querySelectorAll<HTMLElement>('[data-staffoffer]').forEach((b) => b.addEventListener('click', () => {
    const [k, id] = split(b.dataset.staffoffer!), p = findStaff(h.season(), k, id);
    if (!p) return;
    const pay = Number(b.dataset.pay ?? [...el.querySelectorAll<HTMLInputElement>('[data-staffpay]')].find((x) => x.dataset.staffpay === b.dataset.staffoffer)?.value);
    after(offerStaff(h.season(), k, id, pay, area(id)), p.name, p.status === 'mine' ? `${p.name} has agreed a new contract.` : `${p.name} has joined your staff for ${STAFF_YEARS} seasons.`);
  }));
  el.querySelectorAll<HTMLElement>('[data-staffrelease]').forEach((b) => b.addEventListener('click', () => {
    const [k, id] = split(b.dataset.staffrelease!), p = findStaff(h.season(), k, id);
    if (!p) return;
    if (b.dataset.confirm !== '1') { b.dataset.confirm = '1'; const owed = h.season().market?.paidYear === (h.season().year ?? 1) ? 0 : p.deal?.salary ?? 0; b.textContent = owed ? `Pay them ${money(owed)} and release? Click again` : 'Click again to release'; return; }
    h.save(releaseStaff(h.season(), k, id));
    h.redraw({ text: `${p.name} has left your staff.`, bad: false });
  }));
}
/** The release button on a staff card. */
export const releaseButton = (kind: StaffKind, id: string): string => `<button data-staffrelease="${kind}|${esc(id)}">Release</button>`;
