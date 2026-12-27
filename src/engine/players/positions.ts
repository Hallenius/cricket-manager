import { clamp } from '../physics/math.ts';
import { isSpin } from '../bowling/bowler.ts';
import { type Player, battingRating, bowlingRating } from './player.ts';

/**
 * Preferred positions: where in the order a batter likes to go in, and when a
 * bowler likes to be brought on. Attributes decide where a player starts, and
 * every innings in a spot makes it more familiar (more so when it goes well)
 * while the others fade, so a player moved up the order for long enough comes
 * to think of it as theirs. Starting an innings in the preferred spot gives a
 * little extra confidence; anywhere else costs nothing.
 */
export type BatSpot = 'opener' | 'three' | 'middle' | 'lowerMiddle' | 'lower' | 'tail';
export type BowlSpot = 'newBall' | 'firstChange' | 'secondChange' | 'later';

/** Places in the order (or among the bowlers used) that count as each spot, first to last. */
export const BAT_SPOTS: Record<BatSpot, { label: string; short: string; from: number; to: number }> = {
  opener: { label: 'Opener', short: 'opening', from: 1, to: 2 },
  three: { label: 'No. 3', short: 'No. 3', from: 3, to: 3 },
  middle: { label: 'Middle order (4-5)', short: 'Nos. 4-5', from: 4, to: 5 },
  lowerMiddle: { label: 'Lower middle (6-7)', short: 'Nos. 6-7', from: 6, to: 7 },
  lower: { label: 'Lower order (8-9)', short: 'Nos. 8-9', from: 8, to: 9 },
  tail: { label: 'Tail (10-11)', short: 'Nos. 10-11', from: 10, to: 11 },
};
export const BOWL_SPOTS: Record<BowlSpot, { label: string; short: string; from: number; to: number }> = {
  newBall: { label: 'New ball', short: 'the new ball', from: 1, to: 2 },
  firstChange: { label: 'First change', short: 'first change', from: 3, to: 3 },
  secondChange: { label: 'Second change', short: 'second change', from: 4, to: 4 },
  later: { label: 'Later on', short: 'coming on later', from: 5, to: 11 },
};
export const BAT_SPOT_KEYS = Object.keys(BAT_SPOTS) as BatSpot[];
export const BOWL_SPOT_KEYS = Object.keys(BOWL_SPOTS) as BowlSpot[];

/** The spot for a place in the order (1 = first). */
export const batSpotAt = (place: number): BatSpot => BAT_SPOT_KEYS.find((k) => place <= BAT_SPOTS[k].to) ?? 'tail';
export const bowlSpotAt = (place: number): BowlSpot => BOWL_SPOT_KEYS.find((k) => place <= BOWL_SPOTS[k].to) ?? 'later';

/** How at home a player is in each spot (0-1). */
export interface Positions {
  bat: Partial<Record<BatSpot, number>>;
  bowl: Partial<Record<BowlSpot, number>>;
}

/** How much full familiarity adds to a spot's fit (0-1). */
const FAMILIARITY_WEIGHT = 0.5;
/** Extra starting confidence (0-1) in the preferred spot: this much, and up to as much again with familiarity. */
export const SPOT_CONFIDENCE = 0.04;

