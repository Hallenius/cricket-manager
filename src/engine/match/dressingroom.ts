import { type MockBatter, type Tempo, confidenceFor, tempoLevel } from '../batting/shots.ts';
import { startStyle, targetBoost } from '../batting/styles.ts';
import { type Bowler, isSpin, bowlerStyle } from '../bowling/bowler.ts';
import { clamp, lerp } from '../physics/math.ts';
import { createRng, deriveSeed } from '../physics/rng.ts';
import { type MentalAttributes, dotPressure, mentalOf, mu } from '../players/mental.ts';
import { liftAt } from '../players/positions.ts';
import type { BallRecord, BatterCard, InningsState, OverResult } from './over.ts';
import type { MatchState } from './match.ts';

/**
 * The manager's side of an innings: short messages to the batters (shouts),
 * goals for a stand, how each batter is feeling, what the assistant coach
 * notices about the bowling side, and what a declaration would mean.
 * None of it takes a decision away from the manager or bats for the players.
 */

// ---------------------------------------------------------------- shouts
export type ShoutId = 'seeOff' | 'partTimer' | 'shortBall' | 'rotate' | 'digIn' | 'positive' | 'settle';
export interface Shout {
  label: string;
  /** What it does for a batter who takes it in, for the manager. */
  effect: string;
}
export const SHOUTS: Record<ShoutId, Shout> = {
  seeOff: { label: 'See off the new ball', effect: 'More concentration and patience while the ball is new' },
  partTimer: { label: 'Target the part-timer', effect: 'More attacking and cleaner hitting, against part-time bowlers only' },
  shortBall: { label: 'Take on the short ball', effect: 'Surer pulls and hooks, and less rattled by quick bowling' },
  rotate: { label: 'Keep the strike moving', effect: 'Dot balls build less pressure' },
  digIn: { label: 'Dig in', effect: 'More concentration and determination, fewer risks' },
  positive: { label: 'Put the pressure back on', effect: 'More attacking, with a little more belief' },
  settle: { label: 'Settle down, one ball at a time', effect: 'More composure, and shakes off some of the nerves' },
};
/** Overs a message lasts, counting the one in progress. */
export const SHOUT_OVERS = 6;
/** Overs over which earlier messages still make the next one easier to tune out. */
const SHOUT_MEMORY = 30;
/** The ball counts as new for this long. */
const NEW_BALL_FOR = 20;

/** The last message sent out, and who took it in. */
export interface SentShout { id: ShoutId; at: number; innings: number; heard: Record<string, boolean> }

/** The manager's standing with the players (0-1) when nothing is known about them yet. */
export const NEW_COACH_RESPECT = 0.5;
/** Standing with the players from recent results, newest last: 1 a win, 0 a draw, -1 a loss. Winning earns respect; the latest results count most. */
export function coachRespect(results: number[]): number {
  let r = NEW_COACH_RESPECT;
  for (const x of results) r += x > 0 ? 0.16 * (0.95 - r) : x < 0 ? -0.13 * (r - 0.15) : 0;
  return clamp(r, 0.15, 0.95);
}
export const respectWord = (r: number): string => (r >= 0.72 ? 'They hang on your every word' : r >= 0.58 ? 'They respect you' : r >= 0.42 ? 'They\u2019re still making up their minds about you' : 'You\u2019re losing the dressing room');

