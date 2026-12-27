// Pre-match plans: the manager's plan for each opposition batter, set on the
// match-day screen before the toss. When the managed side bowls, a planned
// batter is attacked with the chosen type of bowling, with the chosen plan and
// field. Anything the manager orders during the match wins over these.
import { bowlerStyle, isSpin, type BowlerStyle } from '../bowling/bowler.ts';
import { BOWLING_STRATEGIES, FIELDS, type FieldChoice, type FieldName } from '../bowling/strategies.ts';
import { keeperOf, type Team } from '../players/generate.ts';
import { asBowler, bowlingRating, type Player } from '../players/player.ts';
import type { MatchState, NextOverOptions } from './match.ts';
import { battingIndex, bowlingSide, captainsBowler } from './match.ts';

/** The type of bowling to target a batter with. */
export type AttackType = 'pace' | 'swing' | 'offSpin' | 'legSpin';
export const ATTACK_LABELS: Record<AttackType, string> = { pace: 'Pace', swing: 'Swing', offSpin: 'Off spin', legSpin: 'Leg spin' };

export interface BatterPlan {
  /** Bring on this type of bowling when the batter is on strike. */
  attack?: AttackType;
  /** A bowling plan (strategy name) for bowlers of that type. */
  strategy?: string;
  /** A preset field for this batter (for bowlers of that type, or every bowler with no type). */
  field?: FieldName;
}

export interface PreMatchPlans {
  /** By batter name: the opposition's batters (keepers and all-rounders included). */
  batters: Record<string, BatterPlan>;
  /** One plan for the tail (every batter who is mainly a bowler). */
  tail?: BatterPlan;
  /** Switched off in the match: everything is done by hand. */
  off?: boolean;
}

const PACE_STYLES: BowlerStyle[] = ['fast', 'fastMedium', 'medium'];
/** The bowling styles an attack type covers. */
export const attackStyles = (a: AttackType): BowlerStyle[] => (a === 'offSpin' ? ['offSpin'] : a === 'legSpin' ? ['legSpin'] : PACE_STYLES);
const swingOf = (p: Player) => Math.max(p.bowling.outswing, p.bowling.inswing);

/** Does this player bowl the given type? (Swing needs a pace bowler who swings it.) */
export function fitsAttack(p: Player, a: AttackType): boolean {
  if (!p.role.bowling) return false;
  if (!attackStyles(a).includes(p.bowlStyle)) return false;
  return a !== 'swing' || swingOf(p) >= 11;
}

/** Bowling plans that suit an attack type, swing plans first for swing. */
export function strategiesForAttack(a: AttackType): string[] {
  const styles = attackStyles(a);
  const list = Object.values(BOWLING_STRATEGIES).filter((s) => s.styles.some((x) => styles.includes(x))).map((s) => s.name);
  if (a !== 'swing') return list;
  const swingy = (n: string) => /swing/i.test(n);
  return [...list.filter(swingy), ...list.filter((n) => !swingy(n))];
}

/** Fields that suit an attack type (pace or spin presets, plus the plan fields). */
export function fieldsForAttack(a?: AttackType): FieldName[] {
  const all = Object.keys(FIELDS) as FieldName[];
  if (!a) return all;
  const spin = a === 'offSpin' || a === 'legSpin';
  return all.filter((f) => !(spin ? f.startsWith('Pace:') : f.startsWith('Spin:')));
}

/** A tail-ender: in the side mainly as a bowler, and not the keeper. */
export function isTailEnder(p: Player, team: Team): boolean {
  return p.role.kind === 'bowler' && p.id !== keeperOf(team)?.id;
}

/** The plan for one batter of the side batting now, if any. */
export function planFor(s: MatchState, name: string): BatterPlan | undefined {
  const plans = s.prePlans;
  if (!plans || plans.off) return undefined;
  const own = plans.batters[name];
  if (own && (own.attack || own.strategy || own.field)) return own;
  const team = s.teams[battingIndex(s)];
  const p = team.players.find((q) => q.name === name);
  if (p && isTailEnder(p, team) && plans.tail && (plans.tail.attack || plans.tail.strategy || plans.tail.field)) return plans.tail;
  return undefined;
}

