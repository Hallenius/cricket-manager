// The stumps, bats and jointed player figures of the 3D replays; the figures are
// posed from a handful of body points. (The ground and stands are in world3d.ts,
// the shapes in procgeo.ts and the textures in proctex.ts.)
// Engine coordinates throughout: x down the pitch (bowler's stumps at 0),
// y across it, z up, in metres.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BATTER_STUMPS_X, PITCH } from '../src/engine/index.ts';
import { LITE, SKIN_STRIP, batMaps, clothMaps, gripMaps, leatherMaps, once, shellMaps, skinMaps, stumpMaps } from './proctex.ts';
import {
  bailShape, bladeShape, blob, capShape, grid, grilleShape, hairShape, handShape, handleShape, headShape, helmetShape, noise3, shoeShape, soleShape, stumpShape, sunhatShape,
} from './procgeo.ts';

export type V3 = THREE.Vector3;
export const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const UP = V(0, 0, 1);
export const X_END = BATTER_STUMPS_X;
export const MID = X_END / 2;
export const BOUNDARY = 65;
const Y_AXIS = V(0, 1, 0);

export const clamp01 = (k: number) => Math.max(0, Math.min(1, k));
export const smooth = (k: number) => { const q = clamp01(k); return q * q * (3 - 2 * q); };
export const mixV = (a: V3, b: V3, k: number) => a.clone().lerp(b, k);

// ---------------------------------------------------------------- stumps
const STUMP_Y = [-0.105, 0, 0.105];
const BAIL_Y = [-0.0525, 0.0525];

export class Wicket {
  group = new THREE.Group();
  private stumps: THREE.Mesh[] = [];
  private bails: THREE.Mesh[] = [];
  private wood = new THREE.MeshPhysicalMaterial({ ...stumpMaps(), clearcoat: 0.6, clearcoatRoughness: 0.25, emissive: '#ff1a08', emissiveIntensity: 0 });
  x: number;
  /** Under lights the stumps have LEDs in them. */
  lit = false;
  constructor(x: number) {
    this.x = x;
    // Varnished wood; the bails and stumps light up when broken in a day-night match.
    const wood = this.wood;
    for (let i = 0; i < 3; i++) {
      const m = new THREE.Mesh(stumpShape(), wood);
      m.castShadow = true;
      this.stumps.push(m); this.group.add(m);
    }
    for (let i = 0; i < 2; i++) {
      const m = new THREE.Mesh(bailShape(), wood);
      m.castShadow = true;
      this.bails.push(m); this.group.add(m);
    }
    this.rest();
  }
  /** Put a unit-tall piece between its foot `a` and its top `b`. */
  private place(m: THREE.Mesh, a: V3, b: V3) {
    const d = b.clone().sub(a);
    const len = d.length() || 1e-6;
    m.position.copy(a).add(b).multiplyScalar(0.5);
    m.quaternion.setFromUnitVectors(Y_AXIS, d.divideScalar(len));
    m.scale.set(1, len, 1);
  }
  /** Standing, bails on. */
  rest() {
    const h = PITCH.stumpsHeight;
    this.wood.emissiveIntensity = 0;
    STUMP_Y.forEach((y, i) => this.place(this.stumps[i], V(this.x, y, 0), V(this.x, y, h)));
    BAIL_Y.forEach((y, i) => this.place(this.bails[i], V(this.x, y - 0.054, h + 0.008), V(this.x, y + 0.054, h + 0.008)));
  }
  /** From the engine's stump simulation. */
  setFrame(stumps: { a: { x: number; y: number; z: number }; b: { x: number; y: number; z: number } }[], bails: { a: { x: number; y: number; z: number }; b: { x: number; y: number; z: number } }[]) {
    this.wood.emissiveIntensity = this.lit ? 3.4 : 0;
    stumps.forEach((s, i) => this.stumps[i] && this.place(this.stumps[i], V(s.a.x, s.a.y, s.a.z), V(s.b.x, s.b.y, s.b.z)));
    bails.forEach((s, i) => this.bails[i] && this.place(this.bails[i], V(s.a.x, s.a.y, s.a.z), V(s.b.x, s.b.y, s.b.z)));
  }
  /** Broken by a throw: the bails jump and a stump rocks back (dt seconds after the hit, dir = the way the ball was going). */
  broken(dt: number, dirX: number) {
    const h = PITCH.stumpsHeight;
    const lean = Math.min(0.5, dt * 3) * dirX;
    this.wood.emissiveIntensity = this.lit ? 3.4 : 0;
    STUMP_Y.forEach((y, i) => {
      const l = i === 1 ? lean : lean * 0.25;
      this.place(this.stumps[i], V(this.x, y, 0), V(this.x + Math.sin(l) * h, y, Math.cos(l) * h));
    });
    BAIL_Y.forEach((y, i) => {
      const vx = dirX * (1.6 + i * 0.7), vy = (i ? 1 : -1) * 0.9, vz = 2.6 + i * 0.5;
      const z = Math.max(0.012, h + vz * dt - 4.9 * dt * dt);
      const land = z <= 0.012;
      const tt = land ? (vz + Math.sqrt(vz * vz + 19.6 * h)) / 9.81 : dt;
      const c = V(this.x + vx * tt, y + vy * tt, z);
      const spin = land ? 1.2 : dt * 9;
      const d = V(Math.sin(spin) * 0.054, Math.cos(spin) * 0.054, land ? 0 : Math.sin(spin * 0.7) * 0.02);
      this.place(this.bails[i], c.clone().sub(d), c.clone().add(d));
    });
  }
}

