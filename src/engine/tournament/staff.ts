/**
 * Coaches' and scouts' contracts.
 *
 * - Everyone on the staff signs for STAFF_YEARS seasons. A player who retires
 *   at your own club stays on for the minimum wage. Anyone from another club,
 *   a retiree or a coach they employ, has to be talked round: they name a figure, you
 *   make offers, and they come down a little each time until they agree or lose
 *   patience.
 * - Skill (a coach's `skill`, a scout's `judgement`) creeps up every season,
 *   quicker for those with more to learn. It decides how much good they do and what they can ask for.
 * - In the last season of a contract it can be renewed. They'll want a rise, a
 *   bigger one the better they've become, and more again if another club is after them.
 *   Without a new deal by the end of the season they go: a coach to another state.
 * - The other states have coaches too (`rivalStaff`), for the manager to approach.
 *
 * Money is in thousands of dollars, a season.
 */
import { clamp } from '../physics/math.ts';
import { createRng, deriveSeed } from '../physics/rng.ts';
import { withDevelopment } from '../players/development.ts';
import { type Archetype, generatePlayer } from '../players/generate.ts';
import { type Coach, type CoachArea, areaOf, candidateFrom, coachesUnlocked, emptyStaff, freeAreas, offerCoachJob } from './coaches.ts';
import type { MarketNews } from './contracts.ts';
import { GRANT, PRIZES, book } from './finances.ts';
import { australianName } from './names.ts';
import { type Scout, offerScoutJob, scoutsUnlocked } from './scouting.ts';
import { type Season, STATES } from './shield.ts';

export const MIN_STAFF_WAGE = 40;
export const STAFF_YEARS = 3;
/** Coaches at each of the other states. */
const RIVAL_COACHES = 2;
/** Skill of staff hired before skill was kept. */
export const USUAL_SKILL = 12;
/** An offer below this share of what they want costs a lot of goodwill. */
const INSULT = 0.75;
const PATIENCE = 3;

export type StaffKind = 'coach' | 'scout';
export interface StaffDeal {
  salary: number; since: number;
  /** The last season it covers. */
  until: number;
  /** Agreed for the next contract, when this one runs out. */
  next?: number;
}
/** Talks over a contract: they last until the season ends. */
export interface StaffTalk {
  ask: number;
  /** The least they would take (never shown). */
  floor: number;
  patience: number;
  state: 'open' | 'walked' | 'agreed';
  said: string;
}
/** How someone stands: on your staff, retired (from your club or another), or working for a rival. */
export interface StaffPerson { kind: StaffKind; id: string; name: string; team: number; skill: number; status: 'mine' | 'ownRetiree' | 'retiree' | 'rival'; deal?: StaffDeal }

const yearOf = (s: Season) => s.year ?? 1;
const round5 = (n: number) => Math.round(n / 5) * 5;
/** What someone this good is paid. */
export const staffWorth = (skill: number): number => round5(MIN_STAFF_WAGE + 2.2 * Math.max(0, skill - 6) ** 1.6);

