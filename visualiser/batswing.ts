// The striker's body and bat through a stroke, for the 3D replay.
//
// Each stroke is a handful of key positions (guard, top of the backlift, the
// downswing, the ball, extension, wrap and finish) described the way a coach
// would: which way the hips and shoulders face, where the hands are relative
// to the chest, and where the blade points. Hands move round the body in arcs,
// not straight lines. Contact is then solved so that the middle of the bat is
// on the ball, both hands can reach the handle and nothing passes through the
// batter, and the frames in between are checked and corrected the same way.
//
// Everything here is worked out for a right-hander and mirrored for a
// left-hander. Angles are degrees round the batter seen from above: 0 is
// square on the off side, 90 back at the bowler, 180 square on the leg side
// and 270 the keeper.
import { BATTER_POPPING_X, BATTER_STUMPS_X, SHOTS, type BallRecord } from '../src/engine/index.ts';
import { FootTrack, type Heel, type Step } from './footsteps.ts';
import { V, clamp01, jointsOf, mixV, type Pose, type V3 } from './scene3d.ts';

export interface SwingFrame { pose: Pose; hands: V3; dir: V3; face: V3 }

const RAD = Math.PI / 180;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
/** A horizontal direction at an angle round the batter. */
const flat = (deg: number) => V(-Math.sin(deg * RAD), Math.cos(deg * RAD), 0);
/** A direction at an angle round the batter and an elevation (up is positive). */
const aim = (az: number, el: number) => flat(az).multiplyScalar(Math.cos(el * RAD)).setZ(Math.sin(el * RAD));
const azOf = (v: V3) => Math.atan2(-v.x, v.y) / RAD;
/** `a` moved by whole turns to lie within 180 degrees of `near`. */
const unwrap = (a: number, near: number) => a - 360 * Math.round((a - near) / 360);

/** Hands to the sweet spot. */
const SWEET = 0.62;
const TOP_HAND = 0.11;

/** One key position. The hands are given round the chest: angle, distance and height. */
interface Key {
  t: number;
  pelvis: V3; chest: V3; head: V3; footL: V3; footR: V3;
  /** Which way the shoulders, hips and eyes face. */
  yaw: number; hips: number; look: number;
  kneel: number;
  handAz: number; handR: number; handZ: number;
  dir: V3; face: V3;
  heelL?: number; heelR?: number;
}

/** The front foot (a right-hander's left) and the back foot. */
interface Feet { L: FootTrack; R: FootTrack }

const handsOf = (k: Key) => k.chest.clone().addScaledVector(flat(k.handAz), k.handR).add(V(0, 0, k.handZ));

function frameOf(k: Key): SwingFrame {
  const hands = handsOf(k);
  return {
    hands, dir: k.dir, face: k.face,
    pose: {
      pelvis: k.pelvis, chest: k.chest, head: k.head, footL: k.footL, footR: k.footR,
      handL: hands.clone().addScaledVector(k.dir, -TOP_HAND), handR: hands.clone(),
      fwd: flat(k.yaw), hips: flat(k.hips), look: flat(k.look),
      kneel: k.kneel > 0.01 ? { foot: 'R', k: k.kneel } : undefined,
      heelL: k.heelL, heelR: k.heelR,
    },
  };
}

function mirror(f: SwingFrame): SwingFrame {
  const m = (v: V3) => V(v.x, -v.y, v.z);
  const p = f.pose;
  return {
    hands: m(f.hands), dir: m(f.dir), face: m(f.face),
    pose: {
      pelvis: m(p.pelvis), chest: m(p.chest), head: m(p.head), footL: m(p.footR), footR: m(p.footL), handL: m(p.handR), handR: m(p.handL),
      fwd: m(p.fwd), hips: p.hips && m(p.hips), look: p.look && m(p.look), kneel: p.kneel && { foot: 'L', k: p.kneel.k },
      heelL: p.heelR, heelR: p.heelL,
    },
  };
}

// ---------------------------------------------------------------- does it clear the body?
const BLADE: [along: number, across: number][] = [];
for (let y = 0.27; y <= 0.87; y += 0.075) for (const x of [-0.05, 0.05]) BLADE.push([y, x]);
BLADE.push([-0.17, 0]);

function segDist(p: V3, a: V3, b: V3): number {
  const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
  const u = clamp01(((p.x - a.x) * dx + (p.y - a.y) * dy + (p.z - a.z) * dz) / (dx * dx + dy * dy + dz * dz || 1e-9));
  return Math.hypot(p.x - a.x - dx * u, p.y - a.y - dy * u, p.z - a.z - dz * u);
}

