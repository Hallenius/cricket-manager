import { BALL, BATTER_STUMPS_X } from '../physics/constants.ts';
import { clamp, lerp } from '../physics/math.ts';
import type { Rng } from '../physics/rng.ts';
import { type Vec3, len, v3 } from '../physics/vec3.ts';
import type { ShotResult } from '../batting/shots.ts';
import type { FielderSpot } from '../bowling/strategies.ts';
import { type Rope, ROUND_ROPE, insideRope } from './rope.ts';

/**
 * Fielding. Catches get harder with ball speed, short reaction time, diving
 * and awkward heights; ground fielding stops the ball where a fielder can
 * first get to it, and the batters run while the ball comes back. Each
 * fielder's attributes change all of it: Catching, Anticipation (close in),
 * Agility, Running Speed, Strength and Throwing accuracy, and Concentration
 * late in a long day. Spots with no player in them field like an average pro.
 *
 * Four traits stand out in the field: Velcro Hands (the difficult catches
 * stick), Acrobat (dives further, rarely fumbles), Bullet Arm (throws as fast
 * as anyone can) and Deadeye (hits the stumps with a run-out on).
 */
export interface FielderSkills {
  catching: number; throwing: number; agility: number; keeping: number;
  anticipation: number; concentration: number; runningSpeed: number; strength: number;
}
export const AVERAGE_FIELDER: FielderSkills = { catching: 13, throwing: 12, agility: 12, keeping: 4, anticipation: 12, concentration: 12, runningSpeed: 12, strength: 11 };
/** A player available to field, by name. */
export interface FieldingPlayer {
  name: string; skills: FielderSkills; keeper?: boolean;
  /** Fielding traits: velcroHands, acrobat, bulletArm, deadeye. */
  traits?: string[];
  /** A fast bowler: sent to the outfield between spells, unless the field has no room out there. */
  quick?: boolean;
}

export interface Fielder extends FielderSpot {
  p: Vec3;
  keeper: boolean;
  /** The bowler is off balance in the follow-through. */
  bowler: boolean;
  /** Who is standing there, if a named player. */
  player?: string;
  skills?: FielderSkills;
  /** Their fielding traits. */
  traits?: string[];
}

const U = (a: number) => clamp((a - 1) / 19, 0, 1);
const skillsOf = (f: Fielder) => f.skills ?? AVERAGE_FIELDER;
const has = (f: { traits?: string[] }, trait: string) => !!f.traits?.includes(trait);

/** Catching positions: the cordon (which stands a little deeper to the real quicks), bat-pad and anyone else in close. */
const isClose = (f: FielderSpot) => f.d < 21 || (f.d < 22 && Math.abs(f.az) >= 125);
/** Which close positions get the best catchers first: where the chances go. */
const closeRank = (f: FielderSpot) => {
  const at = ['first slip', 'second slip'].indexOf(f.name);
  return at >= 0 ? at : f.d < 8 && Math.abs(f.az) > 45 ? 2 : f.name === 'third slip' ? 3 : f.name === 'gully' ? 4 : f.name.includes('slip') || f.name === 'leg gully' ? 5 : 6;
};
/** Reflex catching (fast bowlers last): hands and reactions first, then staying switched on and getting across to it. */
const reflexes = (q: FieldingPlayer) => q.skills.catching + q.skills.anticipation + 0.5 * q.skills.concentration + 0.4 * q.skills.agility + (has(q, 'velcroHands') ? 4 : 0) - (q.quick ? 100 : 0);
/** Where a fast bowler goes to rest: the deep first, then mid-on, mid-off and behind square rather than the busy spots square of the wicket. */
const restfulness = (f: FielderSpot) => f.d + (Math.abs(f.az) <= 30 || Math.abs(f.az) >= 140 ? 8 : 0);

/**
 * Put the fielding side's players in the field: the best gloveman keeps, the
 * bowler bowls, the other fast bowlers go to the outfield, the best reflex
 * catchers go to the cordon and close in, and the rest go to the ring (agile)
 * or the deep (quick, strong, good arm).
 */
