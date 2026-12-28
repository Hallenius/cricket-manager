// The bowler in the 3D view: running in, the bound, back foot, front foot,
// release and the follow-through, then jogging round to where they field.
//
// Everything hangs off two things. One is a list of footfalls: each foot is
// planted or swinging to its next spot, never sliding, and every contact
// alternates (a right-armer takes off from the left foot, lands on the right,
// then braces the left). The other is the path of the hips, worked backwards
// from the release, so that the hand is exactly where the engine lets the ball
// go. Approach speeds follow studies of fast bowlers (4.8 to 6.8 m/s, 5.8 on
// average); front knees run from well bent to locked straight.
import { type Pose, type V3, UP, V, clamp01, jointsOf, leftOf, mixPose, mixV, smooth, standPose } from './scene3d.ts';
import type { BowlingKind } from './replaytimeline.ts';

const RAD = Math.PI / 180;
/** Wrist to the ball in the fingers, and shoulder to wrist (h = 1). */
const GRIP = 0.1, ARM = 0.579;
const SPINE = 0.5, NECK = 0.25, LEG = 0.9;
/** Furthest the front ankle can be down the pitch with some of the heel still behind the popping crease. */
export const LEGAL_ANKLE = 1.27;

export interface BowlerSetup {
  /** Where the ball leaves the hand (t = 0). */
  rel: V3;
  arm: 'right' | 'left';
  h: number;
  kind: BowlingKind;
  /** Whose action it is: the same bowler always runs in and bowls the same way. */
  name: string;
  /** Varies from ball to ball (0..1): where the front foot lands. */
  vary?: number;
  /** Over the front line. */
  overstepped?: boolean;
  /** Where they field, and when the replay starts. */
  home: V3; startT: number;
}

/** One foot on the ground: from when, until when, and where. */
export interface Footfall { foot: 'L' | 'R'; t0: number; t1: number; p: V3; yaw: number; what?: 'gather' | 'back' | 'front' }

interface Style {
  /** Speed at the end of the run, through the crease at release, and just after it. */
  v: number; vRel: number; vAfter: number;
  /** Time between running steps, and how long each foot is down. */
  step: number; down: number;
  /** Seconds before release that the back and front feet land, and the hang time of the bound. */
  back: number; front: number; hang: number;
  stride: number; drive: number; through: number;
  /** Shoulders at back-foot landing: 0 square on, 90 side on. */
  turn: number;
  /** How straight the front leg is at release (of its full length). */
  brace: number;
  /** Lean at release: forward and away from the bowling arm (degrees). */
  lean: number; tilt: number; bend: number;
  /** How far the hips spin round on the front foot afterwards. */
  pivot: number;
  /** Sideways per metre of run-up. */
  angle: number;
  load: number; frontArm: number;
}

function traits(name: string) {
  let s = 2166136261;
  for (let i = 0; i < name.length; i++) s = Math.imul(s ^ name.charCodeAt(i), 16777619) >>> 0;
  return () => { s = (Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9) >>> 0; return ((s ^ (s >>> 13)) >>> 0) / 4294967296; };
}

/** A bowler's own action, from what they bowl and who they are. */
export function styleOf(kind: BowlingKind, name: string): Style {
  const r = traits(name), own = (a: number, b: number) => a + (b - a) * r();
  const quick = kind === 'fast' ? 1 : kind === 'fastMedium' ? 0.6 : 0;
  if (kind === 'finger' || kind === 'wrist') {
    const wrist = kind === 'wrist', v = wrist ? own(3, 3.6) : own(2.5, 3.1);
    return {
      v, vRel: v * 0.72, vAfter: v * 0.42, step: own(0.35, 0.4), down: 0.23, back: own(0.35, 0.4), front: own(0.13, 0.15), hang: own(0.1, 0.16),
      stride: own(0.82, 0.95), drive: 0.13, through: 0.36, turn: wrist ? own(62, 85) : own(55, 82), brace: own(0.965, 0.99), lean: own(8, 14), tilt: wrist ? own(10, 17) : own(14, 22),
      bend: 13, pivot: wrist ? 45 : own(55, 75), angle: wrist ? own(0.12, 0.24) : own(0.02, 0.12), load: own(-0.06, 0.06), frontArm: own(0.46, 0.54),
    };
  }
  const v = 4.7 + 1.3 * quick + own(-0.25, 0.35);
  return {
    v, vRel: v * 0.8, vAfter: v * 0.62, step: own(0.275, 0.295) + 0.03 * (1 - quick), down: 0.155, back: own(0.3, 0.33) + 0.02 * (1 - quick), front: own(0.1, 0.115), hang: 0.17 + 0.08 * quick + own(0, 0.03),
    stride: 1.2 + 0.15 * quick + own(0, 0.08), drive: 0.38, through: 0.3, turn: own(38, 84), brace: own(0.955, 0.995), lean: own(14, 22), tilt: own(16, 26),
    bend: 26 + 6 * quick, pivot: 32, angle: own(0, 0.09), load: own(-0.05, 0.1), frontArm: own(0.48, 0.56),
  };
}

