// What happened on a ball, laid out in time for the replay views: the ball's
// path from the hand to the end, the stumps if they were hit, the catch or
// stop, any throw at the stumps, and the batters' running.
import {
  BATTER_STUMPS_X, BATTER_POPPING_X, BOWLER_POPPING_X, bodyHit, findStumpImpact, simulateStumps,
  SPIN_TYPES, type BallRecord, type Rope, type StumpsResult, type Vec3,
} from '../src/engine/index.ts';

export interface Pt { t: number; p: Vec3 }

export type CameraName = 'auto' | 'broadcast' | 'bowler' | 'side' | 'stumps' | 'aerial' | 'free';
export const CAMERA_LABELS: Record<CameraName, string> = {
  auto: 'Director\u2019s cut', broadcast: 'Broadcast', bowler: 'Bowler\u2019s action', side: 'Side-on', stumps: 'Stump cam', aerial: 'Aerial', free: 'Free (drag to look around)',
};

/** What a replay view offers the match screen (WebGL or the 2D fallback). */
export interface ReplayView {
  camera: CameraName;
  speed: number;
  onTick?: (t: number, start: number, end: number) => void;
  /** The view changed the camera itself (the viewer dragged to look around). */
  onCamera?: (c: CameraName) => void;
  load(b: BallRecord, seed: number, opts?: ReplayOptions): void;
  play(): void;
  stop(): void;
  seek(t: number): void;
  draw(): void;
  /** Let go of the canvas (and any WebGL context) before the page is rebuilt. */
  dispose?(): void;
  readonly playing: boolean;
  readonly start: number;
  readonly end: number;
  readonly time: number;
}

export interface ReplayOptions {
  /** The ground's boundary (a round 65 m one if left out). */
  rope?: Rope;
  /** People in the ground (a busy one if left out). */
  crowd?: number;
  /** 0 clear to 1 overcast. */
  cloud?: number;
  /** Cap colours: [batting side, fielding side]. */
  colours?: [string, string];
}

/** One batter's dash between the wickets: from x to x in a time window. */
export interface Dash { t0: number; t1: number; from: number; to: number; /** Short of the crease when the bails came off. */ short?: boolean }

export interface Timeline {
  path: Pt[];
  /** After the ball is stopped at the pad: Hawk-Eye's projection to the stumps. */
  projection: Pt[] | null;
  stumps: StumpsResult | null;
  impactT: number;
  contactT: number;
  /** The replay runs from here (the run-up) ... */
  startT: number;
  /** ... to here. */
  endT: number;
  /** Fielding position that got to the ball (a catch, a stop or a throw). */
  catcher: string | null;
  kind: string;
  /** Where and when the catch (or take, or pick-up) happened. */
  catchAt: Vec3 | null;
  catchT: number;
  /** The catch went down. */
  dropped: boolean;
  /** When the bat meets (or misses) the ball. */
  swingT: number;
  /** A throw that broke the stumps: which end (0 bowler's, 1 batter's) and when. */
  throwHit: { end: 0 | 1; t: number } | null;
  /** The striker's and non-striker's runs between the wickets. */
  striker: Dash[];
  nonStriker: Dash[];
  /** When something decisive happened (for the umpire and slow motion). */
  eventT: number;
  spin: boolean;
  /** What sort of bowler: their run-up and action. */
  bowling: BowlingKind;
}

/** How the bowler runs in and bowls. */
export type BowlingKind = 'fast' | 'fastMedium' | 'medium' | 'finger' | 'wrist';
export function bowlingKind(b: BallRecord): BowlingKind {
  if (b.bowlerStyle) return b.bowlerStyle === 'offSpin' ? 'finger' : b.bowlerStyle === 'legSpin' ? 'wrist' : b.bowlerStyle;
  // A ball from before the style was kept: go by what was bowled, and how fast.
  if ((SPIN_TYPES as string[]).includes(b.choice?.ball?.type)) return b.deliveryName === 'Googly' || /leg|slider/i.test(b.deliveryName) ? 'wrist' : 'finger';
  const speed = b.delivery.release?.speedKph ?? b.plan.executed.speedKph;
  return speed >= 138 ? 'fast' : speed >= 124 ? 'fastMedium' : 'medium';
}
/** Seconds of run-up shown before the ball is let go. */
const RUN_UP: Record<BowlingKind, number> = { fast: 3.2, fastMedium: 3.1, medium: 2.8, finger: 2.1, wrist: 2.3 };

const v3 = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
const lerpV = (a: Vec3, b: Vec3, k: number) => v3(lerp(a.x, b.x, k), lerp(a.y, b.y, k), lerp(a.z, b.z, k));