export function assignFielders(fielders: Fielder[], side: FieldingPlayer[], bowlerName?: string): Fielder[] {
  const free = [...side];
  const take = (pickBest: (p: FieldingPlayer) => number) => {
    if (!free.length) return undefined;
    let bi = 0;
    for (let i = 1; i < free.length; i++) if (pickBest(free[i]) > pickBest(free[bi])) bi = i;
    return free.splice(bi, 1)[0];
  };
  const put = (f: Fielder, p: FieldingPlayer) => { f.player = p.name; f.skills = p.skills; f.traits = p.traits; };
  const out = fielders.map((f) => ({ ...f }));
  const bowler = free.find((p) => p.name === bowlerName);
  const keeperSpot = out.find((f) => f.keeper);
  if (keeperSpot) {
    const k = take((p) => (p.name === bowlerName ? -99 : p.keeper ? 1000 : p.skills.keeping));
    if (k) put(keeperSpot, k);
  }
  const bowlerSpot = out.find((f) => f.bowler);
  if (bowlerSpot && bowler && free.includes(bowler)) { free.splice(free.indexOf(bowler), 1); put(bowlerSpot, bowler); }
  const outfield = (q: FieldingPlayer) => q.skills.runningSpeed + q.skills.throwing + q.skills.strength + q.skills.catching + (has(q, 'bulletArm') ? 5 : 0);
  const empty = () => out.filter((f) => !f.player && !f.keeper && !f.bowler);
  // Fast bowlers out of the firing line: only a field with nowhere else to put them brings one in close.
  for (const f of empty().filter((x) => !isClose(x)).sort((a, b) => restfulness(b) - restfulness(a))) {
    if (!free.some((p) => p.quick)) break;
    put(f, take((q) => (q.quick ? 1000 : 0) + outfield(q))!);
  }
  for (const f of empty().filter(isClose).sort((a, b) => closeRank(a) - closeRank(b) || Math.abs(b.az) - Math.abs(a.az))) {
    const p = take(reflexes);
    if (p) put(f, p);
  }
  for (const f of empty().sort((a, b) => a.d - b.d)) {
    const p = take(f.d > 45 ? outfield : (q) => q.skills.agility + q.skills.anticipation + q.skills.throwing + (has(q, 'acrobat') ? 5 : 0) + (has(q, 'deadeye') ? 4 : 0));
    if (p) put(f, p);
  }
  return out;
}

export const FIELDING = {
  /** Reaction time (s): close catchers are primed. */
  reactClose: 0.12,
  react: 0.25,
  /** Run: accelerates at ~6.6 m/s² for a second, then 6.6 m/s. */
  topSpeed: 6.6,
  accelTime: 1,
  /** Reach standing (m) and extra reach diving. */
  reach: 1.0,
  keeperReach: 1.3,
  dive: 1.5,
  keeperDive: 1.9,
  /** An Acrobat's extra reach at full stretch (m): in the air, and stopping it on the ground. */
  acrobatCatch: 0.25,
  acrobatStop: 0.8,
  /** How much of the usual penalty a difficult catch costs Velcro Hands. */
  velcro: 0.55,
  /** Highest catchable point (m). */
  maxCatchHeight: 2.6,
  /** Below this it's a half-volley or a bump ball, not a catch. */
  minCatchHeight: 0.15,
  /** Throw speed (m/s) and gather time (s). */
  throwSpeed: 28,
  gather: 0.7,
  /** Running between the wickets (s): the first run is slower from a standing start. */
  firstRun: 3.1,
  nextRun: 2.9,
};

/** To a spinner the wider slips and gully fan out square of first slip, over a metre apart, rather than bunching at its shoulder. */
const STAND_UP: Record<string, { az: number; d: number }> = {
  'second slip': { az: 130, d: 4.3 }, 'third slip': { az: 122, d: 5.4 }, 'fourth slip': { az: 116, d: 6.5 }, gully: { az: 107, d: 7.8 },
};

/**
 * Place a field for a batter: azimuths are off-side positive, so a left-hander's
 * field mirrors. The keeper and the cordon stand back for quicks and come up
 * for medium pace, roughly where an edge would carry to.
 */
