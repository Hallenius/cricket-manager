/**
 * Coaching staff for the manager's club.
 *
 * - Players who retire at the end of a season can be offered a coaching job.
 *   Whether they take it depends on their personality: about 70% say yes.
 *   Your own club's retirees are a little keener (Loyalty), a rival's a little
 *   less so; professional, ambitious players are keener either way.
 * - A club has 3 coaching slots (5 later). Each slot is one area: batting, pace
 *   bowling, spin bowling or fielding, one coach per area. A coach in an area
 *   speeds the growth of every attribute in it (COACH_AREA_BOOST).
 * - Each coach has a specialty: their best technical attribute as a player
 *   (ties broken at random). Players whose training covers that attribute, by
 *   their training discipline or their individual focus, grow it faster again
 *   (COACH_SPECIALTY_BOOST), whatever area the coach works in.
 * - Both boosts are for a coach of USUAL_COACH skill, and scale with skill
 *   (`coachPower`). A new coach's skill comes from their mental attributes and
 *   professionalism. Pay, contracts and coaches at other states are in staff.ts.
 * - The Coaches tab is locked in the first season: the first candidates are the
 *   players who retire at its end.
 */
import { clamp } from '../physics/math.ts';
import { createRng, deriveSeed } from '../physics/rng.ts';
import { isSpin } from '../bowling/bowler.ts';
import type { Player, Position } from '../players/player.ts';
import { getAttr, personalityLabel } from '../players/development.ts';
import { FRONT_FOOT_KEYS, BACK_FOOT_KEYS } from '../batting/skills.ts';
import { bowlingAttrsFor, positionOf } from '../players/player.ts';
import type { StaffDeal } from './staff.ts';

export type CoachArea = 'batting' | 'pace' | 'spin' | 'fielding';
export const COACH_AREAS: CoachArea[] = ['batting', 'pace', 'spin', 'fielding'];
export const COACH_AREA_LABELS: Record<CoachArea, string> = { batting: 'Batting', pace: 'Pace bowling', spin: 'Spin bowling', fielding: 'Fielding' };

/** Growth multiplier for every attribute in a coached area. */
export const COACH_AREA_BOOST = 1.15;
/** Further multiplier on a coach's specialty, for players training it. */
export const COACH_SPECIALTY_BOOST = 1.3;
/** The skill those boosts are for. */
export const USUAL_COACH = 12;
/** How much of the usual boost a coach gives: more with skill. */
export const coachPower = (skill: number | undefined): number => clamp((skill ?? USUAL_COACH) / USUAL_COACH, 0.4, 1.7);
export const areaBoost = (skill: number | undefined): number => 1 + (COACH_AREA_BOOST - 1) * coachPower(skill);
export const specialtyBoost = (skill: number | undefined): number => 1 + (COACH_SPECIALTY_BOOST - 1) * coachPower(skill);
/** Coaching slots a club starts with (and the most it can ever have). */
export const START_COACH_SLOTS = 3;
export const MAX_COACH_SLOTS = 5;

/** A retired player, as a coach or a candidate. */
export interface CoachProfile {
  id: string;
  name: string;
  /** Age when they retired. */
  age: number;
  /** The club they played for. */
  team: number;
  /** Their role as a player ("Accumulator, Swing bowler"). */
  roleLabel: string;
  kind: Player['role']['kind'];
  /** CA when they retired. */
  ca: number;
  /** Their best technical attribute, as a key ("bowl.outswing"). */
  specialty: string;
  /** Its value when they retired. */
  specialtyValue: number;
  /** Their bowling style, so bowling keys can be named. */
  bowlStyle: Player['bowlStyle'];
  personality: string;
  /** Their position as a player; missing in older saves. */
  position?: Position;
  /** How good a coach they are, 1-20: it grows slowly. Missing in older saves. */
  skill?: number;
}
export interface Coach extends CoachProfile {
  area: CoachArea; hired: number;
  /** Their contract (staff.ts). */
  deal?: StaffDeal;
  /** The state they work for, if it isn't yours. */
  employer?: number;
}
export interface CoachCandidate extends CoachProfile {
  /** Chance they say yes (hidden in the game). */
  accept: number;
  status: 'open' | 'accepted' | 'declined';
}
export interface CoachingStaff {
  slots: number;
  coaches: Coach[];
  /** This off-season's retirees, until the next season ends. */
  candidates: CoachCandidate[];
}

export const emptyStaff = (): CoachingStaff => ({ slots: START_COACH_SLOTS, coaches: [], candidates: [] });

/** The Coaches tab opens from the second season. */
export const coachesUnlocked = (year: number | undefined): boolean => (year ?? 1) >= 2;

/** Technical attributes: batting, this player's bowling and fielding (not mental or physical). */
export function technicalKeys(p: Pick<Player, 'bowlStyle'>): string[] {
  return [
    'bat.technique', 'bat.footwork',
    ...FRONT_FOOT_KEYS.map((k) => `ff.${k}`), ...BACK_FOOT_KEYS.map((k) => `bf.${k}`),
    ...bowlingAttrsFor(p.bowlStyle).map((k) => `bowl.${k}`),
    'field.catching', 'field.throwing', 'field.agility', 'field.keeping',
  ];
}

/** A player's best technical attribute, ties broken at random (seeded by the player). */
export function bestTechnical(p: Player, seed: number): { key: string; value: number } {
  const keys = technicalKeys(p);
  const top = Math.max(...keys.map((k) => getAttr(p, k)));
  const tied = keys.filter((k) => getAttr(p, k) === top);
  const pick = tied[Math.floor(createRng(deriveSeed(seed, `specialty-${p.id}`)).next() * tied.length) % tied.length];
  return { key: pick, value: top };
}

