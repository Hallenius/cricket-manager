// How a batter likes to go about an innings: the slow starter, the fast
// starter, and those who pick out the spinners or the quicks to score off.
import { clamp, lerp } from '../physics/math.ts';
import type { MockBatter, ShotType } from './shots.ts';

/** Balls it takes a slow starter to get going, and a fast starter to settle into their usual game. */
export const SLOW_START_BALLS = 60;
export const FAST_START_BALLS = 40;

/** How much of the "new at the crease" phase is left (1 on arrival, 0 once it's over). */
const early = (faced: number, balls: number) => clamp(1 - faced / balls, 0, 1);

export interface StartStyle {
  /** Added to the aggression level. */
  level: number;
  /** Balls faced, as far as getting their eye in goes: a slow starter's confidence takes longer. */
  eyeBalls: number;
  /** Multiplies the late-innings lapses in concentration: a slow starter is in for the long haul. */
  lapse: number;
  /** How far through a slow start they are (1 on arrival): tight in defence, clumsy when they attack. */
  guard: number;
}
/** What a slow or fast start does at this point of the innings. */
export function startStyle(traits: string[] | undefined, faced: number): StartStyle {
  if (traits?.includes('slowStarter')) {
    const e = early(faced, SLOW_START_BALLS);
    return { level: -0.22 * Math.sqrt(e), eyeBalls: faced * 0.65, lapse: 0.4, guard: e };
  }
  if (traits?.includes('fastStarter')) return { level: 0.42 * Math.sqrt(early(faced, FAST_START_BALLS)), eyeBalls: faced, lapse: 1, guard: 0 };
  return { level: 0, eyeBalls: faced, lapse: 1, guard: 0 };
}

/**
 * Execution error for a slow starter early on: they defend tightly, but
 * attacking shots don't come off until they're in.
 */
export const guardError = (guard: number, defending: boolean, level: number): number =>
  guard <= 0 ? 1 : defending ? lerp(1, 0.84, guard) : lerp(1, lerp(0.8, 1.35, clamp((level - 0.2) / 0.5, 0, 1)), guard);

/** Extra aggression against the bowling they like to target. `free`: playing their own game, not to orders. */
export function targetBoost(batter: Pick<MockBatter, 'traits'>, spin: boolean, free: boolean): number {
  return batter.traits?.includes(spin ? 'targetsSpin' : 'targetsPace') ? (free ? 0.2 : 0.1) : 0;
}

/**
 * A fast starter scoring quickly makes the captain think: counted like shots
 * hit in the air, so the men in close go back sooner.
 */
export function pushesFieldBack(batter: Pick<MockBatter, 'traits'>, runs: number, faced: number): number {
  if (!batter.traits?.includes('fastStarter') || runs < 12 || faced > 60) return 0;
  return 2 * clamp((runs / Math.max(1, faced) - 0.45) / 0.35, 0, 1);
}

/**
 * Execution error for someone who prefers batting deep in the crease or in
 * front of it, by where the ball pitches (m from the stumps) and its pace.
 * Deep: extra time for the short ball and to watch the turn, but a long way
 * from the pitch of the full one. In front: smothers the full and good-length
 * ball before it moves, but has less time for the quick short one.
 */
export function creaseError(side: 'deep' | 'forward', lengthM: number, speedKph: number): number {
  // In pace terms, as the batter judges length; a slow bouncer is no trouble from anywhere.
  const len = lengthM / clamp(speedKph / 135, 0.62, 1);
  const ramp = (x: number) => clamp(x / 2, 0, 1);
  const quick = clamp((speedKph - 80) / 55, 0, 1);
  return side === 'deep' ? 1 - 0.3 * ramp(len - 7) + lerp(0.2, 0.35, quick) * ramp(7 - len)
    : 1 - 0.25 * ramp(8.5 - len) + lerp(0.1, 0.4, quick) * ramp(len - 8.5);
}

/** The shot along the ground for one hit in the air (Likes to keep shots along the ground). */
export function grounded(shot: ShotType, lineOffCrease: number): ShotType {
  switch (shot) {
    case 'loftedDrive': return lineOffCrease > 0.25 ? 'cover' : lineOffCrease > 0.05 ? 'off' : 'straight';
    case 'slog': return lineOffCrease > 0.05 ? 'straight' : 'on';
    case 'hook': return lineOffCrease > 0 ? 'sway' : 'duck';
    case 'ramp': return 'glance';
    case 'switchHit': return 'sweep';
    default: return shot;
  }
}