const recentShouts = (s: Pick<MatchState, 'shoutsAt' | 'matchOvers'>) => (s.shoutsAt ?? []).filter((o) => s.matchOvers - o < SHOUT_MEMORY).length;
/** The chance a message lands with this batter: respect for the manager first, then Teamwork; too many messages and they stop listening. */
export function shoutChance(s: Pick<MatchState, 'respect' | 'shoutsAt' | 'matchOvers'>, b: Pick<MockBatter, 'mental' | 'traits'>): number {
  const m = mentalOf(b.mental);
  const own = b.traits?.includes('maverick') || b.traits?.includes('slogger') ? 0.12 : 0;
  return clamp(0.12 + 0.7 * (s.respect ?? NEW_COACH_RESPECT) + 0.4 * (mu(m.teamwork) - 0.45) - own - 0.12 * recentShouts(s), 0.05, 0.95);
}
/** The message still in the batters' heads, if there is one. */
export function liveShout(s: Pick<MatchState, 'shout' | 'matchOvers' | 'inningsNo'>): SentShout | undefined {
  const x = s.shout;
  return x && x.innings === s.inningsNo && s.matchOvers - x.at < SHOUT_OVERS ? x : undefined;
}
/** Send a message to these batters (the two in). It replaces nothing: one message at a time. */
export function sendShout(s: MatchState, id: ShoutId, batters: string[] = s.innings.atCrease.map((b) => b.name)): MatchState {
  if (s.result || liveShout(s)) return s;
  const all = [...s.innings.atCrease, ...s.innings.toCome];
  const heard: Record<string, boolean> = {};
  for (const n of batters) {
    const b = all.find((x) => x.name === n);
    if (b) heard[n] = createRng(deriveSeed(s.seed, `shout-${s.inningsNo}-${s.matchOvers}-${n}`)).next() < shoutChance(s, b);
  }
  return { ...s, shout: { id, at: s.matchOvers, innings: s.inningsNo, heard }, shoutsAt: [...(s.shoutsAt ?? []), s.matchOvers].slice(-12) };
}
/** The message each batter is carrying, by name: goes into the batting orders. */
export function shoutsHeard(s: Pick<MatchState, 'shout' | 'matchOvers' | 'inningsNo'>): Record<string, ShoutId> {
  const x = liveShout(s);
  return x ? Object.fromEntries(Object.entries(x.heard).filter(([, ok]) => ok).map(([n]) => [n, x.id])) : {};
}

export interface ShoutEffect {
  /** Points on mental attributes. */
  mental?: Partial<Record<keyof MentalAttributes, number>>;
  /** Added to aggression (0-1 scale). */
  level?: number;
  /** Added to confidence (0-1): cleaner execution. */
  confidence?: number;
  /** What's left of the pressure from dot balls, and of the knock from hostile bowling (1 = all of it). */
  pressure?: number;
  shaken?: number;
  /** Points on the pull and hook. */
  pull?: number;
}
/** What a message does for one ball. Said at the wrong time (no new ball, no part-timer), it does nothing. */
export function shoutEffect(id: ShoutId | undefined, ball: { age: number; partTimer: number; quick: boolean }): ShoutEffect {
  switch (id) {
    case 'seeOff': return ball.age < NEW_BALL_FOR ? { mental: { concentration: 3, composure: 2, decisions: 1 }, level: -0.12, confidence: 0.04 } : {};
    case 'partTimer': return ball.partTimer > 0.4 ? { level: 0.18, confidence: 0.08 } : {};
    case 'shortBall': return ball.quick ? { pull: 2, shaken: 0.5, confidence: 0.02 } : {};
    case 'rotate': return { pressure: 0.6 };
    case 'digIn': return { mental: { concentration: 2, determination: 3 }, level: -0.12 };
    case 'positive': return { level: 0.15, confidence: 0.03 };
    case 'settle': return { mental: { composure: 3 }, shaken: 0.75, confidence: 0.04 };
    default: return {};
  }
}
/** Whether a message suits the moment, for the manager's list: false greys out its point. */
export function shoutFits(id: ShoutId, now: { age: number; partTimer: number; spin: boolean }): boolean {
  return id === 'seeOff' ? now.age < NEW_BALL_FOR : id === 'partTimer' ? now.partTimer > 0.4 : id === 'shortBall' ? !now.spin : true;
}

// ---------------------------------------------------------------- partnership goals
export type GoalKind = 'stand' | 'bat' | 'total';
export interface StandGoal {
  kind: GoalKind;
  /** "Put on 50 together". */
  label: string;
  innings: number;
  /** The two batting when it was set. A total is the side's, and outlives a wicket. */
  pair: [string, string];
  /** Runs for the stand or the side to reach. */
  runs?: number;
  /** Over of the match by which it has to be done (or batted until). */
  until?: number;
  /** Over of the match it was set in, and the score then. */
  at: number;
  from: number;
  /** Set part-way through an over: the deliveries of it already bowled don't count. */
  fromBall?: number;
}
export interface GoalResult { label: string; met: boolean; innings: number; at: number; names: string[] }

