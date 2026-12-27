import type { MockBatter } from '../batting/shots.ts';
import { type Bowler, type DeliveryType, bowlerStyle, bowlerTopSpeedKph, deliverySkill, isSpin } from '../bowling/bowler.ts';
import type { PlanBall } from '../bowling/strategies.ts';
import { clamp, lerp } from '../physics/math.ts';
import { createRng, deriveSeed } from '../physics/rng.ts';
import { mentalOf, mu } from '../players/mental.ts';

/**
 * Tactical awareness at work. The match throws up moments (a break coming, a
 * bowler who has lost it, a batter who hates the short ball); awareness is the
 * chance a player sees them and does the sensible thing. Without it they
 * mostly carry on as they were, and now and then get it exactly wrong.
 */

/** Chance (0-1) of reading a moment correctly. */
export const readChance = (tactical: number): number => lerp(0.08, 0.95, mu(tactical));

// ---------------------------------------------------------------- batters
export type MomentId = 'break' | 'struggling' | 'partTimer' | 'onTop' | 'newBall' | 'turning' | 'misread' | 'rush';
export interface BatterRead {
  id: MomentId;
  /** Added to the batter's aggression for the ball (+ attack, - defend). */
  delta: number;
  /** For the commentary. */
  text: string;
}
export interface BatterScene {
  /** Overs left before the break, this one included, and what it's called. */
  toBreak?: number;
  breakName?: string;
  /** The bowler: rattled, confidence and energy (0-1), and how much of a part-timer. */
  rattled: number;
  confidence: number;
  energy: number;
  partTimer: number;
  spin: boolean;
  /** Overs old. */
  ballAge: number;
  /** Dust and wear on the pitch (0-1). */
  dust: number;
}

/** What the situation really calls for, biggest first. */
export function batterMoments(c: BatterScene): BatterRead[] {
  const out: BatterRead[] = [];
  if (c.toBreak !== undefined && c.toBreak <= 3) out.push({ id: 'break', delta: c.breakName === 'stumps' ? -0.3 : -0.2, text: `Shutting up shop with ${c.breakName ?? 'the break'} close.` });
  if (c.rattled > 0.35 || c.confidence < 0.36 || c.energy < 0.5) out.push({ id: 'struggling', delta: 0.2, text: c.energy < 0.5 ? 'Sees the bowler is tiring and looks to cash in.' : 'Sees the bowler is struggling and looks to cash in.' });
  if (c.partTimer > 0.5) out.push({ id: 'partTimer', delta: 0.15, text: 'Picks this as the bowler to score off.' });
  if (c.confidence > 0.7) out.push({ id: 'onTop', delta: -0.14, text: 'Content to see off a bowler on a roll.' });
  if (!c.spin && c.ballAge < 7) out.push({ id: 'newBall', delta: -0.1, text: 'Respecting the new ball.' });
  if (c.spin && c.dust > 0.55 && c.partTimer < 0.4) out.push({ id: 'turning', delta: -0.1, text: 'Watchful against the turning ball.' });
  return out.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
}

/**
 * How a batter left to their own devices reads this over. Sees it: plays the
 * moment. Misses it: usually nothing changes, but the least aware get it
 * backwards (a slog just before stumps, a shell against a bowler there for the taking).
 */
export function readAsBatter(tactical: number, scene: BatterScene, seed: number): BatterRead | null {
  const rng = createRng(deriveSeed(seed, 'moment'));
  const seen = rng.next() < readChance(tactical), wrong = rng.next(), dull = 1 - mu(tactical);
  const all = batterMoments(scene);
  if (!all.length) return wrong < 0.05 * dull ? { id: 'rush', delta: 0.25, text: 'A rush of blood, for no obvious reason.' } : null;
  const right = clamp(all.reduce((a, m) => a + m.delta, 0), -0.35, 0.35);
  if (seen) return { ...all[0], delta: right };
  if (Math.abs(right) < 0.1 || wrong >= 0.4 * dull) return null;
  return { id: 'misread', delta: -0.8 * right, text: right < 0 ? (all[0].id === 'break' ? `Playing big shots with ${scene.breakName ?? 'the break'} close: poor awareness.` : 'Goes on the attack at the wrong moment.') : 'Lets a struggling bowler off the hook.' };
}

// ---------------------------------------------------------------- bowlers
/** What a sharp bowler notices about the batter on strike. */
export interface BatterView {
  name: string;
  /** 1-20: playing the short ball, defending the full one, Technique and Footwork. */
  short: number;
  full: number;
  technique: number;
  footwork: number;
  aggression: number;
  /** Balls faced this innings, and how much they've been hitting in the air lately. */
  faced: number;
  aerial: number;
}
export function viewBatter(b: MockBatter, faced: number, aerial: number): BatterView {
  const s = b.shots, t = b.technique ?? b.skill;
  return {
    name: b.name, faced, aerial, technique: t, footwork: b.footwork ?? 10, aggression: mentalOf(b.mental).aggression,
    short: s ? (s.backFoot.pull + s.backFoot.defence) / 2 : t, full: s ? s.frontFoot.defence : t,
  };
}

