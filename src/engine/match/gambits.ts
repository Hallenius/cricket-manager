import { bowlerStyle, bowlerTopSpeedKph, type Bowler, type DeliveryType } from '../bowling/bowler.ts';
import { type BowlingStrategy, type FielderSpot, type PlanBall, BOWLING_STRATEGIES } from '../bowling/strategies.ts';
import { clamp, lerp } from '../physics/math.ts';
import { createRng, deriveSeed } from '../physics/rng.ts';
import { mu } from '../players/mental.ts';
import type { BatterView } from './tactics.ts';

/**
 * The Tactician trait: once a batter is set, a captain who has it tries
 * something out of the ordinary, an odd field with balls to match. These plans
 * belong to the captain, so they aren't in BOWLING_STRATEGIES (the manager's
 * list). Tactical awareness decides how well the idea suits the batter.
 */
export interface Gambit {
  strategy: BowlingStrategy;
  /** How well it suits this batter, 0-1. */
  suits: (b: BatterView, bowler: Bowler) => number;
  /** Why, after "to <batter>:". */
  why: string;
}

const K: FielderSpot = { name: 'the keeper', az: 179, d: 17 };
const BOWLER: FielderSpot = { name: 'the bowler', az: -4, d: 19 };
const S = (name: string, az: number, d: number): FielderSpot => ({ name, az, d });
const SLIP = S('first slip', 173, 18.9), SLIP2 = S('second slip', 166, 19.3), GULLY = S('gully', 138, 17);
const ball = (label: string, type: DeliveryType, lengthM: number, lineOffM: number, weight: number): PlanBall => ({ label, type, lengthM, lineOffM, weight });
/** 1 at `from` or below, falling to 0 seven points higher. */
const weak = (v: number, from = 7) => clamp((from + 7 - v) / 7, 0, 1);
const keen = (v: number) => clamp((v - 7) / 9, 0, 1);

const PACE: BowlingStrategy['styles'] = ['fast', 'fastMedium', 'medium'];
const SPIN: BowlingStrategy['styles'] = ['offSpin', 'legSpin'];
const plan = (name: string, styles: BowlingStrategy['styles'], summary: string, spots: FielderSpot[], options: PlanBall[], around: BowlingStrategy['around'] = 'never'): BowlingStrategy => ({
  name, styles, summary, spots, options, around, mood: 'attacking', field: styles === SPIN ? 'Spin: attacking' : 'Pace: attacking', aimSpreadLengthM: 0.32, aimSpreadLineM: 0.055,
});

