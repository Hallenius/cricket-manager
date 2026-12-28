// How a fielder gets to the ball in the 3D view: run (or shuffle) round to it,
// then take it standing, stooping, jumping or at full stretch in a dive. The
// engine decides who gets there and when; this finds a believable way to do it
// with a body that never changes size.
import { type Pose, type V3, UP, V, clamp01, leftOf, mixPose, mixV, runPose, smooth, standPose, turn } from './scene3d.ts';

/** Lengths of the body for h = 1: hips to chest, chest to head, and how far a wrist comfortably gets from the shoulders. */
const SPINE = 0.5, NECK = 0.25, ARM = 0.52;
/** From the wrists to the middle of a ball held in both hands. */
const GRIP = 0.075;
/** Ground covered per radian of the running stride. */
const STRIDE = (2 * Math.PI) / 2.7;
/** Faster than this (m/s) and they have to dive for it. */
const FLAT_OUT = 5.8;
const G = 9.81;

const flat = (p: V3) => V(p.x, p.y, 0);
const unit = (p: V3, or: V3) => (p.lengthSq() > 1e-6 ? p.normalize() : or.clone());
const up = (z: number) => V(0, 0, z);
const lift = (p: Pose, z: number): Pose => (z ? {
  ...p, pelvis: p.pelvis.clone().add(up(z)), chest: p.chest.clone().add(up(z)), head: p.head.clone().add(up(z)),
  handL: p.handL.clone().add(up(z)), handR: p.handR.clone().add(up(z)), footL: p.footL.clone().add(up(z)), footR: p.footR.clone().add(up(z)),
} : p);

/** Give the back and neck their proper lengths again: blending two poses shortens them, and leaning can stretch them. */
export function solid(p: Pose, h: number): Pose {
  const chest = p.pelvis.clone().addScaledVector(unit(p.chest.clone().sub(p.pelvis), UP), SPINE * h);
  const head = chest.clone().addScaledVector(unit(p.head.clone().sub(p.chest), UP), NECK * h);
  return { ...p, chest, head };
}

export interface TakePlan {
  /** What the fielder does until they set off. */
  before: (t: number) => Pose;
  h: number;
  /** Where and when the ball is taken. */
  ball: V3; ballT: number;
  /** When they set off. */
  from: number;
  /** Where it's coming from: they turn to face it. */
  source: V3;
  /** Along the ground, not a catch. */
  ground: boolean;
  /** Put down: nothing to hold on to. */
  dropped?: boolean;
  /** Has to throw straight away, so no diving. */
  upright?: boolean;
}

export class Take {
  /** Standing (or stooping), jumping, or diving. */
  style: 'stand' | 'jump' | 'dive';
  private o: TakePlan;
  private start: V3;
  private dir: V3;
  private dist: number;
  /** How long the run takes. */
  private run: number;
  private face: V3;
  private spot: V3;
  /** The body at the moment of the take (before any jump), and how high they jump. */
  private body: Pose;
  private leap = 0;
  /** When a diver leaves the ground. */
  private off: number;
  private along: V3;

  constructor(o: TakePlan) {
    this.o = o;
    const { ball: c, h } = o, avail = Math.max(0.08, o.ballT - o.from);
    this.start = flat(o.before(o.from).pelvis);
    this.face = unit(flat(o.source).sub(flat(c)), V(-1, 0, 0));
    // Where they'd stand to take it: just behind the ball, or nearly under a high one.
    const stand = flat(c).addScaledVector(this.face, -(c.z > 1.6 * h ? 0.16 : 0.36) * h);
    const need = stand.distanceTo(this.start) / avail;
    const gap = flat(c).distanceTo(this.start);
    this.along = unit(flat(c).sub(this.start), this.face);
    const dive = !o.upright && c.z < 2.15 * h && gap > 1.15 && (need > FLAT_OUT || (avail < 0.75 && gap > 1.5));
    if (dive) {
      this.style = 'dive';
      this.body = this.stretched(c);
      const T = Math.min(0.36, avail * 0.85);
      this.off = o.ballT - T;
      // Leave the ground a stride short of where the hips end up.
      const hips = flat(this.body.pelvis), run = Math.max(0, hips.clone().sub(this.start).dot(this.along));
      this.spot = this.start.clone().addScaledVector(this.along, Math.max(0, run - Math.min(run, T * 5.5)));
      this.run = Math.max(0.05, avail - T);
    } else {
      this.spot = stand;
      const taken = this.reached(stand, c);
      this.body = taken.pose; this.leap = taken.leap;
      this.style = this.leap > 0 ? 'jump' : 'stand';
      this.off = Infinity;
      // Get there with time to spare for a skier; otherwise it's a race.
      const d = stand.distanceTo(this.start);
      this.run = Math.min(avail * 0.96, d / 4.8 + 0.3);
    }
    const d = this.spot.clone().sub(this.start);
    this.dist = d.length();
    this.dir = unit(d, this.face);
  }