export function findStaff(s: Season, kind: StaffKind, id: string): StaffPerson | undefined {
  const base = (x: { id: string; name: string; team: number }, skill: number) => ({ kind, id: x.id, name: x.name, team: x.team, skill });
  const mine = kind === 'coach' ? s.coaching?.coaches.find((c) => c.id === id) : s.scouting?.scouts.find((c) => c.id === id);
  if (mine) return { ...base(mine, 'judgement' in mine ? mine.judgement : mine.skill ?? USUAL_SKILL), status: 'mine', deal: mine.deal };
  const cand = kind === 'coach' ? s.coaching?.candidates.find((c) => c.id === id) : s.scouting?.candidates.find((c) => c.id === id);
  if (cand) return { ...base(cand, 'judgement' in cand ? cand.judgement : cand.skill ?? USUAL_SKILL), status: cand.team === s.managed ? 'ownRetiree' : 'retiree' };
  const rival = kind === 'coach' ? s.rivalStaff?.find((c) => c.id === id) : undefined;
  return rival && { ...base(rival, rival.skill ?? USUAL_SKILL), team: rival.employer!, status: 'rival', deal: rival.deal };
}
export const staffWages = (s: Season): number => [...(s.coaching?.coaches ?? []), ...(s.scouting?.scouts ?? [])].reduce((n, x) => n + (x.deal?.salary ?? 0), 0);
/** Is this the last season of their contract, with nothing agreed for the next? */
export const needsDeal = (s: Season, d: StaffDeal | undefined): boolean => !!d && d.until <= yearOf(s) && d.next === undefined;
export const talkOf = (s: Season, id: string): StaffTalk | undefined => s.talks?.[id];
/** The state trying to lure one of your people away in the last season of their contract, if any is. */
export function luredBy(s: Season, p: StaffPerson): number | undefined {
  if (p.status !== 'mine' || !needsDeal(s, p.deal)) return undefined;
  const r = createRng(deriveSeed(s.seed, `lure-${yearOf(s)}-${p.id}`));
  if (r.next() >= clamp((p.skill - 9) * 0.1, 0, 0.85)) return undefined;
  const others = STATES.map((_, t) => t).filter((t) => t !== s.managed);
  return others[Math.floor(r.next() * others.length) % others.length];
}

/** Why the manager can't take on (or renew) this person now, if they can't. */
export function staffBlock(s: Season, p: StaffPerson): string | undefined {
  const year = yearOf(s);
  if (!s.finance) return 'Only state sides hire staff.';
  if (p.kind === 'coach' ? !coachesUnlocked(year) : !scoutsUnlocked(year)) return 'You can hire after your first season.';
  if (p.status === 'mine') return p.deal && p.deal.next !== undefined ? 'A new contract is agreed.' : needsDeal(s, p.deal) ? undefined : `Under contract for ${p.deal!.until - year} more season${p.deal!.until - year === 1 ? '' : 's'}.`;
  if (p.kind === 'coach') {
    const st = s.coaching ?? emptyStaff();
    if (s.scouting?.scouts.some((x) => x.id === p.id)) return 'Scouting for you.';
    if (st.coaches.length >= st.slots) return 'No free place.';
    if (!freeAreas(st).length) return 'Every area has a coach.';
  } else {
    if (s.coaching?.coaches.some((x) => x.id === p.id)) return 'Coaching for you.';
    if (s.scouting!.scouts.length >= s.scouting!.slots) return 'No free place.';
  }
  return undefined;
}
/** Can the club pay this on top of everyone else at the end of the season? Counted on the grant and the smallest prize. */
const canPay = (s: Season, extra: number): boolean => s.finance!.cash + (s.market?.paidYear === yearOf(s) ? 0 : GRANT + PRIZES[PRIZES.length - 1] - staffWages(s)) - extra >= 0;
const TOO_DEAR = 'The board won\u2019t sign that off: you couldn\u2019t be sure of paying it.';

/** The figure someone names when talks begin. */
function openingAsk(s: Season, p: StaffPerson): StaffTalk {
  const r = createRng(deriveSeed(s.seed, `talk-${yearOf(s)}-${p.id}`));
  const mood = 0.95 + 0.2 * r.next(), give = 0.86 + 0.1 * r.next();
  const worth = staffWorth(p.skill) * mood;
  const lure = luredBy(s, p);
  let ask = p.status === 'rival' ? worth * 1.25 : worth;
  let said = `I\u2019d want a contract that matches what I bring.`;
  if (p.status === 'rival') said = `I\u2019m happy at ${STATES[p.team].name}. It would take a good offer.`;
  if (p.status === 'mine') {
    // Always a rise, and the market rate if that's more.
    ask = Math.max(worth, p.deal!.salary * 1.08 + 3) * (lure === undefined ? 1 : 1.15);
    said = lure === undefined ? 'I\u2019ve enjoyed it here. I\u2019d like a rise for the next three years.' : `${STATES[lure].name} have been in touch, so you\u2019ll have to do better than that.`;
  }
  ask = Math.max(MIN_STAFF_WAGE, Math.ceil(ask / 5) * 5);
  return { ask, floor: Math.max(p.status === 'mine' ? p.deal!.salary : MIN_STAFF_WAGE, ask * give), patience: PATIENCE, state: 'open', said };
}
const withTalk = (s: Season, id: string, t: StaffTalk): Season => ({ ...s, talks: { ...s.talks, [id]: t } });

