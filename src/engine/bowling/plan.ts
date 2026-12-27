import { type Rng, createRng, deriveSeed } from '../physics/rng.ts';

/** One option in a bowling plan: where to aim, and how often. */
export interface PlanOption {
  label: string;
  lengthM: number;
  /** Toward the batter's off side from middle stump (m). */
  lineOffM: number;
  weight: number;
}

/**
 * A bowling plan: the spread of targets a bowler chooses from, ball by ball.
 * This is intent, not error: a bowler deliberately mixes lengths, then
 * Control decides how close each ball lands to the chosen target.
 * Captain/bowler plans (and mental attributes) will choose and adapt these later.
 */
export interface LengthPlan {
  name: string;
  options: PlanOption[];
  /** Natural variation of the aim within an option (m): nobody aims at exactly the same spot. */
  aimSpreadLengthM: number;
  aimSpreadLineM: number;
}

export const LENGTH_PLANS: Record<string, LengthPlan> = {
  'Test match: good length': {
    name: 'Test match: good length',
    options: [
      { label: 'good length', lengthM: 6.5, lineOffM: 0.18, weight: 0.62 },
      { label: 'fuller', lengthM: 4.6, lineOffM: 0.15, weight: 0.18 },
      { label: 'back of a length', lengthM: 8.6, lineOffM: 0.15, weight: 0.17 },
      { label: 'short ball', lengthM: 12.5, lineOffM: 0, weight: 0.03 },
    ],
    aimSpreadLengthM: 0.35,
    aimSpreadLineM: 0.06,
  },
  'Attack the stumps': {
    name: 'Attack the stumps',
    options: [
      { label: 'full at the stumps', lengthM: 4.5, lineOffM: 0.02, weight: 0.55 },
      { label: 'good length at the stumps', lengthM: 6.2, lineOffM: 0.05, weight: 0.35 },
      { label: 'yorker length', lengthM: 1.2, lineOffM: 0, weight: 0.1 },
    ],
    aimSpreadLengthM: 0.35,
    aimSpreadLineM: 0.05,
  },
  'Short-ball barrage': {
    name: 'Short-ball barrage',
    options: [
      { label: 'back of a length', lengthM: 9, lineOffM: 0.05, weight: 0.45 },
      { label: 'bouncer length', lengthM: 13, lineOffM: -0.05, weight: 0.35 },
      { label: 'surprise full ball', lengthM: 4.5, lineOffM: 0.1, weight: 0.2 },
    ],
    aimSpreadLengthM: 0.5,
    aimSpreadLineM: 0.08,
  },
  'Fourth-stump channel': {
    name: 'Fourth-stump channel',
    options: [
      { label: 'good length, 4th stump', lengthM: 6.8, lineOffM: 0.3, weight: 0.75 },
      { label: 'fuller, 4th stump', lengthM: 5, lineOffM: 0.3, weight: 0.25 },
    ],
    aimSpreadLengthM: 0.3,
    aimSpreadLineM: 0.05,
  },
};

export interface ChosenTarget {
  option: PlanOption;
  lengthM: number;
  lineOffM: number;
}

/** Pick this ball's target from a plan (deterministic for a seed). */
export function chooseTarget(plan: LengthPlan, seed: number, rng: Rng = createRng(deriveSeed(seed, 'plan-choice'))): ChosenTarget {
  const total = plan.options.reduce((a, o) => a + o.weight, 0);
  let pick = rng.next() * total;
  let option = plan.options[plan.options.length - 1];
  for (const o of plan.options) {
    pick -= o.weight;
    if (pick <= 0) {
      option = o;
      break;
    }
  }
  return {
    option,
    lengthM: option.lengthM + rng.gauss() * plan.aimSpreadLengthM,
    lineOffM: option.lineOffM + rng.gauss() * plan.aimSpreadLineM,
  };
}
