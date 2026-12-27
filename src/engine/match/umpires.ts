import { clamp, lerp } from '../physics/math.ts';
import { type Rng, createRng, deriveSeed } from '../physics/rng.ts';
import { mu } from '../players/mental.ts';

/**
 * Umpires and the Decision Review System.
 *
 * `adjudicate` (over.ts) gives the correct decision. The umpire at the
 * bowler's end can then get a tight call wrong: an LBW, a thin edge behind or
 * a play-and-miss close to the bat. In Tests either side can review. The
 * players don't know the truth, only how it looked to them, and Tactical
 * awareness is how clear that look was.
 */
export type UmpireRating = 1 | 2 | 3;
export interface Umpire {
  name: string;
  rating: UmpireRating;
  /** Test umpires: the nation they come from (they don't stand in its matches). */
  nation?: string;
}
/** Share of tight calls each rating gets wrong. */
export const UMPIRE_MISTAKES: Record<UmpireRating, number> = { 1: 0.15, 2: 0.09, 3: 0.03 };
export const UMPIRE_WORDS: Record<UmpireRating, string> = { 1: 'error-prone', 2: 'solid', 3: 'near perfect' };
/** Unsuccessful reviews allowed to each side in an innings of a Test. */
export const REVIEWS = 3;

const u = (name: string, rating: UmpireRating, nation?: string): Umpire => ({ name, rating, ...(nation ? { nation } : {}) });
/** The domestic panel. */
export const DOMESTIC_UMPIRES: Umpire[] = [
  u('Graham Tillery', 3), u('Neil Aldercott', 3), u('Peter Voss', 3), u('Helen Marchbank', 3), u('Colin Strahan', 3), u('Dale Wintour', 3),
  u('Ross Ebbsworth', 2), u('Tony Carrabine', 2), u('Sue Lydgate', 2), u('Warwick Penney', 2), u('Vince Amadio', 2),
  u('Barry Holdfast', 1), u('Keith Dunnaway', 1),
];
/** The international panel. */
export const TEST_UMPIRES: Umpire[] = [
  u('Alistair Crombie', 3, 'eng'), u('Hendrik Vorster', 3, 'sa'), u('Ramesh Kulkarni', 3, 'ind'), u('Simon Whareaitu', 3, 'nz'), u('Gareth Tillbrook', 3, 'aus'), u('Asif Durrani', 3, 'pak'),
  u('Lasantha Wijeratne', 2, 'sl'), u('Curtis Broomes', 2, 'wi'), u('Miles Hathersage', 2, 'eng'), u('Suresh Balan', 2, 'ind'), u('Piet Lombaard', 2, 'sa'),
  u('Desmond Alleyne', 1, 'wi'), u('Craig Tuffnell', 1, 'nz'),
];

/** Two umpires for a match, drawn from the panel; in a Test, neither from the countries playing. */
export function pickUmpires(seed: number, test = false, nations: string[] = []): [Umpire, Umpire] {
  const pool = (test ? TEST_UMPIRES : DOMESTIC_UMPIRES).filter((x) => !x.nation || !nations.includes(x.nation));
  const rng = createRng(deriveSeed(seed, 'umpires'));
  const [a] = pool.splice(Math.floor(rng.next() * pool.length), 1);
  return [a, pool[Math.floor(rng.next() * pool.length)]];
}

export type AppealKind = 'lbw' | 'caught behind';
/** One appeal, as it really was. */
export interface TightCall {
  kind: AppealKind;
  /** The correct decision. */
  out: boolean;
  /** Close enough for an umpire to get wrong. */
  tight: boolean;
  /** Ball tracking can't split it (clipping the stumps, or a benefit of the doubt): a review leaves the decision as it was. */
  marginal: boolean;
  /** How out it looked to someone with a perfect view, -1 (nowhere near) to 1 (plumb). */
  look: number;
  /** The batter knows: they hit it, or they know they didn't. */
  batterKnows: boolean;
  /** Why, for the commentary, when the truth comes out. */
  why: string;
}
export type ReviewResult = 'overturned' | 'umpires call' | 'upheld';
export interface Review { side: 'batting' | 'fielding'; by: string; result: ReviewResult; /** Reviews that side has left. */ left: number }
export interface Umpiring {
  umpire: string;
  rating: UmpireRating;
  kind: AppealKind;
  /** The decision on the field. */
  given: boolean;
  /** The decision on the field was wrong. */
  mistake: boolean;
  /** Out in the end. */
  out: boolean;
  why: string;
  review?: Review;
}