const LIST: Gambit[] = [
  {
    strategy: plan('Catchers in front', PACE, 'Hardly a slip: short cover, short midwicket and a man close at short mid-on, with full straight balls and the pace taken off.',
      [K, BOWLER, SLIP, S('short cover', 45, 14), S('short extra cover', 26, 17), S('short mid-on', -24, 16), S('short midwicket', -50, 14), S('point', 95, 24), S('mid-off', 12, 30), S('square leg', -92, 26), S('fine leg', -155, 58)],
      [ball('full, there to be driven', 'stock', 4.2, 0.2, 0.45), ball('off cutter, holding up', 'offCutter', 5.0, 0.2, 0.25), ball('slower ball', 'slowerBall', 4.6, 0.18, 0.2), ball('full and straight', 'stock', 4.6, 0.08, 0.1)]),
    suits: (b) => 0.25 + 0.5 * keen(b.aggression) + 0.25 * weak(b.technique, 9), why: 'the slips aren\'t in the game, so put the catchers where the drives go',
  },
  {
    strategy: plan('Umbrella field', PACE, 'Nobody saving runs: catchers all round the bat, in front and behind, and a full ball asking to be hit through them.',
      [K, BOWLER, SLIP, SLIP2, GULLY, S('short cover', 52, 14), S('short extra cover', 30, 15), S('short mid-on', -22, 15), S('short midwicket', -48, 14), S('short leg', -86, 5.5), S('fine leg', -155, 58)],
      [ball('fuller, inviting the drive', 'outswinger', 4.8, 0.24, 0.4), ball('good length, 4th stump', 'stock', 6.4, 0.2, 0.3), ball('off cutter, holding up', 'offCutter', 5.2, 0.16, 0.3)]),
    suits: (b) => 0.1 + 0.45 * keen(b.aggression) + 0.4 * weak(b.full, 9), why: 'give up the runs and put everyone in catching range',
  },
  {
    strategy: plan('Leg-side ambush', PACE, 'From around the wicket at the ribs with men catching on both sides of square leg and two back for the hook.',
      [K, BOWLER, S('leg slip', -165, 15), S('short leg', -86, 5.5), S('forward short leg', -62, 6), S('short midwicket', -48, 15), S('deep square leg', -88, 64), S('long leg', -152, 62), S('mid-on', -14, 28), S('mid-off', 14, 28), S('point', 95, 24)],
      [ball('into the ribs', 'stock', 9.6, -0.1, 0.45), ball('bouncer at the body', 'bouncer', 13.2, -0.1, 0.25), ball('the full one nobody is expecting', 'yorker', 0.8, 0, 0.15), ball('back of a length, off stump', 'stock', 8.4, 0.12, 0.15)], 'oppositeHand'),
    suits: (b, x) => (bowlerTopSpeedKph(x) > 128 ? 0.15 + 0.85 * weak(b.short, 9) : 0), why: 'pack the leg side and go at the ribs to get the feet stuck',
  },
  {
    strategy: plan('Open midwicket', SPIN, 'Nobody at midwicket: a free run against the spin, with catchers waiting for the leading edge and the one off the pad.',
      [K, BOWLER, SLIP, S('leg slip', -165, 15), S('short leg', -86, 5.5), S('silly point', 85, 4), S('short cover', 45, 14), S('mid-off', 14, 27), S('mid-on', -10, 27), S('cover point', 75, 25), S('deep square leg', -100, 64)],
      [ball('flighted, outside off', 'stockSpin', 4.3, 0.26, 0.55), ball('tossed up at the stumps', 'stockSpin', 4.0, 0.12, 0.25), ball('top spinner, dipping', 'topSpinner', 4.6, 0.08, 0.2)]),
    suits: (b) => 0.2 + 0.5 * weak(b.technique, 9) + 0.3 * weak(b.footwork, 9), why: 'leave midwicket open so the shot across the line is on',
  },
  {
    strategy: plan('Drivers\' catchers', SPIN, 'Short extra cover, short midwicket and a silly mid-off for the drive on the up, with the ball hung out in front of the batter.',
      [K, BOWLER, SLIP, S('silly mid-off', 22, 7), S('short extra cover', 38, 14), S('short midwicket', -48, 14), S('cover point', 75, 25), S('long off', 12, 64), S('long on', -12, 64), S('square leg', -92, 25), S('deep midwicket', -55, 63)],
      [ball('hung up outside off', 'stockSpin', 3.8, 0.26, 0.55), ball('tossed up, dipping', 'topSpinner', 4.1, 0.12, 0.25), ball('quicker, straighter', 'armBall', 4.6, 0.06, 0.2)]),
    suits: (b) => 0.2 + 0.6 * keen(b.aggression) + 0.2 * clamp(b.aerial, 0, 1), why: 'get in the eyeline and dare them to hit past you',
  },
  {
    strategy: plan('Around the legs', SPIN, 'From around the wicket, outside leg stump: catchers for the glove and the sweep, and it might just turn behind the legs.',
      [K, BOWLER, SLIP, S('leg slip', -165, 15), S('short leg', -86, 5.5), S('short midwicket', -48, 14), S('backward square leg', -110, 40), S('deep midwicket', -62, 63), S('mid-on', -14, 27), S('mid-off', 14, 27), S('cover', 58, 26)],
      [ball('outside leg, turning back', 'stockSpin', 4.2, -0.32, 0.7), ball('leg stump, bouncing', 'topSpinner', 4.8, -0.2, 0.2), ball('quicker at the pads', 'armBall', 4.4, -0.1, 0.1)], 'always'),
    suits: (b) => 0.15 + 0.85 * weak(b.footwork, 9), why: 'a different angle, to get the ball around the legs',
  },
];
export const GAMBITS: Record<string, Gambit> = Object.fromEntries(LIST.map((g) => [g.strategy.name, g]));

/** Any plan by name: the manager's list, or a tactician's. */
export const planNamed = (name: string): BowlingStrategy | undefined => BOWLING_STRATEGIES[name] ?? GAMBITS[name]?.strategy;

/** Is this batter set? Tacticians only get creative against someone who is. */
export const isSet = (balls: number, runs: number): boolean => balls >= 45 || (runs >= 30 && balls >= 25);

/** How often a tactician tries something in a stretch of overs; the rest of the time it's back to normal, so the next one is a surprise. */
export const GAMBIT_CHANCE = 0.4;

/** A tactician's idea for this stretch: a sharp one picks what suits the batter, a poor one just picks something different. Null when it's back to normal. */
export function gambitFor(bowler: Bowler, b: BatterView, tactical: number, seed: number): { plan: string; why: string } | null {
  const rng = createRng(deriveSeed(seed, 'gambit'));
  if (rng.next() >= GAMBIT_CHANCE) return null;
  const noise = lerp(1.6, 0.15, mu(tactical));
  const style = bowlerStyle(bowler);
  const ideas = LIST.filter((g) => g.strategy.styles.includes(style)).map((g) => ({ g, score: g.suits(b, bowler) + noise * rng.next() }));
  const best = ideas.sort((x, y) => y.score - x.score)[0];
  return best ? { plan: best.g.strategy.name, why: best.g.why } : null;
}

/** Something new to think about: the confidence a set batter loses to a gambit (0-1). Calm, aware batters work it out. */
export const gambitDoubt = (tactical: number, composure: number): number => lerp(0.1, 0.02, (mu(tactical) + mu(composure)) / 2);