const plansLive = (s: MatchState) => !!s.prePlans && !s.prePlans.off && s.managed >= 0 && !s.result && !!s.innings && s.teams.indexOf(bowlingSide(s)) === s.managed;

/**
 * The bowler the plan calls for this over: for the batter on strike (or, with
 * no type set for them, the other batter), the best fresh bowler of the
 * planned type. Undefined when the captain's choice already fits, or no one
 * of that type is fit to bowl.
 */
export function plannedBowler(s: MatchState): { player: Player; batter: string; attack: AttackType } | undefined {
  if (!plansLive(s)) return undefined;
  const side = bowlingSide(s);
  const keeper = keeperOf(side)?.id;
  for (const b of s.innings.atCrease) {
    const attack = planFor(s, b.name)?.attack;
    if (!attack) continue;
    const ready = side.players.filter((p) => {
      if (p.id === s.lastBowlerId || p.id === keeper || side.bowlRoles?.[p.id] === 'none' || !fitsAttack(p, attack)) return false;
      if ((s.condition[p.id]?.energy ?? 1) < 0.6) return false;
      // Not one who has bowled himself out in his spell.
      const sp = s.spells?.[p.id];
      const cap = isSpin(p.bowlStyle) ? 14 + p.physical.stamina * 0.3 : 4 + p.physical.stamina * 0.2;
      return !(sp && sp.last >= s.matchOvers - 2 && sp.overs >= cap);
    });
    if (!ready.length) continue;
    const cap = captainsBowler(s);
    if (ready.some((p) => p.id === cap.id)) return { player: cap, batter: b.name, attack };
    const score = (p: Player) => (attack === 'swing' ? swingOf(p) + 0.3 * bowlingRating(p) : bowlingRating(p) + (attack === 'pace' ? 0.3 * p.bowling.pace : 0)) * (s.condition[p.id]?.energy ?? 1);
    const best = [...ready].sort((a, b2) => score(b2) - score(a))[0];
    return { player: best, batter: b.name, attack };
  }
  return undefined;
}

/**
 * The manager's orders with the pre-match plans filled in where the manager
 * hasn't said otherwise: the bowler (unless one was ordered), and a plan and
 * field for each planned batter against each bowler the plan covers.
 */
export function withPrePlans(s: MatchState, o: NextOverOptions): NextOverOptions {
  if (!plansLive(s)) return o;
  const side = bowlingSide(s);
  const bowling = { ...(o.bowling ?? {}) };
  if (!bowling.nextBowlerId) {
    const pb = plannedBowler(s);
    if (pb) bowling.nextBowlerId = pb.player.id;
  }
  const strategyByPair = { ...(bowling.strategyByPair ?? {}) };
  const fieldByPair: Record<string, FieldChoice> = { ...(bowling.fieldByPair ?? {}) };
  const team = s.teams[battingIndex(s)];
  for (const b of team.players) {
    const plan = planFor(s, b.name);
    if (!plan) continue;
    for (const p of side.players) {
      const fits = plan.attack ? attackStyles(plan.attack).includes(p.bowlStyle) : true;
      if (!fits) continue;
      const key = `${p.id}|${b.name}`;
      const strat = plan.strategy ? BOWLING_STRATEGIES[plan.strategy] : undefined;
      if (strat && strat.styles.includes(bowlerStyle(asBowler(p))) && !strategyByPair[key] && !strategyByPair[`*|${b.name}`]) strategyByPair[key] = strat.name;
      if (plan.field && FIELDS[plan.field] && !fieldByPair[key] && !fieldByPair[`*|${b.name}`]) fieldByPair[key] = { mode: 'preset', name: plan.field };
    }
  }
  bowling.strategyByPair = strategyByPair;
  bowling.fieldByPair = fieldByPair;
  return { ...o, bowling };
}

/** One line for the UI: "Leg spin, Spin: bat-pad trap, Spin: attacking field". */
export function describePlan(p: BatterPlan | undefined): string {
  if (!p) return '';
  return [p.attack && `Target with ${ATTACK_LABELS[p.attack].toLowerCase()}`, p.strategy, p.field && `${p.field} field`].filter(Boolean).join(', ');
}