// ---------------------------------------------------------------- figures
/** The body points a figure is posed from. */
export interface Pose {
  pelvis: V3; chest: V3; head: V3;
  handL: V3; handR: V3; footL: V3; footR: V3;
  /** Unit vector the body faces along (horizontal). */
  fwd: V3;
  /** Which way the hips and feet point, when they lag the shoulders (default: `fwd`). */
  hips?: V3;
  /** Which way the head is turned (default: `fwd`). */
  look?: V3;
  /** Down on the back knee: which foot (the sweep). */
  kneel?: { foot: 'L' | 'R'; k: number };
  /** How far each heel is up (1 = right up on the toe; negative = toe up, landing on the heel). Default flat. */
  heelL?: number; heelR?: number;
  /** Which way each foot points, when it's planted at an angle to the hips (default: with the hips). */
  toeL?: V3; toeR?: V3;
}

/** A raised heel swings the ankle up and over the ball of the foot. */
const HEEL_MAX = 0.95;
const heelLift = (k: number, h: number) => (k > 0 ? { up: 0.14 * h * Math.sin(k * HEEL_MAX), on: 0.14 * h * (1 - Math.cos(k * HEEL_MAX)) } : { up: 0, on: 0 });
const toeDir = (p: Pose, hipAcross: V3, sg: number) => (sg > 0 ? p.toeL : p.toeR)?.clone() ?? (p.hips ?? p.fwd).clone().addScaledVector(hipAcross, sg * 0.18).setZ(0).normalize();

/** Turn from one horizontal direction to another the short way round, without shrinking through the middle. */
export function turn(a: V3, b: V3, k: number): V3 {
  const from = Math.atan2(a.y, a.x);
  const d = Math.atan2(a.x * b.y - a.y * b.x, a.x * b.x + a.y * b.y);
  return V(Math.cos(from + d * k), Math.sin(from + d * k), 0);
}

const mixN = (a: number, b: number, k: number) => a + (b - a) * k;

export function mixPose(a: Pose, b: Pose, k: number): Pose {
  const q = clamp01(k);
  if (q <= 0) return a;
  if (q >= 1) return b;
  return {
    pelvis: mixV(a.pelvis, b.pelvis, q), chest: mixV(a.chest, b.chest, q), head: mixV(a.head, b.head, q),
    handL: mixV(a.handL, b.handL, q), handR: mixV(a.handR, b.handR, q),
    footL: mixV(a.footL, b.footL, q), footR: mixV(a.footR, b.footR, q),
    fwd: turn(a.fwd, b.fwd, q),
    hips: a.hips || b.hips ? turn(a.hips ?? a.fwd, b.hips ?? b.fwd, q) : undefined,
    look: a.look || b.look ? turn(a.look ?? a.fwd, b.look ?? b.fwd, q) : undefined,
    heelL: mixN(a.heelL ?? 0, b.heelL ?? 0, q), heelR: mixN(a.heelR ?? 0, b.heelR ?? 0, q),
    toeL: a.toeL && b.toeL ? turn(a.toeL, b.toeL, q) : a.toeL ?? b.toeL, toeR: a.toeR && b.toeR ? turn(a.toeR, b.toeR, q) : a.toeR ?? b.toeR,
    kneel: a.kneel ? { foot: a.kneel.foot, k: a.kneel.k * (1 - q) } : b.kneel ? { foot: b.kneel.foot, k: b.kneel.k * q } : undefined,
  };
}

/** The left-hand side of a body facing `fwd`. */
export const leftOf = (fwd: V3) => UP.clone().cross(fwd).normalize();

/** Standing, with an optional crouch (0..1) and the hands cupped ready in front (0..1). */
export function standPose(base: V3, fwd: V3, h = 1, crouch = 0, ready = 0): Pose {
  const s = leftOf(fwd);
  const pelvis = base.clone().addScaledVector(UP, (0.95 - 0.3 * crouch) * h).addScaledVector(fwd, -0.14 * crouch);
  const chest = pelvis.clone().addScaledVector(UP, (0.5 - 0.12 * crouch) * h).addScaledVector(fwd, 0.36 * crouch * h);
  const head = chest.clone().addScaledVector(UP, 0.25 * h).addScaledVector(fwd, 0.04 + 0.08 * crouch);
  const spread = 0.11 + 0.13 * crouch;
  const relaxed = (sg: number) => chest.clone().addScaledVector(s, sg * 0.25).addScaledVector(UP, -0.57 * h).addScaledVector(fwd, 0.04);
  const cupped = (sg: number) => pelvis.clone().addScaledVector(s, sg * 0.13).addScaledVector(fwd, 0.42).addScaledVector(UP, 0.02);
  return {
    pelvis, chest, head,
    handL: mixV(relaxed(1), cupped(1), ready), handR: mixV(relaxed(-1), cupped(-1), ready),
    footL: base.clone().addScaledVector(s, spread), footR: base.clone().addScaledVector(s, -spread),
    fwd: fwd.clone(),
  };
}

