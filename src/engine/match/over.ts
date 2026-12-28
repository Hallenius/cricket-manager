import { type Rope, fitField } from './rope.ts';
import { DEFAULT_BATTING, type BodyBox, type Intent, type MockBatter, type ShotResult, type Stance, type Tempo, type BattingPlan, playShot, SHOTS, stateAt, stateAtPath, timeAtX, confidenceFor } from '../batting/shots.ts';
import { liftAt } from '../players/positions.ts';
import { type Bowler, type BowlerStyle, type PlannedDelivery, bowlerStyle, isSpin, deliveryLabel, deliverySkill, planDelivery, stockTurnRps } from '../bowling/bowler.ts';
import { type MentalAttributes, dotPressure, effectiveMental, mentalOf, mu, updateRattled, updateBowlerConfidence, bowlerConfidenceAfterOver, brokenSetUpKnock } from '../players/mental.ts';
import { type PlayerCondition, DEFAULT_PHYSICAL, drainForDelivery, heatDrainFactor, recover } from '../bowling/stamina.ts';
import { type AiChoice, type BallMemory, type BowlingStrategy, type FieldChoice, type FielderSpot, BOWLING_STRATEGIES, chooseBall, setupTrapIndex, resolveField, withTargetArea, type TargetArea, type WicketSide } from '../bowling/strategies.ts';
import { DEFAULT_WEAR, ballAfterOvers, type BallBrand } from '../physics/ball.ts';
import { BALL, BATTER_STUMPS_X, PITCH } from '../physics/constants.ts';
import { type DeliveryResult, type MatchConditions, simulateDelivery } from '../physics/delivery.ts';
import { flyFrom } from '../physics/flight.ts';
import { type Pitch, type PitchWear, addDeliveryWear, createPitch } from '../physics/pitch.ts';
import { clamp, lerp } from '../physics/math.ts';
import { type Rng, createRng, deriveSeed } from '../physics/rng.ts';
import type { Vec3 } from '../physics/vec3.ts';
import type { Light } from '../physics/weather.ts';
import { type FieldingResult, type Fielder, type FieldingPlayer, type RunTimes, assignFielders, fieldShot, placeField, runTimes } from './fielding.ts';
import { describeBall } from './commentary.ts';
import { GAMBITS, gambitDoubt, planNamed } from './gambits.ts';
import { type CaptainMind, captainNous } from '../players/tactical.ts';
import { pushesFieldBack, startStyle, targetBoost } from '../batting/styles.ts';
import { readAsBatter, viewBatter } from './tactics.ts';
import { LATELY, LIFT_KEPT, type ShoutId, latelyOf, shoutEffect } from './dressingroom.ts';
import { type ReviewSides, type TightCall, type Umpire, type Umpiring, decide } from './umpires.ts';

const HW = PITCH.stumpsHalfWidth;
const R = BALL.radius;

export type DismissalKind = 'bowled' | 'lbw' | 'caught' | 'caught behind' | 'played on' | 'stumped' | 'run out';

export interface LbwReview {
  pitchedOutsideLeg: boolean;
  impact: 'in line' | 'outside off' | 'outside leg';
  /** Projected ball centre at the stumps (world y, z). */
  projected: Vec3 | null;
  wouldHit: boolean;
  /** Hitting, but less than half the ball: the umpire's original not-out stands. */
  umpiresCall: boolean;
  out: boolean;
  reason: string;
}

export interface BallOutcome {
  legal: boolean;
  wide: boolean;
  noBall: boolean;
  noBallReason: 'overstepped' | 'above head height' | null;
  /** Runs off the bat. */
  runs: number;
  /** Wides and no-balls (1 each in Tests), plus any byes or leg byes. */
  extras: number;
  /** Byes or leg byes (also counted in extras): not off the bat, and not charged to the bowler. */
  byes?: number;
  byeKind?: 'bye' | 'leg bye';
  boundary: 0 | 4 | 6;
  /** fielder: the position; player: who took it; batter: who is out (the striker unless run out at the other end). */
  wicket: { kind: DismissalKind; fielder?: string; player?: string; batter?: string; nonStriker?: boolean } | null;
  /** A wicket ball that was a no-ball. */
  savedByNoBall: boolean;
  beatBat: boolean;
  /** What the ball hit if it got past the bat. */
  hitBody: BodyBox['part'] | null;
  lbw: LbwReview | null;
  fielding: FieldingResult | null;
  /** The umpire's mistake or a review on this ball, if there was either (`wicket` is what stood in the end). */
  umpiring?: Umpiring;
}

export interface BallRecord {
  /** e.g. "12.3" */
  label: string;
  bowler: string;
  striker: string;
  /** The batter at the other end when the ball was bowled. */
  nonStriker?: string;
  strikerHand: 'right' | 'left';
  /** What sort of bowler it was, for the 3D view (missing on balls kept from older versions). */
  bowlerStyle?: BowlerStyle;
  /** What the delivery is called for this bowler (e.g. "Googly"). */
  deliveryName: string;
  /** The bowler's state of mind after this ball. */
  rattled: number;
  choice: AiChoice;
  plan: PlannedDelivery;
  delivery: DeliveryResult;
  shot: ShotResult;
  outcome: BallOutcome;
  commentary: string;
  /** A single (or three) turned the strike over in the middle of the bowler's set-up. */
  brokeSetUp?: boolean;
  energyAfter: number;
  fielders: Fielder[];
  /** How the striker was left feeling: knock from hostile bowling (0..1), dots in a row, and balls since the side scored. */
  felt?: { hostility: number; dots: number; scoreless: number };
  /** The light it was bowled in: only in a day-night match, so the ball was pink. */
  light?: Light;
}

/** First body part the ball reaches (if the bat didn't stop it), with the time. */
export function bodyHit(delivery: DeliveryResult, stance: BodyBox[]): { box: BodyBox; t: number; p: Vec3 } | null {
  let best: { box: BodyBox; t: number; p: Vec3 } | null = null;
  for (const box of stance) {
    if (box.cx >= BATTER_STUMPS_X) continue;
    // Check the front face and the middle of the box.
    for (const x of [box.cx - box.hx, box.cx]) {
      const t = timeAtX(delivery.samples, x);
      if (t === null) continue;
      const s = stateAt(delivery.samples, t);
      if (Math.abs(s.p.y - box.cy) <= box.hy + R && s.p.z >= box.z0 - R && s.p.z <= box.z1 + R) {
        if (!best || t < best.t) best = { box, t, p: s.p };
        break;
      }
    }
  }
  return best;
}

/** Hawk-Eye style LBW: pitching, impact and a projection of the path on to the stumps. */
export function reviewLbw(delivery: DeliveryResult, hit: { t: number; p: Vec3 }, off: number, shotOffered: boolean, cond: MatchConditions): LbwReview {
  const pitch = delivery.bounces[0];
  const legLine = (y: number) => -off * y; // + = toward leg
  const pitchedOutsideLeg = !!pitch && pitch.t < hit.t && legLine(pitch.position.y) > HW + R;
  const yi = hit.p.y;
  const impact: LbwReview['impact'] = Math.abs(yi) <= HW + R ? 'in line' : legLine(yi) > 0 ? 'outside leg' : 'outside off';
  const s = stateAt(delivery.samples, hit.t);
  const path = flyFrom(s, cond, {
    surfaceAt: cond.pitch.surfaceAt, rng: null, noSwing: true, sampleEvery: 0.002, maxTime: 1,
    stop: (st) => st.p.x > BATTER_STUMPS_X + 0.2,
  });
  const at = stateAtPath(path.samples, BATTER_STUMPS_X);
  const projected = at ? at.p : null;
  const wouldHit = !!at && Math.abs(at.p.y) <= HW + R && at.p.z <= PITCH.stumpsHeight + R && at.p.z > 0;
  const clearlyHitting = !!at && Math.abs(at.p.y) <= HW && at.p.z <= PITCH.stumpsHeight;
  const umpiresCall = wouldHit && !clearlyHitting;
  let out = false;
  let reason = '';
  if (pitchedOutsideLeg) reason = 'pitched outside leg';
  else if (impact === 'outside leg') reason = 'hit outside the line of leg stump';
  else if (impact === 'outside off' && shotOffered) reason = 'hit outside the line, playing a shot';
  else if (!wouldHit) reason = at && at.p.z > PITCH.stumpsHeight + R ? 'going over the top' : 'missing the stumps';
  else if (umpiresCall) reason = 'only clipping the stumps: umpire\'s call';
  else { out = true; reason = 'hitting the stumps'; }
  return { pitchedOutsideLeg, impact, projected, wouldHit, umpiresCall, out, reason };
}

/**
 * No DRS in the Shield: the umpire gives it only when sure. The further down
 * the pitch the pad was hit, and the nearer the ball was to missing a stump,
 * the more the batter gets the benefit of the doubt. Returns the chance it's not given.
 */