/** Which coaching area an attribute belongs to, for this player (null for mental and physical). */
export function areaOf(key: string, p: Pick<Player, 'bowlStyle'>): CoachArea | null {
  const g = key.split('.')[0];
  if (g === 'bat' || g === 'ff' || g === 'bf') return 'batting';
  if (g === 'bowl') return isSpin(p.bowlStyle) ? 'spin' : 'pace';
  if (g === 'field') return 'fielding';
  return null;
}

/** How likely a retiree is to take a coaching job: about 70% on average. */
export function acceptChance(p: Player, ownClub: boolean): number {
  const pe = p.dev?.personality;
  if (!pe) return 0.7;
  const loyal = (pe.loyalty - 11) * 0.02 * (ownClub ? 1 : -1);
  return clamp(0.68 + loyal + (pe.professionalism - 11) * 0.015 + (pe.ambition - 11) * 0.01 + (ownClub ? 0.04 : 0), 0.3, 0.95);
}

/** How good a coach a player would make: how well they read, led and worked at the game, not how well they played it. */
export function coachSkill(p: Player, seed: number): number {
  const m = p.mental, mind = (m.leadership + m.decisions + m.determination + (m.tactical ?? 10)) / 4;
  return clamp(Math.round(0.65 * mind + 0.35 * (p.dev?.personality.professionalism ?? 11) - 1.5 + 1.5 * createRng(deriveSeed(seed, `coach-skill-${p.id}`)).gauss()), 5, 17);
}

/** A retired player as a coaching candidate. */
export function candidateFrom(p: Player, team: number, managed: number, seed: number): CoachCandidate {
  const best = bestTechnical(p, seed);
  const roleLabel = [p.role.batting, p.role.bowling].filter((x) => x && !/part-time/i.test(x)).join(', ') || p.role.label;
  return {
    id: p.id, name: p.name, age: p.age, team, roleLabel, kind: p.role.kind, ca: p.ca, position: positionOf(p), specialty: best.key, specialtyValue: best.value, bowlStyle: p.bowlStyle, skill: coachSkill(p, seed),
    personality: p.dev ? personalityLabel(p.dev.personality) : 'Balanced', accept: acceptChance(p, team === managed), status: 'open',
  };
}

/** Retirees across the league, your own club's first, best first. */
export function candidatesFrom(retired: { player: Player; team: number }[], managed: number, seed: number): CoachCandidate[] {
  return retired
    .map((r) => candidateFrom(r.player, r.team, managed, seed))
    .sort((a, b) => Number(b.team === managed) - Number(a.team === managed) || b.ca - a.ca);
}

/** Areas with no coach yet. */
export const freeAreas = (st: CoachingStaff): CoachArea[] => COACH_AREAS.filter((a) => !st.coaches.some((c) => c.area === a));

/**
 * Offer a candidate a job in an area. They answer at once (seeded, so the same
 * save always gets the same answer). Needs a free slot and a free area.
 */
export function offerCoachJob(st: CoachingStaff, id: string, area: CoachArea, seed: number, year: number): { staff: CoachingStaff; accepted: boolean } {
  const c = st.candidates.find((x) => x.id === id);
  if (!c || c.status !== 'open' || st.coaches.length >= st.slots || !freeAreas(st).includes(area)) return { staff: st, accepted: false };
  const accepted = createRng(deriveSeed(seed, `coach-offer-${year}-${id}`)).next() < c.accept;
  const candidates = st.candidates.map((x) => (x.id === id ? { ...x, status: accepted ? 'accepted' as const : 'declined' as const } : x));
  const { accept: _a, status: _s, ...profile } = c;
  const coaches = accepted ? [...st.coaches, { ...profile, area, hired: year }] : st.coaches;
  return { staff: { ...st, candidates, coaches }, accepted };
}

/** Move a coach to another free area. */
export function moveCoach(st: CoachingStaff, id: string, area: CoachArea): CoachingStaff {
  if (!freeAreas(st).includes(area)) return st;
  return { ...st, coaches: st.coaches.map((c) => (c.id === id ? { ...c, area } : c)) };
}

/** Let a coach go (they don't come back). */
export const releaseCoach = (st: CoachingStaff, id: string): CoachingStaff => ({ ...st, coaches: st.coaches.filter((c) => c.id !== id) });

/** Growth multipliers that a staff gives a player's attributes, for developBlock. */
export interface CoachingBoost { areas: CoachArea[]; specialties: string[]; /** How good each coach is, in the same order. */ skills?: (number | undefined)[] }
export function coachingBoost(st: CoachingStaff | undefined): CoachingBoost | undefined {
  if (!st?.coaches.length) return undefined;
  return { areas: st.coaches.map((c) => c.area), specialties: st.coaches.map((c) => c.specialty), skills: st.coaches.map((c) => c.skill) };
}

/** The growth multiplier for one attribute: area coach, then specialty if they train it. */
export function boostFor(b: CoachingBoost | undefined, p: Pick<Player, 'bowlStyle'>, key: string, trained: boolean): number {
  if (!b) return 1;
  const area = areaOf(key, p);
  const at = area ? b.areas.indexOf(area) : -1;
  let m = at >= 0 ? areaBoost(b.skills?.[at]) : 1;
  // With two coaches who share a specialty, the better one takes it.
  if (trained) m *= Math.max(1, ...b.specialties.map((k, i) => (k === key ? specialtyBoost(b.skills?.[i]) : 1)));
  return m;
}