export interface StaffResult { season: Season; error?: string; /** What came of it. */ outcome?: 'talking' | 'agreed' | 'walked' }
/** Sit down with someone. A retiree from another club may not want the job at all. */
export function startTalks(s: Season, kind: StaffKind, id: string): StaffResult {
  const p = findStaff(s, kind, id);
  const block = p ? staffBlock(s, p) : 'They\u2019ve gone.';
  if (!p || block) return { season: s, error: block };
  if (talkOf(s, id)) return { season: s };
  const talk = openingAsk(s, p);
  if (p.status === 'retiree') {
    const c = (kind === 'coach' ? s.coaching!.candidates : s.scouting!.candidates).find((x) => x.id === id)!;
    if (createRng(deriveSeed(s.seed, `${kind}-keen-${yearOf(s)}-${id}`)).next() >= c.accept) return { season: withTalk(s, id, { ...talk, state: 'walked', said: 'Thanks, but it isn\u2019t for me.' }), outcome: 'walked' };
  }
  return { season: withTalk(s, id, talk), outcome: 'talking' };
}

/** Put them on the staff, or extend their contract. */
function sign(s: Season, p: StaffPerson, salary: number, area?: CoachArea): Season {
  const year = yearOf(s);
  const deal: StaffDeal = { salary, since: year, until: year + STAFF_YEARS - 1 };
  if (p.status === 'mine') {
    const renew = <T extends { id: string; deal?: StaffDeal }>(x: T): T => (x.id === p.id ? { ...x, deal: { ...x.deal!, next: salary } } : x);
    return p.kind === 'coach' ? { ...s, coaching: { ...s.coaching!, coaches: s.coaching!.coaches.map(renew) } } : { ...s, scouting: { ...s.scouting!, scouts: s.scouting!.scouts.map(renew) } };
  }
  if (p.kind === 'scout') {
    // They've agreed terms, so the job offer itself can't be turned down.
    const keen = { ...s, scouting: { ...s.scouting!, candidates: s.scouting!.candidates.map((c) => (c.id === p.id ? { ...c, accept: 1 } : c)) } };
    const out = offerScoutJob(keen, p.id).season;
    return { ...out, scouting: { ...out.scouting!, scouts: out.scouting!.scouts.map((x) => (x.id === p.id ? { ...x, deal } : x)) } };
  }
  const st = s.coaching ?? emptyStaff();
  if (p.status === 'rival') {
    const { employer: _e, ...c } = s.rivalStaff!.find((x) => x.id === p.id)!;
    return { ...s, rivalStaff: s.rivalStaff!.filter((x) => x.id !== p.id), coaching: { ...st, coaches: [...st.coaches, { ...c, area: area!, hired: year, deal }] } };
  }
  const { staff } = offerCoachJob({ ...st, candidates: st.candidates.map((c) => (c.id === p.id ? { ...c, accept: 1 } : c)) }, p.id, area!, s.seed, year);
  return { ...s, coaching: { ...staff, coaches: staff.coaches.map((c) => (c.id === p.id ? { ...c, deal } : c)) } };
}