export const LBW_DOUBT = { perMetre: 0.5, edge: 1.0 };
export function lbwDoubt(lbw: LbwReview, impact: Vec3): number {
  const travel = Math.max(0, BATTER_STUMPS_X - impact.x - 0.6);
  const p = lbw.projected;
  // 0 when it would hit middle, half-way up; 1 at the edge of a stump or the top of the bails.
  const near = p ? clamp(Math.max(Math.abs(p.y) / (HW + R), Math.abs(p.z - PITCH.stumpsHeight / 2) / (PITCH.stumpsHeight / 2 + R)), 0, 1) : 1;
  return clamp(LBW_DOUBT.perMetre * travel + LBW_DOUBT.edge * near * near, 0, 0.95);
}

/**
 * The ball's path off the bat, from contact until it reaches the stumps: does it
 * hit the batter's own legs or body first? (An inside edge mostly goes into the pad.)
 */
function blockedByBatter(shot: ShotResult): { part: BodyBox['part']; t: number; p: Vec3 } | null {
  if (!shot.contactPoint) return null;
  const pts = [{ t: shot.contactTime, p: shot.contactPoint }, ...shot.samples.filter((s) => s.t > shot.contactTime)];
  for (let k = 0; k + 1 < pts.length; k++) {
    const a = pts[k], b = pts[k + 1];
    // Samples are 20 ms apart off the bat: step through each gap a few cm at a time.
    const steps = Math.max(1, Math.ceil(Math.hypot(b.p.x - a.p.x, b.p.y - a.p.y, b.p.z - a.p.z) / 0.02));
    for (let j = 0; j <= steps; j++) {
      const u = j / steps;
      const p = { x: lerp(a.p.x, b.p.x, u), y: lerp(a.p.y, b.p.y, u), z: lerp(a.p.z, b.p.z, u) };
      if (p.x > BATTER_STUMPS_X + R) return null;
      for (const box of shot.stance) {
        if (Math.abs(p.x - box.cx) <= box.hx + R && Math.abs(p.y - box.cy) <= box.hy + R && p.z >= box.z0 - R && p.z <= box.z1 + R) {
          return { part: box.part, t: lerp(a.t, b.t, u), p };
        }
      }
    }
  }
  return null;
}

/**
 * Byes and leg byes. Off the pad or body when the batter played at it (or got
 * out of the way), the ball sometimes runs off far enough for a leg bye, now
 * and then down to fine leg for four. Past everything, the keeper usually
 * takes it cleanly; byes come when it's down the leg side, keeps low or
 * bounces awkwardly, more often standing up to spin and from weaker glovework.
 */
export const BYES = {
  legBye: 0.75,
  legByeFour: 0.08,
  bye: 0.018,
  byeFour: 0.3,
};
function byes(delivery: DeliveryResult, shot: ShotResult, hitBody: BallOutcome['hitBody'], fielders: Fielder[], rng: Rng, off: number): { runs: number; kind: 'bye' | 'leg bye' } | null {
  if (hitBody === 'head') return null;
  if (hitBody) {
    // Law 23: no leg bye if the batter neither played a shot nor tried to avoid the ball.
    if (shot.contact === 'left alone' && shot.shot !== 'duck' && shot.shot !== 'sway') return null;
    if (rng.next() >= BYES.legBye) return null;
    return { runs: rng.next() < BYES.legByeFour ? 4 : rng.next() < 0.12 ? 2 : 1, kind: 'leg bye' };
  }
  const keeper = fielders.find((f) => f.keeper);
  const gloves = clamp(((keeper?.skills?.keeping ?? 12) - 1) / 19, 0, 1);
  const at = delivery.atPoppingCrease;
  const downLeg = at ? off * at.y < -2 * HW - 0.15 : false;
  const low = at ? at.z < 0.25 : false;
  const up = !!keeper && keeper.d < 3;
  const p = BYES.bye * lerp(1.6, 0.5, gloves) * (downLeg ? 4 : 1) * (low ? 2 : 1) * (up ? 1.6 : 1);
  if (rng.next() >= p) return null;
  return { runs: rng.next() < BYES.byeFour ? 4 : rng.next() < 0.15 ? 2 : 1, kind: 'bye' };
}

/**
 * Men in the deep for a batter who has been hitting in the air: straight hits
 * push mid-on and mid-off back to the rope, pulls send square leg out. A
 * sharper captain reacts sooner.
 */
export function deepenFor(spots: FielderSpot[], aerial: number, captain: CaptainMind): FielderSpot[] {
  const nous = captainNous(captain);
  const need = lerp(2.2, 1.2, clamp(nous, 0, 1));
  if (aerial < need) return spots;
  const has = (n: string) => spots.some((x) => x.name === n);
  return spots.map((x) => {
    if (x.name === 'mid-on' && !has('long on')) return { name: 'long on', az: -12, d: 64 };
    if (x.name === 'mid-off' && !has('long off')) return { name: 'long off', az: 12, d: 64 };
    if (x.name === 'square leg' && aerial >= need + 1 && !has('deep square leg')) return { name: 'deep square leg', az: -100, d: 64 };
    return x;
  });
}

/**
 * What there was to appeal for on this ball, and how close it was: an LBW, a
 * thin edge behind, an inside edge on to the pad, or a play-and-miss very
 * close to the bat. Null when nobody would go up.
 */
export function tightCall(o: BallOutcome, delivery: DeliveryResult, shot: ShotResult, off: number): TightCall | null {
  if (o.noBall || o.wide) return null;
  if (o.wicket) {
    if (o.wicket.kind === 'lbw' && o.lbw) {
      const p = o.lbw.projected;
      const near = p ? clamp(Math.max(Math.abs(p.y) / (HW + R), Math.abs(p.z - PITCH.stumpsHeight / 2) / (PITCH.stumpsHeight / 2 + R)), 0, 1) : 1;
      return { kind: 'lbw', out: true, tight: true, marginal: false, look: 0.55 - 0.45 * near, batterKnows: false, why: 'it was hitting the stumps' };
    }
    if (o.wicket.kind === 'caught behind' && shot.contact === 'thin edge') return { kind: 'caught behind', out: true, tight: true, marginal: false, look: 0.5, batterKnows: true, why: 'there was a thin edge' };
    return null;
  }
  if (o.lbw && !o.lbw.out) {
    const l = o.lbw;
    if (l.reason.startsWith('only clipping')) return { kind: 'lbw', out: false, tight: false, marginal: true, look: -0.1, batterKnows: false, why: 'it was only clipping the stumps' };
    if (l.reason.startsWith('too much doubt')) return { kind: 'lbw', out: false, tight: false, marginal: true, look: -0.05, batterKnows: false, why: 'there was too much doubt' };
    // How far (m) it was from being out, on whatever saved the batter.
    const hit = bodyHit(delivery, shot.stance);
    const pitch = delivery.bounces[0];
    const pr = l.projected;
    const gaps: number[] = [];
    if (l.pitchedOutsideLeg && pitch) gaps.push(-off * pitch.position.y - (HW + R));
    if (l.impact === 'outside leg' || (l.impact === 'outside off' && shot.contact === 'missed')) gaps.push(hit ? Math.abs(hit.p.y) - (HW + R) : 1);
    if (!l.wouldHit) gaps.push(pr ? Math.max(Math.abs(pr.y) - (HW + R), pr.z - (PITCH.stumpsHeight + R)) : 1);
    const gap = Math.max(0, ...gaps);
    const why = l.reason.startsWith('pitched') ? 'it pitched outside leg' : l.reason.startsWith('hit outside') ? 'it hit him outside the line' : `it was ${l.reason}`;
    return { kind: 'lbw', out: false, tight: gap < 0.12, marginal: false, look: -0.12 - 0.6 * clamp(gap / 0.2, 0, 1), batterKnows: false, why };
  }
  // An inside edge into the pad, in front of the stumps.
  if (o.hitBody === 'leg' && shot.contact === 'thin edge' && !o.runs) return { kind: 'lbw', out: false, tight: true, marginal: false, look: -0.15, batterKnows: true, why: 'there was an inside edge on to the pad' };
  // Past the outside edge, close enough to wonder.
  if (o.beatBat && !o.hitBody && !o.byes && shot.family !== 'none') {
    const missBy = Math.abs(shot.errors.acrossCm) - DEFAULT_BATTING.missCm;
    if (missBy >= 0 && missBy < 3) return { kind: 'caught behind', out: false, tight: missBy < 2.5, marginal: false, look: -0.2 - 0.1 * missBy, batterKnows: true, why: 'he didn\'t touch it' };
  }
  return null;
}

/** Off the pad, a ball heading for the stumps still sometimes trickles on to them. */
const PAD_THEN_STUMPS = 0.1;

/**
 * Did the ball off the bat go on to the stumps (played on)? If it was going on
 * but the batter's leg or body was in the way, `blocked` says where it stopped.
 */