/** Confidence for reaching a goal and for falling short. It fades over the next few overs. */
export const GOAL_MET = 0.1, GOAL_MISSED = 0.07;
/** How much of a lift or a dent is left after each over. */
export const LIFT_KEPT = 0.88;

/** The score and overs when the current stand began. */
export const standStart = (s: Pick<MatchState, 'stand' | 'inningsNo'>) => (s.stand?.innings === s.inningsNo ? s.stand : { innings: s.inningsNo, runs: 0, balls: 0 });
/** Where the current stand began, after some of the next over's balls. */
export function standAfter(s: MatchState, shown: BallRecord[]): { runs: number; balls: number } {
  let { runs, balls } = standStart(s);
  let r = s.innings.runs, n = s.innings.overs * 6;
  for (const b of shown) {
    r += b.outcome.runs + b.outcome.extras;
    if (b.outcome.legal) n++;
    if (b.outcome.wicket) { runs = r; balls = n; }
  }
  return { runs, balls };
}
/** The current stand's runs and balls. */
export function standNow(s: MatchState): { runs: number; balls: number } {
  const from = standStart(s);
  return { runs: s.innings.runs - from.runs, balls: s.innings.overs * 6 - from.balls };
}

const pairNow = (s: MatchState): [string, string] => [s.innings.atCrease[0].name, s.innings.atCrease[1].name];
/** Goals worth setting now: the next landmark for the stand, batting to the break, and a score to be on by then. */
export function goalOptions(s: MatchState, clock: { toBreak?: number; breakName?: string; needed?: number }): StandGoal[] {
  if (s.result || s.innings.wickets >= 10) return [];
  const base = { innings: s.inningsNo, pair: pairNow(s), at: s.matchOvers, from: s.innings.runs };
  const { runs } = standNow(s);
  const out: StandGoal[] = [];
  const max = clock.needed ?? Infinity;
  const tail = s.innings.wickets >= 8;
  const step = tail ? 25 : 50;
  const next = Math.ceil((runs + (tail ? 8 : 15)) / step) * step;
  if (next - runs < max) out.push({ ...base, kind: 'stand', label: `Put on ${next} together`, runs: next });
  if (clock.toBreak && clock.toBreak >= 3) out.push({ ...base, kind: 'bat', label: `Bat to ${clock.breakName}`, until: s.matchOvers + clock.toBreak });
  if (!clock.toBreak || clock.toBreak > 13) out.push({ ...base, kind: 'bat', label: 'Bat out the next 10 overs', until: s.matchOvers + 10 });
  if (clock.toBreak && clock.toBreak >= 6) {
    const round = clock.toBreak >= 14 ? 25 : 10;
    const total = Math.ceil((s.innings.runs + 3.1 * clock.toBreak) / round) * round;
    if (total - s.innings.runs < max) out.push({ ...base, kind: 'total', label: `Reach ${total} by ${clock.breakName}`, runs: total, until: s.matchOvers + clock.toBreak });
  }
  return out;
}
export const setGoal = (s: MatchState, goal: StandGoal | undefined): MatchState => ({ ...s, goal });

/** How far along a goal is, 0-1, and in words, as the viewer has seen it. */
export function goalProgress(g: StandGoal, now: { stand: number; runs: number; matchOvers: number }): { done: number; text: string } {
  const left = g.until === undefined ? 0 : Math.max(0, Math.ceil(g.until - now.matchOvers));
  const overs = `${left} over${left === 1 ? '' : 's'}`;
  if (g.kind === 'stand') return { done: clamp(now.stand / g.runs!, 0, 1), text: `${Math.max(0, g.runs! - now.stand)} to go` };
  if (g.kind === 'bat') return { done: clamp((now.matchOvers - g.at) / (g.until! - g.at), 0, 1), text: `${overs} to go` };
  return { done: clamp((now.runs - g.from) / Math.max(1, g.runs! - g.from), 0, 1), text: `${Math.max(0, g.runs! - now.runs)} more in ${overs}` };
}