  /** On their feet at a spot with both hands round the ball: bent as far as they need to be for a low one, off the ground for a high one. */
  private reached(root: V3, c: V3): { pose: Pose; leap: number } {
    const { h } = this.o, f = this.face, s = leftOf(f);
    const at = (low: number): Pose => {
      const th = low * 1.4, pelvis = root.clone().addScaledVector(f, -0.24 * low * h).setZ((0.95 - 0.42 * low) * h);
      const chest = pelvis.clone().addScaledVector(f, Math.sin(th) * SPINE * h).add(up(Math.cos(th) * SPINE * h));
      const head = chest.clone().addScaledVector(f, Math.sin(th * 0.7 + 0.15) * NECK * h).add(up(Math.cos(th * 0.7 + 0.15) * NECK * h));
      const foot = (sg: number) => root.clone().addScaledVector(s, sg * (0.12 + 0.1 * low)).addScaledVector(f, sg * 0.14 * low);
      return { pelvis, chest, head, handL: c.clone(), handR: c.clone(), footL: foot(1), footR: foot(-1), fwd: f.clone() };
    };
    const hands = (p: Pose, z: number): Pose => {
      const to = unit(c.clone().sub(p.chest).add(up(-z)), f), wrist = c.clone().add(up(-z)).addScaledVector(to, -GRIP);
      return { ...p, handL: wrist.clone().addScaledVector(s, 0.045), handR: wrist.clone().addScaledVector(s, -0.045), look: f.clone() };
    };
    const short = (p: Pose, z: number) => c.clone().add(up(-z)).distanceTo(p.chest) - GRIP - ARM * h;
    let best = at(0), low = 0;
    while (short(best, 0) > 0 && low < 1 && c.z < best.chest.z) { low += 0.04; best = at(low); }
    let leap = 0;
    if (c.z > best.chest.z) {
      while (short(best, leap) > 0 && leap < 0.9) leap += 0.02;
      // A ball at full reach over the head is worth a jump.
      if (c.z > 1.88 * h) leap = Math.max(leap, 0.16);
    }
    return { pose: hands(best, leap), leap };
  }

  /** Flat out in the air: arms, back and legs in a line towards the ball. */
  private stretched(c: V3): Pose {
    const { h } = this.o, d = this.along, s = leftOf(d);
    const line = (z: number) => { const v = Math.max(-0.7, Math.min(0.7, z)); return d.clone().multiplyScalar(Math.sqrt(1 - v * v)).add(up(v)); };
    const wrist = c.clone().addScaledVector(line(0.1), -GRIP);
    // The chest stays clear of the turf, however low the ball.
    const chestZ = Math.max(0.27, c.z < 1.3 ? c.z * 0.75 + 0.08 : c.z - 0.25), a = line((wrist.z - chestZ) / (ARM * 0.94 * h));
    const chest = wrist.clone().addScaledVector(a, -ARM * 0.94 * h);
    const pelvis = chest.clone().addScaledVector(line(Math.min(c.z < 1.3 ? 0.35 : 0.65, (chest.z - 0.24) / (SPINE * h))), -SPINE * h);
    const head = chest.clone().addScaledVector(line(0.62), NECK * h);
    const foot = (sg: number) => pelvis.clone().addScaledVector(d, -(0.8 - 0.1 * sg) * h).addScaledVector(s, sg * 0.12).setZ(Math.max(0.06, pelvis.z - 0.05 + 0.1 * sg));
    return { pelvis, chest, head, handL: wrist.clone().addScaledVector(s, 0.045), handR: wrist.clone().addScaledVector(s, -0.045), footL: foot(1), footR: foot(-1), fwd: d.clone(), look: d.clone() };
  }

  /** On the turf after a dive, sliding on, then holding the ball up. */
  private landed(dt: number): Pose {
    const { h, dropped } = this.o, b = this.body, d = this.along;
    const fall = clamp01(dt / 0.24) ** 2, slide = 0.5 * (1 - Math.exp(-dt * 5)), show = dropped ? 0 : smooth((dt - 0.45) / 0.4);
    const to = (p: V3, z: number) => p.clone().addScaledVector(d, slide).setZ(p.z + (z - p.z) * fall);
    const pose: Pose = { ...b, pelvis: to(b.pelvis, 0.13 * h), chest: to(b.chest, (0.17 + 0.12 * show) * h), head: to(b.head, (0.32 + 0.16 * show) * h), handL: to(b.handL, 0.1), handR: to(b.handR, 0.1), footL: to(b.footL, 0.03), footR: to(b.footR, 0.03) };
    const high = pose.chest.clone().addScaledVector(d, 0.3 * h).add(up(0.32 * h)), s = leftOf(d);
    pose.handL = mixV(pose.handL, high.clone().addScaledVector(s, 0.045), show); pose.handR = mixV(pose.handR, high.clone().addScaledVector(s, -0.045), show);
    return pose;
  }