function playedOn(shot: ShotResult, seed: number): { out: boolean; blocked?: { part: BodyBox['part']; t: number; p: Vec3 } } {
  if (!shot.samples.length) return { out: false };
  const t = timeAtX(shot.samples, BATTER_STUMPS_X);
  if (t === null) return { out: false };
  const s = stateAtPath(shot.samples, BATTER_STUMPS_X);
  if (!(!!s && Math.abs(s.p.y) <= HW + R && s.p.z <= PITCH.stumpsHeight + R && t - shot.contactTime < 0.6)) return { out: false };
  const blocked = blockedByBatter(shot);
  if (!blocked) return { out: true };
  return { out: createRng(deriveSeed(seed, 'pad')).next() < PAD_THEN_STUMPS, blocked };
}

/**
 * Umpire and fielders: what happened on this ball.
 */
export function adjudicate(
  delivery: DeliveryResult, shot: ShotResult, batter: MockBatter, fielders: Fielder[], cond: MatchConditions, seed: number, frontFootNoBall: boolean,
  run?: RunTimes, field: { fatigue?: number; runJudgement?: number; rope?: Rope } = {},
): BallOutcome {
  const off = batter.hand === 'right' ? 1 : -1;
  const rng = createRng(deriveSeed(seed, 'fielding'));
  const out: BallOutcome = {
    legal: true, wide: false, noBall: frontFootNoBall, noBallReason: frontFootNoBall ? 'overstepped' : null, runs: 0, extras: 0, boundary: 0, wicket: null, savedByNoBall: false,
    beatBat: false, hitBody: null, lbw: null, fielding: null,
  };
  const atCrease = delivery.atPoppingCrease;
  const bounced = delivery.bounces.length > 0;
  // Law 21.10: bounces over head height of the batter standing upright: no-ball.
  if (bounced && atCrease && atCrease.z > batter.heightM) { out.noBall = true; out.noBallReason = 'above head height'; }
  const batted = shot.contact !== 'missed' && shot.contact !== 'left alone';

  if (batted) {
    const on = playedOn(shot, seed);
    if (on.blocked) out.hitBody = on.blocked.part;
    if (on.out) out.wicket = { kind: 'played on' };
    else if (on.blocked) {
      // Into the batter's pad (or body) and dead at their feet.
      out.fielding = { kind: 'stopped', at: on.blocked.p, t: on.blocked.t - shot.contactTime, runs: 0 };
    } else {
      // An accumulator runs hard: they'll take the tight second or third.
      // A dead-batted block off the middle is rarely run: only a quick pair steals one, and only when it drops close.
      const pace = clamp((3.55 - (run?.firstRun ?? 3.15)) / 0.8, 0, 1);
      const block = SHOTS[shot.shot ?? 'leave']?.family === 'defence' && shot.contact === 'middle' ? lerp(0.25, 0.03, pace * pace) : 0;
      // A metronome is always looking for the quick single.
      const runMargin = Math.max(0.03, (shot.intent === 'survive' ? 0.45 : shot.intent === 'balanced' ? 0.22 : 0.08) - (batter.traits?.includes('accumulator') ? 0.12 : 0) - (batter.traits?.includes('metronome') ? 0.05 : 0)) + block * (batter.traits?.includes('metronome') ? 0.8 : 1);
      const f = fieldShot(shot, fielders, rng, { runMarginS: runMargin, run, ...field });
      out.fielding = f;
      if (f.kind === 'caught') out.wicket = { kind: f.fielder === 'the keeper' ? 'caught behind' : 'caught', fielder: f.fielder, player: f.player };
      else if (f.kind === 'run out') { out.runs = f.runs; out.wicket = { kind: 'run out', fielder: f.fielder, player: f.player, nonStriker: f.runOut === 'nonStriker' }; }
      else { out.runs = f.runs; out.boundary = f.kind === 'four' ? 4 : f.kind === 'six' ? 6 : 0; }
    }
  } else {
    out.beatBat = shot.contact === 'missed';
    // Out of the crease and beaten with the keeper standing up: stumped (unless bowled first).
    const keeper = fielders.find((f) => f.keeper);
    const keeperUp = !!keeper && keeper.d < 3;
    if (out.beatBat && keeperUp && shot.outOfCreaseM > 0.25 && !delivery.atStumps?.hitting && !out.noBall) {
      const gloves = clamp(((keeper.skills?.keeping ?? 12) - 1) / 19, 0, 1);
      if (rng.next() < (shot.charged ? 0.8 : 0.22) * lerp(0.6, 1.1, gloves)) { out.wicket = { kind: 'stumped', fielder: 'the keeper', player: keeper.player }; }
    }
    const hit = out.wicket ? null : bodyHit(delivery, shot.stance);
    if (hit) {
      out.hitBody = hit.box.part;
      if (hit.box.part === 'leg') {
        out.lbw = reviewLbw(delivery, hit, off, shot.contact === 'missed', cond);
        if (out.lbw.out && rng.next() < lbwDoubt(out.lbw, hit.p)) out.lbw = { ...out.lbw, out: false, reason: 'too much doubt: benefit to the batter' };
        if (out.lbw.out) out.wicket = { kind: 'lbw' };
      }
    } else if (!out.wicket && delivery.atStumps?.hitting) {
      out.wicket = { kind: 'bowled' };
    } else if (!out.wicket && atCrease && !out.noBall) {
      // Law 22: out of reach of a normal stroke from where the batter stands.
      // Not when the batter ducked or swayed out of its way: it went where they were standing.
      const lineOff = off * atCrease.y - HW;
      const evaded = shot.shot === 'duck' || shot.shot === 'sway';
      if (!evaded && (lineOff > 1.0 || lineOff < -2 * HW - 0.25)) out.wide = true;
    }
  }
  // Nobody is out bowled, LBW or caught off a no-ball.
  if (out.noBall && out.wicket && out.wicket.kind !== 'run out') { out.savedByNoBall = true; out.wicket = null; }
  if (!batted && !out.wicket && !out.wide) {
    const b = byes(delivery, shot, out.hitBody, fielders, createRng(deriveSeed(seed, 'byes')), off);
    if (b) { out.byes = b.runs; out.byeKind = b.kind; out.extras += b.runs; }
  }
  if (out.wide) { out.extras = 1; out.legal = false; }
  if (out.noBall) { out.extras += 1; out.legal = false; }
  return out;
}

// ---------------------------------------------------------------- the over
/** Orders that change part-way through an over (the manager steps in between balls): from delivery `fromBall` (0-based, extras count) these fields replace the over's. */
export interface MidOverChange { fromBall: number; patch: Partial<InningsState> }

/** Swing seen from the quicks in one over with the current ball (cm of lateral movement in the air). */
export interface SwingSeen { over: number; paceBalls: number; conventional: number; convBalls: number; reverse: number; revBalls: number }