/**
 * After an over: follow the stand ball by ball and settle the goal if it was
 * reached or missed. `s.innings` is the innings after the over, `was` before it. Changes `s`.
 */
export function settleStand(s: MatchState, was: InningsState, over: OverResult): void {
  const inn = s.inningsNo;
  let stand = { ...standStart(s) };
  let g = s.goal?.innings === inn ? s.goal : undefined;
  let runs = was.runs, balls = was.overs * 6;
  let result: { met: boolean; names: string[] } | undefined;
  // Balls bowled before the goal was set don't count towards it.
  const skip = g && g.at === s.matchOvers - 1 ? g.fromBall ?? 0 : 0;
  for (const [i, b] of over.balls.entries()) {
    runs += b.outcome.runs + b.outcome.extras;
    if (b.outcome.legal) balls++;
    if (g && i >= skip && !result && g.runs !== undefined && (g.kind === 'stand' ? runs - stand.runs : runs) >= g.runs) result = { met: true, names: [b.striker, b.nonStriker ?? ''].filter(Boolean) };
    const w = b.outcome.wicket;
    if (!w) continue;
    const gone = w.batter ?? b.striker;
    // The one left behind feels a broken stand; a side's total can still be reached.
    if (g && i >= skip && !result && g.kind !== 'total') result = { met: false, names: [b.striker, b.nonStriker ?? ''].filter((n) => n && n !== gone) };
    stand = { innings: inn, runs, balls };
  }
  s.stand = stand;
  if (!g) { if (s.goal) s.goal = undefined; return; }
  const inNow = s.innings.atCrease.map((b) => b.name);
  if (!result && g.until !== undefined && s.matchOvers >= g.until) result = { met: g.kind === 'bat', names: inNow };
  // A side all out short of its total has missed it.
  if (!result && over.allOut) result = { met: false, names: [] };
  // The pair changed without a wicket (one went off hurt): the goal lapses.
  if (!result && g.kind !== 'total' && !g.pair.every((n) => inNow.includes(n))) { s.goal = undefined; return; }
  if (!result) return;
  s.goal = undefined;
  s.goals = [...(s.goals ?? []), { label: g.label, met: result.met, innings: inn, at: s.matchOvers, names: result.names }];
  const lift = { ...(s.innings.lift ?? {}) };
  for (const n of result.names) lift[n] = clamp((lift[n] ?? 0) + (result.met ? GOAL_MET : -GOAL_MISSED), -0.15, 0.15);
  s.innings = { ...s.innings, lift };
}

// ---------------------------------------------------------------- how a batter is feeling
/** A batter's last few balls: runs off each, or -1 for a play-and-miss or an edge. */
export const LATELY = 24;
export type MoodTone = 'good' | 'even' | 'warn' | 'bad';
export interface Mood {
  label: string;
  tone: MoodTone;
  /** One line on why, for the tooltip. */
  why: string;
  /** How quickly they want to score. */
  mindset: 'Positive' | 'Balanced' | 'Cautious';
}
/** What the crowd can see of the innings: enough to read a batter's mood. */
export type InningsView = Pick<InningsState, 'hostility' | 'dots' | 'scoreless' | 'maidensInRow' | 'lately' | 'lift'> & { card?: Record<string, Pick<BatterCard, 'runs' | 'balls'>> };

/** The innings as it stood after some of an over's balls, from what each ball recorded. */
export function viewAfter(was: InningsState, shown: BallRecord[]): InningsView {
  const v = { hostility: { ...was.hostility }, dots: { ...was.dots }, lately: { ...was.lately }, card: {} as Record<string, { runs: number; balls: number }>, scoreless: was.scoreless, maidensInRow: was.maidensInRow, lift: was.lift };
  for (const [n, c] of Object.entries(was.card ?? {})) v.card[n] = { runs: c.runs, balls: c.balls };
  for (const b of shown) {
    if (b.felt) { v.hostility[b.striker] = b.felt.hostility; v.dots[b.striker] = b.felt.dots; v.scoreless = b.felt.scoreless; }
    const c = (v.card[b.striker] ??= { runs: 0, balls: 0 });
    c.runs += b.outcome.runs;
    if (!b.outcome.wide) { c.balls++; v.lately[b.striker] = [...(v.lately[b.striker] ?? []), latelyOf(b)].slice(-LATELY); }
  }
  return v;
}
/** One ball for `lately`. */
export const latelyOf = (b: Pick<BallRecord, 'outcome' | 'shot'>): number =>
  (b.outcome.runs === 0 && (b.outcome.beatBat || b.shot.contact === 'thin edge' || b.shot.contact === 'thick edge') ? -1 : b.outcome.runs);

