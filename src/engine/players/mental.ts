import { clamp, lerp } from '../physics/math.ts';

/**
 * Mental attributes, 1-20 like every other attribute. Shared by batters,
 * bowlers and (later) fielders and captains.
 *
 * What each one does in the engine so far:
 * - Decisions: bowlers pick better variations when they go off-plan; batters
 *   judge line and length (and off stump) more precisely and choose better shots.
 * - Anticipation: batters react to late movement off the pitch (more of the
 *   unseen movement corrected); fielders react faster (later).
 * - Composure: how much pressure costs. Bowlers get rattled when they're
 *   attacked and lose accuracy; batters hemmed in by dot balls may play a
 *   rash shot. Also how long a bowler keeps a tight line through a spell.
 * - Teamwork: how faithfully a bowler follows the set plan.
 * - Leadership: also helps a bowler stick to the plan. A captain's Leadership
 *   steadies their bowlers under pressure and gives a small lift to their
 *   mental attributes.
 * - Aggression: bowlers lean toward intimidation: more short balls, a little
 *   extra pace and effort, less accuracy if their technique is limited, and
 *   batters facing them judge the ball slightly worse.
 * - Determination: keeps morale up when the match is slipping; very high
 *   Determination gives a small lift when the team is losing.
 * - Tactical awareness: how well a player reads the match when left to their
 *   own devices: batters choosing their moments, bowlers going off-plan, and
 *   captains' bowling changes, match-ups, fields, declarations and reviews.
 */
export interface MentalAttributes {
  decisions: number;
  anticipation: number;
  composure: number;
  teamwork: number;
  leadership: number;
  aggression: number;
  determination: number;
  /** How often a player tries the unorthodox: reverse sweeps, ramps, switch hits, charging, slogs. */
  flair: number;
  /**
   * Keeping standards up when tired: late in a long day in the field, deep
   * into a spell or an innings. Covers batting, bowling and fielding.
   */
  concentration: number;
  /** Match awareness (see tactical.ts): the quality of their own calls when nobody has given them an order. */
  tactical: number;
}

export const MENTAL_KEYS: (keyof MentalAttributes)[] = ['decisions', 'anticipation', 'composure', 'teamwork', 'leadership', 'aggression', 'determination', 'flair', 'concentration', 'tactical'];

export const MENTAL_LABELS: Record<keyof MentalAttributes, string> = {
  decisions: 'Decisions', anticipation: 'Anticipation', composure: 'Composure', teamwork: 'Teamwork',
  leadership: 'Leadership', aggression: 'Aggression', determination: 'Determination', flair: 'Flair', concentration: 'Concentration', tactical: 'Tactical awareness',
};

export const DEFAULT_MENTAL: MentalAttributes = {
  decisions: 10, anticipation: 10, composure: 10, teamwork: 10, leadership: 10, aggression: 10, determination: 10, flair: 10, concentration: 10, tactical: 10,
};

export const mentalOf = (m?: Partial<MentalAttributes>): MentalAttributes => ({ ...DEFAULT_MENTAL, ...m });

/** 1..20 → 0..1 */
export const mu = (a: number): number => clamp((a - 1) / 19, 0, 1);

/**
 * The match situation as the players feel it, and the captain on the field.
 * situation: -1 = clearly losing, 0 = even, +1 = clearly winning (for this player's team).
 */
export interface MentalContext {
  situation?: number;
  /** The fielding captain's Leadership (bowlers) or batting captain's (batters). */
  captainLeadership?: number;
  /** Batting at the other end to the captain: the captain's lift is doubled. */
  withCaptain?: boolean;
}

/**
 * Effective mental attributes after the captain's lift and the match
 * situation. A Leadership-20 captain adds up to +1.5 to Decisions, Composure
 * and Determination; a weak one (below 10) adds nothing. Very determined
 * players (16+) find up to +1.5 more of everything when losing; players with
 * low Determination lose up to 2 points of Composure and Decisions.
 */