export interface InningsState {
  /** The last few overs' swing with this ball (cleared when a new ball is taken). */
  swingSeen?: SwingSeen[];
  /** Orders changed between balls of this over. */
  changes?: MidOverChange[];
  /** Batting partnerships: how well pairs know each other's game (0..1), key "a|b" (names, sorted). */
  rapport?: Record<string, number>;
  /** Send this batter in at the next wicket (a nightwatchman), if they're still to come. */
  nightwatch?: string;
  /** How rattled each batter is by hostile short bowling (0..1): costs confidence. */
  hostility?: Record<string, number>;
  /** Which side of the wicket the manager wants bowled (otherwise the plan decides). */
  side?: WicketSide;
  /** The side of the wicket to one batter on strike, key "bowler|batter" (names): wins over `side`. */
  sideByPair?: Record<string, WicketSide>;
  /** Set batters this bowler goes round the wicket to, for a new angle (names). */
  roundTo?: string[];
  /** The manager's message each batter has taken in (by name). */
  shouts?: Record<string, ShoutId>;
  /** Confidence carried from last night's team talk (by name). */
  talk?: Record<string, number>;
  /** Extra confidence from a goal reached, or lost from one missed (by name): fades each over. */
  lift?: Record<string, number>;
  /** Each batter's last few balls: runs, or -1 for beaten or edged. */
  lately?: Record<string, number[]>;
  /** How often each batter has been hitting in the air lately (decays): the captain posts men in the deep. */
  aerial?: Record<string, number>;
  /** Recent run of short balls each batter has faced (decays): weight on the back foot. */
  shortRun?: Record<string, number>;
  /** A final: everyone feels it (Big moments and Pressure decide who rises to it). */
  bigMatch?: boolean;
  bowler: Bowler;
  bowlerCondition: PlayerCondition;
  strategy: string;
  /** The manager's rough target area for this bowler (Standard Test plan). */
  targetArea?: TargetArea;
  /** The fielding side's players: placed in the field by their attributes. Leave out for average fielders. */
  fieldingSide?: FieldingPlayer[];
  /** The two at the crease: [striker, non-striker]. */
  atCrease: [MockBatter, MockBatter];
  /** Batters still to come. */
  toCome: MockBatter[];
  intent: Intent;
  runs: number;
  wickets: number;
  /** Completed overs in the innings (the ball is this old). */
  overs: number;
  brand: BallBrand;
  /** A pink ball (day-night matches). */
  pink?: boolean;
  /** The fielding captain (sets the field if the manager doesn't, lifts the bowlers). */
  captain?: CaptainMind & { name?: string };
  /** The umpires: the first stands at the bowler's end for even overs. Leave out for umpires who are always right. */
  umpires?: [Umpire, Umpire];
  /** Reviews each side has left this innings (Tests). Leave out where there is no DRS. */
  reviews?: ReviewSides;
  /** Overs left before the next break, this one included, and what it's called: batters with Tactical awareness see it coming. */
  toBreak?: number;
  breakName?: string;
  /** The last moment each batter was seen to read, so the commentary doesn't repeat it every over. */
  readNoted?: Record<string, string>;
  /** The last gambit a tactician captain tried on each batter, so the commentary says so once. */
  gambitNoted?: Record<string, string>;
  /** How the field is set. Default: the captain decides. */
  field?: FieldChoice;
  /** Match situation for the bowling side: -1 losing badly .. +1 well on top. */
  situation?: number;
  /** Consecutive dot balls faced by each batter (by name). */
  dots?: Record<string, number>;
  /** Balls since the batting side last scored a run (off the bat or extras): the squeeze felt at both ends. */
  scoreless?: number;
  /** Maidens in a row, from either end. */
  maidensInRow?: number;
  /** Pitch wear so far in the match: footmarks build up and the surface ages. Leave out for a fixed pitch. */
  wear?: PitchWear;
  /** The batting captain's Leadership (if the captain is batting, their partner gets a bigger lift). */
  battingCaptainLeadership?: number;
  /** The manager's stance for all batters ('own' or unset = each batter's preference). */
  stance?: Stance | 'own';
  /** Overs already bowled in this session (0 just after a break): batters take a few overs to get their eye back in. */
  sessionOvers?: number;
  /** The manager's scoring plan for the batters. */
  battingPlan?: BattingPlan;
  /** The manager's batting approach or target run rate (overrides `intent`). */
  tempo?: Tempo;
  /** A different tempo against particular bowlers (by name): target the weak link, see off the danger man. */
  tempoByBowler?: Record<string, Tempo>;
  /** A tempo for one batter against one bowler, key "batter|bowler": wins over the others. */
  tempoByPair?: Record<string, Tempo>;
  /** A batter's approach locked against every bowler (by name): wins over everything else. */
  tempoByBatter?: Record<string, Tempo>;
  /** Each batter's role in the side (by name): how they play while the team plan is their natural game. */
  tempoByRole?: Record<string, Tempo>;
  /** Farm the strike: a set batter shields a tail-ender, turning down early singles and pinching one late in the over. */
  farmStrike?: boolean;
  /** A bowling plan for one batter on strike, key "bowler|batter" (names): wins over `strategy`. */
  strategyByPair?: Record<string, string>;
  /** A field for one batter on strike, key "bowler|batter" (names): wins over `field`. */
  fieldByPair?: Record<string, FieldChoice>;
  /** A target area for one batter on strike, key "bowler|batter" (names): used with the Standard Test plan. */
  areaByPair?: Record<string, TargetArea>;
  /** The bowler at the other end: bowlers swap ends every over. */
  otherEnd?: { bowler: Bowler; bowlerCondition: PlayerCondition; strategy: string };
  /** Overs completed when the current ball was taken (0 = the original ball). */
  newBallAt?: number;
  /** Take the new ball as soon as it's due (80 overs). Default true. */
  autoNewBall?: boolean;
  /** Batters' energy (by name): tired from a long day in the field, they bat a little worse. */
  batterEnergy?: Record<string, number>;
  /** Batting scorecard so far. */
  card?: Record<string, BatterCard>;
}

export interface BatterCard {
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  /** How they were out, if they were. */
  out?: string;
  /** Went off hurt, not out. */
  retired?: boolean;
  /** How they got out, for analysis and scouting. */
  dismissal?: Dismissal;
  /**
   * Balls faced by zone: key "pace|spin:length:line" -> [balls, runs, outs].
   * Lengths full/good/short; lines wide/off/stumps/leg (relative to the batter).
   */
  zones?: Record<string, [number, number, number]>;
  /** Balls faced by kind of bowling: [balls, runs, outs, beaten (missed or edged)]. */
  vs?: { pace: [number, number, number, number]; spin: [number, number, number, number] };
}

export interface Dismissal {
  kind: DismissalKind;
  bowler?: string;
  bowling: 'pace' | 'spin';
  length: BallLength;
  line: BallLine;
  /** The shot played, or "left" / "no shot". */
  shot: string;
  /** Ball number in their innings. */
  ballsFaced: number;
  // The rest is missing on scorecards from before it was kept.
  /** Where it pitched: metres from the stumps, in pace terms (a spinner's length scaled up). -1 for a full toss. */
  lengthM?: number;
  /** Which way it moved off the straight, in the air and off the pitch together. Missing: it went on straight. */
  move?: 'in' | 'away';
  style?: BowlerStyle;
  arm?: 'right' | 'left';
  /** Where it was caught: the fielding position. */
  at?: string;
}

export type BallLength = 'full' | 'good' | 'short';
export type BallLine = 'wide' | 'off' | 'stumps' | 'leg';

/** Coarse line and length of a ball for analysis (relative to the striker; spin lengths scaled). */
export function ballZone(r: Pick<BallRecord, 'delivery' | 'strikerHand'>): { length: BallLength; line: BallLine; spin: boolean } {
  const d = r.delivery;
  const spin = d.release.speedKph < 110;
  const b = d.bounces[0];
  const slow = Math.min(1, Math.max(0.62, d.release.speedKph / 135));
  const lz = d.fullToss || !b ? -1 : b.lengthFromStumpsM / slow;
  const length: BallLength = lz < 5 ? 'full' : lz < 8 ? 'good' : 'short';
  const at = d.atPoppingCrease;
  let line: BallLine = 'stumps';
  if (at) {
    const off = r.strikerHand === 'right' ? 1 : -1;
    const lo = off * at.y - STUMP_HALF; // + = outside off stump
    line = lo > 0.45 ? 'wide' : lo > 0.04 ? 'off' : lo > -2 * STUMP_HALF - 0.04 ? 'stumps' : 'leg';
  }
  return { length, line, spin };
}

const STUMP_HALF = 0.1143;

/** Sideways movement (m) that counts as the ball having done something. */
const MOVED = 0.07;
/** Where the wicket ball pitched and which way it moved, for the batter's file. */
export function wicketBall(r: Pick<BallRecord, 'delivery' | 'strikerHand'>): Pick<Dismissal, 'lengthM' | 'move'> {
  const d = r.delivery, b = d.bounces[0];
  if (d.fullToss || !b) return { lengthM: -1 };
  const slow = Math.min(1, Math.max(0.62, d.release.speedKph / 135));
  const off = r.strikerHand === 'right' ? 1 : -1;
  const across = off * (d.air.totalLateralM + Math.tan((b.deviationDeg * Math.PI) / 180) * Math.max(0, b.lengthFromStumpsM - 1.2));
  return { lengthM: Math.round((10 * b.lengthFromStumpsM) / slow) / 10, ...(Math.abs(across) < MOVED ? {} : { move: across > 0 ? 'away' as const : 'in' as const }) };
}


/**
 * How inviting it is to hit over the top (0..1): the ball has gone soft, the
 * bowler is tired or not much good, or it's spin.
 */
export function loftInvite(ballAge: number, bowler: Bowler, energy: number, spin: boolean): number {
  const soft = clamp((ballAge - 30) / 35, 0, 1);
  const tired = clamp((0.7 - energy) / 0.35, 0, 1);
  const weak = clamp((12 - (bowler.technical.control + bowler.technical.pace * (spin ? 0 : 0.5) + (spin ? bowler.technical.spin ?? 10 : 0) * 0.5) / 1.5) / 6, 0, 1);
  return clamp(0.1 + 0.35 * soft + 0.3 * tired + 0.35 * weak + (spin ? 0.3 : 0), 0, 1);
}

/** How much of a part-timer a bowler is: 0 front-line, 1 a real part-timer (from Control and their main skill). */
export function partTimer(bowler: Bowler, spin: boolean): number {
  const t = bowler.technical;
  const q = (t.control + (spin ? t.spin ?? 8 : 0.5 * t.pace + 0.5 * t.seam)) / 2;
  return clamp((13 - q) / 6, 0, 1);
}

/** How hard the pink ball is to see in each light. Batters name twilight as the worst of it. */
const DIM: Record<Light, number> = { day: 0.55, twilight: 1, night: 0.75 };
/** Friction off the pitch with dew about. */
const DEW_GRIP = 0.94;

