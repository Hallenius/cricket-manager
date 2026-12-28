// 3D replays in WebGL: any ball from the bowler's run-up to the finish, with
// a lit ground, shadows, jointed players, the engine's stump physics, Hawk-Eye
// for LBWs, a director that cuts between cameras, and a free camera.
import * as THREE from 'three';
import { BATTER_POPPING_X, BOWLER_POPPING_X, PITCH, ROUND_ROPE, type BallRecord, type Vec3 } from '../src/engine/index.ts';
import {
  type CameraName, type ReplayOptions, type ReplayView, type Timeline, CAMERA_LABELS, at, buildTimeline, dashX,
} from './replaytimeline.ts';
import {
  type Pose, type V3, Bat, Figure, UP, V, Wicket, X_END, MID, BOUNDARY, clamp01, leftOf, mixPose, mixV, runPose, skinFor, smooth, standPose,
  type Kit,
} from './scene3d.ts';
import { type Kick, type World, Dirt, buildWorld } from './world3d.ts';
import { Post } from './post3d.ts';
import { ballShape } from './procgeo.ts';
import { ballMaps } from './proctex.ts';
import { Swing, type SwingFrame } from './batswing.ts';
import { Replay2D } from './replay2d.ts';
import { ReplaySound } from './replaysound.ts';

const E = (p: Vec3) => V(p.x, p.y, p.z);
const WHITES = { shirt: '#f6f3ea', trousers: '#f0ede2' };
const STRIDE = (2 * Math.PI) / 2.7;

type Rig = 'broadcast' | 'side' | 'stumps' | 'aerial' | 'follow' | 'catch' | 'hawkeye' | 'runout' | 'free';
interface Shot { pos: V3; tgt: V3; fov: number; label: string }

interface FielderFig { name: string; fig: Figure; home: V3; fwd: V3; close: boolean; keeper: boolean; bowler: boolean; phase: number }

/** Reach both hands for a point: lean, bend for a low one, dive for one out of reach (k 0..1). */
function reach(p: Pose, target: V3, k: number): Pose {
  if (k <= 0) return p;
  const flat = V(target.x - p.pelvis.x, target.y - p.pelvis.y, 0);
  const gap = flat.length();
  const d = gap > 1e-3 ? flat.clone().divideScalar(gap) : p.fwd.clone();
  const s = leftOf(p.fwd);
  const low = clamp01((0.75 - target.z) / 0.6);
  const far = clamp01((gap - 0.75) / 0.5);
  const dive = far * k;
  const stoop = low * (1 - far) * k;
  const base = V(p.pelvis.x, p.pelvis.y, 0);
  const pelvis = p.pelvis.clone().addScaledVector(d, 0.55 * dive + 0.1 * stoop).setZ(p.pelvis.z - (0.55 * dive + 0.38 * stoop) * p.pelvis.z + (target.z > 1.9 ? 0.25 * k : 0));
  const lean = Math.min(0.4, gap) * k;
  const chest = p.chest.clone().addScaledVector(d, lean + 0.75 * dive + 0.3 * stoop);
  chest.z = p.chest.z - dive * (p.chest.z - Math.max(0.3, target.z + 0.05)) - stoop * 0.55 + (target.z > 1.9 ? 0.3 * k : 0);
  const head = chest.clone().add(p.head.clone().sub(p.chest)).addScaledVector(d, 0.12 * dive).addScaledVector(UP, -0.12 * dive);
  const hand = (sg: number) => mixV(sg > 0 ? p.handL : p.handR, target.clone().addScaledVector(s, sg * 0.05), k);
  const foot = (f: V3, sg: number) => mixV(f, base.clone().addScaledVector(d, -0.25).addScaledVector(s, sg * 0.1).setZ(0.3), dive);
  return { pelvis, chest, head, handL: hand(1), handR: hand(-1), footL: foot(p.footL, 1), footR: foot(p.footR, -1), fwd: p.fwd };
}

export class Replay3D implements ReplayView {
  camera: CameraName = 'auto';
  speed = 0.5;
  onTick?: (t: number, start: number, end: number) => void;
  onCamera?: (c: CameraName) => void;
  playing = false;
  /** Where the caption goes: [what happened, which camera]. */
  caption: [HTMLElement, HTMLElement] | null = null;

  private sound = new ReplaySound();
  private canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private world: World;
  private cam = new THREE.PerspectiveCamera(30, 16 / 9, 0.3, 1200);
  private dyn = new THREE.Group();
  private wickets: [Wicket, Wicket];
  private ballMesh: THREE.Mesh;
  private ballBlob: THREE.Mesh;
  private trail: THREE.Line;
  private tl: Timeline | null = null;
  private ball: BallRecord | null = null;
  private t = 0;
  private raf = 0;
  private last = 0;
  private fielders: FielderFig[] = [];
  private striker!: Figure;
  private nonStriker!: Figure;
  private umpire!: Figure;
  private bat = new Bat();
  private bat2 = new Bat();
  private hawk = new THREE.Group();
  private free = { yaw: 0, pitch: 0.25, dist: 18, focus: V(X_END - 2, 0, 0.8), set: false };
  private off = 1;
  private lastShot: Shot | null = null;
  // Per-ball numbers worked out once in load().
  private bw!: { rel: V3; bodyY: number; arm: number; h: number; speed: number; chestRel: V3; home: V3 };
  private bt!: { h: number; swing: Swing; lane: number };
  private nsLane = -1.5;
  private dirt = new Dirt();
  private post: Post;
  private watch: ResizeObserver;
  private frustum = new THREE.Frustum();
  /** How far the picture has been turned down to keep up: 0 is everything, 3 the least. */
  private easy = 0;
  private slow = 0;