/** How the bat and body fit: the deepest overlap (m, 0 if clear by `margin`), its total, and how far the hands are out of reach. */
function fit(f: SwingFrame, h: number, margin: number): { worst: number; sum: number; reach: number } {
  const p = f.pose;
  const J = jointsOf(p, h);
  const z = f.face.clone().addScaledVector(f.dir, -f.face.dot(f.dir)).normalize();
  const x = f.dir.clone().cross(z);
  let worst = 0, sum = 0;
  const hit = (d: number) => { if (d > 0) { sum += d; if (d > worst) worst = d; } };
  const q = V(), r = V();
  for (const [y, w] of BLADE) {
    q.copy(f.hands).addScaledVector(f.dir, y).addScaledVector(x, w);
    // The trunk is wider than it is deep.
    r.copy(q).sub(p.pelvis);
    const along = r.dot(J.up);
    if (along > -0.16 * h && along < 0.56 * h) {
      const e = Math.hypot(r.dot(J.across) / (0.2 * h + margin), r.dot(J.front) / (0.12 * h + margin));
      hit((1 - e) * (0.12 * h + margin));
    }
    hit(0.135 * h + margin - q.distanceTo(p.head));
    for (const s of J.side) {
      hit(0.085 * h + margin - segDist(q, s.hip, s.knee));
      hit(0.085 * h + margin - segDist(q, s.knee, s.ankle));
      hit(0.055 * h + margin * 0.5 - segDist(q, s.shoulder, s.elbow));
    }
  }
  const reach = Math.max(0, J.side[0].shoulder.distanceTo(p.handL) - 0.565 * h) + Math.max(0, J.side[1].shoulder.distanceTo(p.handR) - 0.565 * h);
  return { worst, sum, reach };
}

/** Pattern search: nudge each number in turn, keeping what lowers the cost, with shrinking steps. */
function settle(x: number[], step: number[], cost: (x: number[]) => number, rounds: number): number[] {
  let best = cost(x);
  const s = [...step];
  for (let n = 0; n < rounds; n++) {
    let moved = false;
    for (let i = 0; i < x.length; i++) {
      if (!s[i]) continue;
      for (const sg of [1, -1]) {
        const y = [...x];
        y[i] += sg * s[i];
        const c = cost(y);
        if (c < best - 1e-9) { best = c; x = y; moved = true; break; }
      }
    }
    if (!moved) for (let i = 0; i < s.length; i++) s[i] *= 0.5;
  }
  return x;
}

/** How far (m) the bat is inside the batter's body, and how far a hand is from being able to hold it. Both 0 for a clean frame. */
export function overlap(f: SwingFrame, h: number): { body: number; reach: number } {
  const r = fit(f, h, 0);
  return { body: r.worst, reach: r.reach };
}

const elOf = (v: V3) => Math.asin(clamp(v.z, -1, 1)) / RAD;

/** The nearest position to a key with the bat clear of the body and both hands on it. */
function clear(k: Key, h: number, margin = 0.03): Key {
  const f0 = fit(frameOf(k), h, margin);
  if (f0.worst < 0.002 && f0.reach < 0.002) return k;
  const az = azOf(k.dir), el = elOf(k.dir);
  const make = (x: number[]): Key => ({ ...k, handAz: k.handAz + x[0] * 60, handR: clamp(k.handR + x[1], 0.2, 0.56), handZ: k.handZ + x[2], dir: aim(az + x[3] * 60, clamp(el + x[4] * 60, -89, 89)) });
  const x = settle([0, 0, 0, 0, 0], [0.16, 0.06, 0.06, 0.2, 0.2], (y) => {
    const f = fit(frameOf(make(y)), h, margin);
    return 40 * f.worst + 4 * f.sum + 30 * f.reach + y.reduce((a, v) => a + v * v, 0);
  }, 26);
  return make(x);
}

// ---------------------------------------------------------------- moving between keys
const VECS = ['pelvis', 'chest', 'head', 'footL', 'footR', 'dir', 'face'] as const;
const NUMS = ['yaw', 'hips', 'look', 'kneel', 'handAz', 'handR', 'handZ'] as const;
const pack = (k: Key) => [...VECS.flatMap((n) => [k[n].x, k[n].y, k[n].z]), ...NUMS.map((n) => k[n])];
function unpack(t: number, a: number[]): Key {
  const k = { t } as Key;
  VECS.forEach((n, i) => { k[n] = V(a[3 * i], a[3 * i + 1], a[3 * i + 2]); });
  NUMS.forEach((n, i) => { k[n] = a[3 * VECS.length + i]; });
  k.dir.normalize(); k.face.normalize();
  return k;
}

/** Smooth curves through the keys that never overshoot them (monotone cubic), so the bat's speed builds and dies without jerks. */
class Track {
  private y: number[][];
  private m: number[][];
  keys: Key[];
  private feet: Feet;
  constructor(keys: Key[], feet: Feet) {
    this.keys = keys; this.feet = feet;
    const y = this.y = keys.map(pack), n = keys.length;
    const slope = (i: number, j: number) => (y[i + 1][j] - y[i][j]) / (keys[i + 1].t - keys[i].t);
    this.m = y.map((row, i) => row.map((_, j) => {
      if (i === 0 || i === n - 1) return 0;
      const a = slope(i - 1, j), b = slope(i, j);
      if (a * b <= 0) return 0;
      const h0 = keys[i].t - keys[i - 1].t, h1 = keys[i + 1].t - keys[i].t;
      return (3 * (h0 + h1)) / ((2 * h1 + h0) / a + (h1 + 2 * h0) / b);
    }));
  }
  at(t: number): Key {
    const L = this.feet.L.at(t), R = this.feet.R.at(t);
    return { ...this.body(t), footL: L.p, footR: R.p, heelL: L.heel, heelR: R.heel };
  }
  private body(t: number): Key {
    const k = this.keys;
    if (t <= k[0].t) return k[0];
    if (t >= k[k.length - 1].t) return k[k.length - 1];
    let i = 0;
    while (k[i + 1].t < t) i++;
    const d = k[i + 1].t - k[i].t, u = (t - k[i].t) / d, v = u * u, w = v * u;
    const a = 2 * w - 3 * v + 1, b = (w - 2 * v + u) * d, c = 3 * v - 2 * w, e = (w - v) * d;
    return unpack(t, this.y[i].map((y0, j) => a * y0 + b * this.m[i][j] + c * this.y[i + 1][j] + e * this.m[i + 1][j]));
  }
}