/** Running: `phase` advances 2π for every two strides; `lean` is how hard they're going. */
export function runPose(base: V3, fwd: V3, h: number, phase: number, lean = 1): Pose {
  const s = leftOf(fwd);
  const sw = Math.sin(phase), cw = Math.cos(phase);
  const stride = 0.4 * lean + 0.12;
  const pelvis = base.clone().addScaledVector(UP, (0.92 + 0.035 * Math.abs(cw)) * h).addScaledVector(fwd, 0.04);
  const chest = pelvis.clone().addScaledVector(UP, 0.48 * h).addScaledVector(fwd, 0.1 + 0.1 * lean);
  const head = chest.clone().addScaledVector(UP, 0.25 * h).addScaledVector(fwd, 0.07);
  const foot = (sg: number, a: number, lift: number) => base.clone().addScaledVector(s, sg * 0.09).addScaledVector(fwd, a * stride).addScaledVector(UP, 0.02 + 0.24 * lean * Math.max(0, lift));
  const hand = (sg: number, a: number) => chest.clone().addScaledVector(s, sg * 0.25).addScaledVector(fwd, a * 0.3 * lean).addScaledVector(UP, -0.34 + 0.12 * Math.abs(a));
  return { pelvis, chest, head, handL: hand(1, -sw), handR: hand(-1, sw), footL: foot(1, sw, cw), footR: foot(-1, -sw, -cw), fwd: fwd.clone() };
}

/** Two-bone IK: the middle joint for a limb from `root` to `tip`, bending toward `pole`. Moves `tip` in if it's out of reach. */
function bend(root: V3, tip: V3, l1: number, l2: number, pole: V3): V3 {
  const d = tip.clone().sub(root);
  let len = d.length();
  const max = (l1 + l2) * 0.999;
  if (len > max) { d.multiplyScalar(max / len); tip.copy(root).add(d); len = max; }
  if (len < 1e-4) return root.clone().addScaledVector(pole, l1);
  const dir = d.clone().divideScalar(len);
  const cosA = clamp01(((l1 * l1 + len * len - l2 * l2) / (2 * l1 * len) + 1) / 2) * 2 - 1;
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
  const perp = pole.clone().addScaledVector(dir, -pole.dot(dir));
  if (perp.lengthSq() < 1e-6) perp.set(dir.y, -dir.x, 0);
  perp.normalize();
  return root.clone().addScaledVector(dir, l1 * cosA).addScaledVector(perp, l1 * sinA);
}

/** Every joint of a posed figure: index 0 of `side` is the left. */
export interface Joints {
  up: V3; across: V3; front: V3; hipAcross: V3; hipFront: V3;
  side: { shoulder: V3; elbow: V3; wrist: V3; hip: V3; knee: V3; ankle: V3 }[];
}
export function jointsOf(p: Pose, h: number): Joints {
  const spine = p.chest.clone().sub(p.pelvis);
  const up = spine.divideScalar(spine.length() || 1e-6);
  const frame = (fwd: V3) => {
    const s = leftOf(fwd);
    const across = s.addScaledVector(up, -s.dot(up)).normalize();
    return { across, front: across.clone().cross(up) };
  };
  const { across, front } = frame(p.fwd);
  const { across: hipAcross, front: hipFront } = p.hips ? frame(p.hips) : { across, front };
  const side = [1, -1].map((sg) => {
    const shoulder = p.chest.clone().addScaledVector(across, sg * 0.2 * h).addScaledVector(up, -0.04);
    const wrist = (sg > 0 ? p.handL : p.handR).clone();
    const elbow = bend(shoulder, wrist, 0.3 * h, 0.28 * h, UP.clone().multiplyScalar(-0.7).addScaledVector(across, sg * 0.5).addScaledVector(front, -0.35));
    const hip = p.pelvis.clone().addScaledVector(hipAcross, sg * 0.1 * h);
    const ankle = (sg > 0 ? p.footL : p.footR).clone().addScaledVector(UP, 0.07);
    const heel = (sg > 0 ? p.heelL : p.heelR) ?? 0;
    if (heel > 0) { const r = heelLift(heel, h); ankle.addScaledVector(UP, r.up).addScaledVector(toeDir(p, hipAcross, sg), r.on); }
    const kneePole = hipFront.clone().addScaledVector(hipAcross, sg * 0.15);
    // The knee follows the foot as much as the hip.
    const toe = sg > 0 ? p.toeL : p.toeR;
    if (toe) kneePole.add(toe);
    if (p.kneel && p.kneel.foot === (sg > 0 ? 'L' : 'R')) kneePole.addScaledVector(UP, -2.5 * p.kneel.k);
    const knee = bend(hip, ankle, 0.46 * h, 0.45 * h, kneePole);
    return { shoulder, elbow, wrist, hip, knee, ankle };
  });
  return { up, across, front, hipAcross, hipFront, side };
}

export interface Kit {
  shirt: string; trousers: string; skin: string;
  /** Cap or helmet colour; a helmet has a grille. */
  hat?: string; helmet?: boolean; widebrim?: boolean;
  pads?: boolean;
  /** Glove colour (batting or keeping gloves). */
  gloves?: string; bigGloves?: boolean;
  height?: number;
}