/** Make someone an offer (three seasons, at this much a season). Your own retirees take the minimum wage. */
export function offerStaff(s0: Season, kind: StaffKind, id: string, salary: number, area?: CoachArea): StaffResult {
  const p = findStaff(s0, kind, id);
  const block = p ? staffBlock(s0, p) : 'They\u2019ve gone.';
  if (!p || block) return { season: s0, error: block };
  if (kind === 'coach' && p.status !== 'mine' && (!area || !freeAreas(s0.coaching ?? emptyStaff()).includes(area))) return { season: s0, error: 'That area already has a coach.' };
  // A renewal is paid for by next season's money.
  const afford = (pay: number) => p.status === 'mine' || canPay(s0, pay);
  if (p.status === 'ownRetiree') {
    if (!afford(MIN_STAFF_WAGE)) return { season: s0, error: TOO_DEAR };
    const c = (kind === 'coach' ? s0.coaching!.candidates : s0.scouting!.candidates).find((x) => x.id === id)!;
    if (c.status !== 'open') return { season: s0, error: 'You\u2019ve already asked them.' };
    // Loyal or not, retirement appeals to some.
    const r = kind === 'coach' ? offerCoachJob(s0.coaching!, id, area!, s0.seed, yearOf(s0)) : offerScoutJob(s0, id);
    if (!r.accepted) return { season: 'staff' in r ? { ...s0, coaching: r.staff } : r.season, outcome: 'walked' };
    return { season: sign(s0, p, MIN_STAFF_WAGE, area), outcome: 'agreed' };
  }
  const opened = startTalks(s0, kind, id);
  const s = opened.season, t = talkOf(s, id)!;
  if (t.state !== 'open') return { season: s, error: t.state === 'walked' ? `${p.name} won\u2019t talk any more this season.` : 'That\u2019s already agreed.' };
  const pay = Math.round(salary);
  if (!Number.isFinite(pay) || pay < MIN_STAFF_WAGE) return { season: s, error: `The minimum wage for staff is $${MIN_STAFF_WAGE}k.` };
  if (!afford(pay)) return { season: s, error: TOO_DEAR };
  if (pay >= t.floor) return { season: withTalk(sign(s, p, Math.min(pay, Math.max(t.ask, t.floor)), area), id, { ...t, state: 'agreed', said: 'Deal.' }), outcome: 'agreed' };
  const patience = t.patience - (pay < t.ask * INSULT ? 2 : 1);
  if (patience <= 0) return { season: withTalk(s, id, { ...t, patience: 0, state: 'walked', said: 'We\u2019re too far apart. I\u2019m done talking.' }), outcome: 'walked' };
  // They meet you part of the way, but never go below what they'd take.
  const ask = Math.max(Math.ceil(t.floor / 5) * 5, round5(t.ask - 0.35 * (t.ask - pay)));
  const said = pay < t.ask * INSULT ? 'That\u2019s nowhere near it.' : 'You\u2019re getting closer. I could come down a little.';
  return { season: withTalk(s, id, { ...t, patience, ask: Math.min(t.ask, ask), said }), outcome: 'talking' };
}

/** Let someone go. They're paid to the end of the season. */
export function releaseStaff(s: Season, kind: StaffKind, id: string): Season {
  const p = findStaff(s, kind, id);
  if (p?.status !== 'mine') return s;
  const out = kind === 'coach' ? { ...s, coaching: { ...s.coaching!, coaches: s.coaching!.coaches.filter((c) => c.id !== id) } } : { ...s, scouting: { ...s.scouting!, scouts: s.scouting!.scouts.filter((c) => c.id !== id) } };
  const owed = s.market?.paidYear === yearOf(s) ? 0 : p.deal?.salary ?? 0;
  return owed ? book(out, `${p.name} released: wages owed`, -owed, 'staff') : out;
}

// ---------------------------------------------------------------- the years go by
/** A season's experience: about a third of a point for someone ordinary, less for someone already good. */
export const seasoned = (skill: number, r: number): number => Math.min(20, Math.round(10 * (skill + (20 - skill) * 0.035 * (0.6 + 0.8 * r))) / 10);

