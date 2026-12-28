// Fallback wicket replay drawn on a 2D canvas (used when WebGL isn't available).
import { BATTER_STUMPS_X, BATTER_POPPING_X, BOWLER_POPPING_X, PITCH, ROUND_ROPE, type Rope, type BallRecord, type StumpsResult, type Vec3 } from '../src/engine/index.ts';
import { type Timeline, type CameraName, type ReplayView, type ReplayOptions, CAMERA_LABELS, buildTimeline, at } from './replaytimeline.ts';

type P3 = [number, number, number];
const v3 = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
const lerpV = (a: Vec3, b: Vec3, k: number) => v3(lerp(a.x, b.x, k), lerp(a.y, b.y, k), lerp(a.z, b.z, k));

export class Replay2D implements ReplayView {
  private g: CanvasRenderingContext2D;
  private tl: Timeline | null = null;
  private ball: BallRecord | null = null;
  private raf = 0;
  private t = 0;
  private last = 0;
  camera: CameraName = 'auto';
  speed = 0.5;
  onTick?: (t: number, start: number, end: number) => void;
  onCamera?: (c: CameraName) => void;
  playing = false;

  private rope: Rope = ROUND_ROPE;
  private canvas: HTMLCanvasElement;
  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.g = canvas.getContext('2d')!;
  }

  load(b: BallRecord, seed: number, opts: ReplayOptions = {}) {
    this.rope = opts.rope ?? ROUND_ROPE;
    this.ball = b;
    this.tl = buildTimeline(b, seed);
    this.t = 0;
    this.tl.startT = 0;
  }

  play() {
    cancelAnimationFrame(this.raf);
    if (!this.tl) return;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) { this.t = this.tl.endT; this.playing = false; this.draw(); this.onTick?.(this.t, 0, this.t); return; }
    if (this.t >= this.tl.endT) this.t = 0;
    this.last = performance.now();
    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - this.last) / 1000);
      this.last = now;
      this.t += dt * this.speed;
      if (this.t >= this.tl!.endT) this.playing = false;
      this.draw();
      this.onTick?.(this.t, 0, this.tl!.endT);
      if (this.playing) this.raf = requestAnimationFrame(frame);
    };
    this.playing = true;
    this.raf = requestAnimationFrame(frame);
  }

  stop() { cancelAnimationFrame(this.raf); this.playing = false; }
  seek(t: number) { this.t = t; this.draw(); }
  get end() { return this.tl?.endT ?? 1; }
  get start() { return 0; }
  get time() { return this.t; }

  /** Which camera is live: the director cuts to the stumps or the aerial shot. */
  private cam(): Exclude<CameraName, 'auto' | 'free' | 'bowler'> {
    if (this.camera === 'free' || this.camera === 'bowler') return 'broadcast';
    if (this.camera !== 'auto') return this.camera;
    const tl = this.tl!;
    if (tl.stumps && this.t > tl.impactT - 0.05) return 'stumps';
    if (tl.kind === 'lbw' && this.t > tl.impactT + 0.25) return 'side';
    if ((tl.kind === 'caught' || tl.kind === 'run out') && this.t > tl.contactT + 0.12) {
      const end = tl.path[tl.path.length - 1]?.p;
      if (end && Math.hypot(end.x - BATTER_STUMPS_X, end.y) > 25) return 'aerial';
    }
    return 'broadcast';
  }

  draw() {
    const c = this.canvas;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth, h = c.clientHeight;
    if (!w || !this.tl || !this.ball) return;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    const g = this.g;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const tl = this.tl;
    const b = this.ball;
    const off = b.strikerHand === 'left' ? -1 : 1;
    const ballNow = at(tl.path, this.t);
    const name = this.cam();
    // Camera rigs.
    let cam: Vec3, tgt: Vec3, fl: number;
    const X = BATTER_STUMPS_X;
    if (name === 'broadcast') { cam = v3(-30, 0, 4.6); tgt = v3(X - 2, 0, 0.9); fl = h * 8.5; }
    else if (name === 'side') { cam = v3(X - 3, -16 * off, 1.6); tgt = v3(X - 2.5, 0, 0.5); fl = h * 2.6; }
    else if (name === 'stumps') { cam = v3(X + 3.2, -2.2 * off, 0.75); tgt = v3(X, 0, 0.35); fl = h * 1.25; }
    else { cam = v3(X - 70, 0, 45); tgt = lerpV(v3(X - 10, 0, 0), v3(ballNow.x, ballNow.y, 0), 0.5); fl = h * 1.35; }
    const fw = norm(sub(tgt, cam));
    const rt = norm(cross(fw, v3(0, 0, 1)));
    const up = cross(rt, fw);
    // Mirror for left-handers so the off side stays on the same side of the screen.
    const P = (p: Vec3): P3 => {
      const d = sub(p, cam);
      const z = dot3(d, fw);
      return [w / 2 + off * (fl * dot3(d, rt)) / z, h * 0.52 - (fl * dot3(d, up)) / z, z];
    };
    // Sky and grass.
    const horizon = P(add(cam, scale(v3(fw.x, fw.y, 0), 2000)))[1];
    const sky = g.createLinearGradient(0, 0, 0, Math.max(1, horizon));
    const [top, low] = this.ball.light === 'night' ? ['#070c18', '#18233c'] : this.ball.light === 'twilight' ? ['#33426e', '#eba27a'] : ['#7fb2d9', '#cfe3ef'];
    sky.addColorStop(0, top); sky.addColorStop(1, low);
    g.fillStyle = sky; g.fillRect(0, 0, w, Math.max(0, horizon));
    const grass = g.createLinearGradient(0, Math.max(0, horizon), 0, h);
    grass.addColorStop(0, '#396846'); grass.addColorStop(1, '#295037');
    g.fillStyle = grass; g.fillRect(0, Math.max(0, horizon), w, h);
    // Mowing stripes, boundary and inner ring.
    const mid = X / 2, { straight, square } = this.rope;
    for (let i = -Math.ceil(straight / 4); i < straight / 4; i++) {
      const x0 = mid + i * 4;
      poly(g, [P(v3(x0, -square, 0)), P(v3(x0 + 2, -square, 0)), P(v3(x0 + 2, square, 0)), P(v3(x0, square, 0))], i % 2 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.045)');
    }
    const ring = (rx: number, ry: number, col: string, dash: number[]) => {
      const pts: P3[] = [];
      for (let a = 0; a <= Math.PI * 2 + 0.01; a += Math.PI / 60) pts.push(P(v3(mid + Math.cos(a) * rx, Math.sin(a) * ry, 0)));
      g.setLineDash(dash); g.strokeStyle = col; g.lineWidth = 2;
      g.beginPath(); let pen = false;
      for (const p of pts) { if (p[2] < 0.5) { pen = false; continue; } if (pen) g.lineTo(p[0], p[1]); else { g.moveTo(p[0], p[1]); pen = true; } }
      g.stroke(); g.setLineDash([]);
    };
    ring(straight, square, 'rgba(255,255,255,0.85)', []);
    ring(27.4, 27.4, 'rgba(255,255,255,0.35)', [6, 6]);
    // Pitch, creases.
    const hw = PITCH.halfWidth;
    poly(g, [P(v3(-1.8, -hw, 0)), P(v3(X + 1.8, -hw, 0)), P(v3(X + 1.8, hw, 0)), P(v3(-1.8, hw, 0))], '#d2bd87');
    g.strokeStyle = '#fff';
    for (const x of [BOWLER_POPPING_X, BATTER_POPPING_X]) line(g, P(v3(x, -1.83, 0)), P(v3(x, 1.83, 0)), 1.5);
    for (const x of [0, X]) line(g, P(v3(x, -1.32, 0)), P(v3(x, 1.32, 0)), 1.5);
    // Bowler's end stumps.
    for (const y of [-0.105, 0, 0.105]) rod(g, P, v3(0, y, 0), v3(0, y, PITCH.stumpsHeight), 0.036, '#f4ecd8');
    // Fielders (behind the action first).
    const hot = tl.catcher;
    const figures = [...b.fielders].sort((a, c) => dist(c.p, cam) - dist(a.p, cam));
    for (const f of figures) {
      if ((f.keeper && name === 'stumps') || (f.bowler && name === 'broadcast')) continue;
      const isHot = f.name === hot;
      const col = isHot ? '#ffd34d' : '#f3f1e8';
      let base = f.bowler ? v3(Math.min(this.t * 5, 6) + 2, f.p.y + 1.2, 0) : f.p;
      let reach: Vec3 | null = null;
      if (isHot && tl.catchAt && tl.contactT < Infinity) {
        // The catcher moves from their spot to the ball and takes it there (a dive if it's low and wide).
        const toward = v3(tl.catchAt.x, tl.catchAt.y, 0);
        const gap = Math.hypot(toward.x - f.p.x, toward.y - f.p.y);
        const startMove = tl.contactT + 0.15;
        const k = Math.max(0, Math.min(1, (this.t - startMove) / Math.max(0.05, tl.catchT - startMove)));
        // Stop a body's width short of the ball: the hands do the rest.
        const stopShort = Math.max(0, gap - (tl.catchAt.z < 0.6 ? 1.0 : 0.45));
        const along = gap > 0 ? (stopShort * k) / gap : 0;
        base = v3(f.p.x + (toward.x - f.p.x) * along, f.p.y + (toward.y - f.p.y) * along, 0);
        if (this.t >= tl.catchT - 0.35) reach = this.t >= tl.catchT ? tl.catchAt : ballNow;
      }
      figure(g, P, base, col, reach);
    }
    // The batter.
    const stance = [...b.shot.stance].sort((a, c) => c.cx - a.cx);
    for (const bx of stance) {
      const x = bx.cx - bx.hx;
      const a = name === 'stumps' ? 0.25 : 0.95;
      const col = bx.part === 'leg' ? `rgba(244,240,228,${a})` : bx.part === 'head' ? `rgba(30,50,110,${a})` : `rgba(235,235,225,${a * 0.9})`;
      poly(g, [P(v3(x, bx.cy - bx.hy, bx.z0)), P(v3(x, bx.cy + bx.hy, bx.z0)), P(v3(x, bx.cy + bx.hy, bx.z1)), P(v3(x, bx.cy - bx.hy, bx.z1))], col);
    }
    // The bat: backlift, down through the line (or the miss), follow-through.
    drawBat(g, P, b, tl, this.t, name === 'stumps' ? 0.35 : 1);
    // Batter's stumps and bails: simulated after the impact.
    const sf = tl.stumps && this.t >= tl.impactT ? frameAt(tl.stumps, this.t) : null;
    if (sf) {
      for (const s of sf.stumps) rod(g, P, s.a, s.b, 0.036, '#f4ecd8');
      for (const bl of sf.bails) rod(g, P, bl.a, bl.b, 0.022, '#e0b25a');
    } else {
      for (const y of [-0.105, 0, 0.105]) rod(g, P, v3(X, y, 0), v3(X, y, PITCH.stumpsHeight), 0.036, '#f4ecd8');
      for (const y of [-0.0525, 0.0525]) rod(g, P, v3(X, y - 0.05, PITCH.stumpsHeight + 0.008), v3(X, y + 0.05, PITCH.stumpsHeight + 0.008), 0.022, '#e0b25a');
    }
    // Hawk-Eye projection for an LBW.
    if (tl.projection && this.t > tl.impactT + 0.2) {
      g.strokeStyle = b.outcome.lbw?.wouldHit ? 'rgba(255,90,90,0.85)' : 'rgba(120,200,255,0.85)';
      g.setLineDash([5, 5]);
      path(g, tl.projection.map((s) => P(s.p)), 3);
      g.setLineDash([]);
      const end = tl.projection[tl.projection.length - 1]?.p;
      if (end) { const q = P(end); dot(g, q, Math.max(3, (0.036 * fl) / q[2]), b.outcome.lbw?.wouldHit ? 'rgba(255,90,90,0.9)' : 'rgba(120,200,255,0.9)'); }
    }
    // Ball: trail, shadow, ball.
    const trail = tl.path.filter((s) => s.t <= this.t && s.t > this.t - 0.6);
    g.strokeStyle = 'rgba(255,255,255,0.45)';
    path(g, [...trail.map((s) => P(s.p)), P(ballNow)], 2);
    const sh = P(v3(ballNow.x, ballNow.y, 0));
    if (sh[2] > 0.5) dot(g, sh, Math.max(1.5, (0.03 * fl) / sh[2]), 'rgba(0,0,0,0.35)');
    const bp = P(ballNow);
    if (bp[2] > 0.5) dot(g, bp, Math.max(2.5, (0.036 * fl) / bp[2]), b.light ? '#ff3d8b' : '#d4202c');
    // Caption.
    g.fillStyle = 'rgba(0,0,0,0.55)';
    g.fillRect(0, h - 30, w, 30);
    g.fillStyle = '#fff';
    g.font = '600 14px Barlow, sans-serif';
    g.textAlign = 'left';
    const label = `${b.label}  ${b.bowler} to ${b.striker}: ${b.outcome.wicket?.kind ?? ''}${tl.stumps && this.t > tl.impactT ? `, ${Math.round(tl.stumps.impactKph)} km/h into the stumps${tl.stumps.uprooted ? ', stump uprooted' : ''}` : ''}`;
    g.fillText(label, 10, h - 10);
    g.textAlign = 'right';
    g.fillText(CAMERA_LABELS[name === 'broadcast' && this.camera === 'auto' ? 'auto' : name], w - 10, h - 10);
  }
}