/** Overs between new balls in a Test. */
export const NEW_BALL_OVERS = 80;

export interface OverResult {
  balls: BallRecord[];
  runs: number;
  wickets: number;
  maiden: boolean;
  /** "• 1 W 4 • •" style. */
  summary: string;
  /** The field used and why. */
  field: { name: string; note: string };
  after: InningsState;
  allOut: boolean;
  /** The pitch this over was bowled on (with the match's wear). */
  pitch: Pitch;
}

export interface OverOptions {
  /** Conditions without the ball: the ball is aged from the innings overs. */
  conditions: Omit<MatchConditions, 'ball'>;
  /** Ball wear inputs. */
  ballWear?: { pitchAbrasion?: number; outfieldAbrasion?: number; polishing?: number };
  /** How much the light troubles the batters, against a Test (1). Day-night matches only. */
  glare?: number;
  /** Where the boundary is (a round 65 m ground if left out). */
  rope?: Rope;
  sampleEvery?: number;
}

/** Put the final decision into the outcome: a batter given out (or saved) by the umpire or a review. Only mistakes and reviews are kept. */
function applyDecision(o: BallOutcome, d: Umpiring, fielders: Fielder[]): void {
  if (!d.mistake && !d.review) return;
  o.umpiring = d;
  if (d.out && !o.wicket) {
    const keeper = fielders.find((f) => f.keeper);
    o.wicket = d.kind === 'lbw' ? { kind: 'lbw' } : { kind: 'caught behind', fielder: 'the keeper', player: keeper?.player };
    // The ball is dead: no leg byes.
    o.extras -= o.byes ?? 0;
    o.byes = undefined; o.byeKind = undefined;
    o.runs = 0;
  } else if (!d.out) o.wicket = null;
}

const symbol = (o: BallOutcome) => o.wicket ? 'W' : o.wide ? 'wd' : o.noBall ? `nb${o.runs ? `+${o.runs}` : ''}` : o.runs === 0 ? '•' : String(o.runs);

/** Who farms the strike: 1 if the striker is a set batter shielding a tail-ender, -1 if the striker is that tail-ender, else 0. */
export function farmer(striker: MockBatter, partner: MockBatter): 0 | 1 | -1 {
  const shields = (a: MockBatter, b: MockBatter) => a.skill >= 10 && b.skill <= 9 && a.skill - b.skill >= 4;
  return shields(striker, partner) ? 1 : shields(partner, striker) ? -1 : 0;
}

/** A tail-ender: someone whose place is at eight or below (without one, someone who can't really bat). */
export const isTailender = (b: MockBatter): boolean => (b.spot ? b.spot.from >= 8 : b.skill <= 9);
/** What a partner who is good at batting with the tail adds to a tail-ender's batting and mental attributes. */
export const TAIL_GUIDE_LIFT = 1.5;
/** The striker with their partner's help: a tail-ender batting with someone good at batting with the tail. */
export function guided(striker: MockBatter, partner: MockBatter): MockBatter {
  if (!partner.traits?.includes('tailGuide') || !isTailender(striker)) return striker;
  const up = (v: number) => Math.min(20, v + TAIL_GUIDE_LIFT);
  const all = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, up(v)])) as T;
  const m = mentalOf(striker.mental);
  return {
    ...striker, skill: up(striker.skill), technique: up(striker.technique ?? striker.skill), footwork: up(striker.footwork ?? 10),
    ...(striker.shots ? { shots: { frontFoot: all(striker.shots.frontFoot), backFoot: all(striker.shots.backFoot) } } : {}),
    mental: { ...m, decisions: up(m.decisions), anticipation: up(m.anticipation), composure: up(m.composure), concentration: up(m.concentration), determination: up(m.determination) },
  };
}

/** How abrasive the square is (0..1): dry, dusty, cracked and bare scuffs the ball; green and damp keeps it new. */
export const squareAbrasion = (ag: { dust: number; cracks: number; moisture: number; grass: number }): number =>
  clamp(0.1 + 0.7 * ag.dust + 0.3 * ag.cracks + 0.35 * (1 - ag.moisture) * (1 - ag.grass) - 0.2 * ag.grass, 0, 1);