const SKINS = ['#e8c4a0', '#d9a77e', '#c68e63', '#a8744c', '#8a5a3a', '#f0d2b4'];
export function skinFor(name: string): string {
  let hsh = 0;
  for (let i = 0; i < name.length; i++) hsh = (hsh * 31 + name.charCodeAt(i)) >>> 0;
  return SKINS[hsh % SKINS.length];
}

// ---------------------------------------------------------------- the rig
// Each figure is a skinned mesh: one smooth body over a skeleton of ten bones
// (torso, neck, and two bones in each arm and leg) and five rigid ones for the
// hands, feet and head. The replay poses the body
// from a handful of points (pelvis, chest, head, hands, feet); inverse
// kinematics finds the elbows and knees, and every bone is then set from the
// two joints it spans. Skin near a joint is shared between the two bones that
// meet there, so knees, elbows, hips and shoulders bend smoothly instead of
// showing the seams of separate pieces.

type BoneName = 'torso' | 'neck' | 'uaL' | 'faL' | 'thL' | 'shL' | 'uaR' | 'faR' | 'thR' | 'shR';
const BONES: BoneName[] = ['torso', 'neck', 'uaL', 'faL', 'thL', 'shL', 'uaR', 'faR', 'thR', 'shR'];
const BI = Object.fromEntries(BONES.map((b, i) => [b, i])) as Record<BoneName, number>;
/** Rest lengths (h = 1), matching the inverse-kinematics limb lengths. */
const REST_LEN: Record<BoneName, number> = { torso: 0.5, neck: 0.25, uaL: 0.3, faL: 0.28, thL: 0.46, shL: 0.45, uaR: 0.3, faR: 0.28, thR: 0.46, shR: 0.45 };
const PARENT: Partial<Record<BoneName, BoneName>> = { uaL: 'torso', uaR: 'torso', faL: 'uaL', faR: 'uaR', thL: 'torso', thR: 'torso', shL: 'thL', shR: 'thR', neck: 'torso' };
const CHILD: Partial<Record<BoneName, BoneName>> = { uaL: 'faL', uaR: 'faR', thL: 'shL', thR: 'shR' };

const tmpM = new THREE.Matrix4();
/** A bone's transform: at `a`, its Y axis along a→b (stretched to fit), X toward `ref` (across the body), thickness by `h`. */
function boneMatrix(out: THREE.Matrix4, a: V3, b: V3, ref: V3, rest: number, h: number, alt: V3): THREE.Matrix4 {
  const y = b.clone().sub(a);
  const len = y.length() || 1e-6;
  y.divideScalar(len);
  let x = ref.clone().addScaledVector(y, -ref.dot(y));
  if (x.lengthSq() < 0.02) x = alt.clone().addScaledVector(y, -alt.dot(y));
  x.normalize();
  const z = x.clone().cross(y);
  out.makeBasis(x, y, z);
  out.scale(V(h, len / rest, h));
  out.setPosition(a);
  return out;
}

/** The rest pose (h = 1): standing at the origin facing +x, left along +y, z up. */
function restJoints() {
  const pelvis = V(0, 0, 0.95), chest = V(0, 0, 1.45), head = V(0, 0, 1.7);
  const j: Record<string, V3> = { pelvis, chest, head };
  for (const [sd, sg] of [['L', 1], ['R', -1]] as const) {
    j[`sh${sd}`] = V(0, sg * 0.2, 1.41); j[`el${sd}`] = V(0.02, sg * 0.21, 1.11); j[`wr${sd}`] = V(0.05, sg * 0.21, 0.835);
    j[`hip${sd}`] = V(0, sg * 0.1, 0.95); j[`kn${sd}`] = V(0.01, sg * 0.1, 0.49); j[`an${sd}`] = V(0, sg * 0.1, 0.04);
  }
  return j;
}
function segOf(bone: BoneName, j: Record<string, V3>): [V3, V3] {
  const sd = bone.slice(-1);
  switch (bone) {
    case 'torso': return [j.pelvis, j.chest];
    case 'neck': return [j.chest, j.head];
    default: {
      const k = bone.slice(0, 2);
      return k === 'ua' ? [j[`sh${sd}`], j[`el${sd}`]] : k === 'fa' ? [j[`el${sd}`], j[`wr${sd}`]] : k === 'th' ? [j[`hip${sd}`], j[`kn${sd}`]] : [j[`kn${sd}`], j[`an${sd}`]];
    }
  }
}
const ACROSS0 = V(0, 1, 0), FRONT0 = V(1, 0, 0);
let restCache: { mats: THREE.Matrix4[]; inv: THREE.Matrix4[] } | null = null;
function rest() {
  if (restCache) return restCache;
  const j = restJoints();
  const mats = BONES.map((b) => { const [a, c] = segOf(b, j); return boneMatrix(new THREE.Matrix4(), a, c, ACROSS0, REST_LEN[b], 1, FRONT0); });
  restCache = { mats, inv: mats.map((m) => m.clone().invert()) };
  return restCache;
}

// ---------------------------------------------------------------- the body's surfaces
// A figure is drawn in a few layers, one material each: cloth, skin, padded
// gear and, for batters, the helmet's shell and steel. Colours are painted on
// the vertices, so every figure shares the same materials, and hands, shoes and
// headgear ride on bones of their own, so each layer is a single draw.
type Layer = 'cloth' | 'skin' | 'gear' | 'shell' | 'steel';
const RIGID = ['handL', 'handR', 'footL', 'footR', 'head'] as const;
const rigidBone = (n: (typeof RIGID)[number]) => BONES.length + RIGID.indexOf(n);