  /** Getting there: from a standing start up to speed, and pulling up in time (unless they're about to dive). */
  private running(t: number): Pose {
    const { h, from } = this.o, u = clamp01((t - from) / this.run), a = 0.22, z = this.style === 'dive' ? 0 : 0.2;
    // Speed rises over the first part and falls over the last; this is how far that has taken them.
    const raw = u < a ? (u * u) / (2 * a) : u < 1 - z ? u - a / 2 : 1 - a / 2 - z / 2 - (z ? (1 - u) ** 2 / (2 * z) : 0);
    const e = raw / (1 - a / 2 - z / 2), went = this.dist * e, pos = this.start.clone().addScaledVector(this.dir, went);
    const ready = standPose(this.style === 'dive' ? pos : this.spot, this.style === 'dive' ? this.dir : this.face, h, 0.3, 0.8);
    if (this.dist < 0.25) return shift(ready, pos.clone().sub(this.spot));
    // Short moves are a shuffle, still facing the ball; long ones are a proper run, turning at the end.
    const pace = this.dist / this.run, far = this.dist > 2.4 || this.style === 'dive';
    const facing = far ? turn(this.dir, this.style === 'dive' ? this.dir : this.face, smooth((u - 0.7) / 0.3)) : this.face;
    const go = runPose(pos, facing, h, went * STRIDE * (far ? 1 : 1.6), Math.max(0.3, Math.min(1.1, pace / 5)));
    if (this.style === 'dive') return go;
    const moving = far ? go : { ...mixPose(ready, go, 0.45), footL: go.footL, footR: go.footR, pelvis: go.pelvis };
    return mixPose(moving, ready, smooth((t - from - this.run + 0.12) / 0.24));
  }

  /** The body at time t, and where the ball is once they have it. */
  at(t: number): { pose: Pose; held: V3 | null } {
    const { o } = this, { h, ballT: T } = o;
    if (t <= o.from) return { pose: o.before(t), held: null };
    const setOff = smooth((t - o.from) / 0.18);
    let pose = this.running(t);
    if (setOff < 1 && T - o.from > 0.3) pose = mixPose(o.before(t), pose, setOff);
    if (this.style === 'dive') {
      const q = clamp01((t - this.off) / (T - this.off));
      pose = t < T ? mixPose(pose, this.body, 0.5 * q + 0.5 * smooth(q)) : this.landed(t - T);
    } else {
      pose = mixPose(pose, this.body, smooth((t - (T - 0.32)) / 0.3));
      const air = this.leap ? Math.max(0, this.leap - (G / 2) * (t - T) ** 2) : 0;
      if (t > T) {
        // Bring it in to the chest (or, if it's gone down, pull up empty-handed).
        const end = standPose(this.spot, this.face, h, o.dropped ? 0.35 : 0.06, o.dropped ? 0.3 : 0);
        if (!o.dropped) {
          const hold = end.chest.clone().addScaledVector(this.face, 0.27 * h).add(up(-0.13 * h)), s = leftOf(this.face);
          end.handL = hold.clone().addScaledVector(s, 0.045); end.handR = hold.clone().addScaledVector(s, -0.045);
        }
        pose = mixPose(this.body, end, smooth((t - T - 0.04) / (o.ground ? 0.5 : 0.6)));
      }
      pose = lift(pose, air);
      if (air > 0.03) { pose.footL = pose.footL.clone().addScaledVector(this.face, -0.14); }
    }
    pose = solid(pose, h);
    if (t < T || o.dropped) return { pose, held: null };
    // The ball sits beyond the wrists, on the line from the shoulders.
    const mid = pose.handL.clone().add(pose.handR).multiplyScalar(0.5);
    return { pose, held: mid.clone().addScaledVector(unit(mid.clone().sub(pose.chest), UP), GRIP) };
  }
}

/** A pose moved bodily. */
function shift(p: Pose, by: V3): Pose {
  const m = (v: V3) => v.clone().add(by);
  return { ...p, pelvis: m(p.pelvis), chest: m(p.chest), head: m(p.head), handL: m(p.handL), handR: m(p.handR), footL: m(p.footL), footR: m(p.footR) };
}