export function at(path: Pt[], t: number): Vec3 {
  if (!path.length) return v3(0, 0, 0);
  if (t <= path[0].t) return path[0].p;
  for (let i = 1; i < path.length; i++) {
    if (path[i].t >= t) {
      const a = path[i - 1], b = path[i];
      return lerpV(a.p, b.p, b.t > a.t ? (t - a.t) / (b.t - a.t) : 1);
    }
  }
  return path[path.length - 1].p;
}

/** Creases the batters run between. */
const CREASE_A = BOWLER_POPPING_X + 0.25;
const CREASE_B = BATTER_POPPING_X - 0.25;
const RUN_TIME = 3.0;
/** Seconds the engine allows for picking up a dropped catch. */
const REGATHER = 0.8;

/**
 * Where and when a catch is taken in the replay. The engine settles who gets to
 * it, and whether it sticks, at the first point they could reach at full speed.
 * Shown that way they'd charge in and dive at balls hit straight to them, so
 * this follows the ball's flight for the easiest place to take it: a fielder
 * waits for one that will carry, and only comes in (or dives) if it would drop short.
 */
export function easiestTake(b: BallRecord, engine: Pt): Pt {
  const f = b.fielders.find((q) => q.name === b.outcome.fielding?.fielder);
  if (!f) return engine;
  const { samples, contactTime, firstBounceT } = b.shot;
  const land = firstBounceT > contactTime ? firstBounceT : engine.t;
  const set = contactTime + (f.bowler ? 0.35 : f.d < 21 ? 0.1 : 0.2);
  const out = (p: Vec3) => Math.hypot(p.x - BATTER_STUMPS_X / 2, p.y);
  // Never any nearer the rope than where they stood, or where the engine had it caught.
  const deepest = Math.max(out(f.p), out(engine.p)) + 0.3;
  const effort = ({ t, p }: Pt) => {
    const gap = Math.hypot(p.x - f.p.x, p.y - f.p.y), time = Math.max(0.05, t - set), pace = Math.max(0, gap - 0.4) / time;
    const dive = gap > 1.15 && (pace > 5.6 || (time < 0.75 && gap > 1.5));
    return gap + (dive ? 3 : 0) + 0.5 * Math.max(0, pace - 4) + 3 * Math.max(0, 0.6 - p.z) + 4 * Math.max(0, p.z - 1.75);
  };
  let best = engine, least = effort(engine);
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1], z = samples[i];
    if (z.t > land) break;
    for (let k = 1; k <= 5; k++) {
      const q = { t: lerp(a.t, z.t, k / 5), p: lerpV(a.p, z.p, k / 5) };
      if (q.t < set || q.p.z < 0.15 || q.p.z > 2.6 || out(q.p) > deepest) continue;
      const e = effort(q);
      if (e < least - 1e-6) { best = q; least = e; }
    }
  }
  return best;
}