/** Bowl one over: the bowler AI follows the strategy, the batters try to survive (or score). */
export function simulateOver(state: InningsState, seed: number, opts: OverOptions): OverResult {
  const s: InningsState = { ...state, atCrease: [...state.atCrease] as [MockBatter, MockBatter], toCome: [...state.toCome] };
  const strategyNamed = (name: string, area = s.targetArea): BowlingStrategy => withTargetArea(planNamed(name) ?? BOWLING_STRATEGIES['Standard Test plan'], area);
  let strategy: BowlingStrategy = strategyNamed(s.strategy);
  // The ball wears through the innings; a new one is due every 80 overs.
  if (s.autoNewBall !== false && s.overs - (s.newBallAt ?? 0) >= NEW_BALL_OVERS) s.newBallAt = s.overs;
  const ballAge = s.overs - (s.newBallAt ?? 0);
  // How abrasive the square is: dry, dusty, cracked and bare scuffs the ball; green and damp keeps it new.
  const ag = opts.conditions.pitch.aged;
  const abrasion = squareAbrasion(ag);
  const ball = ballAfterOvers(ballAge, { ...DEFAULT_WEAR, pitchAbrasion: abrasion, ...opts.ballWear, brand: s.brand, pink: s.pink });
  // After dark the dew makes the ball slippery: it skids on, and the spinners can't grip it.
  const light = opts.conditions.weather.light;
  if (light === 'night') ball.grip = (ball.grip ?? 1) * DEW_GRIP;
  const card: Record<string, BatterCard> = { ...(s.card ?? {}) };
  const hostility: Record<string, number> = { ...(s.hostility ?? {}) };
  const aerial: Record<string, number> = { ...(s.aerial ?? {}) };
  const shortRun: Record<string, number> = { ...(s.shortRun ?? {}) };
  const lately: Record<string, number[]> = { ...(s.lately ?? {}) };
  for (const b of s.atCrease) card[b.name] = { ...(card[b.name] ?? { runs: 0, balls: 0, fours: 0, sixes: 0 }) };
  const tempoFor = (batter: string) => s.tempoByBatter?.[batter] ?? s.tempoByPair?.[`${batter}|${s.bowler.name}`] ?? s.tempoByBowler?.[s.bowler.name]
    ?? (!s.tempo || (s.tempo.approach === 'natural' && s.tempo.targetRunRate === undefined) ? s.tempoByRole?.[batter] : undefined) ?? s.tempo;
  // Overs alternate ends; the wear at the end being bowled to shapes this over's pitch.
  const end: 0 | 1 = (s.overs % 2) as 0 | 1;
  const pitch = s.wear ? createPitch(opts.conditions.pitch.conditions, { end: s.wear.ends[end], overs: s.wear.overs }) : opts.conditions.pitch;
  const cond: MatchConditions = { ...opts.conditions, pitch, ball };
  // Hot, humid days wear bowlers down faster.
  const heat = heatDrainFactor(opts.conditions.weather);
  const balls: BallRecord[] = [];
  const lostFocusThisOver = new Set<string>();
  const history: BallMemory[] = [];
  const captain: CaptainMind & { name?: string } = s.captain ?? { leadership: 12, decisions: 12, tactical: 12 };
  if (s.reviews) s.reviews = { ...s.reviews };
  const gambitNoted: Record<string, string> = { ...(s.gambitNoted ?? {}) };
  const readNoted: Record<string, string> = { ...(s.readNoted ?? {}) };
  const mctx = { situation: s.situation ?? 0, captainLeadership: captain.leadership };
  const bm = effectiveMental(mentalOf(s.bowler.mental), mctx);
  const style = bowlerStyle(s.bowler);
  let fieldSet = resolveField(s.field, strategy, captain, style, seed);
  // A plan for the batter on strike: its own balls and its own field.
  const planFor = new Map<string, { strategy: BowlingStrategy; field: ReturnType<typeof resolveField>; custom: boolean }>();
  const planOf = (batter: string) => {
    const key = `${s.bowler.name}|${batter}`;
    const named = s.strategyByPair?.[key];
    const name = named && planNamed(named) ? named : '';
    const fc = s.fieldByPair?.[key];
    const area = s.areaByPair?.[key];
    if (!name && !fc && !area) return { strategy, field: fieldSet, custom: s.field?.mode === 'custom' };
    let p = planFor.get(batter);
    if (!p) {
      const st = name ? strategyNamed(name, area ?? (name === s.strategy ? s.targetArea : undefined)) : area ? strategyNamed(s.strategy, area) : strategy;
      const choice = fc ?? s.field;
      p = { strategy: st, field: resolveField(choice, st, captain, style, seed), custom: choice?.mode === 'custom' };
      planFor.set(batter, p);
    }
    return p;
  };
  const dots: Record<string, number> = { ...(s.dots ?? {}) };
  let legal = 0;
  let runs = 0;
  let wickets = 0;
  let allOut = false;
  let concededOffBowler = 0;
  let dotStreak = 0;
  let scoreless = s.scoreless ?? 0;
  // Set-ups by batter this over: how far through the sequence, and when a single paused it.
  const setup: Record<string, { step: number; pausedAt?: number }> = {};
  for (let n = 0; legal < 6 && n < 14; n++) {
    // The manager changed the orders between balls: the rest of the over follows the new ones.
    for (const c of s.changes ?? []) {
      if (c.fromBall !== n) continue;
      Object.assign(s, c.patch);
      strategy = strategyNamed(s.strategy);
      fieldSet = resolveField(s.field, strategy, captain, style, seed);
      planFor.clear();
    }
    const bSeed = deriveSeed(seed, `ball-${n}`);
    const striker = s.atCrease[0];
    const vsPlan = planOf(striker.name);
    // A set-up is bowled at one batter: a single in the middle of it pauses it until they're back on strike.
    // Soon after (a ball or three) the bowler usually picks it up again, more reliably with good Decisions; later, it starts over.
    const seqLen = vsPlan.strategy.sequence?.length ?? 0;
    let setupResumed = false;
    if (seqLen) {
      const st = (setup[striker.name] ??= { step: 0 });
      if (st.pausedAt !== undefined) {
        const gap = n - st.pausedAt;
        const resume = gap <= 3 && createRng(deriveSeed(bSeed, 'resume-setup')).next() < lerp(0.5, 0.95, mu(bm.decisions));
        if (resume) setupResumed = true;
        else st.step = 0;
        st.pausedAt = undefined;
      }
    }
    const choice = chooseBall(vsPlan.strategy, s.bowler, {
      ballInOver: legal, history, batterHand: striker.hand, ballOvers: ballAge, mental: bm, rattled: s.bowlerCondition.rattled,
      footmarks: cond.pitch.footmarks,
      field: vsPlan.field.spots,
      batter: viewBatter(striker, card[striker.name]?.balls ?? 0, aerial[striker.name] ?? 0),
      ...(seqLen ? { setupStep: setup[striker.name].step, setupResumed, brokenSetUps: s.bowlerCondition.brokenSetUps ?? 0 } : {}),
    }, bSeed);
    if (s.roundTo?.includes(striker.name)) choice.wicket = 'around';
    choice.wicket = s.sideByPair?.[`${s.bowler.name}|${striker.name}`] ?? s.side ?? choice.wicket;
    if (seqLen && choice.setupStep !== undefined) setup[striker.name].step = choice.setupStep + 1;
    const plan = planDelivery(s.bowler, { type: choice.ball.type, batter: striker.hand, wicket: choice.wicket, lengthM: choice.lengthM, lineOffM: choice.lineOffM, atPitch: !!choice.ball.rough, ripIt: !!choice.ball.rip }, bSeed, s.bowlerCondition, mctx);
    const delivery = simulateDelivery(plan.input, cond, bSeed, { sampleEvery: opts.sampleEvery ?? 0.004 });
    if (s.wear) s.wear = addDeliveryWear(s.wear, end, s.bowler.arm, choice.wicket, delivery.release.speedKph);
    s.bowlerCondition = drainForDelivery(s.bowlerCondition, s.bowler.physical ?? DEFAULT_PHYSICAL, plan.executed.speedKph, choice.ball.type, mu(bm.aggression), heat);
    // The captain's own field: once a batter starts going over the top, mid-on and mid-off go back (and square leg, to the puller).
    const ownField = !s.field || s.field.mode === 'captain';
    const spots = ownField ? deepenFor(vsPlan.field.spots, (aerial[striker.name] ?? 0) + pushesFieldBack(striker, card[striker.name]?.runs ?? 0, card[striker.name]?.balls ?? 0), captain) : vsPlan.field.spots;
    const placed = placeField(opts.rope ? fitField(spots, opts.rope) : spots, striker.hand, delivery.release.speedKph, vsPlan.custom);
    const fielders = s.fieldingSide?.length ? assignFielders(placed, s.fieldingSide, s.bowler.name) : placed;
    // The ring decides where the singles are: a sweeper on the rope doesn't close a gap.
    const fieldAzimuths = fielders.filter((f) => !f.keeper && f.d > 10 && f.d < 40).map((f) => f.az);
    const bowlerAzimuth = fielders.find((f) => f.bowler)?.az;
    // A spinner's variation can be misread: disguise (skill at that delivery) against the batter's skill and Anticipation.
    const vRng = createRng(deriveSeed(bSeed, 'disguise'));
    const variation = ['topSpinner', 'armBall', 'wrongUn'].includes(choice.ball.type);
    // The batter's state of mind: the captain at the other end lifts them; wickets falling test Determination.
    const partner = s.atCrease[1];
    const batSituation = -clamp((s.wickets - 2) / 5, 0, 1);
    const helped = guided(striker, partner);
    const sm = effectiveMental(mentalOf(helped.mental), {
      situation: batSituation,
      captainLeadership: s.battingCaptainLeadership,
      withCaptain: !!partner.captain && !striker.captain,
    });
    // A long-standing partnership: each knows the other's game, calls and calming word.
    const pr = s.rapport?.[striker.name < partner.name ? `${striker.name}|${partner.name}` : `${partner.name}|${striker.name}`];
    if (pr !== undefined && pr >= 0.8) {
      const by = 1 + (pr - 0.8) * 5;
      for (const k of ['composure', 'concentration', 'determination'] as const) sm[k] = Math.min(20, (sm[k] ?? 10) + by);
    }
    // A message from the dressing room that this batter took in.
    const told = shoutEffect(s.shouts?.[striker.name], { age: ballAge, partTimer: partTimer(s.bowler, delivery.release.speedKph < 105), quick: delivery.release.speedKph > 125 });
    for (const [k, by] of Object.entries(told.mental ?? {}) as [keyof MentalAttributes, number][]) sm[k] = Math.min(20, (sm[k] ?? 10) + by);
    const faced = s.card?.[striker.name]?.balls ?? 0;
    // A long innings tests Concentration: lapses creep in after a couple of hours.
    const start = startStyle(striker.traits, faced);
    const lapse = start.lapse * (1 - mu(sm.concentration)) * 0.3 * clamp((faced - 120) / 200, 0, 1);
    // Hostile short bowling knocks confidence.
    const shaken = 0.25 * (hostility[striker.name] ?? 0) * (told.shaken ?? 1);
    // After a break (lunch, tea, overnight) everyone has to get their eye back in: a dent in confidence fading over about four overs.
    const rusty = s.sessionOvers === undefined ? 0 : 0.1 * clamp(1 - (s.sessionOvers * 6 + legal) / 24, 0, 1);
    // An odd field to a set batter: something new to work out.
    const gambit = GAMBITS[vsPlan.strategy.name] ? vsPlan.strategy.name : undefined;
    const doubt = gambit ? gambitDoubt(sm.tactical ?? 10, sm.composure) : 0;
    const spirits = (told.confidence ?? 0) + (s.lift?.[striker.name] ?? 0) + (s.talk?.[striker.name] ?? 0);
    const batterNow: MockBatter = { ...helped, ...(told.pull && helped.shots ? { shots: { ...helped.shots, backFoot: { ...helped.shots.backFoot, pull: Math.min(20, helped.shots.backFoot.pull + told.pull) } } } : {}), mental: sm, confidence: Math.max(0, confidenceFor(striker.form, start.eyeBalls, liftAt(striker.spot, Object.keys(card).indexOf(striker.name) + 1)) - lapse - shaken - rusty - doubt + spirits), fatigue: Math.pow(1 - (s.batterEnergy?.[striker.name] ?? 1), 1.4), plan: s.battingPlan };
    const misread = variation && vRng.next() < clamp(0.12 + 0.45 * mu(deliverySkill(s.bowler, choice.ball.type)) - 0.3 * mu(helped.skill) - 0.12 * mu(sm.anticipation), 0.02, 0.6);
    // An aggressive quick intimidates; short balls more so.
    const quick = delivery.release.speedKph > 130 ? 1 : 0.4;
    const intimidation = quick * mu(bm.aggression) * (choice.ball.type === 'bouncer' ? 1 : 0.5);
    // Counter puncher: new in after a wicket, takes the attack to them, more so with the side in trouble.
    let levelBoost = 0;
    if (striker.traits?.includes('counterPuncher') && s.wickets + wickets > 0 && faced < 45) {
      const w = s.wickets + wickets;
      const total = s.runs + runs;
      const trouble = clamp((w - 2) / 3, 0, 1) * clamp(1 - (total - 30 * w) / 120, 0, 1);
      levelBoost = (0.22 + 0.3 * trouble) * clamp((45 - faced) / 25, 0, 1);
    }
    // Left to their own devices, a batter picks their moments: Tactical awareness is how well. An order leaves nothing to read.
    const order = tempoFor(striker.name);
    const spinning = delivery.release.speedKph < 105;
    const free = !striker.traits?.includes('slogger') && (order ? order.targetRunRate === undefined && (order.approach ?? 'natural') === 'natural' : s.intent === 'balanced');
    const read = free ? readAsBatter(sm.tactical ?? 10, {
      toBreak: s.toBreak, breakName: s.breakName, rattled: s.bowlerCondition.rattled ?? 0, confidence: s.bowlerCondition.confidence ?? 0.5, energy: s.bowlerCondition.energy,
      partTimer: partTimer(s.bowler, spinning), spin: spinning, ballAge, dust: cond.pitch.aged.dust,
    }, deriveSeed(seed, `read-${striker.name}`)) : null;
    if (read) levelBoost += read.delta;
    levelBoost += told.level ?? 0;
    // Slow and fast starters, and those who like to target spin or pace. Told to block it out, they do.
    const blocking = order ? order.targetRunRate === undefined && order.approach === 'survive' : s.intent === 'survive';
    if (!blocking) levelBoost += start.level + targetBoost(striker, spinning, free);
    const shot = playShot(delivery, batterNow, cond, bSeed, {
      rope: opts.rope,
      levelBoost, guard: start.guard, dim: light ? DIM[light] * (opts.glare ?? 1) : 0,
      intent: s.intent, fieldAzimuths, bowlerAzimuth, pressure: dotPressure(dots[striker.name] ?? 0, scoreless, s.maidensInRow ?? 0) * (told.pressure ?? 1), intimidation,
      weightBack: clamp((shortRun[striker.name] ?? 0) / 3, 0, 1),
      bigMoment: Math.max(s.bigMatch ? 0.3 : 0, (card[striker.name]?.runs ?? 0) >= 90 && (card[striker.name]?.runs ?? 0) < 100 ? 0.8 : 0),
      stance: s.stance && s.stance !== 'own' ? s.stance : undefined,
      tempo: tempoFor(striker.name), currentRunRate: s.overs + legal / 6 >= 3 ? (s.runs + runs) / (s.overs + legal / 6) : undefined,
      expectTurnRps: misread ? stockTurnRps(s.bowler) : undefined,
      newBall: clamp(1 - ballAge / 20, 0, 1),
      // Once they've gone after a part-timer, the red mist tends to linger for the over.
      weakBowler: Math.min(1, partTimer(s.bowler, delivery.release.speedKph < 105) * (lostFocusThisOver.has(striker.name) ? 4 : 1)),
      loft: loftInvite(ballAge, s.bowler, s.bowlerCondition.energy, delivery.release.speedKph < 105),
    });
    // Front-foot no-balls: rare, a little more often from wayward or tired quicks.
    // Spinners, off a few steps, don't overstep.
    const nbRng = createRng(deriveSeed(bSeed, 'front-foot'));
    const control = clamp((s.bowler.technical.control - 1) / 19, 0, 1);
    const frontFoot = !isSpin(bowlerStyle(s.bowler)) && nbRng.next() < lerp(0.011, 0.0018, control) * (1.5 - 0.5 * s.bowlerCondition.energy);
    // Fielders tire through a long day (90 overs); calling: the pair's Decisions.
    const fieldFatigue = clamp((s.overs % 90) / 90, 0, 1);
    // Judging a run: mostly Decisions, with a little Anticipation (reading the ball off the bat and the fielder's pick-up early).
    const callSense = (b: MockBatter) => { const m = mentalOf(b.mental); return 0.75 * m.decisions + 0.25 * m.anticipation; };
    const runJudgement = mu((callSense(striker) + callSense(partner)) / 2);
    const outcome = adjudicate(delivery, shot, striker, fielders, cond, bSeed, frontFoot, runTimes(striker.runningSpeed, partner.runningSpeed), { fatigue: fieldFatigue, runJudgement, rope: opts.rope });
    if (s.umpires) {
      const call = tightCall(outcome, delivery, shot, striker.hand === 'right' ? 1 : -1);
      if (call) {
        const class_ = (striker.skill - 10) / 10;
        // Two heads: the batter at the other end has a view as well.
        const eye = 0.75 * (sm.tactical ?? 10) + 0.25 * (mentalOf(partner.mental).tactical ?? 10);
        applyDecision(outcome, decide(call, s.umpires[end], bSeed, s.reviews && {
          reviews: s.reviews,
          batter: { name: striker.name, tactical: eye, stakes: class_ + (s.toCome.length ? 0 : 1) },
          captain: { name: captain.name ?? 'the captain', tactical: captain.tactical ?? 10, stakes: class_ + ((card[striker.name]?.runs ?? 0) >= 40 ? 0.4 : 0) },
        }), fielders);
      }
    }
    if (outcome.wicket) outcome.wicket.batter = outcome.wicket.nonStriker ? partner.name : striker.name;
    if (outcome.legal) legal++;
    // Farming the strike: the set batter keeps it, the tail-ender gives it back.
    let farmNote = '';
    const shield = s.farmStrike ? farmer(striker, partner) : 0;
    if (shield && !outcome.wicket && !outcome.umpiring && !outcome.boundary && !outcome.wide) {
      const lateInOver = legal >= 5;
      const fRng = createRng(deriveSeed(bSeed, 'farm'));
      if (shield === 1) {
        // The protected batter is on strike: no single early, pinch one off the last ball or two.
        if (!lateInOver && outcome.runs % 2 === 1) { outcome.runs -= 1; farmNote = ' Turns down the single to keep the strike.'; }
        else if (lateInOver && outcome.runs % 2 === 0 && shot.contact !== 'missed' && shot.contact !== 'left alone' && fRng.next() < 0.45) { outcome.runs += 1; farmNote = ' Pinches a single to keep the strike.'; }
      } else if (lateInOver && outcome.runs % 2 === 1) {
        // The tail-ender on strike late in the over: stay put so the set batter faces the next over.
        outcome.runs -= 1; farmNote = ' Stays put so the set batter keeps the strike.';
      }
    }
    dots[striker.name] = outcome.runs === 0 && !outcome.wicket ? (dots[striker.name] ?? 0) + 1 : 0;
    scoreless = outcome.runs + outcome.extras > 0 ? 0 : scoreless + 1;
    s.bowlerCondition = {
      ...s.bowlerCondition,
      rattled: updateRattled(s.bowlerCondition.rattled ?? 0, bm, { runs: outcome.runs, boundary: outcome.boundary > 0, wicket: !!outcome.wicket }, captain.leadership),
      confidence: updateBowlerConfidence(s.bowlerCondition.confidence ?? 0.5, bm, { runs: outcome.runs, extras: outcome.extras, boundary: outcome.boundary, wicket: !!outcome.wicket, edged: shot.contact === 'thin edge' || shot.contact === 'thick edge', beaten: outcome.beatBat, lbwShout: !!outcome.lbw && !outcome.lbw.out && !outcome.lbw.pitchedOutsideLeg && (outcome.lbw.wouldHit || outcome.lbw.impact === 'in line'), dotStreak: (dotStreak = outcome.runs === 0 && outcome.extras === 0 && !outcome.wicket ? dotStreak + 1 : 0) }),
    };
    const total = outcome.runs + outcome.extras;
    runs += total;
    concededOffBowler += total - (outcome.byes ?? 0);
    const label = `${s.overs}.${Math.min(6, legal + (outcome.legal ? 0 : 1))}`;
    const record: BallRecord = {
      label, bowler: s.bowler.name, striker: striker.name, nonStriker: partner.name, strikerHand: striker.hand, bowlerStyle: bowlerStyle(s.bowler), choice, plan, delivery, shot, outcome,
      deliveryName: deliveryLabel(choice.ball.type, s.bowler), rattled: s.bowlerCondition.rattled ?? 0, ...(light ? { light } : {}),
      commentary: '', energyAfter: s.bowlerCondition.energy, fielders,
    };
    record.commentary = describeBall(record) + farmNote;
    // A tactician captain's odd field: say so when it's set, and when it works.
    if (gambit) {
      const who = captain.name ?? 'The captain';
      if (gambitNoted[striker.name] !== gambit) {
        gambitNoted[striker.name] = gambit;
        // After the ball's label.
        record.commentary = record.commentary.replace(/^(\d+\.\d+ )?/, (label) => `${label}${who} tries something different to ${striker.name}: "${gambit}". `);
      }
      if (outcome.wicket && outcome.wicket.kind !== 'run out') record.commentary += ` ${who}'s idea has worked!`;
    }
    // Say so when a batter is seen to read the game (or misread it), once for each moment.
    if (read && Math.abs(read.delta) >= 0.15 && readNoted[striker.name] !== read.id && !outcome.wicket) {
      readNoted[striker.name] = read.id;
      record.commentary += ` ${read.text}`;
    }
    // The strike turned over in the middle of a set-up: the trap ball now has nobody to bowl at.
    const crossed = !outcome.wicket && (outcome.runs + (outcome.byes ?? 0)) % 2 === 1;
    const st = seqLen ? setup[striker.name] : undefined;
    if (st && crossed && legal < 6 && st.step > 0 && st.step <= setupTrapIndex(vsPlan.strategy)) {
      st.pausedAt = n + 1;
      const broken = s.bowlerCondition.brokenSetUps ?? 0;
      s.bowlerCondition = {
        ...s.bowlerCondition,
        confidence: clamp((s.bowlerCondition.confidence ?? 0.5) - brokenSetUpKnock(bm, broken), 0, 1),
        brokenSetUps: broken + 1,
      };
      record.brokeSetUp = true;
      record.commentary += broken >= 2 ? ' Another single breaks up the set-up, and the bowler is getting frustrated.' : ' The single breaks up the set-up.';
    }
    balls.push(record);
    history.push({ label: choice.ball.label, type: choice.ball.type, runs: outcome.runs, boundary: outcome.boundary > 0, beatBat: outcome.beatBat, wicket: !!outcome.wicket });
    if (shot.lostFocus) lostFocusThisOver.add(striker.name);
    // Hit hard in the air: the fielding captain notices.
    if (shot.contact !== 'missed' && shot.contact !== 'left alone' && shot.launchAngleDeg >= 12 && shot.exitSpeedKph > 80) aerial[striker.name] = (aerial[striker.name] ?? 0) + 1;
    // Hostile bowling: short and quick at the body rattles a batter, more so if it hits them; taking it on settles them.
    if (!outcome.wide) {
      const quickBall = delivery.release.speedKph > 125;
      const shortBall = quickBall && (choice.ball.type === 'bouncer' || choice.lengthM > 9.5);
      const brave = 1 - 0.6 * mu(sm.composure);
      let h = (hostility[striker.name] ?? 0) * 0.96;
      if (shortBall) {
        h += 0.04 * brave * (0.6 + 0.8 * mu(bm.aggression));
        if (shot.shot === 'fend' || shot.shot === 'duck' || shot.shot === 'sway') h += 0.03 * brave;
        if (outcome.beatBat) h += 0.04 * brave;
        if (outcome.boundary > 0) h -= 0.12;
      }
      if (quickBall && outcome.hitBody && outcome.hitBody !== 'leg') h += (outcome.hitBody === 'head' ? 0.25 : 0.12) * brave;
      hostility[striker.name] = clamp(h, 0, 1);
      shortRun[striker.name] = shortBall ? (shortRun[striker.name] ?? 0) + 1 : (shortRun[striker.name] ?? 0) * 0.5;
    }
    record.felt = { hostility: hostility[striker.name] ?? 0, dots: dots[striker.name], scoreless };
    const c = card[striker.name];
    if (!outcome.wide) {
      c.balls++;
      lately[striker.name] = [...(lately[striker.name] ?? []), latelyOf(record)].slice(-LATELY);
      const z = ballZone(record);
      const key = `${z.spin ? 'spin' : 'pace'}:${z.length}:${z.line}`;
      const cell = ((c.zones ??= {})[key] ??= [0, 0, 0]);
      const vs = (c.vs ??= { pace: [0, 0, 0, 0], spin: [0, 0, 0, 0] })[z.spin ? 'spin' : 'pace'];
      cell[0]++; cell[1] += outcome.runs; vs[0]++; vs[1] += outcome.runs;
      if (outcome.beatBat || shot.contact === 'thin edge' || shot.contact === 'missed') vs[3]++;
      if (outcome.wicket && !outcome.wicket.nonStriker && (outcome.wicket.batter ?? striker.name) === striker.name) { cell[2]++; vs[2]++; }
    }
    c.runs += outcome.runs;
    if (outcome.boundary === 4) c.fours++;
    if (outcome.boundary === 6) c.sixes++;
    if (outcome.wicket) {
      const w = outcome.wicket;
      const by = w.player ?? w.fielder;
      const keeperName = w.player ?? 'keeper';
      const outCard = card[w.batter ?? striker.name] ?? c;
      const z = ballZone(record);
      outCard.dismissal = {
        kind: w.kind, bowler: w.kind === 'run out' ? undefined : s.bowler.name, bowling: z.spin ? 'spin' : 'pace',
        length: z.length, line: z.line, shot: shot.shot ?? (shot.contact === 'left alone' ? 'left' : 'no shot'), ballsFaced: outCard.balls,
        ...(w.kind === 'run out' ? {} : { ...wicketBall(record), style: bowlerStyle(s.bowler), arm: s.bowler.arm }),
        ...(w.kind === 'caught' && w.fielder ? { at: w.fielder } : {}),
      };
      outCard.out = w.kind === 'caught' ? `c ${by} b ${s.bowler.name}` : w.kind === 'caught behind' ? `c ${keeperName} b ${s.bowler.name}` : w.kind === 'stumped' ? `st ${keeperName} b ${s.bowler.name}` : w.kind === 'lbw' ? `lbw b ${s.bowler.name}` : w.kind === 'run out' ? `run out (${by})` : `b ${s.bowler.name}`;
    }
    if (outcome.wicket) {
      wickets++;
      s.wickets++;
      const slot = outcome.wicket.nonStriker ? 1 : 0;
      delete dots[s.atCrease[slot].name];
      let next = s.toCome.shift();
      if (!next) { allOut = true; break; }
      // A nightwatchman goes in ahead of the top-order batter who was due.
      const nwAt = s.nightwatch ? s.toCome.findIndex((b) => b.name === s.nightwatch) : -1;
      if (nwAt >= 0) {
        const nw = s.toCome.splice(nwAt, 1)[0];
        s.toCome.unshift(next);
        next = nw;
        record.commentary += ` ${nw.name} comes in as the nightwatchman.`;
      }
      if (s.nightwatch && (next.name === s.nightwatch || nwAt >= 0)) s.nightwatch = undefined;
      s.atCrease[slot] = next;
      card[next.name] = card[next.name] ?? { runs: 0, balls: 0, fours: 0, sixes: 0 };
      // Runs completed before a run-out still count, and change the strike.
      if (outcome.wicket.kind === 'run out' && outcome.runs % 2 === 1) s.atCrease = [s.atCrease[1], s.atCrease[0]];
    } else if ((outcome.runs + (outcome.byes ?? 0)) % 2 === 1) {
      s.atCrease = [s.atCrease[1], s.atCrease[0]];
    }
  }
  s.runs += runs;
  if (s.wear) s.wear = { ...s.wear, overs: s.wear.overs + 1 };
  if (!allOut) {
    s.overs += 1;
    s.atCrease = [s.atCrease[1], s.atCrease[0]];
  }
  const maiden = concededOffBowler === 0 && legal === 6;
  s.scoreless = scoreless;
  s.maidensInRow = maiden ? (s.maidensInRow ?? 0) + 1 : 0;
  s.bowlerCondition = { ...s.bowlerCondition, confidence: bowlerConfidenceAfterOver(s.bowlerCondition.confidence ?? 0.5, bm, maiden),
    ...(s.bowlerCondition.brokenSetUps ? { brokenSetUps: s.bowlerCondition.brokenSetUps * 0.8 } : {}) };
  s.bowlerCondition = recover(s.bowlerCondition, s.bowler.physical ?? DEFAULT_PHYSICAL, 'betweenOvers', heat);
  // Change ends: the bowler at the other end bowls the next over.
  if (s.otherEnd && !allOut) {
    const prev = { bowler: s.bowler, bowlerCondition: s.bowlerCondition, strategy: s.strategy };
    s.bowler = s.otherEnd.bowler;
    s.bowlerCondition = s.otherEnd.bowlerCondition;
    s.strategy = s.otherEnd.strategy;
    s.otherEnd = prev;
  }
  s.card = card;
  s.changes = undefined;
  s.lately = lately;
  if (s.lift) s.lift = Object.fromEntries(Object.entries(s.lift).map(([k, v]) => [k, v * LIFT_KEPT]).filter(([, v]) => Math.abs(v as number) > 0.01));
  s.readNoted = readNoted;
  s.gambitNoted = gambitNoted;
  // Between overs the heat comes off a little (and the next over is from the other end).
  s.hostility = Object.fromEntries(Object.entries(hostility).map(([k, v]) => [k, v * 0.92]));
  s.aerial = Object.fromEntries(Object.entries(aerial).map(([k, v]) => [k, v * 0.85]).filter(([, v]) => (v as number) > 0.05));
  s.shortRun = Object.fromEntries(Object.entries(shortRun).map(([k, v]) => [k, v * 0.6]));
  return {
    balls, runs, wickets, maiden: concededOffBowler === 0 && legal === 6,
    summary: balls.map((b) => symbol(b.outcome)).join(' '),
    field: { name: fieldSet.name, note: fieldSet.note },
    after: { ...s, dots }, allOut, pitch,
  };
}