const mean = (...xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

/** How well each batting spot suits the attributes (about 0-1). */
export function batFit(p: Player): Record<BatSpot, number> {
  const b = p.batting, m = p.mental, r = battingRating(p);
  // The place their batting is worth: 4 for the best, 11 for a rabbit. Keepers sit around six and seven.
  let place = r >= 11 ? clamp(5.2 - 0.5 * (r - 11), 4, 5.2) : clamp(5.2 + 0.95 * (11 - r), 5.2, 10.7);
  if (p.fielding.keeping >= 13) place = Math.max(place, 6);
  // Bowlers save their legs: they go in lower than their batting alone would say.
  if (p.role.kind === 'bowler') place = clamp(place + 1.5, 6, 10.7);
  const near = (at: number) => clamp(1 - Math.abs(at - place) / 5, 0, 1);
  const top = clamp(1 - Math.max(0, place - 4.5) / 4, 0, 1);
  // The new ball wants defence and patience beyond their general level; No. 3 wants class.
  const patience = mean(b.technique, m.concentration, m.composure, b.shots.frontFoot.defence, b.shots.backFoot.defence) - r - 0.25 * (m.aggression - 10);
  const class3 = mean(b.technique, b.footwork, m.decisions) - r;
  return {
    opener: top * clamp(0.83 + 0.13 * patience - (p.role.kind === 'allRounder' ? 0.1 : 0), 0, 1.15), three: top * clamp(0.82 + 0.11 * class3, 0, 1.05),
    middle: near(4.5), lowerMiddle: near(6.5), lower: near(8.5), tail: near(10.5),
  };
}

/** How well each bowling spot suits the attributes (about 0-1). */
export function bowlFit(p: Player): Record<BowlSpot, number> {
  const t = p.bowling, r = bowlingRating(p);
  const partTime = clamp((11 - r) / 4, 0, 1);
  if (isSpin(p.bowlStyle)) {
    return { newBall: 0, firstChange: (1 - partTime) * clamp(0.55 + 0.09 * (r - 13), 0, 0.95), secondChange: 0.8 * (1 - partTime), later: 0.35 + 0.65 * partTime };
  }
  // Swing, seam and pace for the new ball; accuracy, cutters and a big engine for the older one.
  const shiny = mean(Math.max(t.outswing, t.inswing), t.seam, t.pace);
  const worn = mean(t.control, Math.max(t.legCutter, t.offCutter, t.bouncer), p.physical.stamina);
  const lean = 0.09 * (shiny - worn);
  return {
    newBall: (1 - partTime) * clamp(0.75 + lean + 0.05 * (r - 12), 0, 1.1), firstChange: (1 - partTime) * clamp(0.7 - lean + 0.03 * (r - 12), 0, 1),
    secondChange: (1 - partTime) * clamp(0.8 - 0.5 * lean - 0.06 * (r - 11), 0, 0.9), later: 0.3 + 0.7 * partTime,
  };
}

const best = <K extends string>(score: Record<K, number>): K => (Object.keys(score) as K[]).reduce((a, b) => (score[b] > score[a] ? b : a));

/** Where the attributes alone would put them. */
export const naturalBatSpot = (p: Player): BatSpot => best(batFit(p));
export const naturalBowlSpot = (p: Player): BowlSpot => best(bowlFit(p));

/** How at home they are in each spot. Before their first match on record, years in the game count toward their natural spots. */
export function positionsOf(p: Player): Positions {
  if (p.dev?.positions) return p.dev.positions;
  const years = clamp((p.age - 18) * 0.04, 0, 0.5);
  return years ? { bat: { [naturalBatSpot(p)]: years }, bowl: { [naturalBowlSpot(p)]: years } } : { bat: {}, bowl: {} };
}

const withFamiliarity = <K extends string>(fit: Record<K, number>, known: Partial<Record<K, number>>): Record<K, number> => {
  const out = { ...fit };
  for (const k of Object.keys(fit) as K[]) out[k] += FAMILIARITY_WEIGHT * (known[k] ?? 0);
  return out;
};
export const preferredBat = (p: Player): BatSpot => best(withFamiliarity(batFit(p), positionsOf(p).bat));
/** Null for someone who doesn't bowl. */
export const preferredBowl = (p: Player): BowlSpot | null => (p.role.bowling ? best(withFamiliarity(bowlFit(p), positionsOf(p).bowl)) : null);

/** The preferred batting places and the extra confidence for starting an innings there. */
export interface SpotLift { from: number; to: number; by: number }
export function batLift(p: Player): SpotLift {
  const k = preferredBat(p);
  return { from: BAT_SPOTS[k].from, to: BAT_SPOTS[k].to, by: SPOT_CONFIDENCE * (1 + (positionsOf(p).bat[k] ?? 0)) };
}
export function bowlLift(p: Player): SpotLift | null {
  const k = preferredBowl(p);
  return k && { from: BOWL_SPOTS[k].from, to: BOWL_SPOTS[k].to, by: SPOT_CONFIDENCE * (1 + (positionsOf(p).bowl[k] ?? 0)) };
}
/** The lift for going in (or coming on) at this place, 1 = first; 0 when it isn't their spot. */
export const liftAt = (l: SpotLift | null | undefined, place: number): number => (l && place >= l.from && place <= l.to ? l.by : 0);

/** One innings in a match: the place they took and whether it went well (0-1). */
export interface SpotUse { place: number; success: number }
export interface MatchSpots { bat: SpotUse[]; bowl: SpotUse[] }

/** Grow into the spots they filled in a match, a little faster when it went well; the others fade slowly. */
export function recordSpots(p: Player, used: MatchSpots): Player {
  if (!p.dev || (!used.bat.length && !used.bowl.length)) return p;
  const grow = <K extends string>(from: Partial<Record<K, number>>, uses: SpotUse[], spotAt: (n: number) => K) => {
    const out = { ...from };
    for (const u of uses) {
      const at = spotAt(u.place);
      for (const k of Object.keys(out) as K[]) if (k !== at) out[k] = (out[k] ?? 0) * 0.985;
      const cur = out[at] ?? 0;
      out[at] = cur + (1 - cur) * (0.045 + 0.055 * clamp(u.success, 0, 1));
    }
    return out;
  };
  const was = positionsOf(p);
  return { ...p, dev: { ...p.dev, positions: { bat: grow(was.bat, used.bat, batSpotAt), bowl: grow(was.bowl, used.bowl, bowlSpotAt) } } };
}

/** In words, how at home they are in a spot. */
export const familiarityWord = (f: number): string => (f >= 0.75 ? 'made it their own' : f >= 0.5 ? 'very familiar' : f >= 0.25 ? 'familiar' : f >= 0.08 ? 'getting used to it' : 'new to it');