export function placeField(spots: FielderSpot[], hand: 'right' | 'left', bowlerKph = 140, fixed = false): Fielder[] {
  const off = hand === 'right' ? 1 : -1;
  const depth = clamp((bowlerKph - 40) / 115, 0.55, 1.05);
  // Spinners: the keeper stands up and the slips come in beside them.
  const standUp = bowlerKph < 105;
  return spots.map((spot) => {
    const cordon = Math.abs(spot.az) >= 125 && spot.d < 22;
    if (!cordon || fixed) return spot;
    if (standUp) {
      if (spot.name === 'the keeper') return { ...spot, d: 1.3 };
      const up = STAND_UP[spot.name];
      if (up && spot.az > 0) return { ...spot, ...up };
      if (spot.name.includes('slip') && spot.az > 0) return { ...spot, az: 150 - (180 - spot.az) * 1.2, d: 3.2 };
      return { ...spot, d: Math.min(spot.d, 12) };
    }
    return { ...spot, d: spot.d * depth };
  }).map((s) => ({
    ...s,
    keeper: s.name === 'the keeper',
    bowler: s.name === 'the bowler',
    p: v3(BATTER_STUMPS_X - s.d * Math.cos((s.az * Math.PI) / 180), off * s.d * Math.sin((s.az * Math.PI) / 180), 0),
  }));
}

const covered = (t: number, f?: Fielder) => {
  const F = FIELDING;
  if (t <= 0) return 0;
  const k = f ? skillsOf(f) : AVERAGE_FIELDER;
  const top = F.topSpeed * lerp(0.86, 1.12, U(k.runningSpeed));
  const accel = F.accelTime * lerp(1.2, 0.85, U(k.agility));
  const a = top / accel;
  return t < accel ? 0.5 * a * t * t : 0.5 * top * accel + top * (t - accel);
};

export type CatchDifficulty = 'regulation' | 'sharp' | 'diving' | 'reflex';

export interface FieldingResult {
  kind: 'caught' | 'dropped' | 'stopped' | 'four' | 'six' | 'not reached' | 'run out';
  /** The position (e.g. "first slip"). */
  fielder?: string;
  /** The player there, if named. */
  player?: string;
  /** A trait of theirs that made the difference: velcroHands, acrobat or deadeye. */
  trait?: 'velcroHands' | 'acrobat' | 'deadeye';
  /** Fumbled on the ground: the batters got an extra moment. */
  fumbled?: boolean;
  /** Run out: which batter. */
  runOut?: 'striker' | 'nonStriker';
  difficulty?: CatchDifficulty;
  /** Chance the catch had of being taken. */
  catchChance?: number;
  /** Chances that went begging on the way (fingertips, just out of reach). */
  beat?: string[];
  at?: Vec3;
  /** Time from contact until the ball was caught, stopped or crossed the rope (s). */
  t: number;
  runs: number;
}

/**
 * Field a shot: catches first (in the order fielders can get there), then
 * the first fielder to cut it off on the ground, otherwise the boundary.
 */
export interface FieldShotOptions {
  /** A round ground of this size; `rope` for a real one's shape. */
  boundaryM?: number;
  rope?: Rope;
  runMarginS?: number;
  run?: RunTimes;
  /** How long the side has been in the field today (0 fresh .. 1 the end of a long day). */
  fatigue?: number;
  /** The batters' judgement of a run (0-1, from Decisions and a little Anticipation): poor judges risk run-outs. */
  runJudgement?: number;
}

