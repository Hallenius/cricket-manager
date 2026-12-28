// The highlights reel: which balls are worth showing in 3D, and which of them
// belong to the last session, the day or the whole match.
import { OVERS_PER_DAY, SESSION_OVERS, type BallRecord, type MatchState } from '../src/engine/index.ts';

/** What highlights mode stops to show: boundaries, wickets and reviews, or every run too. */
export type HighlightLevel = 'big' | 'runs';
export type ReelSpan = 'session' | 'day' | 'match';

export interface Highlight {
  innings: number;
  /** Which side was batting (match team index). */
  team: number;
  /** The over's number within the match, from 0 (for the session and day). */
  over: number;
  ball: BallRecord;
  /** The score as the ball was bowled, and after it. */
  before: Score;
  after: Score;
}
export interface Score { runs: number; wkts: number; legal: number }

export function isHighlight(b: BallRecord, level: HighlightLevel): boolean {
  return !!b.outcome.wicket || !!b.outcome.boundary || !!b.outcome.umpiring?.review || (level === 'runs' && b.outcome.runs > 0);
}

/** One ball of the over `prev` was about to bowl, with the score around it. */
export function highlightAt(prev: MatchState, balls: BallRecord[], i: number): Highlight {
  const score: Score = { runs: prev.innings.runs, wkts: prev.innings.wickets, legal: prev.innings.overs * 6 };
  const add = (b: BallRecord) => {
    score.runs += b.outcome.runs + b.outcome.extras;
    if (b.outcome.wicket) score.wkts++;
    if (b.outcome.legal) score.legal++;
  };
  balls.slice(0, i).forEach(add);
  const before = { ...score };
  add(balls[i]);
  return { innings: prev.inningsNo, team: prev.inningsTeams[prev.inningsNo] ?? 0, over: prev.matchOvers, ball: balls[i], before, after: { ...score } };
}

/** The highlights of the session or day that `lastOver` (from 0) was bowled in, or of the match. */
export function pickReel(reel: Highlight[], span: ReelSpan, lastOver: number): Highlight[] {
  if (span === 'match') return reel;
  const len = span === 'session' ? SESSION_OVERS : OVERS_PER_DAY;
  const k = Math.floor(Math.max(0, lastOver) / len);
  return reel.filter((h) => Math.floor(h.over / len) === k);
}

/** What to call it on screen once it has happened. */
export function highlightTag(b: BallRecord): string {
  const r = b.outcome.umpiring?.review;
  if (r) return `Review: ${b.outcome.wicket ? 'out' : 'not out'}`;
  if (b.outcome.wicket) return 'Wicket';
  if (b.outcome.boundary) return b.outcome.boundary === 6 ? 'Six' : 'Four';
  const { runs, wide, noBall, byes, byeKind } = b.outcome;
  if (wide) return 'Wide';
  if (noBall) return 'No ball';
  if (byes) return `${byes} ${byeKind}${byes === 1 ? '' : 's'}`;
  return runs ? `${runs} run${runs === 1 ? '' : 's'}` : 'Dot ball';
}