function layerMaterial(layer: Layer, skin: string): THREE.Material {
  return once(`m-${layer}${layer === 'skin' ? skin : ''}`, () => {
    switch (layer) {
      case 'cloth': return new THREE.MeshStandardMaterial({ ...clothMaps(), vertexColors: true, side: THREE.DoubleSide });
      case 'skin': return new THREE.MeshPhysicalMaterial({ ...skinMaps(skin), sheen: 0.25, sheenRoughness: 0.5, sheenColor: new THREE.Color('#ff9a78') });
      case 'gear': return new THREE.MeshStandardMaterial({ ...leatherMaps(), vertexColors: true });
      case 'shell': return new THREE.MeshPhysicalMaterial({ ...shellMaps(), vertexColors: true, clearcoat: 0.9, clearcoatRoughness: 0.12, side: THREE.DoubleSide });
      default: return new THREE.MeshStandardMaterial({ ...shellMaps(), color: '#9aa1a8', metalness: 0.9 });
    }
  });
}

type Weight = [bone: number, w: number];
/** Hang a shape on bones: `at` gives each vertex's weights (all on one bone if it's a number), and paint it one colour. */
function rig(g0: THREE.BufferGeometry, at: number | Weight[][], colour: string): THREE.BufferGeometry {
  const g = g0.clone(), n = g.getAttribute('position').count;
  const si = new Uint16Array(n * 4), sw = new Float32Array(n * 4), col = new Float32Array(n * 3), c = new THREE.Color(colour);
  for (let i = 0; i < n; i++) {
    (typeof at === 'number' ? [[at, 1] as Weight] : at[i]).forEach(([b, w], k) => { si[i * 4 + k] = b; sw[i * 4 + k] = w; });
    c.toArray(col, i * 3);
  }
  g.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  if (!g.index) g.setIndex(Array.from({ length: n }, (_, i) => i));
  return g;
}

/** One ring of a limb: `s` along it (0 to 1 is the first bone, 1 to 2 the second), half-widths across and front-to-back, and an offset to the front. */
type Ring = [s: number, rx: number, rz: number, front?: number];
/** The ring at `s`, eased between the ones given. */
function ringAt(rings: Ring[], s: number): [number, number, number] {
  let i = 0;
  while (i < rings.length - 2 && rings[i + 1][0] < s) i++;
  const a = rings[i], b = rings[i + 1], k = smooth((s - a[0]) / (b[0] - a[0] || 1));
  const m = (n: 1 | 2 | 3) => (a[n] ?? 0) + ((b[n] ?? 0) - (a[n] ?? 0)) * k;
  return [m(1), m(2), m(3)];
}
interface LimbOpts { colour: string; rows?: number; segs?: number; tiles?: number; folds?: number; skin?: boolean }
/**
 * One smooth sleeve of skin or cloth over one bone or two, built in the rest
 * pose. Near each joint it is shared by the bones that meet there, so elbows,
 * knees, hips and shoulders bend without seams. `folds` pushes creases into it.
 */
function limb(bones: [BoneName, BoneName?], rings: Ring[], o: LimbOpts): THREE.BufferGeometry {
  const { mats } = rest(), [A, B] = bones, parent = PARENT[A];
  const s0 = rings[0][0], s1 = rings[rings.length - 1][0];
  const weights: Weight[][] = [], off = new THREE.Vector3();
  const segs = Math.round((o.segs ?? 16) * (LITE ? 0.7 : 1)), rows = Math.round((o.rows ?? 14) * (LITE ? 0.7 : 1));
  const g = grid(segs, rows, (u, v, p) => {
    const s = s0 + (s1 - s0) * v, [rx, rz, front] = ringAt(rings, s), a = u * Math.PI * 2;
    const second = B !== undefined && s > 1, bone = second ? B : A;
    p.set(Math.sin(a) * rx, (second ? s - 1 : s) * REST_LEN[bone], Math.cos(a) * rz + front).applyMatrix4(mats[BI[bone]]);
    if (o.folds) {
      // Creases gather at the joints and hems.
      const near = 0.55 + 0.9 * Math.exp(-(((s - 1) / 0.22) ** 2)) + 0.4 * Math.exp(-(((s - s1) / 0.2) ** 2));
      off.set(Math.sin(a), 0, Math.cos(a)).transformDirection(mats[BI[bone]]).multiplyScalar(noise3(p.x * 11 + 3, p.y * 11, p.z * 26) * o.folds * near);
      p.add(off);
    }
    const w: Weight[] = [];
    const wB = B === undefined ? 0 : smooth((s - 0.8) / 0.4);
    const wP = parent && s < 0.22 ? 0.5 * (1 - smooth(Math.max(0, s) / 0.22)) + (s < 0 ? Math.min(0.4, -s * 2) : 0) : 0;
    w.push([BI[A], 1 - wB - wP]);
    if (wB) w.push([BI[B!], wB]);
    if (wP) w.push([BI[parent!], wP]);
    weights.push(w);
  }, { closed: true, uv: (u, v) => [u * (o.tiles ?? 1), o.skin ? 0.02 + v * (SKIN_STRIP - 0.04) : v * (o.tiles ?? 1) * 0.9] });
  return rig(g, weights, o.colour);
}