export function fieldShot(shot: ShotResult, fielders: Fielder[], rng: Rng, opts: FieldShotOptions = {}): FieldingResult {
  const F = FIELDING;
  const rope: Rope = opts.rope ?? (opts.boundaryM ? { straight: opts.boundaryM, square: opts.boundaryM } : ROUND_ROPE);
  const s = shot.samples;
  const t0 = shot.contactTime;
  const inside = (p: Vec3) => insideRope(rope, p.x, p.y);
  const tGround = shot.firstBounceT > t0 ? shot.firstBounceT : t0;
  const beat: string[] = [];
  const fatigue = opts.fatigue ?? 0;
  // Tiredness bites less with good Concentration.
  const tiredness = (k: FielderSkills) => fatigue * (1 - U(k.concentration));
  const reactFor = (f: Fielder) => {
    const k = skillsOf(f);
    if (f.bowler) return 0.45;
    return f.d < 21 ? F.reactClose * lerp(1.35, 0.75, U(k.anticipation)) : F.react * lerp(1.2, 0.85, 0.5 * U(k.anticipation) + 0.5 * U(k.agility));
  };
  /** Runs, a fumble and a possible run-out once a fielder has the ball. */
  const settle = (f: Fielder, t: number, at: Vec3, base: Omit<FieldingResult, 'runs' | 't' | 'at'>): FieldingResult => {
    const k = skillsOf(f);
    let tf = t;
    let fumbled = false;
    if (rng.next() < lerp(0.035, 0.004, U(k.agility)) * (1 + 2 * tiredness(k)) * (has(f, 'acrobat') ? 0.4 : 1)) { tf += 0.9; fumbled = true; }
    const ret = { gather: F.gather * lerp(1.15, 0.85, U(k.agility)), speed: F.throwSpeed * lerp(0.85, 1.15, has(f, 'bulletArm') ? 1 : U(k.strength)), extra: rng.next() < lerp(0.2, 0.03, U(k.throwing)) * (has(f, 'deadeye') ? 0.4 : 1) ? 0.35 : 0 };
    // A block is only run when the single is clearly on: Shield batters don't steal many off a dead bat.
    const margin = (opts.runMarginS ?? 0.4) + (shot.family === 'defence' ? 0.25 : 0);
    const runs = runsFor(tf, at, margin, opts.run, ret);
    const pl = { player: f.player, fielder: f.name, ...(fumbled ? { fumbled } : {}) };
    // A risky extra run: poor judges sometimes go for one that isn't there.
    if (runs < 3 && opts.runJudgement !== undefined) {
      const first = opts.run?.firstRun ?? F.firstRun;
      const next = opts.run?.nextRun ?? F.nextRun;
      const toEnd = Math.min(Math.hypot(at.x - BATTER_STUMPS_X, at.y), Math.hypot(at.x, at.y));
      const back = tf + ret.gather + toEnd / ret.speed;
      const needed = first + runs * next;
      const shortBy = needed - back; // > 0: they'd be short of their ground with a good throw
      if (shortBy > -margin && shortBy < 0.35 && rng.next() < (1 - opts.runJudgement) * 0.013) {
        // A Deadeye throws the stumps down: nobody has to gather it and break the wicket, so closer calls go their way.
        const deadeye = has(f, 'deadeye');
        const accurate = rng.next() < Math.min(0.97, lerp(0.4, 0.85, U(k.throwing)) + (deadeye ? 0.25 : 0)) * (1 - 0.3 * tiredness(k));
        if (accurate && shortBy > (deadeye ? -0.2 : -0.05)) {
          const toKeeperEnd = Math.hypot(at.x - BATTER_STUMPS_X, at.y) < Math.hypot(at.x, at.y);
          const oddRun = (runs + 1) % 2 === 1;
          const runOut: 'striker' | 'nonStriker' = toKeeperEnd === oddRun ? 'nonStriker' : 'striker';
          return { ...base, ...pl, ...(deadeye ? { trait: 'deadeye' as const } : {}), kind: 'run out', runOut, runs, t: tf, at };
        }
        return { ...base, ...pl, runs: runs + 1, t: tf, at };
      }
    }
    return { ...base, ...pl, runs, t: tf, at };
  };

  // --- Catches: each fielder's best chance at the ball while it's in the air.
  if (tGround > t0 + 0.02) {
    const chances: { f: Fielder; i: number; chance: number; difficulty: CatchDifficulty }[] = [];
    const c0 = s[0].p;
    for (const f of fielders) {
      // A keeper standing up only gets the edges: a middled shot is past him.
      if (f.keeper && f.d < 3 && shot.contact === 'middle') continue;
      // Only fielders the ball is heading toward get a chance.
      const toward = (f.p.x - c0.x) * s[Math.min(1, s.length - 1)].v.x + (f.p.y - c0.y) * s[Math.min(1, s.length - 1)].v.y;
      if (toward <= 0) continue;
      let best: { i: number; chance: number; difficulty: CatchDifficulty } | null = null;
      for (let i = 1; i < s.length && s[i].t <= tGround; i++) {
        const b = s[i];
        if (b.p.z > F.maxCatchHeight || b.p.z < F.minCatchHeight || inside(b.p) < 0) continue;
        const dt = b.t - t0;
        const k = skillsOf(f);
        const react = reactFor(f);
        const reach = f.keeper ? F.keeperReach : F.reach;
        const dive = (f.keeper ? F.keeperDive * lerp(0.8, 1.15, U(k.keeping)) : F.dive * lerp(0.8, 1.15, U(k.agility))) + (has(f, 'acrobat') ? F.acrobatCatch : 0);
        const dist = Math.hypot(b.p.x - f.p.x, b.p.y - f.p.y);
        const can = reach + covered(dt - react, f);
        if (dist > can + dive) continue;
        const speed = len(b.v);
        // Catching sets the base (generally high); close in, Anticipation matters as much.
        let chance = f.keeper ? lerp(0.78, 0.97, U(k.keeping)) : f.bowler ? 0.7 * lerp(0.85, 1.1, U(k.catching))
          : f.d < 21 ? lerp(0.66, 0.9, 0.5 * U(k.catching) + 0.5 * U(k.anticipation)) : lerp(0.84, 0.97, U(k.catching));
        // The harder catches (diving, at full stretch, on the rope) are where good catchers stand out.
        // Velcro Hands: the one-handed, full-stretch and reflex ones stick far more often.
        const velcro = has(f, 'velcroHands') ? F.velcro : 1;
        const hard = lerp(1.35, 0.7, U(f.keeper ? k.keeping : k.catching)) * velcro;
        chance -= 0.08 * tiredness(k);
        let difficulty: CatchDifficulty = 'regulation';
        chance -= clamp((speed - 22) * 0.012, 0, 0.3); // hard-hit
        if (dt < 0.45) {
          chance -= velcro * lerp(0.35, 0.05, clamp((dt - 0.15) / 0.3, 0, 1)); difficulty = 'reflex';
        }
        // Standing up to the stumps, an edge comes through fast and late: harder to hold.
        if (f.keeper && f.d < 3) chance *= 0.72;
        // A middled shot hit at a close-in fielder: they're mostly getting out of the way.
        // Bat-pad fielders (short leg, silly point) live off edges and the pad: a middled shot is
        // kept down or hit past them, and the one that isn't is mostly a flinch, not a catch.
        if (f.d < 8 && !f.keeper && !f.bowler && shot.contact === 'middle') chance *= 0.05;
        else if (dt < 0.45 && !f.keeper && shot.contact === 'middle' && speed > 12) chance *= 0.4;
        // Above the head or down at the boot-laces: a scoop or a stretch, often grassed.
        if (b.p.z > 2.1 || b.p.z < 0.35) { chance -= hard * (b.p.z < 0.35 ? lerp(0.45, 0.15, clamp((b.p.z - F.minCatchHeight) / (0.35 - F.minCatchHeight), 0, 1)) : 0.15); if (difficulty === 'regulation') difficulty = 'sharp'; }
        // On the boundary edge: catch it and stay inside the rope.
        if (inside(b.p) < 3) { chance -= 0.12 * hard; if (difficulty === 'regulation') difficulty = 'sharp'; }
        if (dist > can) { chance -= hard * lerp(0.25, 0.65, (dist - can) / dive); difficulty = 'diving'; }
        else if (speed > 26 && difficulty === 'regulation') difficulty = 'sharp';
        chance = clamp(chance, 0.02, 0.98);
        if (!best || chance > best.chance) best = { i, chance, difficulty };
      }
      if (best) chances.push({ f, ...best });
    }
    chances.sort((a, b) => s[a.i].t - s[b.i].t);
    for (const c of chances) {
      const at = s[c.i].p;
      if (rng.next() < c.chance) return { kind: 'caught', fielder: c.f.name, player: c.f.player, difficulty: c.difficulty, catchChance: c.chance, at, t: s[c.i].t - t0, runs: 0, beat, ...(has(c.f, 'velcroHands') && (c.difficulty === 'diving' || c.difficulty === 'reflex') ? { trait: 'velcroHands' as const } : {}) };
      if (c.chance >= 0.35) {
        // Put down: the ball drops near the fielder.
        return { kind: 'dropped', fielder: c.f.name, player: c.f.player, difficulty: c.difficulty, catchChance: c.chance, at, t: s[c.i].t - t0 + 0.8, runs: runsFor(s[c.i].t - t0 + 0.8, at, opts.runMarginS, opts.run), beat };
      }
      beat.push(c.f.name);
    }
  }

  // --- Ground fielding: first fielder who can cut it off.
  let firstOver = -1;
  for (let i = 1; i < s.length; i++) if (inside(s[i].p) <= 0) { firstOver = i; break; }
  if (firstOver > 0 && s[firstOver].t <= tGround + 1e-6 && s[firstOver].p.z > BALL.radius * 2) {
    return { kind: 'six', t: s[firstOver].t - t0, runs: 6, beat, at: s[firstOver].p };
  }
  const lastI = firstOver > 0 ? firstOver : s.length - 1;
  let stop: { f: Fielder; i: number; dived: boolean } | null = null;
  for (let i = 1; i <= lastI && !stop; i++) {
    const b = s[i];
    if (b.t < tGround || b.p.z > 1.0) continue;
    for (const f of fielders) {
      const dt = b.t - t0;
      const dist = Math.hypot(b.p.x - f.p.x, b.p.y - f.p.y);
      const ground = (f.keeper ? F.keeperReach : 0.9 * lerp(0.85, 1.15, U(skillsOf(f).agility))) + (len(b.v) > 3 ? 0.8 * lerp(0.8, 1.2, U(skillsOf(f).agility)) : 0);
      const can = ground + covered(dt - reactFor(f), f);
      // An Acrobat gets a hand to the ones that would beat anyone else.
      const spring = has(f, 'acrobat') && len(b.v) > 3 ? F.acrobatStop : 0;
      if (dist <= can + spring) {
        // Only worth a mention if they wouldn't have cut it off without the dive.
        const passes = () => !s.slice(i, lastI + 1).some((q) => q.p.z <= 1 && Math.hypot(q.p.x - f.p.x, q.p.y - f.p.y) <= ground + covered(q.t - t0 - reactFor(f), f));
        stop = { f, i, dived: dist > can && passes() }; break;
      }
    }
  }
  if (!stop && firstOver > 0) return { kind: 'four', t: s[firstOver].t - t0, runs: 4, beat, at: s[firstOver].p };
  if (!stop) {
    // Stopped on its own: nearest fielder walks over.
    const end = s[s.length - 1].p;
    let best = fielders[0];
    for (const f of fielders) if (Math.hypot(end.x - f.p.x, end.y - f.p.y) < Math.hypot(end.x - best.p.x, end.y - best.p.y)) best = f;
    let tf = 0;
    const dist = Math.hypot(end.x - best.p.x, end.y - best.p.y);
    while (covered(tf - F.react, best) + 0.9 < dist && tf < 20) tf += 0.05;
    const t = Math.max(s[s.length - 1].t - t0, tf);
    return settle(best, t, end, { kind: 'stopped', beat });
  }
  return settle(stop.f, s[stop.i].t - t0, s[stop.i].p, { kind: 'stopped', beat, ...(stop.dived ? { trait: 'acrobat' as const } : {}) });
}