// ---------------------------------------------------------------- the strokes
type Kind = 'none' | 'straight' | 'round' | 'cut' | 'reverse' | 'ramp';
const KIND: Record<string, Kind> = {
  leave: 'none', duck: 'none', sway: 'none', cut: 'cut', lateCut: 'cut', pull: 'round', hook: 'round', slog: 'round', sweep: 'round',
  reverseSweep: 'reverse', switchHit: 'reverse', ramp: 'ramp',
};
/** Strokes that are checked rather than swung right through. */
const CHECKED = new Set(['push', 'backPush', 'glance', 'lateCut', 'forwardDefence', 'backDefence', 'fend', 'digOut']);
const BLOCKS = new Set(['forwardDefence', 'backDefence', 'fend', 'digOut']);

/** A swing position: facing, hands and blade. Hand and blade angles are round the batter, not relative to the body. */
interface Spot { yaw: number; hips: number; hand: [az: number, r: number, z: number]; blade: [az: number, el: number]; face?: V3; drop?: number }

export class Swing {
  private track: Track;
  private left: boolean;
  /**
   * `ballAt` is where the bat meets (or would have met) the ball at `T`. `runAt` is when they set off for a run, if they do, and
   * `carry` the side (+1 or -1 in y) the bat is then carried on.
   */
  constructor(b: BallRecord, T: number, ballAt: V3, h: number, runAt: number | null, carry: number) {
    this.left = b.strikerHand === 'left';
    const off = this.left ? -1 : 1;
    this.track = this.plan(b, T, V(ballAt.x, ballAt.y * off, ballAt.z), h, off, runAt, carry * off);
  }

  at(t: number): SwingFrame {
    const k = this.track.at(t);
    const f = frameOf(k);
    if (t < this.track.keys[0].t) {
      // Tapping the bat in the crease while the bowler runs in.
      const tap = V(0, 0, Math.max(0, Math.sin(t * 7)) * 0.05);
      f.hands.add(tap); f.pose.handL.add(tap); f.pose.handR.add(tap);
    }
    return this.left ? mirror(f) : f;
  }

