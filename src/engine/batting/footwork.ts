import { clamp, lerp } from '../physics/math.ts';
import type { MockBatter } from './shots.ts';

/**
 * How a batter's feet move, ball by ball.
 *
 * - As the bowler lets go, most good players make a small "trigger" movement:
 *   back and across, or a press on to the front leg. It gets the weight moving
 *   so they can go either way (Taliep et al.: 70% of skilled batters do it,
 *   20% of the less skilled).
 * - Then they stride forward or step back. Now and then the feet don't go: a
 *   short prod from the crease, or caught neither forward nor back. That is
 *   likelier with poor Footwork, early in an innings, against pace, on an
 *   in-between length, and after being pushed back by short balls.
 * - Coming down the pitch, the good ones leave late, so they can still stop if
 *   it is dropped short; the rest go early and are committed.
 */
export type Trigger = 'back and across' | 'press' | 'still';

export interface Feet {
  trigger: Trigger;
  /** The feet didn't move properly: a half stride, or stuck on the crease. */
  stuck?: boolean;
  /** Set off down the pitch too soon. */
  early?: boolean;
  /** Set off down the pitch, saw it was short and got back. */
  checked?: boolean;
  /** Where they took guard: metres in front of the popping crease, and across toward off. */
  guardM: number;
  acrossM: number;
}

const u = (a: number) => clamp((a - 1) / 19, 0, 1);
/** A number in 0-1 that is always the same for the same player. */
function habit(name: string): number {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 16777619) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0;
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

/** A batter's own trigger movement: a habit, so the same every ball. To spin there is time, so it is only ever a small press. */
export function triggerOf(b: Pick<MockBatter, 'name' | 'footwork' | 'traits'>, spinning: boolean): Trigger {
  const x = habit(b.name);
  if (x > lerp(0.2, 0.95, u(b.footwork ?? 10))) return 'still';
  if (spinning) return 'press';
  const has = (t: string) => !!b.traits?.includes(t as never);
  if (has('forwardCrease') || has('frontFoot')) return 'press';
  if (has('deepCrease') || has('backFoot') || has('offStump')) return 'back and across';
  return habit(`${b.name}/way`) < 0.7 ? 'back and across' : 'press';
}

/** How likely the feet are to get stuck. `length` is in pace terms: 7.5 m is where forward becomes back. */
export function stuckChance(b: MockBatter, trigger: Trigger, length: number, kph: number, frontFoot: boolean, weightBack = 0): number {
  const quick = clamp((kph - 80) / 60, 0, 1);
  const between = Math.exp(-(((length - 7.5) / 1.8) ** 2));
  const settled = b.confidence === undefined ? 1 : lerp(1.5, 0.7, b.confidence);
  // Already going one way: quicker to finish it, slower to come back from it.
  const start = trigger === 'still' ? 1.2 : (trigger === 'press') === frontFoot ? 0.8 : 1;
  const p = lerp(0.2, 0.025, u(b.footwork ?? 10)) * (0.55 + 0.9 * between) * lerp(0.6, 1.1, quick) * settled * start * (1 + (b.fatigue ?? 0));
  return clamp(p + (frontFoot ? 0.2 * weightBack * lerp(1, 0.4, u(b.footwork ?? 10)) : 0), 0, 0.5);
}
