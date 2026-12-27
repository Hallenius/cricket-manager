import { clamp } from '../physics/math.ts';
import { createRng, deriveSeed } from '../physics/rng.ts';
import { type MentalAttributes, mu } from './mental.ts';
import type { Player } from './player.ts';

/**
 * Tactical awareness (1-20): how good a player's own judgement of the match
 * is whenever nobody has given them a direct order. Batters pick their moments,
 * bowlers go off-plan for a reason, captains find the match-ups and know when
 * to review. (Leadership is separate: morale and confidence.) What it decides
 * is in match/tactics.ts and match/umpires.ts.
 */

/** A new player's Tactical awareness: comes with good Decisions and with years in the game, and varies a lot. Fixed by their id. */
export function drawTactical(p: Pick<Player, 'id' | 'age'> & { mental: Pick<MentalAttributes, 'decisions'> }): number {
  const rng = createRng(deriveSeed(Number(p.id.slice(1)) || 7, 'tactical'));
  return clamp(Math.round(10 + 0.35 * (p.mental.decisions - 11) + 0.3 * (clamp(p.age, 18, 36) - 26) + rng.gauss() * 3.2), 1, 20);
}

/** Saves from before Tactical awareness: give it to every player anywhere in the save (squads, free agents, a match in progress). Changes `node`. */
export function giveTactical(node: unknown): void {
  if (!node || typeof node !== 'object') return;
  const p = node as Partial<Player>;
  if (p.mental && p.bowlStyle && typeof p.id === 'string') { p.mental.tactical ??= drawTactical(p as Player); return; }
  for (const v of Object.values(node)) giveTactical(v);
}

/** What makes a captain: Leadership first, then Tactical awareness. */
export const captaincy = (p: Pick<Player, 'mental'>): number => p.mental.leadership + 0.6 * (p.mental.tactical ?? 10);

export interface CaptainMind { leadership: number; decisions: number; tactical?: number }
/** A captain's nous (0-1): the quality of the calls they make when left to it. */
export const captainNous = (c: CaptainMind): number => 0.75 * mu(c.tactical ?? c.leadership) + 0.25 * mu(c.decisions);