  private plan(b: BallRecord, T: number, ball: V3, h: number, off: number, runAt: number | null, carry: number): Track {
    const sh = b.shot, shot = sh.shot ?? 'leave';
    const P = BATTER_POPPING_X;
    const kind: Kind = sh.contact === 'left alone' ? 'none' : KIND[shot] ?? 'straight';
    const checked = CHECKED.has(shot), block = BLOCKS.has(shot);
    const kneel = shot === 'sweep' || shot === 'reverseSweep' ? 1 : 0;

    // Guard: side-on, feet about shoulder width apart, knees soft, bat grounded by the back toe, eyes on the bowler.
    // Where they stand is their own: deep or forward of the crease, on leg stump or across to off.
    const feetWere = sh.feet;
    const gx = P - (feetWere?.guardM ?? 0), gy = feetWere?.acrossM ?? 0;
    const gPel = V(gx + 0.28, gy - 0.12, 0.82 * h);
    const gChest = gPel.clone().add(V(-0.05, 0.17, 0.44 * h));
    const gHands = gPel.clone().add(V(0.03, 0.4, 0.02));
    const gRel = gHands.clone().sub(gChest);
    // The trigger movement goes as the bowler lets go, and is done before the ball is halfway.
    const rel = T - Math.max(0.35, sh.contactTime || T);
    const charge = sh.charged ?? 0;
    const readyT = Math.min(rel + 0.1, T - 0.3);
    const guardT = charge ? T - 0.85 : readyT - 0.22;
    const guard: Key = {
      t: guardT, pelvis: gPel, chest: gChest, head: gChest.clone().add(V(-0.05, 0.05, 0.25 * h)),
      footL: V(gx + 0.05, gy - 0.16, 0), footR: V(gx + 0.5, gy - 0.08, 0), yaw: 12, hips: 12, look: 72, kneel: 0,
      handAz: azOf(gRel), handR: Math.hypot(gRel.x, gRel.y), handZ: gRel.z,
      dir: V(gx + 0.46, gy + 0.36, 0.03).sub(gHands).normalize(), face: flat(90),
    };

    // The position they play from: the engine's legs, body and head.
    const legs = sh.stance.filter((s) => s.part === 'leg'), body = sh.stance.find((s) => s.part === 'body'), head = sh.stance.find((s) => s.part === 'head');
    let base = { ...guard };
    if (legs.length >= 2 && body && head) {
      const footL = V(legs[0].cx, legs[0].cy * off, 0), footR = V(legs[1].cx, legs[1].cy * off, 0);
      // A long stride, not the splits: bring the back foot along if the boxes are far apart.
      if (footL.distanceTo(footR) > 0.95 * h) footR.sub(footL).setLength(0.95 * h).add(footL);
      const stride = footL.distanceTo(footR);
      const pelvis = V(body.cx, body.cy * off, Math.min(body.z0, Math.sqrt(Math.max(0.2, (0.9 * h) ** 2 - (stride / 2) ** 2)) + 0.03));
      const chest = V(body.cx - 0.05, body.cy * off + 0.1, Math.min(body.z1 - 0.05, pelvis.z + 0.5 * h));
      base = { ...guard, pelvis, chest, footL, footR, head: V(head.cx - 0.07, head.cy * off + 0.08, Math.min((head.z0 + head.z1) / 2, chest.z + 0.26 * h)) };
    }

    const go = 90 - sh.azimuthDeg; // the way the ball went, round the batter
    const goLeg = clamp(unwrap(go, 90), -20, 235);
    const leg = clamp01((goLeg - 95) / 45); // how much of a leg-side stroke it is
    const pose = (k: Key, s: Spot, t: number): Key => ({
      ...k, t, yaw: s.yaw, hips: s.hips, handAz: s.hand[0], handR: s.hand[1] * h, handZ: s.hand[2] * h,
      dir: aim(...s.blade), face: s.face ?? flat(s.blade[0] + (kind === 'reverse' ? -90 : 90)),
    });
    const part = (a: Key, c: Key, u: number): Key => ({
      ...c, pelvis: mixV(a.pelvis, c.pelvis, u), chest: mixV(a.chest, c.chest, u), head: mixV(a.head, c.head, u), footL: mixV(a.footL, c.footL, u), footR: mixV(a.footR, c.footR, u), kneel: c.kneel * u,
    });
    // The trigger: back and across, or a press on to the front leg, with the bat coming up as they go.
    const trig = charge ? 'still' : feetWere?.trigger ?? 'still';
    const small = sh.perceived && sh.perceived.speedKph < 105 ? 0.7 : 1;
    const by = (x: number, y: number) => V(x * small, y * small, 0);
    const [mL, mR] = trig === 'back and across' ? [by(0.07, 0.13), by(0.13, 0.16)] : trig === 'press' ? [by(-0.15, 0.04), by(0, 0)] : [by(0, 0), by(0, 0)];
    const body0 = mL.clone().add(mR).multiplyScalar(0.5);
    const ready: Key = clear({
      ...guard, t: readyT, pelvis: gPel.clone().add(body0).add(V(0, 0, -0.02)), chest: gChest.clone().add(body0).add(V(-0.02, 0, -0.03)), head: guard.head.clone().add(body0).add(V(-0.03, 0.01, -0.03)),
      footL: guard.footL.clone().add(mL), footR: guard.footR.clone().add(mR).setX(Math.min(guard.footR.x + mR.x, BATTER_STUMPS_X - 0.14)),
      handAz: guard.handAz - 6, handZ: guard.handZ + 0.07, dir: aim(-74, -34),
    }, h);
    const keys: Key[] = charge ? [guard] : [guard, ready];
    const forward = shot !== 'leave' && !!SHOTS[shot as keyof typeof SHOTS]?.frontFoot;
    const walk = (end: Key) => this.walk(T, guard, ready, end, { charge, forward, kind, block, checked: checked || feetWere?.stuck === true, stuck: !!feetWere?.stuck, wentBack: !!feetWere?.checked, kneel });
    const from = charge ? guard : ready;

    if (kind === 'none') {
      // Bat and gloves up out of the way (or tucked in, ducking).
      const up = clear({ ...pose(base, { yaw: 14, hips: 12, hand: shot === 'duck' ? [40, 0.32, -0.12] : [-5, 0.32, -0.04], blade: [-40, 66] }, T - 0.12), look: 75 }, h);
      keys.push(up, { ...up, t: T + 0.5, look: shot === 'duck' ? 100 : 40 });
      return this.smooth(keys, h, walk(base));
    }

    // ---- Technique for each kind of stroke: how the body sets, and the swing's shape.
    // The face points between straight back at the ball and the way it went: full swings turn it further.
    const n = 90 + (unwrap(go, 90) - 90) * (checked ? 0.5 : 0.72);
    let set: { yaw: number; hips: number; blade: [number, number]; face: V3; hand: [number, number, number] };
    let lift: Spot, pre: Spot, after: [dt: number, s: Spot][];
    const up = V(0, 0, 1);
    // The full finish: hands by the front shoulder, elbow high, bat over the shoulder.
    const wrap = (yaw: number, hips: number, high = 0): Spot => ({ yaw, hips, hand: [yaw + 52, 0.36, 0.07 + high], blade: [yaw + 138, 42] });
    let limb = base; // legs and trunk at contact

    if (kind === 'round') {
      const low = shot === 'sweep', slog = shot === 'slog';
      const blade0 = clamp(n - 90, 22, 92);
      if (low) {
        // Down on the back knee, front leg planted by the ball, head over it.
        const pel = V(base.footL.x + 0.36 * h, base.footL.y - 0.1, 0.5 * h);
        const ch = pel.clone().add(V(-0.2 * h, 0.08, 0.43 * h));
        limb = { ...base, kneel: 1, pelvis: pel, chest: ch, head: ch.clone().add(V(-0.09, 0.05, 0.23 * h)), footR: V(Math.min(pel.x + 0.42 * h, BATTER_STUMPS_X - 0.12), pel.y - 0.06, 0.05) };
      } else {
        // The front leg clears to the leg side so the hips can open; the back foot is the pivot.
        const footL = V(Math.min(base.footL.x + (slog ? 0.05 : 0.14), base.footR.x - 0.2), base.pelvis.y - (slog ? 0.36 : 0.34) * h, 0);
        const footR = V(base.footR.x, Math.max(base.footR.y, base.pelvis.y + 0.1), 0);
        limb = { ...base, footL, footR };
      }
      set = { yaw: low ? 68 : 84, hips: low ? 55 : 72, blade: [blade0, low ? -25 : slog ? -30 : -8], face: flat(blade0 + 90).addScaledVector(up, slog ? 0.15 : -0.12), hand: [low ? 80 : 88, 0.45, low ? -0.3 : -0.18] };
      lift = { yaw: 22, hips: 22, hand: [-8, 0.36, low ? -0.04 : 0.0], blade: [-55, 48] };
      pre = { yaw: set.yaw - 25, hips: set.hips - 14, hand: [set.hand[0] - 42, 0.42, low ? -0.2 : -0.12], blade: [blade0 - 78, low ? 0 : 6] };
      const fin = low ? 122 : slog ? 128 : 136;
      after = [
        [0.06, { yaw: set.yaw + 18, hips: set.hips + 10, hand: [set.hand[0] + 26, 0.48, low ? -0.24 : -0.14], blade: [blade0 + 66, low ? -14 : slog ? 0 : -4] }],
        [0.14, { yaw: set.yaw + 34, hips: set.hips + 20, hand: [set.hand[0] + 56, 0.45, low ? -0.12 : -0.04], blade: [blade0 + 132, low ? 4 : slog ? 24 : 12] }],
        [0.32, wrap(fin, fin - 32, slog ? 0.06 : 0)],
      ];
    } else if (kind === 'cut') {
      const late = shot === 'lateCut';
      const blade0 = late ? -58 : -34;
      set = { yaw: 2, hips: 8, blade: [blade0, -14], face: flat(blade0 + 90).addScaledVector(up, 0.15), hand: [2, 0.44, -0.16] };
      lift = { yaw: -2, hips: 8, hand: [-22, 0.34, 0.02], blade: [-85, 50] };
      pre = { yaw: -4, hips: 6, hand: [-20, 0.4, -0.06], blade: [blade0 - 52, 8] };
      after = late
        ? [[0.08, { yaw: 6, hips: 8, hand: [10, 0.46, -0.24], blade: [-20, -28] }], [0.26, { yaw: 14, hips: 12, hand: [24, 0.44, -0.28], blade: [10, -30] }]]
        : [
          [0.06, { yaw: 12, hips: 12, hand: [22, 0.48, -0.14], blade: [blade0 + 62, -8] }],
          [0.15, { yaw: 28, hips: 20, hand: [54, 0.44, -0.04], blade: [blade0 + 128, 14] }],
          [0.34, wrap(52, 34)],
        ];
    } else if (kind === 'reverse') {
      const full = shot === 'switchHit';
      if (!full) {
        const pel = V(base.footL.x + 0.36 * h, base.footL.y - 0.1, 0.5 * h);
        const ch = pel.clone().add(V(-0.2 * h, 0.06, 0.43 * h));
        limb = { ...base, kneel: 1, pelvis: pel, chest: ch, head: ch.clone().add(V(-0.09, 0.04, 0.23 * h)), footR: V(Math.min(pel.x + 0.42 * h, BATTER_STUMPS_X - 0.12), pel.y - 0.06, 0.05) };
      }
      // The hands turn over and the bat comes across from the leg side.
      set = { yaw: 70, hips: 55, blade: [112, -22], face: flat(22), hand: [82, 0.45, -0.28] };
      lift = { yaw: 84, hips: 50, hand: [128, 0.4, -0.08], blade: [196, 30] };
      pre = { yaw: 78, hips: 54, hand: [112, 0.44, -0.2], blade: [172, 0] };
      after = [
        [0.07, { yaw: 58, hips: 50, hand: [58, 0.47, -0.22], blade: [54, -10] }],
        [0.16, { yaw: 46, hips: 46, hand: [32, 0.45, -0.1], blade: [4, 8] }],
        [0.34, { yaw: 36, hips: 42, hand: [4, 0.42, 0.02], blade: [-38, 32] }],
      ];
    } else if (kind === 'ramp') {
      // Low and square, the blade laid out flat in front, then lifted under the ball.
      const pel = base.pelvis.clone().add(V(0.05, 0, -0.16 * h));
      const ch = pel.clone().add(V(-0.14, 0.14, 0.45 * h));
      limb = { ...base, pelvis: pel, chest: ch, head: ch.clone().add(V(-0.06, 0.1, 0.23 * h)) };
      const tilt = (az: number, el: number) => aim(az, el + 90);
      set = { yaw: 72, hips: 55, blade: [92, -10], face: tilt(92, -10), hand: [84, 0.42, -0.24] };
      lift = { yaw: 40, hips: 30, hand: [48, 0.4, -0.22], blade: [60, 24], face: tilt(60, 24) };
      pre = { yaw: 66, hips: 48, hand: [78, 0.42, -0.34], blade: [90, -26], face: tilt(90, -26) };
      after = [
        [0.08, { yaw: 78, hips: 58, hand: [92, 0.44, -0.08], blade: [100, 22], face: tilt(100, 22) }],
        [0.26, { yaw: 92, hips: 64, hand: [104, 0.42, 0.08], blade: [128, 56], face: tilt(128, 56) }],
      ];
    } else {
      // A vertical bat: down past the pads, through the line, and on to a high finish; leg-side ones roll the wrists and turn the body.
      const lofted = sh.launchAngleDeg > 14 && !checked;
      const yaw = 22 + 44 * leg, hips = 24 + 34 * leg;
      set = { yaw, hips, blade: [10, -74], face: flat(n), hand: [28 + 40 * leg, 0.42, -0.34] };
      const small = block ? 0.55 : checked ? 0.8 : 1;
      lift = { yaw: 8 + 8 * leg, hips: 14 + 8 * leg, hand: [-12 + 16 * (1 - small), 0.36, -0.16 - 0.25 * (1 - small)], blade: [-82, 52 * small - 40 * (1 - small)], face: flat(60) };
      pre = { yaw: yaw - 8, hips: hips - 6, hand: [set.hand[0] - 22, 0.42, -0.36], blade: [-70, -36 - 24 * (1 - small)], face: flat(n - 25) };
      const thru = clamp(goLeg, 15, 165);
      if (block) after = [];
      else if (checked) {
        // Pushed or turned away with soft hands: a short finish, blade still low.
        after = [
          [0.09, { yaw: yaw + 6, hips: hips + 4, hand: [set.hand[0] + 14, 0.47, -0.34], blade: [clamp(n, 20, 150), -58], face: flat(n) }],
          [0.28, { yaw: yaw + 14, hips: hips + 8, hand: [set.hand[0] + 24, 0.47, -0.27], blade: [clamp(n + 12 * leg, 20, 165), -34], face: flat(n).multiplyScalar(0.6).add(up) }],
        ];
      } else {
        const finYaw = 58 + 44 * leg;
        const round = thru + 34 * leg;
        after = [
          [0.07, { yaw: yaw + 12, hips: hips + 8, hand: [(set.hand[0] + 12 + thru) / 2, 0.48, lofted ? -0.24 : -0.3], blade: [thru, lofted ? -10 : -30], face: flat(thru).multiplyScalar(0.5).add(up.clone().multiplyScalar(0.85)) }],
          [0.16, {
            yaw: yaw + 26, hips: hips + 16, hand: [mixN(thru, yaw + 50, 0.4 + 0.3 * leg), 0.47, -0.08], blade: [round, 34 - 20 * leg],
            face: flat(round).multiplyScalar(-0.5).add(up.clone().multiplyScalar(0.85)).multiplyScalar(1 - 0.7 * leg).addScaledVector(flat(round + 90), 0.9 * leg),
          }],
          [0.34, wrap(finYaw, finYaw - 26, 0.05)],
        ];
      }
    }

    // A front-foot stroke leaves the back foot where it was, unless the stride drags it along.
    if (forward && !charge && !limb.kneel) {
      const back = ready.footR.clone(), gap = back.clone().sub(limb.footL);
      limb = { ...limb, footR: gap.length() > 0.84 * h ? gap.setLength(0.84 * h).add(limb.footL) : back };
    } else if (!forward && !limb.kneel && kind !== 'ramp' && !feetWere?.stuck) {
      // Back means back: right into the crease, with the front foot drawn in after it.
      const footR = limb.footR.clone().setX(Math.min(limb.footR.x + 0.2, BATTER_STUMPS_X - 0.18));
      const d = footR.x - limb.footR.x, shift = V(d * 0.5, 0, 0);
      limb = { ...limb, footR, footL: limb.footL.clone().add(V(d * 0.5, 0, 0)), pelvis: limb.pelvis.clone().add(shift), chest: limb.chest.clone().add(shift), head: limb.head.clone().add(shift) };
    }

    // ---- Contact: put the middle of the bat on the ball.
    const missed = sh.contact === 'missed', free = !missed && !b.outcome.hitBody;
    // The blade drops (or comes up) to the ball from where the hands want to be.
    const flatBat = kind !== 'straight';
    const handZ = limb.chest.z + set.hand[2] * h;
    const el0 = clamp(-Math.asin(clamp((handZ - ball.z) / SWEET, -0.95, 0.98)) / RAD, flatBat ? -48 : -82, flatBat ? 18 : 40);
    const [az0] = set.blade;
    const put = (x: number[]): Key => {
      const [az, el, sx, sy, sz, yw, early] = x;
      const dir = aim(az0 + az * 60, clamp(el0 + el * 60, -87, 60));
      const hands = ball.clone().addScaledVector(dir, -SWEET).add(V(-early, 0, 0));
      const s = V(sx, sy, sz);
      const chest = limb.chest.clone().add(s);
      const rel = hands.sub(chest);
      const foot = V(sx * 0.7, sy * 0.8, 0);
      return {
        ...limb, t: T, chest, head: limb.head.clone().add(s), pelvis: limb.pelvis.clone().add(V(sx * 0.8, sy * 0.85, sz * (limb.kneel ? 0.2 : 0.7))),
        footL: limb.footL.clone().add(foot), footR: limb.footR.clone().add(foot).setX(Math.min(limb.footR.x + foot.x, BATTER_STUMPS_X - 0.14)),
        yaw: set.yaw + yw * 60, hips: set.hips + yw * 40, look: 80,
        handAz: unwrap(azOf(rel), set.hand[0]), handR: Math.hypot(rel.x, rel.y), handZ: rel.z, dir, face: set.face.clone().normalize(),
      };
    };
    const room = free ? 1 : 0.2;
    const deep = shot === 'glance' ? 0.62 : 0.45; // glances are played late, from right back in the crease
    const ideal = aim(az0, el0);
    const cost = (y: number[]) => {
      const k = put(y);
      const f = fit(frameOf(k), h, 0.035);
      const over = (v: number, lo: number, hi: number) => Math.max(0, lo - v, v - hi);
      // Beaten: the bat needn't be right where the ball was, only in front of the pads.
      const lim = over(y[6], 0, missed ? 0.45 : 0) + over(y[2], -0.3 * room, deep * room) + over(y[3], -0.5 * room, 0.4 * room) + over(y[4], -0.34, 0.06);
      return 40 * f.worst + 4 * f.sum + 30 * f.reach + 40 * lim
        + 0.4 * y[0] ** 2 + 0.5 * y[1] ** 2 + 2.2 * (1 - k.dir.dot(ideal)) + 1.2 * (y[2] ** 2 + y[3] ** 2) + 1.5 * y[4] ** 2 + y[5] ** 2 + 0.3 * y[6] ** 2
        + 2.5 * ((k.handR - set.hand[1] * h) ** 2) + 1.2 * ((k.handAz - set.hand[0]) / 60) ** 2 + 6 * Math.max(0, k.handZ - 0.05) ** 2;
    };
    // Try it from where they stand, and from a step back, inside or outside the line; keep the best.
    let x: number[] = [], best = Infinity;
    for (const [sx, sy] of [[0, 0], [0.3, 0], [0.3, 0.28], [0.3, -0.28]]) {
      const y = settle([0, 0, sx * room, sy * room, 0, 0, 0], [0.2, 0.12, 0.08, 0.08, 0.06, 0.12, missed ? 0.1 : 0], cost, 40);
      const c = cost(y);
      if (c < best) { best = c; x = y; }
    }
    const hit = put(x);
    const dYaw = hit.yaw - set.yaw;

    // A ball up at the chest or throat is met with the bat held up, not brought down.
    if (kind === 'straight' && elOf(hit.dir) > -35) pre = { ...pre, blade: [mixN(-70, azOf(hit.dir), 0.6), elOf(hit.dir) + 10] };

    // ---- Before and after the ball.
    const early = part(from, hit, 0.72), late = part(from, hit, 0.94);
    const T0 = block ? T - 0.2 : T - 0.19;
    keys.push(clear({ ...pose(early, lift, T0), look: 80 }, h));
    keys.push(clear({ ...pose(late, pre, T - (kind === 'straight' ? 0.065 : 0.06)), look: 80 }, h));
    keys.push(hit);
    // How far the solved contact is from the textbook one is carried on and fades through the follow-through.
    let last = hit;
    const gaze = clamp(goLeg, 15, 200);
    if (block) {
      // Dead bat: hold the position, with a little give.
      last = clear({ ...hit, t: T + 0.14, handR: Math.min(hit.handR + 0.03, 0.5 * h), handZ: hit.handZ + 0.01 }, h);
      keys.push(last);
    } else after.forEach(([dt, s], i) => {
      const u = (i + 1) / after.length;
      const lean = flat(clamp(goLeg, 20, 160)).multiplyScalar(0.09 * u * (checked ? 0.4 : 1));
      const rise = limb.kneel ? 0 : u * 0.6;
      const b2: Key = {
        ...hit,
        chest: hit.chest.clone().add(lean).setZ(hit.chest.z + rise * Math.max(0, limb.chest.z - hit.chest.z)),
        pelvis: hit.pelvis.clone().addScaledVector(lean, 0.6).setZ(hit.pelvis.z + rise * Math.max(0, limb.pelvis.z - hit.pelvis.z)),
      };
      b2.head = b2.chest.clone().add(hit.head).sub(hit.chest);
      const fade = 1 - u;
      const yaw = s.yaw + dYaw * fade;
      last = clear({ ...pose(b2, { ...s, yaw, hips: s.hips + dYaw * 0.6 * fade }, T + dt), look: clamp(mixN(80, gaze, u), yaw - 72, yaw + 72) }, h);
      keys.push(last);
    });

    // Then down in front, ready to run (or to watch it go).
    const t1 = Math.max(last.t, runAt === null ? T + 0.85 : runAt - 0.02);
    if (runAt !== null || !block) {
      if (t1 > last.t + 0.05) keys.push({ ...last, t: t1 });
      const step = runAt === null ? 0.3 : 0.15;
      const stand = part(last, { ...last, chest: last.pelvis.clone().add(V(-0.08, 0.02, 0.48 * h)), head: last.pelvis.clone().add(V(-0.14, 0.04, 0.73 * h)) }, 0.7);
      const kneeUp = { ...stand, kneel: last.kneel * (runAt === null ? 1 : 0.4) };
      const high = last.dir.z > 0.2;
      if (high) keys.push(clear({ ...pose(kneeUp, { yaw: 98, hips: 80, hand: [108, 0.44, -0.12], blade: [last.yaw > 100 ? 140 : 112, 10], face: up }, t1 + step), look: last.look }, h));
      keys.push(clear({ ...pose(kneeUp, { yaw: 90, hips: 84, hand: [90 - carry * 34, 0.42, -0.36], blade: [90 - carry * 20, -56], face: flat(90) }, t1 + (high ? 2 : 1.4) * step), look: 90 }, h));
    }
    return this.smooth(keys, h, walk(hit));
  }