/** A batting pad: canes down the front, knee rolls and a top hat, wrapped round the shin and rigid. */
function pad(bone: BoneName, colour: string): THREE.BufferGeometry[] {
  const M = rest().mats[BI[bone]], b = BI[bone];
  const outer: Ring[] = [[-0.36, 0.05, 0.04, 0.05], [-0.3, 0.07, 0.055, 0.045], [-0.08, 0.082, 0.07, 0.03], [0.1, 0.082, 0.072, 0.024], [0.6, 0.074, 0.066, 0.016], [0.95, 0.066, 0.062, 0.02], [1.06, 0.056, 0.05, 0.034]];
  const body = grid(LITE ? 30 : 42, LITE ? 16 : 24, (u, v, p) => {
    // Round the outside of the pad, then back along the inside.
    const out = u < 0.7, k = out ? u / 0.7 : (1 - u) / 0.3, a = (k - 0.5) * 2 * 2.05;
    const t = -0.36 + 1.42 * v, [rx, rz, front] = ringAt(outer, t);
    const cane = out && t > 0.14 ? 0.008 * Math.abs(Math.cos(a * 3.4)) ** 0.6 : 0;
    const rolls = out && t > -0.14 && t <= 0.14 ? 0.01 * Math.abs(Math.sin(((t + 0.14) / 0.28) * Math.PI * 3)) : 0;
    const q = out ? 0.004 + cane + rolls : -0.007;
    p.set(Math.sin(a) * (rx + q), t * 0.45, Math.cos(a) * (rz + q) + front).applyMatrix4(M);
  }, { closed: true, uv: (u, v) => [u * 2, v * 2] });
  const strap = (t: number) => grid(18, 2, (u, v, p) => {
    const a = 1.95 + u * (Math.PI * 2 - 3.9), [rx, rz, f] = ringAt(outer, t);
    p.set(Math.sin(a) * (rx - 0.004), (t + (v - 0.5) * 0.09) * 0.45, Math.cos(a) * (rz - 0.004) + f).applyMatrix4(M);
  });
  return [rig(body, b, colour), ...[0.2, 0.5, 0.85].map((t) => rig(strap(t), b, '#3b4048'))];
}

const hairOf = (skin: string) => (['#17110d', '#2a1c12', '#5a3b22', '#8a6236'])[skin === '#f0d2b4' ? 3 : skin === '#e8c4a0' ? 2 : skin === '#d9a77e' ? 1 : 0];