/** The umpire's decision on the field. */
export function umpireDecision(a: TightCall, umpire: Umpire, rng: Rng): boolean {
  return a.tight && rng.next() < UMPIRE_MISTAKES[umpire.rating] ? !a.out : a.out;
}

/** How spread the reviewer's impression is around how it really looked: wide with little Tactical awareness, narrow with a lot. */
export const reviewNoise = (tactical: number): number => lerp(0.95, 0.18, mu(tactical));

/**
 * Would they send it upstairs? They compare how it looked to them with how
 * many reviews are left. `stakes` (-1 to 1) moves the bar: a top batter or the
 * last wicket is worth a gamble, a tail-ender isn't.
 */
export function wantsReview(a: TightCall, side: Review['side'], tactical: number, left: number, stakes: number, rng: Rng): boolean {
  if (left <= 0) return false;
  // How wrong the decision looks: for the fielders how out it was, for the batter how not out.
  const wrong = side === 'fielding' ? a.look : -a.look;
  const noise = reviewNoise(tactical) * (side === 'batting' && a.batterKnows ? 0.45 : 1);
  const bar = (left >= 3 ? 0.2 : left === 2 ? 0.28 : 0.42) - 0.15 * clamp(stakes, -1, 1);
  return wrong + rng.gauss() * noise > bar;
}

export interface ReviewSides {
  /** Reviews left. */
  batting: number;
  fielding: number;
}

/** The whole decision: the umpire, then (when reviews are given) a review by whichever side doesn't like it. Changes `reviews`. */
export function decide(a: TightCall, umpire: Umpire, seed: number, drs?: { reviews: ReviewSides; batter: { name: string; tactical: number; stakes: number }; captain: { name: string; tactical: number; stakes: number } }): Umpiring {
  const given = umpireDecision(a, umpire, createRng(deriveSeed(seed, 'umpire')));
  const d: Umpiring = { umpire: umpire.name, rating: umpire.rating, kind: a.kind, given, mistake: given !== a.out, out: given, why: a.why };
  if (!drs) return d;
  const side: Review['side'] = given ? 'batting' : 'fielding';
  const who = given ? drs.batter : drs.captain;
  if (!wantsReview(a, side, who.tactical, drs.reviews[side], who.stakes, createRng(deriveSeed(seed, 'review')))) return d;
  const result: ReviewResult = d.mistake ? 'overturned' : a.marginal ? 'umpires call' : 'upheld';
  if (result === 'overturned') d.out = a.out;
  // A successful review is kept, and so is one lost only to umpire's call.
  if (result === 'upheld') drs.reviews[side] -= 1;
  d.review = { side, by: who.name, result, left: drs.reviews[side] };
  return d;
}

/** The decision in words, after the ball. */
export function describeUmpiring(d: Umpiring): string {
  const r = d.review;
  if (r) {
    const start = `${d.given ? `Given out ${d.kind === 'lbw' ? 'LBW' : 'caught behind'}` : `Not out, says ${d.umpire}`}, and ${r.by} reviews.`;
    const left = `${r.left} review${r.left === 1 ? '' : 's'} left`;
    if (r.result === 'overturned') return `${start} ${cap(d.why)}. Decision overturned: ${d.out ? 'OUT!' : 'NOT OUT!'}`;
    if (r.result === 'umpires call') return `${start} Umpire's call: the decision stands and the review is kept.`;
    return `${start} ${cap(d.why)}. The decision stands and the review is lost (${left}).`;
  }
  if (!d.mistake) return '';
  return d.given ? `Replays show ${d.umpire} got it wrong: ${d.why}.` : `Replays show that was out: ${d.why}. ${d.umpire} missed it.`;
}
const cap = (s: string) => s.replace(/^./, (c) => c.toUpperCase());
