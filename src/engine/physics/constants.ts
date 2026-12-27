/** Fixed dimensions from the Laws of Cricket (MCC). Distances in metres. */
export const PITCH = {
  /** Bowler's stumps are at x = 0, batter's stumps at x = STUMPS_GAP. */
  stumpsGap: 20.12 + 2 * 1.22, // 22.56 m
  poppingCreaseFromStumps: 1.22,
  halfWidth: 3.05 / 2,
  returnCreaseHalfWidth: 1.32,
  stumpsHeight: 0.711,
  stumpsHalfWidth: 0.2286 / 2,
} as const;

export const BATTER_STUMPS_X = PITCH.stumpsGap;
export const BATTER_POPPING_X = PITCH.stumpsGap - PITCH.poppingCreaseFromStumps;
export const BOWLER_POPPING_X = PITCH.poppingCreaseFromStumps;

/** Men's ball (Law 4): 155.9–163 g, circumference 22.4–22.9 cm. */
export const BALL = {
  mass: 0.16,
  radius: 0.2265 / (2 * Math.PI),
} as const;

export const G = 9.81;