/** Every layer of a figure in this kit, made once per kit. */
export function layersFor(kit: Kit): Partial<Record<Layer, THREE.BufferGeometry>> {
  const key = `kit|${kit.shirt}|${kit.trousers}|${hairOf(kit.skin)}|${kit.hat}|${kit.helmet}|${kit.widebrim}|${kit.pads}|${kit.gloves}|${kit.bigGloves}`;
  return once(key, () => {
    const L: Record<Layer, THREE.BufferGeometry[]> = { cloth: [], skin: [], gear: [], shell: [], steel: [] };
    const { shirt, trousers } = kit, trim = kit.hat && !kit.widebrim ? kit.hat : shirt;
    const both = <T>(f: (sd: 'L' | 'R') => T) => [f('L'), f('R')];
    // Shirt: worn over the waistband, with a hem that flares, short sleeves and a collar.
    L.cloth.push(limb(['torso'], [[-0.1, 0.15, 0.1], [-0.085, 0.186, 0.134], [0.1, 0.176, 0.126], [0.3, 0.162, 0.114], [0.58, 0.182, 0.12, 0.006], [0.82, 0.204, 0.124, 0.008], [0.93, 0.205, 0.114], [1.02, 0.175, 0.098], [1.11, 0.105, 0.078], [1.16, 0.05, 0.05]], { colour: shirt, rows: 26, segs: 28, tiles: 2, folds: 0.006 }));
    L.cloth.push(...both((sd) => limb([`ua${sd}` as BoneName], [[-0.19, 0.001, 0.001], [-0.17, 0.034, 0.034], [-0.1, 0.06, 0.06], [0.06, 0.071, 0.069], [0.4, 0.063, 0.062], [0.84, 0.061, 0.06], [0.85, 0.04, 0.04]], { colour: shirt, rows: 14, folds: 0.004 })));
    L.cloth.push(...both((sd) => limb([`ua${sd}` as BoneName], [[0.775, 0.05, 0.05], [0.78, 0.0645, 0.0635], [0.862, 0.0645, 0.0635], [0.865, 0.044, 0.044]], { colour: trim, rows: 6 })));
    L.cloth.push(limb(['torso'], [[1.05, 0.12, 0.08], [1.055, 0.168, 0.102], [1.13, 0.112, 0.092, 0.004], [1.21, 0.078, 0.076, 0.006], [1.215, 0.058, 0.058, 0.004]], { colour: trim, rows: 9, segs: 24 }));
    // Trousers: hips, and legs that run in one piece from hip to ankle.
    L.cloth.push(limb(['torso'], [[-0.26, 0.05, 0.05], [-0.2, 0.12, 0.095], [-0.08, 0.17, 0.12], [0.06, 0.168, 0.118]], { colour: trousers, rows: 8, segs: 24, tiles: 2 }));
    L.cloth.push(...both((sd) => limb([`th${sd}` as BoneName, `sh${sd}` as BoneName], [[-0.14, 0.07, 0.08], [0, 0.098, 0.106, -0.004], [0.45, 0.086, 0.092], [0.9, 0.068, 0.072], [1.05, 0.066, 0.07], [1.35, 0.066, 0.072, -0.01], [1.7, 0.058, 0.06, -0.006], [1.97, 0.06, 0.064], [1.98, 0.04, 0.04]], { colour: trousers, rows: 28, folds: 0.006 })));
    // Skin: neck, arms from under the sleeve to the wrist, and the head.
    L.skin.push(limb(['neck'], [[-0.2, 0.08, 0.07, -0.004], [0.1, 0.068, 0.066, -0.004], [0.42, 0.061, 0.064, -0.006], [0.72, 0.056, 0.06, -0.004]], { colour: '#fff', rows: 6, skin: true }));
    L.skin.push(...both((sd) => limb([`ua${sd}` as BoneName, `fa${sd}` as BoneName], [[0.5, 0.045, 0.046], [0.9, 0.041, 0.042], [1.05, 0.042, 0.042], [1.25, 0.045, 0.043], [1.65, 0.035, 0.032], [2.0, 0.029, 0.025], [2.05, 0.02, 0.018]], { colour: '#fff', rows: 18, segs: 14, skin: true })));
    L.skin.push(rig(headShape(), rigidBone('head'), '#fff'));
    if (!kit.widebrim || kit.hat) L.cloth.push(rig(hairShape(), rigidBone('head'), hairOf(kit.skin)));
    // Hands (a bare hand is mirrored so the thumbs point the same way in), and shoes.
    const scale = kit.bigGloves ? 1.2 : 1;
    for (const [i, bone] of (['handL', 'handR'] as const).entries()) {
      const g = handShape(kit.gloves ? (kit.bigGloves ? 'keeping' : 'batting') : 'bare').clone();
      if (!i) { g.scale(-1, 1, 1); flip(g); }
      g.scale(scale, scale, scale);
      if (kit.gloves) L.gear.push(rig(g, rigidBone(bone), kit.gloves));
      else { const uv = g.getAttribute('uv') as THREE.BufferAttribute; for (let k = 0; k < uv.count; k++) uv.setY(k, 0.02 + Math.abs(uv.getY(k) % 1) * (SKIN_STRIP - 0.04)); L.skin.push(rig(g, rigidBone(bone), '#fff')); }
    }
    for (const bone of ['footL', 'footR'] as const) {
      L.gear.push(rig(shoeShape(), rigidBone(bone), '#f4f2ec'), rig(soleShape(), rigidBone(bone), '#8b9298'));
      // A flash of team colour on each side of the shoe.
      for (const s of [-1, 1]) L.gear.push(rig(blob(0.003, 0.008, 0.045, 0.7, 0, 8).rotateX(-0.35).translate(s * 0.0455, 0.042, 0.05), rigidBone(bone), trim === shirt ? '#4a5058' : trim));
    }
    if (kit.pads) L.gear.push(...both((sd) => pad(`sh${sd}` as BoneName, '#f7f5ec')).flat());
    if (kit.hat) {
      if (kit.helmet) { L.shell.push(rig(helmetShape(), rigidBone('head'), kit.hat)); L.steel.push(rig(grilleShape(), rigidBone('head'), '#fff')); }
      else L.cloth.push(rig(kit.widebrim ? sunhatShape() : capShape(), rigidBone('head'), kit.hat));
    }
    return Object.fromEntries(Object.entries(L).filter(([, gs]) => gs.length).map(([k, gs]) => [k, mergeGeometries(gs)!]));
  });
}
/** Turn a mirrored shape the right way out again. */
function flip(g: THREE.BufferGeometry) {
  if (!g.index) g.setIndex(Array.from({ length: g.getAttribute('position').count }, (_, i) => i));
  const ix = g.index!;
  for (let i = 0; i < ix.count; i += 3) { const a = ix.getX(i + 1); ix.setX(i + 1, ix.getX(i + 2)); ix.setX(i + 2, a); }
}

const blobMat = () => once('m-blob', () => new THREE.MeshBasicMaterial({ color: '#000', transparent: true, opacity: 0.26, depthWrite: false }));

export class Figure {
  group = new THREE.Group();
  h: number;
  shadow: THREE.Mesh;
  private bones: THREE.Bone[];
  private hands: THREE.Object3D[];
  private feet: THREE.Object3D[];
  private headG: THREE.Object3D;
  private skeleton: THREE.Skeleton;
  private m4 = new THREE.Matrix4();

  constructor(kit: Kit) {
    this.h = kit.height ?? 1;
    this.bones = [...BONES, ...RIGID].map(() => new THREE.Bone());
    this.group.add(...this.bones);
    const [handL, handR, footL, footR, head] = this.bones.slice(BONES.length);
    this.hands = [handL, handR]; this.feet = [footL, footR]; this.headG = head;
    this.skeleton = new THREE.Skeleton(this.bones, [...rest().inv.map((m) => m.clone()), ...RIGID.map(() => new THREE.Matrix4())]);
    for (const [layer, geo] of Object.entries(layersFor(kit)) as [Layer, THREE.BufferGeometry][]) {
      const mesh = new THREE.SkinnedMesh(geo, layerMaterial(layer, kit.skin));
      mesh.bind(this.skeleton, new THREE.Matrix4());
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false; // the replay culls whole figures
      this.group.add(mesh);
    }
    // A soft blob on the grass for when the figure is outside the sun's shadow map.
    this.shadow = new THREE.Mesh(once('g-blob', () => new THREE.CircleGeometry(0.42, 16)), blobMat());
    this.shadow.position.z = 0.02;
    this.group.add(this.shadow);
  }
  /** Free what isn't shared with other figures. */
  dispose() { this.skeleton.dispose(); }