/** How quickly this batter wants to score: their orders and nature, how set they are, and any message they've taken in. */
export function mindsetOf(b: MockBatter, tempo: Tempo | undefined, spin: boolean, confidence: number, nudge = 0): Mood['mindset'] {
  const level = clamp(tempoLevel(tempo ?? { approach: 'natural' }, b, spin) + nudge, 0, 1.1) * lerp(0.75, 1.1, confidence);
  return level >= 0.5 ? 'Positive' : level < 0.27 ? 'Cautious' : 'Balanced';
}

/** One read on a batter: the most pressing thing about their innings at the moment. */
export function batterMood(b: MockBatter, v: InningsView, o: { place?: number; tempo?: Tempo; spin?: boolean; nudge?: number } = {}): Mood {
  const m = mentalOf(b.mental);
  const c = v.card?.[b.name] ?? { runs: 0, balls: 0 };
  const lift = v.lift?.[b.name] ?? 0;
  const conf = clamp(confidenceFor(b.form, startStyle(b.traits, c.balls).eyeBalls, liftAt(b.spot, o.place ?? 0)) + lift, 0, 1);
  const hostile = v.hostility?.[b.name] ?? 0;
  const dots = v.dots?.[b.name] ?? 0;
  const pressure = dotPressure(dots, v.scoreless ?? 0, v.maidensInRow ?? 0);
  const lately = v.lately?.[b.name] ?? [];
  const recent = lately.reduce((a, x) => a + Math.max(0, x), 0);
  const chances = lately.slice(-18).filter((x) => x < 0).length;
  const full = lately.length >= 18;
  // Slow and fast starters, and those who like to target spin or pace (as simulateOver does it).
  const free = o.tempo?.targetRunRate === undefined && (o.tempo?.approach ?? 'natural') === 'natural';
  const style = o.tempo?.targetRunRate === undefined && o.tempo?.approach === 'survive' ? 0 : startStyle(b.traits, c.balls).level + targetBoost(b, !!o.spin, free);
  const mindset = mindsetOf(b, o.tempo, !!o.spin, conf, (o.nudge ?? 0) + style);
  const mood = (label: string, tone: MoodTone, why: string): Mood => ({ label, tone, why, mindset });

  if (hostile >= 0.3) return mood('Rattled by the short ball', 'bad', 'Hostile bowling has knocked their confidence. Hitting a boundary or getting away from it settles them.');
  if (hostile >= 0.15) return mood('Unsettled by the short ball', 'warn', 'The quicks are starting to get to them.');
  if (c.runs >= 90 && c.runs < 100) return mu(m.composure) + mu(b.bigMoments ?? 10) < 1 ? mood('Nervous nineties', 'warn', 'So close to a hundred, and feeling it.') : mood('Eyeing the hundred', 'good', 'In the nineties and in control.');
  if (chances >= 5) return mood('Living dangerously', 'warn', `Beaten or edged ${chances} times in their last ${Math.min(18, lately.length)} balls.`);
  if (pressure >= 0.5) {
    if (m.composure <= 9 && m.determination < 14) return mood('Frustrated', 'bad', 'Tied down, and could try something rash to break free.');
    return m.determination >= 13 || mindset === 'Cautious' ? mood('Digging in', 'even', `${dots} dot balls in a row, and happy to fight it out.`) : mood('Bogged down', 'warn', `${dots} dot balls in a row. The pressure is building.`);
  }
  if (c.balls < 15 && c.runs < 15) return conf < 0.4 && m.composure <= 11 ? mood('Nervous', 'warn', 'New to the crease, and not sure of themselves yet.') : mood('Getting their eye in', 'even', 'New to the crease. Timing comes with balls faced.');
  if (full && recent >= 24) return mood('Seeing it like a beach ball', 'good', `${recent} runs from their last ${lately.length} balls.`);
  if (lift <= -0.04) return mood('Deflated', 'warn', 'Missing the goal has knocked them. It wears off in a few overs.');
  if (full && recent <= 3) return m.composure >= 12 ? mood('Patient', 'good', 'Not scoring much, and not bothered by it.') : mood('Bogged down', 'warn', `Only ${recent} run${recent === 1 ? '' : 's'} from their last ${lately.length} balls.`);
  if (c.balls >= 150 && m.concentration <= 9) return mood('Losing focus', 'warn', 'A long time at the crease. Their concentration is going.');
  if (lift >= 0.04) return mood('Lifted', 'good', 'Reaching the goal has given them a boost.');
  if (full && recent >= 13) return mood('In full flow', 'good', `${recent} runs from their last ${lately.length} balls.`);
  if (c.balls >= 80 && m.composure >= 13) return mood('Calm', 'good', 'Well set, and nothing is bothering them.');
  if (conf >= 0.72) return mood('Settled', 'good', 'Eye in and timing it well.');
  return mood('Settling in', 'even', 'Finding their feet. More time at the crease will help.');
}

