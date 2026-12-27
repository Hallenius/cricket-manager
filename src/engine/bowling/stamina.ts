import { clamp, lerp } from '../physics/math.ts';
import type { Weather } from '../physics/weather.ts';

/**
 * Physical attributes (1-20, Football Manager style).
 */
export interface PhysicalAttributes {
  /** Mostly fielding and running between wickets; a small boost to a bowler's run-up pace. */
  runningSpeed: number;
  /** Mostly batting power; a small modifier on bowling pace. */
  strength: number;
  /** How slowly energy drains and how quickly it comes back. */
  stamina: number;
}

export const DEFAULT_PHYSICAL: PhysicalAttributes = { runningSpeed: 10, strength: 10, stamina: 10 };

const u = (a: number) => clamp((a - 1) / 19, 0, 1);

/** Extra top speed (km/h) from Running speed and Strength: about ±4 km/h each at the extremes. */
export function physicalPaceBonusKph(p: PhysicalAttributes): number {
  return (p.runningSpeed - 10) * 0.4 + (p.strength - 10) * 0.35;
}

/** Live condition of a player during a match. energy: 1 = fresh, 0 = spent. */
export interface PlayerCondition {
  energy: number;
  /** How rattled a bowler is after being attacked (0 = calm, 1 = all over the place). */
  rattled?: number;
  /** A bowler's confidence (0..1, 0.5 = neutral): dots, maidens and wickets build it; boundaries and easy singles drain it. */
  confidence?: number;
  /** Set-ups broken by the strike being turned over this spell (fades between overs): the bowler's frustration. */
  brokenSetUps?: number;
}

export const FRESH: PlayerCondition = { energy: 1 };

/**
 * Energy cost of actions for a Stamina-10 player. Bowling costs scale with
 * effort (speed²), so express pace drains far more than spin. These are
 * tuning values: a Stamina-10 fast bowler is noticeably tired after an
 * 8-over spell; a Stamina-18 one holds up well for 6-8 overs but is
 * flagging by the end of a 12-14 over marathon.
 */
export const ACTION_COSTS = {
  /** Per delivery at 140 km/h; scaled by (speed/140)². */
  delivery: 0.0105,
  /** Extra for maximum-effort balls. */
  bouncerExtra: 0.004,
  yorkerExtra: 0.002,
  /** Batting / fielding (for later). */
  runSingle: 0.006,
  runTwoOrThree: 0.015,
  fieldingSprint: 0.01,
  dive: 0.008,
} as const;

export type Action = keyof typeof ACTION_COSTS;

/** How fast this player drains: Stamina 20 → 0.75×, 10 → ~1.1×, 1 → 1.5×. */
export const drainRate = (p: PhysicalAttributes) => lerp(1.5, 0.75, u(p.stamina));
/** How fast they recover: Stamina 20 → 1.25×, 1 → 0.7×. */
export const recoveryRate = (p: PhysicalAttributes) => lerp(0.7, 1.25, u(p.stamina));

/**
 * How hard the heat makes bowling: a multiplier on energy spent, from the
 * "feels like" temperature (Steadman's apparent temperature in the shade:
 * air temperature plus a humidity term, minus a little for wind). Nothing
 * below about 24 °C apparent; 30 °C at 60% humidity drains about 25% faster,
 * a 38 °C, humid day about 50% faster. Capped at 1.6×.
 */
export function heatDrainFactor(w?: Pick<Weather, 'temperatureC' | 'humidity'> & { windSpeedMs?: number }): number {
  if (!w) return 1;
  const T = w.temperatureC;
  const vapourHpa = clamp(w.humidity, 0, 1) * 6.105 * Math.exp((17.27 * T) / (237.7 + T));
  const apparent = T + 0.33 * vapourHpa - 0.7 * (w.windSpeedMs ?? 0) - 4;
  return clamp(1 + (apparent - 24) * 0.025, 1, 1.6);
}

/** Spend energy on a delivery bowled at `speedKph`. `heat` is `heatDrainFactor(weather)`. */
export function drainForDelivery(c: PlayerCondition, p: PhysicalAttributes, speedKph: number, type?: string, aggression = 0, heat = 1): PlayerCondition {
  // Aggressive bowlers over-exert: up to 20% more per ball.
  let cost = ACTION_COSTS.delivery * (speedKph / 140) ** 2 * (1 + 0.2 * aggression);
  if (type === 'bouncer') cost += ACTION_COSTS.bouncerExtra;
  if (type === 'yorker') cost += ACTION_COSTS.yorkerExtra;
  return { ...c, energy: clamp(c.energy - cost * heat * drainRate(p), 0, 1) };
}

/** Spend energy on another action (running, fielding). */
export function drain(c: PlayerCondition, p: PhysicalAttributes, action: Action, times = 1): PlayerCondition {
  return { ...c, energy: clamp(c.energy - ACTION_COSTS[action] * times * drainRate(p), 0, 1) };
}

export type Rest = 'betweenOvers' | 'overOutOfAttack' | 'drinksBreak' | 'lunch' | 'tea' | 'overnight';

/** Fraction of the missing energy restored by each kind of rest (Stamina 10). */
const REST: Record<Rest, number> = {
  /** Fielding at fine leg while the other end bowls, mid-spell. */
  betweenOvers: 0.06,
  /** Each over spent out of the attack. */
  overOutOfAttack: 0.1,
  drinksBreak: 0.15,
  lunch: 0.45,
  tea: 0.35,
  overnight: 0.95,
};

/**
 * Recover some of the missing energy. Recovery is proportional to how tired they are.
 * `heat` (from `heatDrainFactor`) slows the short rests on the field a little;
 * the breaks in the shade (lunch, tea, overnight) are unaffected.
 */
export function recover(c: PlayerCondition, p: PhysicalAttributes, rest: Rest, heat = 1): PlayerCondition {
  const onField = rest === 'betweenOvers' || rest === 'overOutOfAttack' || rest === 'drinksBreak';
  const k = clamp((REST[rest] * recoveryRate(p)) / (onField ? 1 + 0.6 * (heat - 1) : 1), 0, 1);
  // A break settles a rattled bowler too.
  return { ...c, energy: clamp(c.energy + (1 - c.energy) * k, 0, 1), rattled: (c.rattled ?? 0) * (1 - Math.min(1, 2 * k)),
    ...(c.confidence !== undefined ? { confidence: 0.5 + (c.confidence - 0.5) * (1 - 0.5 * k) } : {}),
    ...(c.brokenSetUps !== undefined ? { brokenSetUps: c.brokenSetUps * (1 - Math.min(1, 2 * k)) } : {}) };
}

/**
 * How tiredness changes execution. Effects are gentle until energy drops
 * below about 60%, then build quickly.
 */
export function fatigueEffects(energy: number) {
  const t = Math.pow(1 - clamp(energy, 0, 1), 1.6);
  return {
    /** Multiplier on top speed (−7% when spent). */
    paceFactor: 1 - 0.07 * t,
    /** Multiplier on length/line error (up to 2× when spent). */
    errorFactor: 1 + 1.0 * t,
    /** Extra chance the seam misfires. */
    extraMisfire: 0.15 * t,
    /** Multiplier on ball-to-ball speed variation. */
    speedVariationFactor: 1 + 1.5 * t,
  };
}