/** Runs completed before the ball gets back, from when it's fielded and where. */
/** How long the batters take to run (s): the slower of the pair sets the pace. */
export interface RunTimes { firstRun: number; nextRun: number }

/**
 * Running times from the two batters' Running Speed (1-20): the slower one
 * decides. Speed 10 is about the old fixed 3.1 s / 2.9 s; a pair of 20s
 * run a single in about 2.75 s, a pair of 1s take about 3.55 s.
 */
export function runTimes(speedA = 10, speedB = 10): RunTimes {
  const s = clamp((Math.min(speedA, speedB) - 1) / 19, 0, 1);
  return { firstRun: lerp(3.55, 2.75, s), nextRun: lerp(3.3, 2.5, s) };
}

export function runsFor(tFielded: number, at: Vec3, marginS = 0.4, run?: RunTimes, ret?: { gather: number; speed: number; extra: number }): number {
  const F = FIELDING;
  const first = run?.firstRun ?? F.firstRun;
  const next = run?.nextRun ?? F.nextRun;
  const toEnd = Math.min(Math.hypot(at.x - BATTER_STUMPS_X, at.y), Math.hypot(at.x, at.y));
  const back = tFielded + (ret?.gather ?? F.gather) + toEnd / (ret?.speed ?? F.throwSpeed) + (ret?.extra ?? 0);
  if (back < first + marginS) return 0;
  const runs = Math.min(3, 1 + Math.floor((back - first - marginS) / next));
  // A third is only run when it's clearly on: the legs are tiring and the throw is coming in.
  return runs === 3 && back < first + marginS + 2 * next + 0.7 ? 2 : runs;
}