type Keys = [t: number, v: number][];
/** Through the keys in order, smoothly, and never past them. */
export function track(keys: Keys, t: number): number {
  const n = keys.length;
  if (t <= keys[0][0]) return keys[0][1];
  if (t >= keys[n - 1][0]) return keys[n - 1][1];
  let i = 0;
  while (keys[i + 1][0] < t) i++;
  const slope = (k: number) => (keys[k + 1][1] - keys[k][1]) / (keys[k + 1][0] - keys[k][0]);
  const tan = (k: number) => {
    if (k === 0 || k === n - 1) return 0;
    const a = slope(k - 1), b = slope(k);
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  };
  const dt = keys[i + 1][0] - keys[i][0], u = (t - keys[i][0]) / dt, w = 1 - u;
  return keys[i][1] * (1 + 2 * u) * w * w + keys[i + 1][1] * (3 - 2 * u) * u * u + dt * (tan(i) * u * w * w - tan(i + 1) * u * u * w);
}
const ease = (u: number) => u * u * (3 - 2 * u);

/** Ankle of a planted foot with the heel up by `k`, as the figure draws it (see jointsOf). */
const ankleAt = (p: V3, yaw: V3, k: number, h: number) => p.clone().add(V(0, 0, 0.07 + 0.14 * h * Math.sin(Math.max(0, k) * 0.95))).addScaledVector(yaw, 0.14 * h * (1 - Math.cos(Math.max(0, k) * 0.95)));

export class BowlAction {
  readonly style: Style;
  readonly steps: Footfall[] = [];
  /** Standing at their fielding spot from here on. */
  readonly settled: number;
  /** +1 if the bowling arm is the left one. */
  readonly side: number;
  private o: BowlerSetup;
  private xs: Float64Array;
  private dt = 1 / 240;
  private hipsRel: V3;
  private lean: number;
  private tilt: number;
  private away: number;
  private after: { t0: number; p0: V3; v0: V3; p1: V3; d: number };
  private mids: number[] = [];
  private ch!: Record<'yS' | 'yH' | 'lean' | 'tilt' | 'z' | 'a' | 'r' | 'c' | 'fa' | 'fr' | 'fc' | 'act', Keys>;
  private fix = V();

  constructor(o: BowlerSetup) {
    this.o = o;
    const s = this.style = styleOf(o.kind, o.name), { h, rel } = o;
    const g = this.side = o.arm === 'left' ? 1 : -1;
    // How far down the pitch the front foot lands.
    const ffX = o.overstepped ? LEGAL_ANKLE + 0.08 : 1.07 + 0.14 * (o.vary ?? 0.5);

    // At release: the arm nearly upright, and the lean that leaves the front leg as straight as this bowler has it.
    const solve = (k: number) => {
      const lean = s.lean * k, tilt = s.tilt * k, up = this.spine(lean, tilt);
      const across = this.across(-12, up);
      const shoulder = rel.clone().addScaledVector(this.armDir(9, 0.09), -(GRIP + ARM * 0.998) * h);
      const chest = shoulder.addScaledVector(across, -g * 0.2 * h).addScaledVector(up, 0.04);
      const pelvis = chest.addScaledVector(up, -SPINE * h);
      const hip = pelvis.clone().addScaledVector(this.across(0, up), -g * 0.1 * h);
      return { lean, tilt, pelvis, leg: hip.distanceTo(V(ffX, pelvis.y - g * 0.05, 0.07)) / (0.91 * h) };
    };
    let lo = 0.2, hi = 1.35;
    for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; if (solve(m).leg < s.brace) lo = m; else hi = m; }
    const got = solve(lo);
    this.hipsRel = got.pelvis; this.lean = got.lean; this.tilt = got.tilt;