/**
 * The bat through the stroke: lifted in the backlift, brought down to meet the
 * ball (or miss it) at the swing time, and carried through in the direction the
 * ball went. A leave lifts the bat out of the way; a block stops short.
 */
function drawBat(g: CanvasRenderingContext2D, P: (p: Vec3) => P3, b: BallRecord, tl: Timeline, t: number, alpha: number) {
  const stance = b.shot.stance;
  if (!stance.length) return;
  const off = b.strikerHand === 'left' ? -1 : 1;
  const body = stance.find((s) => s.part === 'body') ?? stance[0];
  const L = 0.86;
  const shot = b.shot;
  // Where the ball is when the bat comes through.
  const ballAt = shot.contactPoint ?? at(b.delivery.samples.map((s) => ({ t: s.t, p: s.p })), tl.swingT);
  const hands = v3(Math.max(ballAt.x, body.cx - 0.1) + 0.05, body.cy + (ballAt.y - body.cy) * 0.35, 0.95);
  const fromHands = (d: Vec3) => { const n = Math.hypot(d.x, d.y, d.z) || 1; return v3(hands.x + (d.x / n) * L, hands.y + (d.y / n) * L, hands.z + (d.z / n) * L); };
  const left = shot.shot === 'leave' || shot.shot === 'duck' || shot.shot === 'sway' || shot.contact === 'left alone';
  const cross = shot.family === 'cross';
  const block = shot.family === 'defence';
  // Key toe positions (relative directions from the hands).
  const back = cross ? v3(0.35, -0.5 * off, 0.75) : v3(0.75, 0.1 * off, 0.65);
  const meet = v3(ballAt.x - hands.x, ballAt.y - hands.y, Math.min(-0.2, ballAt.z - hands.z));
  const az = (shot.azimuthDeg * Math.PI) / 180;
  const dir = v3(-Math.cos(az), Math.sin(az) * off, 0);
  const through = block ? v3(meet.x - 0.15, meet.y, meet.z + 0.1) : cross ? v3(dir.x * 0.5, dir.y * 0.8 + 0.3 * off, 0.55) : v3(dir.x * 0.7 - 0.2, dir.y * 0.5, 0.8);
  let d: Vec3;
  const T = tl.swingT;
  if (left) {
    // Bat lifted high out of the way as the ball arrives.
    const k = Math.max(0, Math.min(1, (t - (T - 0.4)) / 0.25));
    d = mix(v3(0.1, 0.05 * off, -1), v3(0.25, 0.3 * off, 0.9), k);
  } else if (t < T - 0.42) d = v3(0.1, 0.05 * off, -1); // grounded in the stance
  else if (t < T - 0.15) d = mix(v3(0.1, 0.05 * off, -1), back, (t - (T - 0.42)) / 0.27);
  else if (t < T) d = mix(back, meet, (t - (T - 0.15)) / 0.15);
  else d = mix(meet, through, Math.min(1, (t - T) / (block ? 0.12 : 0.3)));
  const toe = fromHands(d);
  const handleTop = fromHands(v3(-d.x * 0.35, -d.y * 0.35, -d.z * 0.35));
  rod(g, P, handleTop, hands, 0.035, `rgba(40,40,40,${alpha})`);
  rod(g, P, hands, toe, 0.1, `rgba(232,211,160,${alpha})`);
}
const mix = (a: Vec3, b: Vec3, k: number) => { const q = Math.max(0, Math.min(1, k)); return v3(a.x + (b.x - a.x) * q, a.y + (b.y - a.y) * q, a.z + (b.z - a.z) * q); };