export function effectiveMental(m: MentalAttributes, ctx: MentalContext = {}): MentalAttributes {
  const lift = ctx.captainLeadership !== undefined ? Math.max(0, (ctx.captainLeadership - 10) / 10) * 1.5 * (ctx.withCaptain ? 2 : 1) : 0;
  const losing = Math.max(0, -(ctx.situation ?? 0));
  const det = mu(m.determination);
  const swing = losing * (det > 0.75 ? lerp(0, 1.5, (det - 0.75) / 0.25) : -lerp(2, 0, det / 0.75));
  const up = (v: number, k = 1) => clamp(v + k * lift + swing, 1, 20);
  return {
    ...m,
    decisions: up(m.decisions),
    composure: up(m.composure),
    determination: up(m.determination),
    anticipation: clamp(m.anticipation + Math.max(0, swing), 1, 20),
  };
}

/** Morale (0..1) from the match situation: Determination slows the slide. */
export function morale(m: MentalAttributes, situation = 0): number {
  const losing = Math.max(0, -situation);
  return clamp(0.7 + 0.3 * situation - losing * 0.5 * (1 - mu(m.determination)), 0, 1);
}

/**
 * How rattled a bowler is (0..1) after a ball: runs off the bat build it,
 * boundaries most of all, a wicket clears most of it, dot balls settle them.
 * Composure and the captain slow the build-up.
 */
export function updateRattled(rattled: number, m: MentalAttributes, ball: { runs: number; boundary: boolean; wicket: boolean }, captainLeadership?: number): number {
  if (ball.wicket) return rattled * 0.3;
  if (ball.runs === 0) return rattled * 0.85;
  const calm = 1 - 0.6 * mu(m.composure) - (captainLeadership !== undefined ? 0.2 * Math.max(0, (captainLeadership - 10) / 10) : 0);
  const hit = ball.boundary ? 0.22 : 0.04 * ball.runs;
  return clamp(rattled * 0.9 + hit * Math.max(0.15, calm), 0, 1);
}

/**
 * A bowler's confidence after a ball (0..1, 0.5 neutral). Dot balls in a row build it, a wicket lifts it a lot;
 * boundaries knock it (Composure softens the blow) and the strike being rotated easily wears it down.
 */
export function updateBowlerConfidence(conf: number, m: MentalAttributes, ball: { runs: number; extras: number; boundary: number; wicket: boolean; dotStreak: number; edged?: boolean; beaten?: boolean; lbwShout?: boolean }): number {
  let c = conf;
  // Near misses: an edge, beating the bat or a big LBW shout all feel like progress.
  if (!ball.wicket) c += (ball.edged ? 0.008 : 0) + (ball.beaten ? 0.005 : 0) + (ball.lbwShout ? 0.008 : 0);
  if (ball.wicket) c += 0.16;
  else if (ball.runs === 0 && ball.extras === 0) c += 0.004 + 0.003 * Math.min(ball.dotStreak, 6);
  else {
    const soft = 1 - 0.5 * mu(m.composure);
    if (ball.boundary === 6) c -= 0.12 * soft;
    else if (ball.boundary === 4) c -= 0.08 * soft;
    else c -= 0.018 * Math.min(ball.runs, 3) * soft;
    if (ball.extras) c -= 0.02;
  }
  return clamp(c, 0, 1);
}

/** End of an over: a maiden is a lift; otherwise confidence drifts back toward neutral (Determination slows a slide). */
export function bowlerConfidenceAfterOver(conf: number, m: MentalAttributes, maiden: boolean): number {
  let c = conf + (maiden ? 0.06 : 0);
  const pull = c < 0.5 ? lerp(0.2, 0.1, mu(m.determination)) : 0.15;
  c = 0.5 + (c - 0.5) * (1 - pull);
  return clamp(c, 0, 1);
}

/**
 * Pressure on a batter (0..1). Their own run of dot balls counts most, but the
 * squeeze is felt at both ends: balls since the batting side last scored add
 * half as much again, and each maiden in a row after the first adds a little more.
 * A single from either batter lifts the team squeeze; only scoring lifts their own.
 */
export const dotPressure = (dots: number, scoreless = 0, maidensInRow = 0) =>
  clamp(dots / 18 + Math.max(0, scoreless - dots) / 36 + 0.05 * Math.max(0, maidensInRow - 1), 0, 1);

/**
 * Confidence lost when the strike is turned over in the middle of a set-up
 * (away, away... single, and the trap ball has nobody to bowl at). Each
 * broken set-up in the spell stings a little more; Composure softens it.
 */
export function brokenSetUpKnock(m: MentalAttributes, brokenBefore: number): number {
  return (0.012 + 0.008 * Math.min(brokenBefore, 4)) * (1 - 0.5 * mu(m.composure));
}