    // Along the pitch: the speed of the hips, added up either side of the release.
    this.away = Math.sign(rel.y) || -g;
    const T0 = Math.min(o.startT, -1.2) - 0.8;
    const speed: Keys = [[T0, s.v * 0.62], [Math.min(-1.3, o.startT + 1.6), s.v], [-s.back, s.v * 0.98], [-s.front, (s.v + s.vRel) / 2], [0, s.vRel], [s.through, s.vAfter]];
    const n0 = Math.round(-T0 / this.dt), n1 = Math.ceil(s.through / this.dt) + 1;
    this.xs = new Float64Array(n0 + n1 + 1);
    this.xs[n0] = got.pelvis.x;
    for (let i = n0; i > 0; i--) this.xs[i - 1] = this.xs[i] - track(speed, (i - 0.5 - n0) * this.dt) * this.dt;
    for (let i = n0; i < n0 + n1; i++) this.xs[i + 1] = this.xs[i] + track(speed, (i + 0.5 - n0) * this.dt) * this.dt;
    this.n0 = n0;
    // Then round to the fielding spot, easing down.
    const p0 = this.run(s.through), home = V(o.home.x, o.home.y, 0), dist = home.distanceTo(p0);
    const d = Math.max(0.9, Math.min(2.6, (2.3 * dist) / s.vAfter));
    this.after = { t0: s.through, p0, v0: V(s.vAfter, 0, 0), p1: home, d };
    this.settled = s.through + d;