  private setBone(name: BoneName, a: V3, b: V3, ref: V3, alt: V3) {
    const bone = this.bones[BI[name]];
    boneMatrix(this.m4, a, b, ref, REST_LEN[name], this.h, alt);
    this.m4.decompose(bone.position, bone.quaternion, bone.scale);
  }

  /** Pose the figure. Returns where the hands ended up (after reach limits). */
  set(p: Pose): { handL: V3; handR: V3 } {
    const h = this.h;
    const J = jointsOf(p, h);
    const { up, across, front, hipAcross, hipFront } = J;
    this.setBone('torso', p.pelvis, p.chest, across, front);
    this.setBone('neck', p.chest, p.head, across, front);
    [1, -1].forEach((sg, i) => {
      const sd = i ? 'R' : 'L';
      const { shoulder, elbow, wrist, hip, knee, ankle } = J.side[i];
      // Arms: shoulder to elbow to wrist.
      this.setBone(`ua${sd}` as BoneName, shoulder, elbow, across, front);
      this.setBone(`fa${sd}` as BoneName, elbow, wrist, across, front);
      // The hand follows the forearm.
      const fa = wrist.clone().sub(elbow).normalize();
      const hx = across.clone().addScaledVector(fa, -across.dot(fa));
      if (hx.lengthSq() < 0.02) hx.copy(front).addScaledVector(fa, -front.dot(fa));
      hx.normalize();
      this.m4.makeBasis(hx, fa.clone().negate(), hx.clone().cross(fa.clone().negate()));
      this.hands[i].quaternion.setFromRotationMatrix(this.m4);
      this.hands[i].position.copy(wrist).addScaledVector(fa, 0.02 * h);
      this.hands[i].scale.setScalar(h);
      // Legs: hip to knee to ankle.
      this.setBone(`th${sd}` as BoneName, hip, knee, hipAcross, hipFront);
      this.setBone(`sh${sd}` as BoneName, knee, ankle, hipAcross, hipFront);
      const tilt = ((sg > 0 ? p.heelL : p.heelR) ?? 0) * HEEL_MAX;
      const flatToe = toeDir(p, hipAcross, sg);
      const toe = flatToe.clone().multiplyScalar(Math.cos(tilt)).addScaledVector(UP, -Math.sin(tilt));
      const sole = UP.clone().multiplyScalar(Math.cos(tilt)).addScaledVector(flatToe, Math.sin(tilt));
      const f = this.feet[i];
      this.m4.makeBasis(sole.clone().cross(toe).normalize(), sole, toe);
      f.quaternion.setFromRotationMatrix(this.m4);
      f.position.copy(ankle).addScaledVector(sole, -0.07).addScaledVector(toe, 0.01);
      f.scale.setScalar(h);
    });
    // Head: mostly upright, turned the way the body faces.
    const hu = UP.clone().multiplyScalar(0.65).addScaledVector(up, 0.35).normalize();
    const look = p.look ?? p.fwd;
    const hf = look.clone().addScaledVector(hu, -look.dot(hu)).normalize();
    this.m4.makeBasis(hu.clone().cross(hf).normalize(), hu, hf);
    this.headG.quaternion.setFromRotationMatrix(this.m4);
    this.headG.position.copy(p.head);
    this.headG.scale.setScalar(h * 1.14);
    this.shadow.position.set(p.pelvis.x, p.pelvis.y, 0.02);
    return { handL: J.side[0].wrist, handR: J.side[1].wrist };
  }
}

/** A cricket bat: local -Y runs from the hands down to the toe. */
export class Bat {
  group = new THREE.Group();
  private m4 = new THREE.Matrix4();
  constructor() {
    const blade = new THREE.Mesh(bladeShape(), once('m-blade', () => new THREE.MeshPhysicalMaterial({ ...batMaps(), clearcoat: 0.25, clearcoatRoughness: 0.4 })));
    const handle = new THREE.Mesh(handleShape(), once('m-grip', () => new THREE.MeshStandardMaterial(gripMaps())));
    for (const m of [blade, handle]) { m.castShadow = m.receiveShadow = true; this.group.add(m); }
  }
  /** Hands at `hands`, toe along `dir`; the face turned toward `face` as far as it can be. */
  set(hands: V3, dir: V3, face: V3) {
    const y = dir.clone().normalize().negate();
    const z = face.clone().addScaledVector(y, -face.dot(y));
    if (z.lengthSq() < 1e-4) z.set(0, 1, 0).addScaledVector(y, -y.y);
    z.normalize();
    this.m4.makeBasis(y.clone().cross(z).normalize(), y, z);
    this.group.quaternion.setFromRotationMatrix(this.m4);
    this.group.position.copy(hands);
  }
}