/** A fielder: two legs, a body and a head, in whites. */
function figure(g: CanvasRenderingContext2D, P: (p: Vec3) => P3, base: Vec3, col: string, reach: Vec3 | null = null) {
  const ppm = (z: number) => Math.abs(P(v3(base.x, base.y + 1, z))[0] - P(v3(base.x, base.y, z))[0]);
  const foot = P(base);
  if (foot[2] <= 0.5) return;
  const k = ppm(0);
  g.lineCap = 'butt';
  g.strokeStyle = col;
  for (const dy of [-0.1, 0.1]) { const a = P(v3(base.x, base.y + dy, 0)), b = P(v3(base.x, base.y + dy * 0.6, 0.85)); g.lineWidth = Math.max(1, 0.13 * k); g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke(); }
  // Reaching for a catch: lean the body toward the ball (a full dive when it's low and away).
  let shW = v3(base.x, base.y, 1.45);
  let hipW = v3(base.x, base.y, 0.85);
  if (reach) {
    const dx = reach.x - base.x, dy = reach.y - base.y;
    const dh = Math.hypot(dx, dy) || 1;
    const lean = Math.min(1, Math.max(0, (dh - 0.3) / 1.2)) * (reach.z < 0.8 ? 1 : 0.4);
    hipW = v3(base.x + (dx / dh) * 0.35 * lean, base.y + (dy / dh) * 0.35 * lean, 0.85 - 0.45 * lean);
    shW = v3(base.x + (dx / dh) * 1.0 * lean, base.y + (dy / dh) * 1.0 * lean, 1.45 - 1.0 * lean);
  }
  const hip = P(hipW), sh = P(shW);
  g.lineWidth = Math.max(1.5, 0.36 * k);
  g.beginPath(); g.moveTo(hip[0], hip[1]); g.lineTo(sh[0], sh[1]); g.stroke();
  g.strokeStyle = 'rgba(0,0,0,0.25)';
  g.lineWidth = Math.max(1, 0.1 * k);
  if (reach) {
    // Arms out to the ball, hands together.
    g.strokeStyle = col; g.lineWidth = Math.max(1, 0.1 * k);
    const hand = P(reach);
    for (const dy of [-0.18, 0.18]) { const a = P(v3(shW.x, shW.y + dy, shW.z)); g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(hand[0], hand[1]); g.stroke(); }
  } else {
    for (const dy of [-0.24, 0.24]) { const a = P(v3(base.x, base.y + dy, 1.42)), b = P(v3(base.x, base.y + dy * 1.1, 0.95)); g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke(); }
  }
  const head = P(v3(shW.x, shW.y, shW.z + 0.17));
  g.fillStyle = '#c99a72';
  g.beginPath(); g.arc(head[0], head[1], Math.max(1.5, 0.11 * k), 0, Math.PI * 2); g.fill();
  if (col !== '#f3f1e8') { g.strokeStyle = col; g.lineWidth = 2; g.beginPath(); g.arc(head[0], head[1], Math.max(3, 0.2 * k), 0, Math.PI * 2); g.stroke(); }
}