/** The best way to surprise this batter, or null when there's nothing in it. `value` (0-1) is how good an idea it is. */
export function cleverBall(bowler: Bowler, b: BatterView): { ball: PlanBall; reason: string; value: number } | null {
  const spin = isSpin(bowlerStyle(bowler));
  const need = (v: number, from = 11) => clamp((from - v) / 7, 0, 1);
  const fresh = b.faced < 12 ? 0.45 : 0;
  const hitting = clamp(b.aerial / 2.5, 0, 1) * 0.6 + need(20 - b.aggression, 7) * 0.4;
  const ideas: [DeliveryType, number, number, number, string][] = spin ? [
    ['stockSpin', 3.8, 0.28, hitting, `tosses one up to tempt ${b.name} into the big shot`],
    ['armBall', 4.4, 0.02, Math.max(need(b.technique), 0.8 * fresh), `slips in the quicker one at ${b.name}'s stumps`],
    ['topSpinner', 4.6, 0.04, need(b.footwork), `sees ${b.name} stuck in the crease and goes for the top spinner`],
    ['wrongUn', 4.4, 0.1, Math.max(need(b.technique, 12), fresh), `reckons ${b.name} isn't picking him and tries the other one`],
  ] : [
    ['bouncer', 13.5, -0.08, bowlerTopSpeedKph(bowler) > 128 ? need(b.short) : 0, `spots that ${b.name} doesn't fancy the short ball`],
    ['yorker', 0.7, 0, Math.max(need(b.footwork), fresh, need(b.full, 10)), `goes for the yorker with ${b.name} slow on the feet`],
    ['inswinger', 4.7, 0.03, Math.max(need(b.technique), 0.8 * fresh), `goes full and straight at ${b.name}'s pads`],
    ['slowerBall', 5, 0.08, hitting, `takes the pace off with ${b.name} looking to hit`],
  ];
  let best: (typeof ideas)[number] | null = null, value = 0;
  for (const i of ideas) {
    const skill = i[0] === 'stockSpin' ? 0.7 : mu(deliverySkill(bowler, i[0]));
    const v = i[3] * lerp(0.2, 1.1, skill);
    if (v > value) { value = v; best = i; }
  }
  if (!best || value < 0.2) return null;
  const [type, lengthM, lineOffM, , reason] = best;
  return { ball: { label: `off-plan: ${type}, for ${b.name}`, type, lengthM, lineOffM, weight: 1 }, reason, value: Math.min(1, value) };
}

// ---------------------------------------------------------------- captains
/** How well this kind of bowling suits this batter, -1 (don't) to 1 (get him on): turn away from the bat, and what they play badly. */
export function matchUp(bowler: Pick<Bowler, 'arm' | 'style' | 'technical'>, b: BatterView & { hand: 'right' | 'left' }): number {
  if (bowler.style === 'offSpin' || bowler.style === 'legSpin') {
    // A right-arm off spinner turns it into the right-hander; each of arm, wrist and batting hand flips it.
    const away = (bowler.style === 'offSpin' ? -1 : 1) * (bowler.arm === 'right' ? 1 : -1) * (b.hand === 'right' ? 1 : -1);
    return clamp(0.45 * away + (11 - b.footwork) / 12, -1, 1);
  }
  const hostile = mu(bowler.technical.bouncer) * mu(bowler.technical.pace);
  return clamp(((11 - b.short) / 8) * hostile * 1.6 + ((11 - b.technique) / 14) * mu(Math.max(bowler.technical.outswing, bowler.technical.inswing, bowler.technical.seam)), -1, 1);
}

export interface CaptainCall { plan: string; why: string }
/** The plan a sharp captain sets for one batter, or null to stick with the usual one. */
export function planAgainst(bowler: Bowler, b: BatterView, c: { runs: number; tail: boolean; ballAge: number }): CaptainCall | null {
  const spin = isSpin(bowlerStyle(bowler));
  const quick = c.runs >= 25 && b.faced > 0 && c.runs / b.faced > 0.72;
  if (c.tail) return spin ? { plan: 'Spin: flight it, attack the stumps', why: 'attack the stumps against the tail' } : { plan: 'Bowling to the tail', why: 'the tail is in' };
  if (b.aerial > 1.5 || (b.aggression >= 15 && b.faced > 20)) return spin ? { plan: 'Spin: buy a wicket', why: 'he wants to hit, so tempt him to the men out deep' } : { plan: 'Bait the drive', why: 'he wants to drive, so tempt him to the cordon' };
  if (quick) return { plan: spin ? 'Spin: dry, flat and quick' : 'Dry up runs', why: 'he\'s scoring too freely, so dry him up' };
  if (!spin && b.short <= 9 && bowler.technical.bouncer >= 12 && bowlerTopSpeedKph(bowler) > 130) return { plan: 'Push back, then pitch up', why: 'he doesn\'t like the short ball' };
  if (b.faced < 15 && c.ballAge >= 15) return spin ? { plan: 'Spin: bat-pad trap', why: 'he\'s new in, so crowd him' } : { plan: 'Attack the stumps', why: 'he\'s new in, so make him play' };
  if (spin && b.footwork <= 8) return { plan: 'Spin: bat-pad trap', why: 'he\'s stuck in the crease, so crowd him' };
  return null;
}