  /** The steps from the guard to where the feet are at contact, and after it. */
  private walk(T: number, guard: Key, ready: Key, end: Key, o: { charge: number; forward: boolean; kind: Kind; block: boolean; checked: boolean; stuck: boolean; wentBack: boolean; kneel: number }): Feet {
    const L: Step[] = [], R: Step[] = [], hL: Heel[] = [], hR: Heel[] = [];
    const far = (a: V3, b: V3) => Math.hypot(a.x - b.x, a.y - b.y);
    // A longer step takes longer, and starts sooner.
    const step = (list: Step[], a: V3, to: V3, land: number, first: number) => {
      if (far(a, to) > 0.02) list.push({ t0: Math.max(first, land - clamp(0.14 + 0.24 * far(a, to), 0.16, 0.34)), t1: land, to });
    };
    if (o.charge) {
      // Down the pitch: step, bring the back foot up behind, and stride again to the pitch of the ball.
      const mid = mixV(guard.footL, end.footL, 0.42);
      L.push({ t0: T - 0.85, t1: T - 0.58, to: mid });
      R.push({ t0: T - 0.62, t1: T - 0.32, to: end.footR.clone() });
      L.push({ t0: T - 0.37, t1: T - 0.1, to: end.footL.clone() });
    } else {
      const go = ready.t, t0 = guard.t + 0.03;
      const back = ready.footR.x > guard.footR.x + 0.01;
      // Trigger: back foot first going back and across, only the front foot in a press.
      if (back) R.push({ t0, t1: go - 0.07, to: ready.footR.clone(), lift: 0.03 });
      if (far(guard.footL, ready.footL) > 0.01) L.push({ t0: back ? t0 + 0.08 : t0, t1: go, to: ready.footL.clone(), lift: 0.03 });
      let front = ready.footL, first = go;
      if (o.wentBack && T - go > 0.45) {
        // Set off, saw it was short, and came back.
        front = ready.footL.clone().add(V(-0.38, 0.05, 0));
        L.push({ t0: go, t1: go + 0.17, to: front });
        first = go + 0.17;
      }
      if (o.forward) {
        step(L, front, end.footL, T - (o.block ? 0.11 : 0.13), first);
        step(R, ready.footR, end.footR, T - 0.02, Math.max(go, T - 0.24));
      } else {
        step(R, ready.footR, end.footR, T - 0.17, go);
        step(L, front, end.footL, T - 0.05, Math.max(first, T - 0.27));
      }
    }
    if (o.kind !== 'none') {
      const front = o.forward || o.charge > 0;
      if (front && !o.stuck) {
        // Weight on to the front leg: the back heel comes up, and further as the bat goes through.
        hR.push({ t: T - 0.14, k: o.kneel ? 0.9 : 0.45, over: 0.14 });
        if (!o.checked) {
          hR.push({ t: T, k: 0.9, over: 0.2 });
          if (!o.kneel) {
            // And the back foot comes through after it.
            const to = mixV(end.footR, end.footL, 0.4);
            R.push({ t0: T + 0.3, t1: T + 0.58, to });
            hR.push({ t: T + 0.42, k: 0, over: 0.16 });
          }
        }
      } else if (!front) {
        // Weight on the back leg, the front foot resting on its toe.
        hL.push({ t: T - 0.05, k: 0.4, over: 0.1 }, { t: T + 0.3, k: 0, over: 0.25 });
      }
      if (o.kneel) hR.push({ t: T + 0.6, k: 0.5, over: 0.3 });
    }
    return { L: new FootTrack(guard.footL, L, hL), R: new FootTrack(guard.footR, R, hR) };
  }

  /** Check the frames between the keys, and add a corrected key wherever the bat still clips the body. */
  private smooth(keys: Key[], h: number, feet: Feet): Track {
    let track = new Track(keys, feet);
    const end = keys[keys.length - 1].t;
    for (let n = 0; n < 14; n++) {
      let worst = 0.012, at = NaN;
      for (let t = keys[0].t; t < end; t += 1 / 125) {
        if (track.keys.some((k) => Math.abs(k.t - t) < 0.0075)) continue;
        const f = fit(frameOf(track.at(t)), h, 0.005);
        const w = Math.max(f.worst, f.reach);
        if (w > worst) { worst = w; at = t; }
      }
      if (Number.isNaN(at)) break;
      track = new Track([...track.keys, clear(track.at(at), h, 0.02)].sort((a, b) => a.t - b.t), feet);
    }
    return track;
  }
}

function mixN(a: number, b: number, k: number) { return a + (b - a) * k; }