// ---------------------------------------------------------------- the assistant coach
export type NoteKind = 'angle' | 'keeper' | 'short' | 'reverse' | 'crowded' | 'spread' | 'legTrap';
/** Something the assistant coach has noticed about the bowling side. */
export interface CoachNote { kind: NoteKind; title: string; text: string; innings: number; at: number }
/** What the assistant coach remembers, so nothing is said twice. */
export interface CoachEye {
  innings: number;
  /** The side of the wicket each bowler last used to each batter, key "bowler|batter". */
  angle: Record<string, 'over' | 'around'>;
  /** When each thing was last said, by over of the match. */
  said: Record<string, number>;
  /** Men round the bat and on the rope for each bowler the last time they bowled to a batter, key "bowler|batter". */
  field: Record<string, { close: number; deep: number }>;
}
/** Overs before the same thing can be said again, and the fewest between any two notes. */
const SAY_AGAIN: Record<NoteKind, number> = { angle: 8, keeper: 999, short: 15, reverse: 40, crowded: 15, spread: 15, legTrap: 15 };
const QUIET = 2;

const closeIn = (b: BallRecord) => b.fielders.filter((f) => !f.keeper && !f.bowler && f.d < 14 && Math.abs(f.az) < 125).length;
const onRope = (b: BallRecord) => b.fielders.filter((f) => f.d > 52).length;
/** Men behind square and round the corner on the leg side, for the hook. */
const legSide = (b: BallRecord) => b.fielders.filter((f) => !f.keeper && !f.bowler && f.az < -15).length;