  /** Can this browser draw it? */
  static supported(): boolean {
    try {
      const c = document.createElement('canvas');
      return !!(c.getContext('webgl2') || c.getContext('webgl'));
    } catch { return false; }
  }

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    // The lights are set low so that only lamps and glints reach the bloom; this brings the picture back up.
    this.renderer.toneMappingExposure = 1.5;
    this.world = buildWorld(this.renderer);
    this.post = new Post(this.renderer, this.world.scene, this.cam);
    this.cam.up.copy(UP);
    this.world.scene.add(this.dyn);
    this.wickets = [new Wicket(0), new Wicket(X_END)];
    this.world.scene.add(this.wickets[0].group, this.wickets[1].group);
    // The ball, a blob under it for height, and a fading trail.
    this.ballMesh = new THREE.Mesh(ballShape(0.036), new THREE.MeshPhysicalMaterial({ ...ballMaps(false), clearcoat: 0.5, clearcoatRoughness: 0.3 }));
    this.ballMesh.castShadow = true;
    this.ballBlob = new THREE.Mesh(new THREE.CircleGeometry(0.05, 12), new THREE.MeshBasicMaterial({ color: '#000', transparent: true, opacity: 0.35, depthWrite: false }));
    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(40 * 3), 3));
    tg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(40 * 4), 4));
    this.trail = new THREE.Line(tg, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false }));
    this.trail.frustumCulled = false;
    this.world.scene.add(this.ballMesh, this.ballBlob, this.trail, this.hawk, this.dirt.group);
    this.wireLook();
    // Redraw at the new size when the window (or the dialog) changes, even while paused.
    this.watch = new ResizeObserver(() => { if (!this.playing) this.draw(); });
    this.watch.observe(canvas);
  }

  // ---------------------------------------------------------------- loading a ball
  load(b: BallRecord, seed: number, opts: ReplayOptions = {}) {
    this.ball = b;
    const tl = this.tl = buildTimeline(b, seed);
    this.t = tl.startT;
    this.sound.load(b, tl);
    this.off = b.strikerHand === 'left' ? -1 : 1;
    this.world.setGround(opts.rope ?? ROUND_ROPE, opts.crowd);
    this.world.setWeather(opts.cloud ?? 0.3, b.light);
    // Pink with a dark seam in a day-night match.
    Object.assign(this.ballMesh.material, ballMaps(!!b.light));
    for (const w of this.wickets) w.lit = !!b.light;
    this.dirt.kicks = this.kicks(tl);
    this.free.set = false;
    this.lastShot = null;
    const [batCol, fieldCol] = opts.colours ?? ['#1f4e8c', '#1d6b47'];
    for (const f of [...this.fielders.map((q) => q.fig), this.striker, this.nonStriker, this.umpire]) f?.dispose();
    this.dyn.clear();
    for (const m of this.hawk.children as THREE.Mesh[]) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); }
    this.hawk.clear();
    this.wickets[0].rest(); this.wickets[1].rest();

    // The bowler's action is built backwards from the release point.
    const rel = E(b.delivery.samples[0]?.p ?? { x: BOWLER_POPPING_X + 0.25, y: 0.3, z: 2 });
    const sy = Math.sign(rel.y || 1);
    const bodyY = rel.y + (b.choice.wicket === 'around' ? -1 : 1) * sy * 0.24;
    const arm = Math.sign(rel.y - bodyY) || 1; // +1: the bowling shoulder is the left one
    const hB = Math.max(0.92, Math.min(1.1, rel.z / 2.0));
    const A = 0.6 * hB, th = (8 * Math.PI) / 180;
    const shoulder = rel.clone().sub(V(Math.sin(th) * A, 0, Math.cos(th) * A));
    const chestRel = shoulder.clone().sub(V(0, arm * 0.2 * hB, -0.04));
    const bowlerSpot = b.fielders.find((f) => f.bowler);
    this.bw = { rel, bodyY, arm, h: hB, speed: tl.spin ? 2.4 : 5.6, chestRel, home: bowlerSpot ? E(bowlerSpot.p) : V(rel.x + 2.5, bodyY, 0) };

    // Fielders.
    this.fielders = [];
    const batterAt = V(BATTER_POPPING_X, 0, 0);
    for (const f of b.fielders) {
      const who = f.player ?? f.name;
      const kit: Kit = { ...WHITES, skin: skinFor(who), hat: fieldCol, pads: f.keeper, gloves: f.keeper ? '#c9772e' : undefined, bigGloves: f.keeper, height: 0.96 + (who.length % 5) * 0.02 };
      const fig = new Figure(kit);
      const home = E(f.p).setZ(0);
      const fwd = batterAt.clone().sub(home).setZ(0).normalize();
      this.fielders.push({ name: f.name, fig, home, fwd, close: home.distanceTo(batterAt) < 17, keeper: f.keeper, bowler: f.bowler, phase: (who.length * 1.7) % 6 });
      this.dyn.add(fig.group);
    }
    // Batters and the umpire.
    const stance = b.shot.stance;
    const headBox = stance.find((s) => s.part === 'head');
    const hBat = headBox ? Math.max(0.9, Math.min(1.12, (headBox.z1 - headBox.z0) / 0.3)) : 1;
    const batKit: Kit = { ...WHITES, skin: skinFor(b.striker), hat: batCol, helmet: true, pads: true, gloves: '#f4f2ea', height: hBat };
    this.striker = new Figure(batKit);
    this.nonStriker = new Figure({ ...batKit, skin: skinFor(b.nonStriker ?? 'partner'), height: 1 });
    this.umpire = new Figure({ shirt: '#e9edf2', trousers: '#23272e', skin: skinFor('umpire'), hat: '#f3efe2', widebrim: true, height: 1 });
    this.dyn.add(this.striker.group, this.nonStriker.group, this.umpire.group, this.bat.group, this.bat2.group);
    this.nsLane = bodyY >= 0 ? -1.55 : 1.55;
    this.prepareBatter(hBat);
    this.prepareHawkEye();
    this.draw();
  }

  /** Where dirt flies: the ball pitching, landing in the outfield, and the stumps going. */
  private kicks(tl: Timeline): Kick[] {
    const out: Kick[] = [], P = tl.path;
    for (let i = 1; i < P.length - 1 && out.length < 5; i++) {
      const a = P[i - 1].p, b = P[i].p, c = P[i + 1].p;
      const fall = (a.z - b.z) / Math.max(1e-3, P[i].t - P[i - 1].t), rise = (c.z - b.z) / Math.max(1e-3, P[i + 1].t - P[i].t);
      if (b.z < 0.12 && fall > 0.8 && rise > 0.2 && P[i].t - (out[out.length - 1]?.t ?? -9) > 0.08) {
        const grass = Math.abs(b.y) > PITCH.halfWidth || b.x < -2.4 || b.x > X_END + 2.4;
        out.push({ t: P[i].t, at: V(b.x, b.y, 0), dir: V(c.x - a.x, c.y - a.y, 0).normalize(), power: Math.min(1.25, 0.45 + fall * 0.09), grass });
      }
    }
    if (tl.stumps) out.push({ t: tl.impactT, at: V(X_END, 0, 0), dir: V(1, 0, 0), power: 1.1, grass: false });
    if (tl.throwHit) out.push({ t: tl.throwHit.t, at: V(tl.throwHit.end ? X_END : 0, 0, 0), dir: V(tl.throwHit.end ? 1 : -1, 0, 0), power: 0.8, grass: false });
    return out.sort((a, b) => a.t - b.t);
  }

  /** The striker's stroke: body and bat, from the guard to the finish. */
  private prepareBatter(h: number) {
    const b = this.ball!, tl = this.tl!, sh = b.shot;
    const T = tl.swingT;
    const ballAt = E(sh.contactPoint ?? at(b.delivery.samples.map((s) => ({ t: s.t, p: s.p })), T));
    if (sh.contact === 'missed') {
      // Past the edge, by as much as they missed it.
      const miss = (sh.errors?.acrossCm ?? 12) / 100;
      ballAt.y += Math.abs(miss) < 0.09 ? Math.sign(miss || 1) * 0.09 : Math.max(-0.25, Math.min(0.25, miss));
    }
    const lane = -Math.sign(this.nsLane) * 1.25;
    this.bt = { h, lane, swing: new Swing(b, T, ballAt, h, tl.striker[0]?.t0 ?? null, -Math.sign(lane)) };
  }

  /** Hawk-Eye for an LBW: the ball's track, the projection on to the stumps, and the wicket-to-wicket strip. */
  private prepareHawkEye() {
    const tl = this.tl!, b = this.ball!;
    if (!tl.projection || tl.projection.length < 2) return;
    const hit = !!b.outcome.lbw?.wouldHit;
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(X_END, PITCH.stumpsHalfWidth * 2), new THREE.MeshBasicMaterial({ color: '#3d7bd9', transparent: true, opacity: 0.28, depthWrite: false }));
    strip.position.set(MID, 0, 0.012);
    const tube = (pts: V3[], color: string, opacity: number) => new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), Math.max(8, pts.length * 2), 0.036, 8, false),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false }),
    );
    const before = tl.path.filter((s) => s.t <= tl.impactT).filter((_, i) => i % 3 === 0).map((s) => E(s.p));
    before.push(E(tl.projection[0].p));
    const proj = tl.projection.filter((_, i, a) => i % 2 === 0 || i === a.length - 1).map((s) => E(s.p));
    if (before.length >= 2) this.hawk.add(tube(before, '#f3f1e8', 0.75));
    if (proj.length >= 2) this.hawk.add(tube(proj, hit ? '#e5383b' : '#3d9be0', 0.85));
    const mark = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 8), new THREE.MeshBasicMaterial({ color: hit ? '#e5383b' : '#3d9be0' }));
    mark.position.copy(proj[proj.length - 1]);
    this.hawk.add(strip, mark);
  }

  // ---------------------------------------------------------------- playing
  play() {
    cancelAnimationFrame(this.raf);
    if (!this.tl) return;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) { this.t = this.tl.endT; this.playing = false; this.draw(); this.onTick?.(this.t, this.tl.startT, this.tl.endT); return; }
    if (this.t >= this.tl.endT) this.t = this.tl.startT;
    this.last = performance.now();
    this.playing = true;
    this.sound.play();
    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - this.last) / 1000);
      this.keepUp(now - this.last);
      this.last = now;
      const rate = this.rate(), was = this.t;
      this.t += dt * rate;
      const tl = this.tl!;
      this.sound.tick(was, this.t, rate);
      if (this.t >= tl.endT) { this.t = tl.endT; this.playing = false; this.sound.finish(); }
      this.draw();
      this.onTick?.(this.t, tl.startT, tl.endT);
      if (this.playing) this.raf = requestAnimationFrame(frame);
    };
    this.raf = requestAnimationFrame(frame);
  }
  stop() { cancelAnimationFrame(this.raf); this.playing = false; this.sound.stop(); }
  /** If the device can't keep up for a second or so, draw fewer pixels, then less grass, then no bloom. */
  private keepUp(ms: number) {
    if (ms > 250) return; // a pause, not a slow frame
    this.slow = Math.max(0, this.slow + (ms > 26 ? ms - 20 : -12));
    if (this.slow < 900 || this.easy >= 3) return;
    this.slow = 0;
    this.easy++;
    this.world.setDetail([1, 0.6, 0.35, 0.2][this.easy]);
    this.post.bloomOn = this.easy < 3;
  }
  dispose() { this.stop(); this.watch.disconnect(); this.post.dispose(); this.world.dispose(); this.renderer.dispose(); this.renderer.forceContextLoss(); }
  seek(t: number) { this.t = t; this.draw(); }
  get end() { return this.tl?.endT ?? 1; }
  get start() { return this.tl?.startT ?? 0; }
  get time() { return this.t; }

  /** Replay seconds per real second: the run-up is never slowed, and the director slows a wicket. */
  private rate(): number {
    const tl = this.tl!;
    if (this.t < -0.3) return Math.max(1, this.speed);
    let r = this.speed;
    if (this.camera === 'auto' && this.ball?.outcome.wicket && Number.isFinite(tl.eventT)) {
      const d = this.t - tl.eventT;
      if (d > -0.12 && d < 0.3) r = Math.min(r, 0.3);
    }
    return r;
  }

  // ---------------------------------------------------------------- the bowler
  private bowlerPose(t: number): { pose: Pose; hand: V3 } {
    const { rel, bodyY, arm, h, speed, chestRel, home } = this.bw;
    const fwd = V(1, 0, 0);
    const side = leftOf(fwd); // +y
    const A = 0.6 * h;
    const tG = this.tl!.spin ? -0.36 : -0.42; // gather
    const xG = rel.x - (this.tl!.spin ? 1.9 : 2.4);
    const armSide = (p: V3, d: number) => p.clone().addScaledVector(side, arm * d);
    const feet = (bowlSide: V3, other: V3) => (arm > 0 ? { footL: bowlSide, footR: other } : { footL: other, footR: bowlSide });
    const hands = (bowl: V3, other: V3) => (arm > 0 ? { handL: bowl, handR: other } : { handL: other, handR: bowl });

    // Running in.
    const runAt = (tt: number) => {
      const x = xG - speed * (tG - tt);
      const p = runPose(V(x, bodyY, 0), fwd, h, x * STRIDE * (this.tl!.spin ? 1.6 : 1), this.tl!.spin ? 0.45 : 1);
      // Ball hand tucked in at the hip rather than pumping.
      const tuck = p.pelvis.clone().add(V(0.12, arm * 0.2, 0.18));
      return { ...p, ...hands(tuck, arm > 0 ? p.handR : p.handL) };
    };
    // Key positions through the action.
    const k2: Pose = (() => { // the bound
      const pel = V(rel.x - 1.75, bodyY, 1.08 * h);
      const ch = pel.clone().add(V(-0.05, 0, 0.5 * h));
      return {
        pelvis: pel, chest: ch, head: ch.clone().add(V(0.03, 0, 0.25 * h)),
        ...hands(armSide(ch, 0.1).add(V(0.12, 0, 0.02)), armSide(ch, -0.14).add(V(0.25, 0, 0.42))),
        ...feet(V(pel.x - 0.25, bodyY + arm * 0.08, 0.36), V(pel.x + 0.22, bodyY - arm * 0.08, 0.5)), fwd,
      };
    })();
    const k3: Pose = (() => { // back foot down, coiled
      const pel = V(rel.x - 1.02, bodyY, 0.93 * h);
      const ch = pel.clone().add(V(-0.12, 0, 0.49 * h));
      return {
        pelvis: pel, chest: ch, head: ch.clone().add(V(0.05, 0, 0.25 * h)),
        ...hands(armSide(ch, 0.2).add(V(-0.3, 0, -0.35)), armSide(ch, -0.16).add(V(0.3, 0, 0.5))),
        ...feet(V(rel.x - 1.2, bodyY + arm * 0.06, 0), V(rel.x - 0.5, bodyY - arm * 0.08, 0.42)), fwd,
      };
    })();
    const k4: Pose = (() => { // release
      const pel = chestRel.clone().add(V(-0.1, 0, -0.5 * h));
      return {
        pelvis: pel, chest: chestRel.clone(), head: chestRel.clone().add(V(0.09, -arm * 0.05, 0.24 * h)),
        ...hands(rel.clone(), armSide(pel, -0.22).add(V(0.12, 0, 0.12))),
        ...feet(V(rel.x - 0.95, bodyY + arm * 0.05, 0.28), V(rel.x - 0.12, bodyY - arm * 0.06, 0)), fwd,
      };
    })();
    const k5: Pose = (() => { // follow-through
      const pel = V(rel.x + 0.6, bodyY, 0.9 * h);
      const ch = pel.clone().add(V(0.36, 0, 0.3 * h));
      return {
        pelvis: pel, chest: ch, head: ch.clone().add(V(0.14, 0, 0.2 * h)),
        ...hands(armSide(ch, -0.18).add(V(0.05, 0, -0.5)), armSide(pel, -0.2).add(V(-0.32, 0, 0.36))),
        ...feet(V(rel.x + 1.0, bodyY + arm * 0.1, 0), V(rel.x + 0.05, bodyY - arm * 0.05, 0.3)), fwd,
      };
    })();
    const tK = this.tl!.spin ? [-0.3, -0.16, 0, 0.26] : [-0.3, -0.14, 0, 0.22];
    let pose: Pose;
    if (t <= tG) pose = runAt(t);
    else if (t <= tK[0]) pose = mixPose(runAt(tG), k2, smooth((t - tG) / (tK[0] - tG)));
    else if (t <= tK[1]) pose = mixPose(k2, k3, smooth((t - tK[0]) / (tK[1] - tK[0])));
    else if (t <= tK[2]) pose = mixPose(k3, k4, (t - tK[1]) / (tK[2] - tK[1]));
    else if (t <= tK[3]) pose = mixPose(k4, k5, smooth((t - tK[2]) / (tK[3] - tK[2])));
    else {
      // Pull up and drift to where the bowler finishes.
      const start = V(rel.x + 0.6, bodyY, 0);
      const u = smooth((t - tK[3]) / 1.3);
      const pos = mixV(start, home, u);
      const dirv = home.clone().sub(start).setZ(0);
      const dist = dirv.length() * u;
      const f2 = dirv.lengthSq() > 0.01 ? dirv.normalize() : fwd;
      const jog = runPose(pos, mixV(fwd, f2, 0.5).normalize(), h, dist * STRIDE * 1.3, 0.5 * (1 - u));
      const st = standPose(pos, fwd, h, 0.15, 0.3);
      pose = mixPose(mixPose(k5, jog, smooth((t - tK[3]) / 0.25)), st, smooth((u - 0.75) / 0.25));
    }
    // The bowling arm comes over in a circle: wound back as the back foot lands, straight at release, on down across the body.
    let hand = arm > 0 ? pose.handL : pose.handR;
    if (t > tK[1] - 0.02 && t < tK[3] + 0.1) {
      const sh = pose.chest.clone().addScaledVector(side, arm * 0.2 * h).add(V(0, 0, -0.04));
      const deg = t <= 0 ? -118 + (126 * (t - tK[1])) / (0 - tK[1]) : 8 + 150 * clamp01(t / tK[3]);
      const a = (deg * Math.PI) / 180;
      const across = t > 0 ? -arm * 0.3 * clamp01(t / tK[3]) : 0;
      const circ = sh.clone().add(V(Math.sin(a) * A, across, Math.cos(a) * A));
      const blendIn = smooth((t - (tK[1] - 0.02)) / 0.05), blendOut = 1 - smooth((t - tK[3]) / 0.1);
      hand = mixV(hand, circ, Math.min(blendIn, blendOut));
      if (Math.abs(t) < 1e-3) hand = rel.clone();
      pose = { ...pose, ...(arm > 0 ? { handL: hand } : { handR: hand }) };
    }
    return { pose, hand };
  }

  // ---------------------------------------------------------------- the batters
  /** A batter running between the wickets, bat in hand, sliding it in at the crease. */
  private runner(fig: Figure, bat: Bat, x: number, dir: number, lane: number, moving: boolean, h: number, short: boolean, from?: { frame: SwingFrame; k: number }) {
    const fwd = V(dir || 1, 0, 0);
    const base = V(x, lane, 0);
    const target = dir > 0 ? BATTER_POPPING_X : BOWLER_POPPING_X;
    const near = clamp01(1 - Math.abs(target - x) / 2.2);
    let pose = moving ? runPose(base, fwd, h, x * STRIDE, 1) : standPose(base, fwd, h, short ? 0.1 : 0.3);
    // Stretch for the line: lean and reach the bat out along the ground.
    const stretch = moving && !short ? smooth(near) : 0;
    const lead = pose.chest.clone().add(V(dir * 0.55, 0, -0.5));
    const carry = pose.pelvis.clone().add(V(dir * 0.2, -Math.sign(lane) * 0.24, 0.05));
    const hand = mixV(carry, lead, stretch);
    pose = { ...pose, chest: pose.chest.clone().add(V(dir * 0.22 * stretch, 0, -0.2 * stretch)), head: pose.head.clone().add(V(dir * 0.25 * stretch, 0, -0.2 * stretch)) };
    // The bat is in the hand on the side away from the pitch they're running on.
    const inLeft = -Math.sign(lane) * leftOf(fwd).y > 0;
    pose = { ...pose, ...(inLeft ? { handL: hand } : { handR: hand }) };
    let blade = mixV(V(dir * 0.35, 0, -0.9), V(dir * 0.95, 0, -0.3), stretch).normalize();
    let face = V(0, -Math.sign(lane), 0.2);
    if (from && from.k < 1) {
      // Setting off: out of the stroke and into the first strides.
      pose = mixPose(from.frame.pose, pose, from.k);
      blade = mixV(from.frame.dir, blade, from.k).normalize();
      face = mixV(from.frame.face, face, from.k).normalize();
    }
    const got = fig.set(pose);
    bat.set(inLeft ? got.handL : got.handR, blade, face);
  }

  private drawBatters(t: number) {
    const tl = this.tl!, bt = this.bt;
    // Striker.
    const run = dashX(tl.striker, t);
    if (run) {
      const t0 = tl.striker[0].t0;
      const u = smooth((t - t0) / 0.6);
      const frame = bt.swing.at(t);
      const lane = frame.pose.pelvis.y + (bt.lane - frame.pose.pelvis.y) * u;
      this.runner(this.striker, this.bat, run.x, run.dir, lane, run.moving, bt.h, run.short && t > (tl.throwHit?.t ?? Infinity), { frame, k: smooth((t - t0 - 0.08) / 0.42) });
    } else {
      const f = bt.swing.at(t);
      let pose = f.pose;
      // Bowled, or beaten: the head drops and turns after it.
      if (tl.stumps && t > tl.impactT + 0.25) {
        const d = smooth((t - tl.impactT - 0.25) / 0.5);
        pose = { ...pose, head: pose.head.clone().add(V(0.05 * d, 0, -0.05 * d)), look: mixV(pose.look ?? pose.fwd, V(1, 0.5 * this.off, 0).normalize(), 0.8 * d).normalize() };
      }
      this.striker.set(pose);
      this.bat.set(f.hands, f.dir, f.face);
    }
    // Non-striker: backing up, then running if there's a run on.
    const nr = dashX(tl.nonStriker, t);
    const lane = this.nsLane;
    if (nr) this.runner(this.nonStriker, this.bat2, nr.x, nr.dir, lane, nr.moving, 1, nr.short && t > (tl.throwHit?.t ?? Infinity));
    else {
      const x = BOWLER_POPPING_X - 0.5 + 0.75 * smooth((t + 0.35) / 0.6);
      const walking = t > -0.35 && t < 0.25;
      const base = V(x, lane, 0);
      const fwd = V(1, 0, 0);
      let pose = walking ? runPose(base, fwd, 1, x * STRIDE * 2, 0.3) : standPose(base, fwd, 1, 0.12);
      const hand = pose.pelvis.clone().add(V(0.22, -Math.sign(lane) * 0.26, -0.1));
      pose = { ...pose, handR: hand };
      const got = this.nonStriker.set(pose);
      this.bat2.set(got.handR, V(0.25, 0, -0.95).normalize(), V(0, -Math.sign(lane), 0.2));
    }
  }

  // ---------------------------------------------------------------- the field
  private drawFielders(t: number, ballNow: V3) {
    const tl = this.tl!;
    const tKeeperUp = smooth((t + 0.5) / 0.5);
    for (const f of this.fielders) {
      const h = f.fig.h;
      const hot = f.name === tl.catcher && tl.catchAt;
      let pose: Pose;
      let home = f.home, fwd = f.fwd;
      if (f.bowler) {
        const bp = this.bowlerPose(t);
        pose = bp.pose;
        if (!(hot && t > 0.6)) { f.fig.set(pose); continue; }
        home = this.bw.home; fwd = V(1, 0, 0);
      }
      if (hot) {
        const c = E(tl.catchAt!);
        const ground = c.z < 0.25;
        const toward = V(c.x, c.y, 0);
        const gap = toward.distanceTo(home);
        const startMove = f.keeper && tl.contactT === Infinity ? tl.catchT - 0.45 : Math.max(0.15, tl.contactT + 0.15);
        const k = clamp01((t - startMove) / Math.max(0.05, tl.catchT - startMove));
        // Stop a body's width short of the ball: the hands (or a dive) do the rest.
        const stopShort = Math.max(0, gap - (c.z < 0.6 && !ground ? 1.0 : 0.4));
        const e = f.keeper ? smooth(k) : k;
        const dirv = gap > 0.01 ? toward.clone().sub(home).divideScalar(gap) : fwd;
        const pos = home.clone().addScaledVector(dirv, stopShort * e);
        const moving = k > 0 && k < 1 && stopShort > 0.5;
        const face = moving && !f.keeper ? dirv : mixV(fwd, V(ballNow.x - pos.x, ballNow.y - pos.y, 0).normalize(), 0.6).normalize();
        pose = moving && !f.keeper ? runPose(pos, face, h, stopShort * e * STRIDE, 1) : standPose(pos, face, h, f.keeper ? 0.55 : 0.4, 1);
        if (t >= tl.catchT - 0.35) {
          const kk = smooth((t - (tl.catchT - 0.35)) / 0.3);
          const held = t >= tl.catchT;
          if (tl.dropped && held) {
            pose = reach(pose, c, 1 - smooth((t - tl.catchT) / 0.4));
          } else if (held && tl.throwHit) {
            // Gather, wind up and throw at the stumps.
            const rel = tl.catchT + 0.45;
            const wind = smooth((t - tl.catchT) / 0.3), go = smooth((t - rel + 0.08) / 0.14);
            const end = V(tl.throwHit.end === 0 ? 0 : X_END, 0, 0);
            const aim = end.clone().sub(pos).setZ(0).normalize();
            const up = standPose(pos, aim, h, 0.15 * (1 - wind));
            const back = up.chest.clone().addScaledVector(aim, -0.35).add(V(0, 0, 0.35));
            const fore = up.chest.clone().addScaledVector(aim, 0.55).add(V(0, 0, 0.1));
            const hand = t < rel ? mixV(reach(pose, c, 1).handR, mixV(back, ballNow, 0.5), wind) : mixV(back, fore, go);
            pose = { ...mixPose(reach(pose, c, 1), up, wind), handR: t < rel ? ballNow.clone().lerp(hand, 0.0) : hand };
            if (t < rel) pose.handR = ballNow.clone();
          } else if (held && ground) {
            // Picked up: stand with it.
            const rise = smooth((t - tl.catchT) / 0.5);
            pose = mixPose(reach(pose, c, 1), standPose(pos, face, h, 0.1), rise);
            pose.handR = ballNow.clone().lerp(pose.handR, 0);
          } else {
            pose = reach(pose, held ? c : ballNow, kk);
          }
        }
      } else if (f.keeper) {
        // Squatting, rising with the ball.
        pose = standPose(home, fwd, h, 0.95 - 0.4 * tKeeperUp, 1);
        if (tl.contactT === Infinity && t > 0.2) {
          const side = clamp01((t - 0.2) / 0.3);
          pose = standPose(home.clone().add(V(0, (ballNow.y - home.y) * 0.5 * side, 0)), fwd, h, 0.55, 1);
        }
      } else if (f.close) {
        pose = standPose(home, fwd, h, 0.78 - 0.1 * Math.sin(f.phase), 1);
      } else {
        // Walking in with the bowler, then set as the ball is bowled.
        const s0 = this.tl!.startT;
        const u = smooth((t - s0) / (0 - s0));
        const pos = home.clone().addScaledVector(fwd, -1.6 * (1 - u));
        const walk = runPose(pos, fwd, h, (u * 1.6 + f.phase) * STRIDE * 2.2, 0.28);
        const set = standPose(pos, fwd, h, 0.42, 0.85);
        pose = mixPose(walk, set, smooth((t + 0.25) / 0.3));
        // Everyone turns to watch the ball once it's been hit.
        if (t > tl.contactT + 0.2) {
          const look = V(ballNow.x - pos.x, ballNow.y - pos.y, 0);
          if (look.lengthSq() > 1) pose = mixPose(pose, standPose(pos, look.normalize(), h, 0.15), smooth((t - tl.contactT - 0.2) / 0.5));
        }
      }
      f.fig.set(pose);
    }
  }

  private drawUmpire(t: number) {
    const tl = this.tl!, b = this.ball!;
    const base = V(-2.4, 0, 0);
    let pose = standPose(base, V(1, 0, 0), 1, 0.05);
    const w = b.outcome.wicket;
    if (Number.isFinite(tl.eventT)) {
      const d = t - tl.eventT;
      if (w && w.kind !== 'bowled' && w.kind !== 'played on') {
        const k = smooth((d - 0.6) / 0.3);
        pose = { ...pose, handR: mixV(pose.handR, pose.chest.clone().add(V(0.12, -0.2, 0.66)), k) };
      } else if (b.outcome.boundary === 6) {
        const k = smooth((d - 0.1) / 0.35);
        pose = { ...pose, handL: mixV(pose.handL, pose.chest.clone().add(V(0.05, 0.22, 0.7)), k), handR: mixV(pose.handR, pose.chest.clone().add(V(0.05, -0.22, 0.7)), k) };
      } else if (b.outcome.boundary === 4) {
        const k = smooth((d - 0.1) / 0.3);
        const wave = Math.sin(d * 9) * 0.3;
        pose = { ...pose, handR: mixV(pose.handR, pose.chest.clone().add(V(0.25 + wave * 0.3, -0.5 + Math.abs(wave) * 0.2, 0.02)), k) };
      }
    }
    this.umpire.set(pose);
  }

  // ---------------------------------------------------------------- cameras
  /** Which camera is live. The director cuts on the action. */
  private rig(t: number): Rig {
    if (this.camera !== 'auto') return this.camera as Rig;
    const tl = this.tl!;
    if (tl.stumps && t > tl.impactT - 0.06) return 'stumps';
    if (tl.projection && t > tl.impactT + 0.3) return 'hawkeye';
    if (tl.kind === 'lbw' && t > tl.impactT + 0.02) return 'side';
    if (tl.contactT < Infinity && t > tl.contactT + 0.12) {
      if (tl.throwHit && t > tl.catchT + 0.3) return 'runout';
      const end = tl.catchAt ?? tl.path[tl.path.length - 1]?.p;
      if (end) {
        const far = Math.hypot(end.x - X_END, end.y);
        if (tl.catchAt && (tl.kind === 'caught' || tl.kind === 'caught behind' || tl.dropped) && far < 45) return 'catch';
        if (far > 14) return 'follow';
      }
    }
    return 'broadcast';
  }

  private shot(name: Rig, t: number, ballNow: V3): Shot {
    const tl = this.tl!, off = this.off;
    const X = X_END;
    const ground = (p: V3) => V(p.x, p.y, 0);
    switch (name) {
      case 'side': return { pos: V(X - 2.6, -19 * off, 1.9), tgt: V(X - 2.6, 0, 0.8), fov: 21, label: 'Side-on' };
      case 'stumps': return { pos: V(X + 3.3, -2.2 * off, 0.85), tgt: V(X - 0.3, 0, 0.45), fov: 40, label: 'Stump cam' };
      case 'hawkeye': return { pos: V(X - 12.5, -1.4 * off, 2.7), tgt: V(X - 0.6, 0, 0.3), fov: 17, label: 'Ball tracking' };
      case 'aerial': {
        const g = ground(ballNow);
        return { pos: V(MID - 58, 0, 62), tgt: mixV(V(MID + 4, 0, 0), g, 0.45), fov: 44, label: 'Aerial' };
      }
      case 'follow': {
        // High behind the bowler's arm, panning with the ball (looking a little ahead of it).
        const a = E(at(tl.path, t - 0.2)), c = E(at(tl.path, t + 0.35));
        const g = ground(a.add(ballNow).add(c).divideScalar(3));
        const far = Math.hypot(g.x - X, g.y);
        const k = smooth((t - tl.contactT - 0.12) / 0.5);
        return { pos: V(-34, -g.y * 0.12, 24), tgt: mixV(V(X - 5, 0, 0.5), g, 0.3 + 0.4 * k), fov: 19 + Math.min(27, far * 0.5), label: 'Wide' };
      }
      case 'catch': {
        const c = E(tl.catchAt!);
        const from = V(X - 1, 0, 0);
        const d = ground(c).sub(from);
        const dist = d.length();
        const dirv = dist > 0.1 ? d.clone().divideScalar(dist) : V(1, 0, 0);
        // Square of the line from bat to catcher, on the side nearer the middle of the ground.
        const perp = V(-dirv.y, dirv.x, 0);
        const midp = mixV(from, ground(c), 0.55);
        const want = V(MID, 0, 0).sub(midp);
        if (perp.dot(want) < 0) perp.negate();
        const back = Math.max(7, dist * 0.95 + 4);
        return { pos: midp.clone().addScaledVector(perp, back).add(V(0, 0, 2.2 + dist * 0.1)), tgt: mixV(ground(c).setZ(Math.min(1.5, c.z)), ballNow, 0.35), fov: 26, label: 'Catch cam' };
      }
      case 'runout': {
        const end = tl.throwHit!.end === 0 ? 0 : X;
        const sgn = end === 0 ? 1 : -1;
        return { pos: V(end + sgn * 7.5, 7.5 * Math.sign(-this.nsLane), 2.4), tgt: V(end + sgn * 0.8, 0, 0.6), fov: 27, label: 'Run-out cam' };
      }
      case 'free': {
        const f = this.free;
        const cp = Math.cos(f.pitch);
        return { pos: f.focus.clone().add(V(Math.cos(f.yaw) * cp, Math.sin(f.yaw) * cp, Math.sin(f.pitch)).multiplyScalar(f.dist)), tgt: f.focus.clone(), fov: 30, label: 'Free camera' };
      }
      default: {
        // Behind the bowler's arm, long lens: tightens on the batter as the ball is on its way.
        const k = smooth((t + 0.1) / 0.5);
        return { pos: V(-50, 0, 10.5), tgt: mixV(V(9, 0, 0.9), V(X - 5, 0, 0.9), k), fov: 9.6 - 3.0 * k, label: this.camera === 'auto' ? 'Director\u2019s cut' : 'Broadcast' };
      }
    }
  }

  /** Drag to look around, wheel to zoom: switches to the free camera. */
  private wireLook() {
    const c = this.canvas;
    let drag: { x: number; y: number } | null = null;
    const toFree = () => {
      if (this.camera === 'free' && this.free.set) return;
      const s = this.lastShot;
      if (s) {
        const d = s.pos.clone().sub(s.tgt);
        // Start from the current view, pulled in to a distance that's comfortable to orbit at.
        const dist = Math.min(40, Math.max(6, d.length() * Math.tan((s.fov * Math.PI) / 360) / Math.tan((30 * Math.PI) / 360)));
        this.free.focus.copy(s.tgt);
        this.free.yaw = Math.atan2(d.y, d.x);
        this.free.pitch = Math.max(0.06, Math.asin(Math.max(-1, Math.min(1, d.z / (d.length() || 1)))));
        this.free.dist = dist;
      }
      this.free.set = true;
      if (this.camera !== 'free') { this.camera = 'free'; this.onCamera?.('free'); }
    };
    c.style.touchAction = 'none';
    c.style.cursor = 'grab';
    c.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY }; c.setPointerCapture(e.pointerId); c.style.cursor = 'grabbing'; });
    c.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (this.camera !== 'free' && Math.hypot(dx, dy) < 4) return;
      toFree();
      drag = { x: e.clientX, y: e.clientY };
      this.free.yaw -= dx * 0.006;
      this.free.pitch = Math.max(0.03, Math.min(1.45, this.free.pitch + dy * 0.005));
      if (!this.playing) this.draw();
    });
    const up = () => { drag = null; c.style.cursor = 'grab'; };
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', up);
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      toFree();
      this.free.dist = Math.max(2.5, Math.min(140, this.free.dist * Math.exp(e.deltaY * 0.0012)));
      if (!this.playing) this.draw();
    }, { passive: false });
  }

  // ---------------------------------------------------------------- a frame
  draw() {
    const c = this.canvas;
    const w = c.clientWidth, h = c.clientHeight;
    if (!w || !h || !this.tl || !this.ball) return;
    this.post.resize(w, h, Math.min([2, 1.5, 1.15, 1][this.easy], window.devicePixelRatio || 1));
    const tl = this.tl, b = this.ball, t = this.t;

    // The ball: in the hand until it's let go.
    const bowl = this.bowlerPose(Math.min(t, 0));
    const ballNow = t < 0 ? bowl.hand.clone() : E(at(tl.path, t));
    ballNow.z = Math.max(0.036, ballNow.z);

    this.drawFielders(t, ballNow);
    this.drawBatters(t);
    this.drawUmpire(t);

    // Stumps: the engine's simulation when the ball hit them, a throw breaking them, otherwise standing.
    if (tl.stumps && t >= tl.impactT) {
      const fr = tl.stumps.frames;
      let i = 0;
      while (i < fr.length - 1 && fr[i + 1].t <= t) i++;
      this.wickets[1].setFrame(fr[i].stumps, fr[i].bails);
    } else this.wickets[1].rest();
    this.wickets[0].rest();
    if (tl.throwHit && t >= tl.throwHit.t) this.wickets[tl.throwHit.end].broken(t - tl.throwHit.t, tl.throwHit.end === 0 ? -1 : 1);

    // Hawk-Eye: the batter steps out of the picture so the track is clear.
    const tracking = !!tl.projection && t > tl.impactT + 0.3;
    this.hawk.visible = tracking;
    this.striker.group.visible = !tracking;
    this.bat.group.visible = !tracking;

    // Camera.
    const name = this.rig(t);
    const s = this.shot(name, t, ballNow);
    this.lastShot = s;
    this.cam.position.copy(s.pos);
    this.cam.fov = s.fov;
    this.cam.aspect = w / h;
    this.cam.near = name === 'stumps' || name === 'free' ? 0.15 : 0.5;
    this.cam.updateProjectionMatrix();
    this.cam.lookAt(s.tgt);

    // Sun and its shadow map: over the pitch, or with the action in the outfield.
    const action = tl.catchAt && t > tl.contactT + 0.3 && Math.hypot(tl.catchAt.x - MID, tl.catchAt.y) > 13 ? V(tl.catchAt.x, tl.catchAt.y, 0)
      : tl.contactT < Infinity && t > tl.contactT + 0.4 && Math.hypot(ballNow.x - MID, ballNow.y) > 16 ? V(ballNow.x, ballNow.y, 0) : V(MID, 0, 0);
    // The closer the camera is looking, the tighter the shadow map, so shadows are as sharp as the picture.
    const view = s.pos.distanceTo(s.tgt) * Math.tan((s.fov * Math.PI) / 360) * Math.max(1, w / h);
    const wide = name === 'broadcast' || name === 'aerial' || name === 'follow' || name === 'hawkeye';
    const reachOf = wide ? 13 : Math.min(13, Math.ceil(view + 3.5));
    const shade = reachOf < 13 ? V(s.tgt.x, s.tgt.y, 0) : action;
    this.world.aimSun(shade, reachOf);
    // Blades of grass near what the camera's looking at, when they'd be big enough to see.
    const near = Math.min(s.pos.distanceTo(s.tgt), 7), ahead = s.tgt.clone().sub(s.pos).setZ(0).normalize();
    const bladePx = (0.03 * h) / (2 * Math.max(1, s.pos.z, s.pos.distanceTo(s.tgt) - 8) * Math.tan((s.fov * Math.PI) / 360));
    this.world.setTurf(bladePx < 0.9 ? null : s.pos.distanceTo(s.tgt) > 14 ? V(s.tgt.x, s.tgt.y, 0) : V(s.pos.x, s.pos.y, 0).addScaledVector(ahead, near));

    this.world.setOutside(s.pos.z > 14);

    // Blob shadows only where the real ones don't reach; hide anyone right on top of the camera.
    const all: Figure[] = [...this.fielders.map((f) => f.fig), this.striker, this.nonStriker, this.umpire];
    this.cam.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(this.cam.projectionMatrix, this.cam.matrixWorldInverse));
    const inView = new THREE.Sphere();
    for (const fig of all) {
      const p = fig.shadow.position;
      fig.shadow.visible = Math.hypot(p.x - shade.x, p.y - shade.y) > reachOf - 0.5;
      if (fig !== this.striker || !tracking) fig.group.visible = Math.hypot(p.x - s.pos.x, p.y - s.pos.y) > 1.1 || s.pos.z > 3;
      // Anyone out of the picture, shadow and all, isn't drawn.
      if (!this.frustum.intersectsSphere(inView.set(V(p.x, p.y, 0.9), 3.2))) fig.group.visible = false;
    }
    if (tracking) this.striker.group.visible = false;

    // Ball, kept big enough to see from the far cameras.
    this.ballMesh.position.copy(ballNow);
    const distCam = ballNow.distanceTo(s.pos);
    const pxPerM = h / (2 * distCam * Math.tan((s.fov * Math.PI) / 360));
    // The minimum follows the view's height, so on a phone the ball isn't oversized, but can still be followed.
    const minPx = Math.max(3, Math.min(5, h * 0.01));
    const scale = Math.max(1, minPx / (0.072 * pxPerM));
    this.ballMesh.scale.setScalar(scale);
    this.ballMesh.rotation.set(t * 31, t * 17, 0);
    this.ballBlob.position.set(ballNow.x, ballNow.y, 0.018);
    this.ballBlob.scale.setScalar(scale * (1 + Math.min(2, ballNow.z * 0.25)));
    (this.ballBlob.material as THREE.MeshBasicMaterial).opacity = 0.38 / (1 + ballNow.z * 0.15);
    // Trail.
    const pos = this.trail.geometry.getAttribute('position') as THREE.BufferAttribute;
    const col = this.trail.geometry.getAttribute('color') as THREE.BufferAttribute;
    const N = pos.count;
    for (let i = 0; i < N; i++) {
      const tt = t - 0.45 * (1 - i / (N - 1));
      const p = tt < 0 ? (t < 0 ? ballNow : E(at(tl.path, 0))) : E(at(tl.path, tt));
      pos.setXYZ(i, p.x, p.y, Math.max(0.036, p.z));
      col.setXYZW(i, 1, 1, 1, t < 0 ? 0 : 0.6 * (i / (N - 1)) ** 1.5);
    }
    pos.needsUpdate = true; col.needsUpdate = true;

    this.dirt.set(t);
    this.post.render();

    if (this.caption) {
      const speed = Math.round(b.delivery.release?.speedKph ?? b.plan.executed.speedKph);
      let what = `${b.label}  ${b.bowler} to ${b.striker}`;
      if (t >= 0) what += ` \u00b7 ${speed} km/h ${b.deliveryName.toLowerCase()}`;
      const wk = b.outcome.wicket;
      if (wk && t >= Math.min(tl.eventT, tl.endT)) what += ` \u00b7 OUT, ${wk.kind}${tl.stumps ? `: ${Math.round(tl.stumps.impactKph)} km/h into the stumps${tl.stumps.uprooted ? ', stump out of the ground' : ''}` : ''}`;
      else if (!wk && b.outcome.boundary && t >= tl.eventT) what += ` \u00b7 ${b.outcome.boundary === 6 ? 'SIX' : 'FOUR'}`;
      else if (tl.dropped && t >= tl.catchT) what += ' \u00b7 dropped';
      if (this.caption[0].textContent !== what) this.caption[0].textContent = what;
      if (this.caption[1].textContent !== s.label) this.caption[1].textContent = s.label;
    }
  }
}

/** The best replay view this browser can run: WebGL, or the flat fallback. */
export function createReplay(canvas: HTMLCanvasElement, fallback: () => HTMLCanvasElement): { view: ReplayView; webgl: boolean; canvas: HTMLCanvasElement } {
  if (Replay3D.supported()) {
    try { return { view: new Replay3D(canvas), webgl: true, canvas }; } catch { /* fall through to the flat view */ }
  }
  const c2 = fallback();
  return { view: new Replay2D(c2), webgl: false, canvas: c2 };
}

export { CAMERA_LABELS, BOUNDARY };
export type { CameraName };