    this.plant(ffX);
    this.keys();
    this.fix.copy(rel).sub(this.raw(0).ball);
  }
  private n0 = 0;

  // -------------------------------------------------------------- the path
  private run(t: number): V3 {
    const f = Math.max(0, Math.min(this.xs.length - 1.001, t / this.dt + this.n0)), i = Math.floor(f);
    const x = this.xs[i] + (this.xs[i + 1] - this.xs[i]) * (f - i), y0 = this.hipsRel.y;
    if (x >= this.hipsRel.x) return V(x, y0, 0);
    // Wide enough to get past the umpire, then in close to the stumps with the bound.
    const wide = Math.max(Math.abs(y0), 0.8) * this.away;
    const out = this.away * this.style.angle * Math.max(0, -2.6 - x) ** 2 / (Math.max(0, -2.6 - x) + 2);
    return V(x, y0 + (wide - y0) * smooth((0.75 - x) / 2.4) + out, 0);
  }
  /** Where the hips are over the ground at `t`. */
  ground(t: number): V3 {
    const a = this.after;
    if (t <= a.t0) return this.run(t);
    const u = clamp01((t - a.t0) / a.d), w = 1 - u;
    return a.p0.clone().multiplyScalar((1 + 2 * u) * w * w).addScaledVector(a.v0, a.d * u * w * w).addScaledVector(a.p1, (3 - 2 * u) * u * u);
  }
  private velocity(t: number): V3 { return this.ground(t + 0.02).sub(this.ground(t - 0.02)).multiplyScalar(25); }
  /** The way they're running (radians from straight down the pitch): sideways or backwards is a shuffle, not a turn. */
  private course(t: number): number {
    const v = this.velocity(t);
    return v.length() < 0.05 ? 0 : Math.max(-1.1, Math.min(1.1, Math.atan2(v.y, Math.max(v.x, 0.35)))) * clamp01(v.length() / 0.8);
  }

  // -------------------------------------------------------------- the feet
  private plant(ffX: number) {
    const s = this.style, g = this.side, bowl = g > 0 ? 'L' : 'R', other = g > 0 ? 'R' : 'L';
    const sg = (f: 'L' | 'R') => (f === 'L' ? 1 : -1);
    const under = (foot: 'L' | 'R', t0: number, t1: number, ahead = 0.04): Footfall => {
      const m = (t0 + t1) / 2, c = this.course(m), f = V(Math.cos(c), Math.sin(c), 0);
      return { foot, t0, t1, p: this.ground(m).addScaledVector(f, ahead).addScaledVector(leftOf(f), sg(foot) * 0.085), yaw: c };
    };
    const back = -s.back, front = -s.front, off = back - s.hang;
    const steps: Footfall[] = [];
    // Back from the crease: the take-off foot, then the run-up.
    const take: Footfall = { ...under(other, off - s.down * 1.1, off), what: 'gather' };
    steps.push(take);
    let t = take.t0, foot: 'L' | 'R' = bowl;
    while (t > this.o.startT - 1) { t -= s.step; steps.unshift(under(foot, t, t + s.down)); foot = foot === 'L' ? 'R' : 'L'; }
    // Back foot across the crease, front foot down in line with it.
    const y0 = this.hipsRel.y;
    steps.push({ foot: bowl, t0: back, t1: front - 0.03, p: V(ffX - s.stride * this.o.h, this.ground(back).y * 0.75 + y0 * 0.25 + g * 0.05, 0), yaw: g * s.turn * 0.92 * RAD, what: 'back' });
    steps.push({ foot: other, t0: front, t1: s.through * 0.5, p: V(ffX, y0 - g * 0.05, 0), yaw: g * (s.drive > 0.2 ? 6 : 16) * RAD, what: 'front' });
    // The back leg comes through, and they jog off, slowing.
    foot = bowl; t = s.through;
    const spot = (f: 'L' | 'R') => this.after.p1.clone().add(V(0, sg(f) * 0.1295, 0));
    for (let step = Math.max(0.3, s.step); ; step = Math.min(0.46, step * 1.08)) {
      const next = under(foot, t, t + step * 0.72);
      if (t + step > this.settled - 0.1) break;
      steps.push(next);
      t += step; foot = foot === 'L' ? 'R' : 'L';
    }
    steps.push({ foot, t0: t, t1: Infinity, p: spot(foot), yaw: 0 });
    const last = foot === 'L' ? 'R' : 'L';
    steps.push({ foot: last, t0: t + 0.34, t1: Infinity, p: spot(last), yaw: 0 });
    this.steps.push(...steps);
    this.mids = steps.map((q) => (Number.isFinite(q.t1) ? (q.t0 + q.t1) / 2 : q.t0 + 0.15)).sort((a, b) => a - b);
  }

  /** How far up on the toe a planted foot has to be for the leg to reach. */
  private heelFor(p: V3, toe: V3, hip: V3): number {
    const h = this.o.h, past = (hip.x - p.x) * toe.x + (hip.y - p.y) * toe.y;
    let k = 0.55 * clamp01((past - 0.22) / 0.4);
    while (k < 1.15 && hip.distanceTo(ankleAt(p, toe, k, h)) > LEG * h) k += 0.02;
    return k;
  }

  private footAt(foot: 'L' | 'R', t: number, hipAt: (t: number) => V3): { p: V3; heel: number; toe: V3; down: boolean } {
    const mine = this.steps.filter((q) => q.foot === foot);
    let i = 0;
    while (i < mine.length - 1 && mine[i + 1].t0 <= t) i++;
    const a = mine[i], dir = (y: number) => V(Math.cos(y), Math.sin(y), 0);
    if (t <= a.t1) {
      // Heel first, flat, then up on the toe as the body goes over it.
      const land = a.what === 'back' ? 0.35 : a.what === 'front' ? -0.4 : this.landing(a.t0);
      const flat = clamp01((t - a.t0) / 0.045);
      const heel = Math.max(this.heelFor(a.p, dir(a.yaw), hipAt(t)), land > 0 ? land * (1 - flat) : 0);
      return { p: a.p, heel: heel > 0.01 ? heel : land * (1 - flat), toe: dir(a.yaw), down: true };
    }
    const b = mine[i + 1], s = this.style, u = clamp01((t - a.t1) / (b.t0 - a.t1)), v = this.velocity(t).length();
    const off = this.heelFor(a.p, dir(a.yaw), hipAt(a.t1));
    const land = b.what === 'back' ? 0.35 : b.what === 'front' ? -0.4 : this.landing(b.t0);
    // The front knee climbs in the bound; the running foot is picked up behind; the back toe drags before it comes through.
    let up = Math.min(0.42, 0.03 + 0.062 * v), peak = 0.75;
    if (b.what === 'front') { up = s.drive; peak = 0.9; } else if (a.what === 'back') { up = s.drive * 0.85 + 0.04; peak = 1.25; }
    const p = mixV(a.p, b.p, ease(u)).add(V(0, 0, up * Math.sin(Math.PI * u ** peak)));
    return { p, heel: off + (land - off) * ease(clamp01(u * 1.05)), toe: dir(a.yaw + (b.yaw - a.yaw) * ease(u)), down: false };
  }
  /** Toes up as a running foot lands, less so at a walk. */
  private landing(t: number): number { return -0.05 - 0.035 * Math.min(6, this.velocity(t).length()); }

  // -------------------------------------------------------------- the body
  private spine(lean: number, tilt: number): V3 { return V(Math.tan(lean * RAD), -this.side * Math.tan(tilt * RAD), 1).normalize(); }
  /** Facing `yaw` degrees round toward the bowling-arm side (90 is side on, front shoulder to the batter). */
  private facing(yaw: number, course = 0): V3 { const a = this.side * yaw * RAD + course; return V(Math.cos(a), Math.sin(a), 0); }
  private across(yaw: number, up: V3): V3 { const l = leftOf(this.facing(yaw)); return l.addScaledVector(up, -l.dot(up)).normalize(); }
  /** Straight arm: `a` degrees past vertical toward the batter, `out` to the bowling side. */
  private armDir(a: number, out: number): V3 { return V(Math.sin(a * RAD), this.side * out, Math.cos(a * RAD)).normalize(); }

  private keys() {
    const s = this.style, B = -s.back, F = -s.front, off = B - s.hang, on = off - s.down * 1.1, up = (off + B) / 2, mid = (B + F) / 2;
    const T = s.through, z = this.hipsRel.z / this.o.h, hop = 1.23 * s.hang * s.hang;
    const q = clamp01(s.drive / 0.38); // 1 for the quicks, about a third for the spinners
    // Spinners stay taller than the quicks, who sink into every landing.
    const low = (k: number) => k + (0.915 - k) * 0.7 * (1 - q);
    this.ch = {
      yS: [[on, 0], [up, s.turn * 0.55], [B, s.turn], [mid, s.turn * 1.04], [F, s.turn * 0.72], [0, -12], [T * 0.45, -s.pivot - 14], [T, -s.pivot - 18], [T * 2.3, 0]],
      yH: [[on, 0], [up, s.turn * 0.5], [B, s.turn * 0.9], [mid, s.turn * 0.8], [F, s.turn * 0.34], [0, 0], [T * 0.5, -s.pivot * 0.8], [T, -s.pivot], [T * 2.3, 0]],
      lean: [[on - 0.5, 9], [on, 7], [up, -3 - 3 * q], [B, -5 - 6 * q], [mid, -4 - 5 * q], [F, 3], [0, this.lean], [T * 0.45, this.lean + s.bend * 0.7], [T, this.lean + s.bend], [T * 2, 14], [T * 4, 5]],
      tilt: [[up, 0], [B, 3], [F, this.tilt * 0.6], [0, this.tilt], [T * 0.5, this.tilt * 0.75], [T * 1.4, 0]],
      z: [[on - 0.3, low(0.885)], [on, low(0.875)], [on + 0.05, low(0.85)], [off, 0.9], [up, 0.9 + hop], [B, 0.89], [B + 0.07, 0.85], [F, 0.865], [0, z], [T * 0.5, Math.min(z, 0.89)], [T, low(0.84)], [T + 0.09, low(0.82)], [T * 2.4, low(0.89)], [this.settled, 0.905]],
      // The bowling arm: up by the chin in the gather, down past the hip, back and over, then across to the far hip.
      a: [[on, -322], [up, -322], [B, -262], [mid, -178], [F, -98], [0, 9], [T * 0.33, 95], [T * 0.75, 158], [T * 1.3, 185]],
      r: [[on, 0.34], [up, 0.33 + s.load * 0.4], [B, 0.42], [mid, 0.55], [F, 0.579], [0, 0.578], [T * 0.33, 0.56], [T, 0.5]],
      c: [[up, -0.25], [B, 0.45], [mid, 0.3], [F, 0.12], [0, 0.09], [T * 0.33, -0.35], [T * 0.75, -0.8], [T * 1.3, -0.5]],
      // The front arm: up at the batter, then pulled down into the ribs.
      fa: [[on, 55], [up, 34], [B, 22 - s.load * 60], [mid, 34], [F, 98], [0, 186], [T * 0.5, 232], [T * 1.2, 214]],
      fr: [[on, 0.34], [up, s.frontArm - 0.06], [B, s.frontArm], [mid, 0.56], [F, 0.5], [0, 0.34], [T * 0.5, 0.48], [T * 1.2, 0.5]],
      fc: [[on, 0.05], [B, 0.12], [F, 0.15], [0, 0.35], [T * 0.5, 0.5], [T * 1.2, 0.35]],
      act: [[on - 0.04, 0], [up, 1], [T * 1.15, 1], [T * 2.3, 0]],
    };
  }

  private raw(t: number): { pose: Pose; ball: V3 } {
    const { h } = this.o, g = this.side, k = (n: keyof typeof this.ch) => track(this.ch[n], t);
    const act = k('act'), v = this.velocity(t).length(), pace = clamp01(v / 6);
    const c = this.course(t) * (1 - act);
    const hipsAt = (tt: number) => {
      // Up in the air between steps, lowest over each foot.
      const a = track(this.ch.act, tt), m = this.mids;
      let i = 0;
      while (i < m.length - 2 && m[i + 1] < tt) i++;
      const u = clamp01((tt - m[i]) / (m[i + 1] - m[i] || 1)), sp = clamp01(this.velocity(tt).length() / 6);
      return this.ground(tt).setZ((track(this.ch.z, tt) + (1 - a) * (0.01 + 0.035 * sp) * 0.5 * (1 - Math.cos(2 * Math.PI * u))) * h);
    };
    const spineAt = (tt: number) => {
      const co = this.course(tt) * (1 - track(this.ch.act, tt));
      return this.spine(track(this.ch.lean, tt), track(this.ch.tilt, tt)).applyAxisAngle(UP, co);
    };
    const hipAt = (sg: number) => (tt: number) => {
      const up = spineAt(tt), l = leftOf(this.facing(track(this.ch.yH, tt), this.course(tt) * (1 - track(this.ch.act, tt))));
      return hipsAt(tt).addScaledVector(l.addScaledVector(up, -l.dot(up)).normalize(), sg * 0.1 * h);
    };
    const pelvis = hipsAt(t), up = spineAt(t);
    const L = this.footAt('L', t, hipAt(1)), R = this.footAt('R', t, hipAt(-1));
    // Arms go against the legs, and the shoulders with them.
    const f0 = this.facing(0, c), legs = Math.max(-1, Math.min(1, L.p.clone().sub(R.p).dot(f0) / (0.35 + 0.75 * pace))) * (1 - act);
    const fwd = this.facing(k('yS'), c - legs * 0.2 * pace), hips = this.facing(k('yH'), c + legs * 0.1 * pace);
    const chest = pelvis.clone().addScaledVector(up, SPINE * h);
    const head = chest.clone().addScaledVector(up.clone().multiplyScalar(0.62).addScaledVector(UP, 0.38).normalize().add(V(0.12, 0, 0)).normalize(), NECK * h);
    const pose: Pose = {
      pelvis, chest, head, handL: chest, handR: chest, footL: L.p, footR: R.p, heelL: L.heel, heelR: R.heel, toeL: L.toe, toeR: R.toe, fwd, hips,
      // Eyes on the target all the way through.
      look: this.facing(0, c * 0.5),
    };
    const l = leftOf(fwd), across = l.addScaledVector(up, -l.dot(up)).normalize();
    const shoulder = (sg: number) => chest.clone().addScaledVector(across, sg * 0.2 * h).addScaledVector(up, -0.04);
    const arm = (sg: number) => {
      const from = shoulder(sg), bowling = sg === g, swing = -sg * legs * (bowling ? 0.75 : 1);
      // Running: bent elbows, hands from the hip to the chest.
      const jog = from.clone().addScaledVector(f0, (0.1 + 0.27 * swing * pace) * h).addScaledVector(UP, (-0.47 + 0.15 * pace + 0.13 * swing * pace) * h).addScaledVector(leftOf(f0), -sg * (0.01 + 0.07 * Math.max(0, swing)));
      if (act <= 0) return jog;
      const dir = bowling ? this.armDir(k('a'), k('c')) : this.armDir(k('fa'), -k('fc'));
      return mixV(jog, from.addScaledVector(dir, (bowling ? k('r') : k('fr')) * h), act);
    };
    pose.handL = arm(1); pose.handR = arm(-1);
    let out = pose;
    const rest = smooth((t - this.settled + 0.35) / 0.6);
    if (rest > 0) {
      const st = standPose(this.after.p1, V(1, 0, 0), h, 0.15, 0.3);
      out = { ...mixPose(pose, st, rest), footL: L.p, footR: R.p, heelL: L.heel, heelR: R.heel };
    }
    const j = jointsOf(out, h).side[g > 0 ? 0 : 1];
    const ball = j.wrist.clone().addScaledVector(j.wrist.clone().sub(j.elbow).normalize(), GRIP * h);
    return { pose: out, ball };
  }

  /** The body at `t` seconds from release, and where the ball is while it's in the hand. */
  at(t: number): { pose: Pose; ball: V3 } {
    const r = this.raw(t);
    // The last few millimetres, so that the ball leaves from exactly where the engine has it.
    r.ball.addScaledVector(this.fix, 1 - smooth(Math.abs(t) / 0.08));
    return r;
  }
}