/** What the assistant coach has to say after an over: at most one thing, the hardest to spot first. Changes `s`. */
export function coachWatch(s: MatchState, over: OverResult, bowler: Bowler, reversing: boolean): void {
  const balls = over.balls;
  if (!balls.length) return;
  const eye: CoachEye = s.coachEye?.innings === s.inningsNo
    ? { ...s.coachEye, angle: { ...s.coachEye.angle }, said: { ...s.coachEye.said }, field: { ...s.coachEye.field } }
    : { innings: s.inningsNo, angle: {}, said: {}, field: {} };
  const spin = isSpin(bowlerStyle(bowler));
  const found: { kind: NoteKind; key: string; title: string; text: string }[] = [];

  for (const n of new Set(balls.map((b) => b.striker))) {
    const to = balls.filter((b) => b.striker === n);
    if (to.length < 2 || !to.every((b) => b.choice.wicket === to[0].choice.wicket)) continue;
    const key = `${bowler.name}|${n}`, side = to[0].choice.wicket, was = eye.angle[key];
    eye.angle[key] = side;
    if (was && was !== side) found.push({ kind: 'angle', key, title: `${bowler.name} has gone ${side === 'around' ? 'round' : 'over'} the wicket`, text: `It\u2019s a new angle to ${n}. Watch the line.` });
  }
  const recentStriker = balls[balls.length - 1].striker;
  if (reversing) found.push({ kind: 'reverse', key: String(s.innings.newBallAt ?? 0), title: 'It\u2019s reversing', text: 'The old ball is going the other way for the quicks. Late movement, and full balls are the danger.' });
  const names = [...new Set(balls.map((b) => b.striker))];
  for (const n of names) {
    const to = balls.filter((b) => b.striker === n);
    const last = to[to.length - 1];
    const now = { close: closeIn(last), deep: onRope(last) }, key = `${bowler.name}|${n}`, was = eye.field[key];
    eye.field[key] = now;
    const short = spin ? 0 : to.filter((b) => b.choice.ball.type === 'bouncer' || b.choice.lengthM > 9.5).length;
    if (short >= 3) found.push(legSide(last) >= 6
      ? { kind: 'legTrap', key: n, title: `Leg-side trap for ${n}`, text: `Short bowling with ${legSide(last)} men on the leg side. They want the hook in the air.` }
      : { kind: 'short', key: n, title: `They\u2019re going short at ${n}`, text: `${short} short balls in that over from ${bowler.name}.` });
    if (was && now.close >= was.close + 2 && now.close >= 3) found.push({ kind: 'crowded', key: n, title: `Men round the bat for ${n}`, text: `${now.close} close in now, so there are gaps further out.` });
    if (was && now.deep >= was.deep + 2 && now.deep >= 4) found.push({ kind: 'spread', key: n, title: `They\u2019ve spread the field to ${n}`, text: `${now.deep} men on the rope now. Boundaries are harder, singles are easier.` });
  }
  if (spin && balls.some((b) => b.fielders.some((f) => f.keeper && f.d < 3))) found.push({ kind: 'keeper', key: bowler.name, title: 'Keeper\u2019s up to the stumps', text: `He\u2019s standing up to ${bowler.name}. Leaving the crease and missing means a stumping.` });

  const order: NoteKind[] = ['reverse', 'legTrap', 'angle', 'short', 'crowded', 'spread', 'keeper'];
  const lastSaid = Math.max(-99, ...Object.values(eye.said));
  const pick = found.filter((f) => s.matchOvers - (eye.said[`${f.kind}|${f.key}`] ?? -999) >= SAY_AGAIN[f.kind])
    .filter(() => s.matchOvers - lastSaid >= QUIET)
    .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || Number(b.key === recentStriker) - Number(a.key === recentStriker))[0];
  if (pick) {
    eye.said[`${pick.kind}|${pick.key}`] = s.matchOvers;
    s.coachNotes = [...(s.coachNotes ?? []), { kind: pick.kind, title: pick.title, text: pick.text, innings: s.inningsNo, at: s.matchOvers }];
  }
  s.coachEye = eye;
}

// ---------------------------------------------------------------- declaring
export interface DeclareOutlook {
  /** What calling them in now leads to. */
  kind: 'chase' | 'moreToCome' | 'gifting' | 'conceding';
  lead: number;
  /** Overs left in the match (Infinity without a limit). */
  overs: number;
  /** For a chase: runs they need, the rate they need them at, and overs you have for each wicket. */
  target?: number;
  rate?: number;
  oversPerWicket?: number;
  /** In the first innings of the match: runs they need to avoid the follow-on. */
  followOn?: number;
}
/** What a declaration now would leave: worked out from the lead, the innings left and the overs left. */
export function declareOutlook(s: Pick<MatchState, 'format' | 'inningsNo'>, lead: number, overs: number, runs: number): DeclareOutlook {
  const last = s.format.inningsPerSide * 2 - 1;
  if (s.inningsNo >= last) return { kind: 'conceding', lead, overs };
  if (s.inningsNo + 1 < last) return { kind: 'moreToCome', lead, overs, ...(s.inningsNo === 0 && s.format.followOn ? { followOn: Math.max(0, runs - s.format.followOn + 1) } : {}) };
  if (lead < 0) return { kind: 'gifting', lead, overs };
  const target = lead + 1;
  return { kind: 'chase', lead, overs, target, ...(Number.isFinite(overs) && overs > 0 ? { rate: target / overs, oversPerWicket: overs / 10 } : {}) };
}