const KINDS: Archetype[] = ['opener', 'middleOrder', 'strokeMaker', 'fast', 'fastMedium', 'offSpin', 'legSpin', 'keeper'];
/** A coach for another state: somebody who retired a few years ago. */
function rivalCoach(s: Season, team: number, seed: number): Coach {
  const rng = createRng(seed);
  const p = withDevelopment(generatePlayer(KINDS[Math.floor(rng.next() * KINDS.length) % KINDS.length], seed, { ca: Math.round(112 + 28 * rng.next()), age: 34 + Math.floor(rng.next() * 5), name: australianName(rng) }), seed);
  const { accept: _a, status: _s, ...c } = candidateFrom(p, team, s.managed, seed);
  const year = yearOf(s), left = Math.floor(rng.next() * STAFF_YEARS);
  const skill = clamp((c.skill ?? 10) + 1 + Math.round(rng.next() * 4), 8, 18);
  return { ...c, id: `coach-${seed}`, skill, area: areaOf(c.specialty, p) ?? 'batting', hired: year, employer: team, deal: { salary: staffWorth(skill), since: year + left - STAFF_YEARS + 1, until: year + left } };
}
function fillRivals(s: Season, have: Coach[]): Coach[] {
  const out = [...have];
  STATES.forEach((st, t) => {
    if (t === s.managed) return;
    for (let i = out.filter((c) => c.employer === t).length; i < RIVAL_COACHES; i++) out.push(rivalCoach(s, t, deriveSeed(s.seed, `rival-coach-${yearOf(s)}-${st.id}-${i}`)));
  });
  return out;
}
/** Contracts for staff hired before there were any, and coaches for the other states. */
export function ensureStaff(s: Season): Season {
  if (!s.finance) return s;
  const year = yearOf(s), deal: StaffDeal = { salary: MIN_STAFF_WAGE, since: year, until: year + STAFF_YEARS - 1 };
  let out = s;
  if (s.coaching?.coaches.some((c) => !c.deal)) out = { ...out, coaching: { ...s.coaching, coaches: s.coaching.coaches.map((c) => (c.deal ? c : { ...c, skill: c.skill ?? USUAL_SKILL, deal })) } };
  if (s.scouting?.scouts.some((c) => !c.deal)) out = { ...out, scouting: { ...s.scouting, scouts: s.scouting.scouts.map((c) => (c.deal ? c : { ...c, deal })) } };
  return s.rivalStaff ? out : { ...out, rivalStaff: fillRivals(s, []) };
}

/**
 * Into the next season (`s0` is the one just finished): everyone gets a little
 * better, new contracts start, and those without one go.
 */
export function rolloverStaff(s0: Season): { coaches: Coach[]; scouts: Scout[]; rivals: Coach[]; news: MarketNews[] } {
  const year = yearOf(s0), next: Season = { ...s0, year: year + 1 };
  const news: MarketNews[] = [];
  const roll = (id: string) => createRng(deriveSeed(s0.seed, `staff-${year}-${id}`)).next();
  const dealOn = (d: StaffDeal): StaffDeal => (d.until <= year ? { salary: d.next!, since: year + 1, until: year + STAFF_YEARS } : d);
  const stays = (x: { deal?: StaffDeal }) => !needsDeal(s0, x.deal);
  const coaches: Coach[] = [], scouts: Scout[] = [];
  const rivals = (s0.rivalStaff ?? []).filter((c) => roll(`${c.id}-goes`) >= 0.1)
    .map((c) => { const skill = seasoned(c.skill ?? USUAL_SKILL, roll(c.id)); return { ...c, skill, deal: c.deal!.until <= year ? { salary: staffWorth(skill), since: year + 1, until: year + STAFF_YEARS } : c.deal }; });
  for (const c of s0.coaching?.coaches ?? []) {
    const skill = seasoned(c.skill ?? USUAL_SKILL, roll(c.id));
    if (stays(c)) { coaches.push({ ...c, skill, deal: c.deal && dealOn(c.deal) }); continue; }
    const p = findStaff(s0, 'coach', c.id)!;
    const others = STATES.map((_, t) => t).filter((t) => t !== s0.managed);
    const to = luredBy(s0, p) ?? others[Math.floor(roll(`${c.id}-to`) * others.length) % others.length];
    rivals.push({ ...c, skill, employer: to, hired: year + 1, deal: { salary: Math.max(c.deal!.salary, staffWorth(skill)), since: year + 1, until: year + STAFF_YEARS } });
    news.push({ text: `Your coach ${c.name} has left for ${STATES[to].name}: their contract ran out.`, tone: 'bad' });
  }
  for (const x of s0.scouting?.scouts ?? []) {
    if (stays(x)) scouts.push({ ...x, judgement: seasoned(x.judgement, roll(x.id)), deal: x.deal && dealOn(x.deal) });
    else news.push({ text: `Your scout ${x.name} has left: their contract ran out.`, tone: 'bad' });
  }
  return { coaches, scouts, rivals: s0.finance ? fillRivals(next, rivals) : [], news };
}