function frameAt(s: StumpsResult, t: number) {
  const f = s.frames;
  let i = 0;
  while (i < f.length - 1 && f[i + 1].t <= t) i++;
  return f[i];
}

// drawing helpers
const sub = (a: Vec3, b: Vec3) => v3(a.x - b.x, a.y - b.y, a.z - b.z);
const add = (a: Vec3, b: Vec3) => v3(a.x + b.x, a.y + b.y, a.z + b.z);
const scale = (a: Vec3, s: number) => v3(a.x * s, a.y * s, a.z * s);
const dot3 = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec3, b: Vec3) => v3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const norm = (a: Vec3) => { const l = Math.hypot(a.x, a.y, a.z) || 1; return v3(a.x / l, a.y / l, a.z / l); };
const dist = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
function poly(g: CanvasRenderingContext2D, pts: P3[], fill: string) {
  if (pts.some((p) => p[2] <= 0.3)) return;
  g.beginPath();
  pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
  g.closePath();
  g.fillStyle = fill;
  g.fill();
}
function line(g: CanvasRenderingContext2D, a: P3, b: P3, width: number) {
  if (a[2] <= 0.3 || b[2] <= 0.3) return;
  g.lineWidth = width; g.lineCap = 'round';
  g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke();
}
function rod(g: CanvasRenderingContext2D, P: (p: Vec3) => P3, a: Vec3, b: Vec3, thick: number, col: string) {
  const pa = P(a), pb = P(b);
  if (pa[2] <= 0.3 || pb[2] <= 0.3) return;
  // Width from the distance: project a point offset sideways by the thickness.
  const zMid = (pa[2] + pb[2]) / 2;
  const px = Math.max(1, (thick * Math.abs(P(v3(a.x, a.y + 1, a.z))[0] - pa[0])));
  g.strokeStyle = col;
  line(g, pa, pb, zMid > 0 ? px : 1);
}
function path(g: CanvasRenderingContext2D, pts: P3[], width: number) {
  const ok = pts.filter((p) => p[2] > 0.3);
  if (ok.length < 2) return;
  g.lineWidth = width; g.lineJoin = 'round';
  g.beginPath();
  ok.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
  g.stroke();
}
function dot(g: CanvasRenderingContext2D, p: P3, r: number, fill: string) {
  g.fillStyle = fill;
  g.beginPath(); g.arc(p[0], p[1], r, 0, Math.PI * 2); g.fill();
}
