import { BATTER_STUMPS_X } from '../physics/constants.ts';
import type { FielderSpot } from '../bowling/strategies.ts';

/**
 * The boundary rope: an oval round the middle of the pitch, given by its
 * distance straight (down the ground) and square of the wicket, in metres.
 * Fields are written down for a round 65 m ground; `fitField` moves the deep
 * fielders in or out to stand where they would on this one.
 */
export interface Rope { straight: number; square: number }
export const STANDARD_ROPE = 65;
export const ROUND_ROPE: Rope = { straight: STANDARD_ROPE, square: STANDARD_ROPE };
/** Fielders this close to the middle stand in the same place on every ground. */
const RING = 35;
/** The deepest a fielder stands on the standard ground: a couple of paces inside the rope. */
const DEEPEST = 63;
const MID = BATTER_STUMPS_X / 2;
const DEG = Math.PI / 180;

/** Distance from the middle to the rope, in the direction of (dx, dy) from the middle. */
export function ropeAt(rope: Rope, dx: number, dy: number): number {
  const d = Math.hypot(dx, dy);
  return d < 1e-9 ? Math.min(rope.straight, rope.square) : 1 / Math.hypot(dx / d / rope.straight, dy / d / rope.square);
}
/** How far inside the rope a point is (m, along the line from the middle; negative once it's over). */
export const insideRope = (rope: Rope, x: number, y: number): number => ropeAt(rope, x - MID, y) - Math.hypot(x - MID, y);

function moveDeep(s: FielderSpot, to: (r: number, edge: number) => number, rope: Rope): FielderSpot {
  const dx = MID - s.d * Math.cos(s.az * DEG), dy = s.d * Math.sin(s.az * DEG);
  const r = Math.hypot(dx, dy);
  if (r <= RING) return s;
  const k = to(r, ropeAt(rope, dx, dy)) / r;
  const x = dx * k - MID, y = dy * k;
  return { ...s, az: Math.atan2(y, -x) / DEG, d: Math.hypot(x, y) };
}
/** A field drawn up for the standard ground, set on this one. */
export const fitField = (spots: FielderSpot[], rope: Rope): FielderSpot[] =>
  spots.map((s) => moveDeep(s, (r, edge) => RING + ((Math.min(r, DEEPEST) - RING) * (edge - RING)) / (STANDARD_ROPE - RING), rope));
/** The other way round: a field set on this ground, written down for the standard one. */
export const unfitField = (spots: FielderSpot[], rope: Rope): FielderSpot[] =>
  spots.map((s) => moveDeep(s, (r, edge) => Math.min(DEEPEST, RING + ((r - RING) * (STANDARD_ROPE - RING)) / (edge - RING)), rope));
