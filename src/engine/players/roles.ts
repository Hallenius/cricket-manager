import type { BattingApproach } from '../batting/shots.ts';

/**
 * Roles the manager gives players in the side. A batting role is how they go
 * about it when the team plan is "Natural game" (any other order wins). A
 * bowling role steers when the captain brings them on; the manager can still
 * name any bowler for any over.
 */
export type BatRole = 'natural' | 'blocker' | 'anchor' | 'strokeMaker' | 'hitter';
export type BowlRole = 'auto' | 'newBall' | 'firstChange' | 'stock' | 'strike' | 'partTime' | 'none';

export const BAT_ROLES: Record<BatRole, { label: string; detail: string; approach?: BattingApproach }> = {
  natural: { label: 'Natural game', detail: 'Plays their own way.' },
  blocker: { label: 'Blocker', detail: 'Survival first: digs in and lets others score.', approach: 'survive' },
  anchor: { label: 'Anchor', detail: 'Bats time and takes few risks.', approach: 'defensive' },
  strokeMaker: { label: 'Stroke-maker', detail: 'Looks to score and takes the game on.', approach: 'attacking' },
  hitter: { label: 'Big hitter', detail: 'Swings hard from the start, for better or worse.', approach: 'reckless' },
};

export const BOWL_ROLES: Record<BowlRole, { label: string; detail: string }> = {
  auto: { label: 'Captain decides', detail: 'The captain brings them on as he sees fit.' },
  newBall: { label: 'New ball', detail: 'Opens the bowling and comes back for the second new ball.' },
  firstChange: { label: 'First change', detail: 'Held back from the new ball, then first to come on.' },
  stock: { label: 'Stock bowler', detail: 'Holds up an end with longer spells and more overs.' },
  strike: { label: 'Strike bowler', detail: 'Short, sharp spells when fresh.' },
  partTime: { label: 'Part-timer', detail: 'Only a few overs, to rest the main bowlers.' },
  none: { label: 'Doesn\u2019t bowl', detail: 'Not used unless nobody else can bowl.' },
};

/** Overs of a new ball that belong to the new-ball bowlers. */
export const NEW_BALL_SPELL = 8;

/** Adjusts the captain's score for a bowler to their role. `spell` is the overs in their current spell (0 = not on). */
export function roleScore(score: number, role: BowlRole | undefined, c: { ballAge: number; energy: number; spell: number; newBallNamed: boolean }): number {
  const fresh = c.ballAge < NEW_BALL_SPELL;
  // Once somebody has been given the new ball, the others wait for it to lose its shine.
  let x = c.newBallNamed && fresh && role !== 'newBall' ? 0.2 : 1;
  switch (role) {
    case 'newBall': if (fresh) x *= c.energy >= 0.5 ? 1.6 : 0.5; break;
    case 'firstChange': x *= fresh ? 0.6 : c.ballAge < 30 ? 1.3 : 1; break;
    case 'stock': if (!fresh) x *= 1.2; break;
    case 'strike': x *= c.spell >= 4 ? 0.4 : c.energy >= 0.8 ? 1.25 : 0.8; break;
    case 'partTime': x *= 0.55; break;
    case 'none': return score * x - 1000;
  }
  return score * x;
}