/** Put together what happened on a ball, from the run-up to the end. */
export function buildTimeline(b: BallRecord, seed: number): Timeline {
  const w = b.outcome.wicket;
  const kind = w?.kind ?? (b.outcome.boundary ? `${b.outcome.boundary}` : 'play');
  const del = b.delivery.samples.map((s) => ({ t: s.t, p: s.p }));
  const shot = b.shot.samples.map((s) => ({ t: s.t, p: s.p }));
  const contactT = b.shot.contactPoint && shot.length ? b.shot.contactTime : Infinity;
  let path: Pt[] = contactT < Infinity ? [...del.filter((s) => s.t < contactT), ...shot] : del;
  let stumps: StumpsResult | null = null;
  let impactT = Infinity;
  let projection: Pt[] | null = null;
  let catcher: string | null = null;
  let catchAt: Vec3 | null = null;
  let catchT = Infinity;
  let dropped = false;
  let throwHit: Timeline['throwHit'] = null;
  let endT = path.length ? path[path.length - 1].t : 1;
  let eventT = Infinity;
  const striker: Dash[] = [];
  const nonStriker: Dash[] = [];
  const bowling = bowlingKind(b), spin = bowling === 'finger' || bowling === 'wrist';
  const f = b.outcome.fielding;

  if (kind === 'bowled' || kind === 'played on') {
    const near = path.filter((s) => s.p.x < BATTER_STUMPS_X + 1.2 && (contactT === Infinity || s.t < contactT + 1.5));
    let imp = findStumpImpact(near);
    if (!imp) {
      // Fallback: where the path is closest to the stumps.
      const c = near.reduce((a, s) => (Math.abs(s.p.x - BATTER_STUMPS_X) < Math.abs(a.p.x - BATTER_STUMPS_X) ? s : a), near[0] ?? path[0]);
      const i = path.indexOf(c);
      const prev = path[Math.max(0, i - 1)];
      const dt = c.t - prev.t || 0.004;
      imp = { t: c.t, p: v3(BATTER_STUMPS_X - 0.05, Math.max(-0.11, Math.min(0.11, c.p.y)), Math.min(0.6, Math.max(0.05, c.p.z))), v: v3((c.p.x - prev.p.x) / dt, (c.p.y - prev.p.y) / dt, (c.p.z - prev.p.z) / dt), stump: Math.abs(c.p.y) < 0.04 ? 1 : c.p.y > 0 ? 2 : 0 };
    }
    stumps = simulateStumps(imp, seed);
    impactT = imp.t;
    eventT = impactT;
    path = [...path.filter((s) => s.t < imp!.t), ...stumps.frames.map((fr) => ({ t: fr.t, p: fr.ball }))];
    endT = impactT + 1.8;
    // A review of an LBW gets the ball tracking too, whatever the answer.
  } else if (kind === 'lbw' || (b.outcome.hitBody && contactT === Infinity)) {
    const hit = bodyHit(b.delivery, b.shot.stance);
    if (hit) {
      impactT = hit.t;
      if (kind === 'lbw') eventT = impactT;
      path = [...del.filter((s) => s.t < hit.t), { t: hit.t, p: hit.p }, { t: hit.t + 0.35, p: v3(hit.p.x + 0.3, hit.p.y * 0.9, 0.036) }];
      const tracked = kind === 'lbw' || (b.outcome.umpiring?.kind === 'lbw' && !!b.outcome.umpiring.review);
      if (tracked && b.outcome.lbw?.projected) {
        const rest = del.filter((s) => s.t > hit.t && s.p.x <= BATTER_STUMPS_X + 0.05);
        projection = [{ t: hit.t, p: hit.p }, ...rest];
      }
      endT = hit.t + (tracked ? 1.8 : 1.1);
    }
  } else if (f && contactT < Infinity) {
    let stopT = contactT + f.t;
    const rope = f.kind === 'four' || f.kind === 'six';
    if (rope) {
      // Let it run on over the rope for a moment.
      path = path.filter((s) => s.t <= stopT + 0.7);
      endT = Math.min(stopT + 0.7, path[path.length - 1]?.t ?? stopT);
      eventT = stopT;
    } else {
      // A drop is timed to when the ball is picked up again; it went down this much earlier.
      let takeT = f.kind === 'dropped' ? stopT - REGATHER : stopT;
      const inAir = f.kind === 'caught' || f.kind === 'dropped';
      let where = f.at;
      if (inAir && where) {
        const take = easiestTake(b, { t: takeT, p: where });
        stopT += take.t - takeT; takeT = take.t; where = take.p;
      }
      path = path.filter((s) => s.t <= takeT);
      if (f.kind !== 'not reached') catcher = f.fielder ?? null;
      if (where) {
        const p = v3(where.x, where.y, Math.max(inAir ? 0.3 : 0.04, where.z));
        path.push({ t: takeT, p });
        catchAt = p; catchT = takeT;
        if (f.kind === 'dropped') {
          dropped = true;
          path.push({ t: takeT + 0.35, p: v3(p.x + 0.4, p.y + 0.3, 0.04) }, { t: takeT + 0.9, p: v3(p.x + 0.9, p.y + 0.6, 0.04) });
        }
      }
      endT = stopT + 1.2;
      if (f.kind === 'caught') eventT = stopT;
    }
    // Running between the wickets (and a run-out at the end of it).
    const completed = b.outcome.boundary ? 0 : b.outcome.runs;
    const runOut = f.kind === 'run out';
    const attempts = completed + (runOut ? 1 : 0);
    if (attempts > 0) {
      const t0 = contactT + 0.3;
      let lastEnd = t0 + attempts * RUN_TIME;
      let per = RUN_TIME;
      if (runOut && f.at) {
        // The throw: gathered, then flat at the stumps the out batter is running to.
        const outIsStriker = f.runOut !== 'nonStriker';
        const strikerTo = attempts % 2 === 1 ? 0 : 1;
        const end = (outIsStriker ? strikerTo : 1 - strikerTo) as 0 | 1;
        const target = v3(end === 0 ? 0 : BATTER_STUMPS_X, 0, 0.45);
        const from = v3(f.at.x, f.at.y, 1.4);
        const d = Math.hypot(target.x - from.x, target.y - from.y);
        const release = stopT + 0.45;
        const arrive = release + d / 27;
        path.push({ t: release, p: from });
        for (let k = 1; k <= 8; k++) {
          const u = k / 8;
          path.push({ t: lerp(release, arrive, u), p: v3(lerp(from.x, target.x, u), lerp(from.y, target.y, u), lerp(from.z, target.z, u) + 4 * u * (1 - u) * Math.min(1.5, d * 0.03)) });
        }
        path.push({ t: arrive + 0.3, p: v3(target.x + (end === 0 ? -0.5 : 0.5), 0.3, 0.04) });
        throwHit = { end, t: arrive };
        eventT = arrive;
        lastEnd = arrive;
        per = Math.max(1.6, Math.min(RUN_TIME, (arrive - t0) / attempts));
        endT = arrive + 1.5;
      }
      for (let k = 0; k < attempts; k++) {
        const last = k === attempts - 1;
        const a = runOut ? lastEnd - (attempts - k) * per : t0 + k * per;
        const z = runOut ? lastEnd - (attempts - k - 1) * per : a + per;
        const sFrom = k % 2 === 0 ? CREASE_B : CREASE_A;
        const sTo = k % 2 === 0 ? CREASE_A : CREASE_B;
        const short = runOut && last;
        const sOut = short && f.runOut !== 'nonStriker';
        const nOut = short && f.runOut === 'nonStriker';
        // The batter who's out is still a couple of metres short when the bails come off.
        striker.push({ t0: a, t1: z, from: sFrom, to: sOut ? lerp(sFrom, sTo, 0.9) : sTo, short: sOut });
        nonStriker.push({ t0: a, t1: z, from: sTo, to: nOut ? lerp(sTo, sFrom, 0.9) : sFrom, short: nOut });
      }
      if (!runOut) endT = Math.max(endT, Math.min(t0 + attempts * RUN_TIME + 0.4, endT + 4));
    }
  } else if (contactT === Infinity && del.length) {
    // Through to the keeper.
    const keeper = b.fielders.find((x) => x.keeper);
    if (keeper) {
      const kx = keeper.p.x - 0.35;
      const lastIn = del.filter((s) => s.p.x <= kx);
      const L = b.delivery.samples[Math.max(0, lastIn.length - 1)];
      path = lastIn.length ? lastIn : del.slice(0, 1);
      const gap = kx - L.p.x;
      let tk = L.t;
      if (gap > 0.05) {
        const vx = Math.max(8, L.v.x);
        const dt = gap / vx;
        tk = L.t + dt;
        // Carry on with a little gravity; it dies into the gloves around waist height.
        const steps = Math.max(2, Math.round(dt / 0.03));
        let z = L.p.z, vz = L.v.z, y = L.p.y;
        for (let k = 1; k <= steps; k++) {
          const h = dt / steps;
          vz -= 9.81 * h; z += vz * h; y += L.v.y * h;
          if (z < 0.04) { z = 0.04; vz = Math.abs(vz) * 0.45; }
          path.push({ t: L.t + k * h, p: v3(L.p.x + vx * h * k, y, z) });
        }
      }
      const endP = path[path.length - 1].p;
      const take = v3(endP.x, endP.y, Math.max(0.25, Math.min(1.9, endP.z)));
      path.push({ t: tk + 0.02, p: take });
      catcher = keeper.name;
      catchAt = take; catchT = tk + 0.02;
      endT = tk + 0.9;
    }
  }
  if (kind === 'stumped') { endT = Math.min(endT, (path[path.length - 1]?.t ?? 1) + 1.2); eventT = Math.min(eventT, catchT); }
  // The swing: at contact, or (a miss or a leave) as the ball passes the batter.
  const passT = del.find((s) => s.p.x >= BATTER_POPPING_X - 0.3)?.t ?? (del[del.length - 1]?.t ?? 1);
  const swingT = contactT < Infinity ? contactT : passT;
  return {
    path, projection, stumps, impactT, contactT, startT: -RUN_UP[bowling], endT, catcher, kind, catchAt, catchT, dropped, swingT,
    throwHit, striker, nonStriker, eventT, spin, bowling,
  };
}

/** Where a running batter is along the pitch (x) at time t, or null before the first run. */
export function dashX(d: Dash[], t: number): { x: number; dir: number; moving: boolean; short: boolean } | null {
  if (!d.length || t < d[0].t0) return null;
  for (const r of d) {
    if (t <= r.t1) {
      const u = Math.max(0, Math.min(1, (t - r.t0) / (r.t1 - r.t0)));
      // Quick away, easing into the crease.
      const e = r.short ? u : 1 - Math.pow(1 - u, 1.6);
      return { x: lerp(r.from, r.to, e), dir: Math.sign(r.to - r.from), moving: u < 0.97, short: !!r.short };
    }
  }
  const lastR = d[d.length - 1];
  return { x: lastR.to, dir: Math.sign(lastR.to - lastR.from), moving: false, short: !!lastR.short };
}
