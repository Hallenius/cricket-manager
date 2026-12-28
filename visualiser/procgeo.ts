// Procedural shapes for the 3D view: lofted grids, lathes and extrusions, with
// simplex noise pushing the surface about so nothing is a plain box or ball.
import * as THREE from 'three';
import { SimplexNoise } from 'three/examples/jsm/math/SimplexNoise.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { LITE, once, rng, SKIN_STRIP } from './proctex.ts';

const simplex = new SimplexNoise({ random: rng(99) });
export const noise3 = (x: number, y: number, z: number) => simplex.noise3d(x, y, z);
const clamp01 = (k: number) => Math.max(0, Math.min(1, k));
const bump = (x: number, c: number, w: number) => Math.exp(-(((x - c) / w) ** 2));

/**
 * A surface from a function of (u, v), both 0..1. `closed` joins u = 1 to u = 0
 * with no seam in the shading. Faces are turned to point outward.
 */
export function grid(nu: number, nv: number, fn: (u: number, v: number, out: THREE.Vector3) => void, o: { closed?: boolean; uv?: (u: number, v: number) => [number, number] } = {}): THREE.BufferGeometry {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [], p = new THREE.Vector3(), c = new THREE.Vector3();
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    fn(o.closed && i === nu ? 0 : i / nu, j / nv, p);
    pos.push(p.x, p.y, p.z); c.add(p);
    uv.push(...(o.uv ? o.uv(i / nu, j / nv) : [i / nu, j / nv]));
  }
  c.divideScalar((nu + 1) * (nv + 1));
  const w = nu + 1;
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = j * w + i; idx.push(a, a + 1, a + w, a + 1, a + w + 1, a + w); }
  // Signed volume about the middle: negative means it's inside out.
  let vol = 0;
  const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3();
  for (let i = 0; i < idx.length; i += 3) {
    A.fromArray(pos, idx[i] * 3).sub(c); B.fromArray(pos, idx[i + 1] * 3).sub(c); C.fromArray(pos, idx[i + 2] * 3).sub(c);
    vol += A.dot(B.cross(C));
  }
  if (vol < 0) for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  if (o.closed) {
    const n = g.getAttribute('normal') as THREE.BufferAttribute;
    for (let j = 0; j <= nv; j++) {
      A.fromBufferAttribute(n, j * w).add(B.fromBufferAttribute(n, j * w + nu)).normalize();
      n.setXYZ(j * w, A.x, A.y, A.z); n.setXYZ(j * w + nu, A.x, A.y, A.z);
    }
  }
  return g;
}

const pw = (v: number, e: number) => Math.sign(v) * Math.abs(v) ** e;
/** A rounded box (e near 0.3) or ellipsoid (e = 1), half-sizes a by b by c, with lumps of `rough` metres. */
export function blob(a: number, b: number, c: number, e = 1, rough = 0, seg = 10): THREE.BufferGeometry {
  return grid(seg, Math.max(4, Math.round(seg * 0.7)), (u, v, p) => {
    const th = u * Math.PI * 2, ph = (v - 0.5) * Math.PI, r = pw(Math.cos(ph), e);
    p.set(pw(Math.cos(th), e) * r * a, pw(Math.sin(ph), e) * b, pw(Math.sin(th), e) * r * c);
    if (rough) p.multiplyScalar(1 + (noise3(p.x * 40, p.y * 40, p.z * 40) * rough) / Math.max(a, b, c));
  }, { closed: true });
}
/** A stick with round ends between two points. */
export function rod(a: THREE.Vector3, b: THREE.Vector3, r0: number, r1 = r0, seg = 8): THREE.BufferGeometry {
  const d = b.clone().sub(a), len = d.length();
  const g = grid(seg, 6, (u, v, p) => {
    const k = [0, 0.03, 0.12, 0.5, 0.88, 0.97, 1][Math.round(v * 6)], r = [0, 0.7, 1, 1, 1, 0.7, 0][Math.round(v * 6)] * (r0 + (r1 - r0) * k);
    p.set(Math.cos(u * Math.PI * 2) * r, k * len, Math.sin(u * Math.PI * 2) * r);
  }, { closed: true });
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.divideScalar(len || 1)));
  return g.translate(a.x, a.y, a.z);
}
/** Join pieces into one (they need the same attributes). */
export function join(gs: THREE.BufferGeometry[]): THREE.BufferGeometry {
  return mergeGeometries(gs.map((g) => { const q = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(q.attributes)) if (!['position', 'normal', 'uv'].includes(k)) q.deleteAttribute(k); return q; }))!;
}

/** A surface of revolution about the z axis from [radius, height] points, with UVs in tiles of `tile` metres and flat steps. */
export function lathe(profile: [number, number][], segs: number, tile: number, flat = true): THREE.BufferGeometry {
  const g0 = new THREE.LatheGeometry(profile.map(([r, h]) => new THREE.Vector2(r, h)), segs);
  const uv = g0.getAttribute('uv') as THREE.BufferAttribute, n = profile.length;
  const run = [0];
  for (let i = 1; i < n; i++) run.push(run[i - 1] + Math.hypot(profile[i][0] - profile[i - 1][0], profile[i][1] - profile[i - 1][1]));
  const around = Math.max(1, Math.round((2 * Math.PI * Math.max(...profile.map((p) => p[0]))) / tile));
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * around, run[i % n] / tile);
  const g = flat ? g0.toNonIndexed() : g0;
  if (flat) g.computeVertexNormals();
  return g.rotateX(Math.PI / 2);
}

// ---------------------------------------------------------------- equipment
/** A stump one unit tall about its middle: pointed ferrule, tapered barrel, domed top with the bail groove. */
export const stumpShape = () => once('g-stump', () => new THREE.LatheGeometry([[0, -0.5], [0.012, -0.498], [0.0185, -0.47], [0.019, -0.2], [0.0188, 0.2], [0.0183, 0.44], [0.0168, 0.446], [0.0168, 0.456], [0.0186, 0.462], [0.0186, 0.486], [0.0165, 0.494], [0.011, 0.498], [0.006, 0.493], [0, 0.492]].map(([r, y]) => new THREE.Vector2(r, y)), LITE ? 10 : 18));
/** A bail one unit long: a turned barrel between two spigots. */
export const bailShape = () => once('g-bail', () => new THREE.LatheGeometry([[0, -0.5], [0.0055, -0.49], [0.006, -0.36], [0.0062, -0.32], [0.0105, -0.3], [0.0112, -0.24], [0.0085, -0.21], [0.0098, -0.12], [0.0108, 0], [0.0098, 0.12], [0.0085, 0.21], [0.0112, 0.24], [0.0105, 0.3], [0.0062, 0.32], [0.006, 0.36], [0.0055, 0.49], [0, 0.5]].map(([r, y]) => new THREE.Vector2(r, y)), 10));
/** The ball: a sphere with the seam standing proud round its equator. */
export const ballShape = (r: number) => once('g-ball', () => grid(LITE ? 24 : 40, LITE ? 18 : 32, (u, v, p) => {
  const ph = (v - 0.5) * Math.PI, q = r * (1 + 0.028 * bump(ph, 0, 0.12) + 0.002 * noise3(Math.cos(u * 6.283) * 4, ph * 4, Math.sin(u * 6.283) * 4));
  p.set(Math.cos(u * Math.PI * 2) * Math.cos(ph) * q, Math.sin(ph) * q, Math.sin(u * Math.PI * 2) * Math.cos(ph) * q);
}, { closed: true }));

/** The blade: bowed face, thick edges, a spine that swells at the sweet spot, sloping shoulders and a rounded toe. Local -Y is down the bat, the face is +Z. */
export const bladeShape = () => once('g-blade', () => {
  // Round the blade: across the face, down one edge, across the back over the spine, and up the other edge.
  const N = 28;
  return grid(N, 30, (u, v, p) => {
    const y = -0.262 - 0.6 * v, k = v;
    const shoulder = clamp01((k - 0.015) / 0.1), toe = clamp01((1 - k) / 0.035);
    const half = (0.017 + 0.037 * Math.sin((shoulder * Math.PI) / 2)) * (0.8 + 0.2 * Math.sqrt(toe)) * (k === 0 || k === 1 ? 0 : 1);
    const swell = 0.6 + 0.4 * bump(k, 0.72, 0.28), body = (0.35 + 0.65 * shoulder) * (0.55 + 0.45 * Math.sqrt(toe));
    const edge = 0.026 * swell * body, spine = 0.056 * swell * body;
    const q = u * N;
    let x: number, z: number;
    if (q <= 12) { x = -1 + q / 6; z = 0.02 + 0.0025 * (1 - x * x) - 0.004 * Math.abs(x) ** 8; } // face
    else if (q <= 14) { x = 1; z = 0.014 - edge * ((q - 12) / 2) * 0.9; }
    else if (q <= 26) { x = 1 - (q - 14) / 6; z = 0.016 - edge - (spine - edge) * (1 - Math.abs(x)) ** 1.35 * (1 - 0.25 * bump(x, 0, 0.12)); } // back
    else { x = -1; z = 0.014 - edge * (1 - (q - 26) / 2) * 0.9; }
    p.set(x * half, y, k === 0 || k === 1 ? 0 : z);
  }, { closed: true, uv: (u, v) => [u, 1 - v] });
});
/** The handle: a rubber grip with ribs, a rolled top and the splice at the bottom. */
export const handleShape = () => once('g-handle', () => {
  const pts: THREE.Vector2[] = [new THREE.Vector2(0, -0.29), new THREE.Vector2(0.02, -0.285), new THREE.Vector2(0.019, -0.262)];
  for (let i = 0; i <= 40; i++) pts.push(new THREE.Vector2(0.0168 + 0.0011 * Math.sin(i * 1.9) + 0.0012 * (i / 40), -0.255 + (i / 40) * 0.44));
  pts.push(new THREE.Vector2(0.0205, 0.19), new THREE.Vector2(0.0195, 0.198), new THREE.Vector2(0, 0.201));
  const g = new THREE.LatheGeometry(pts, LITE ? 8 : 12), uv = g.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 2, uv.getY(i) * 8);
  return g;
});

// ---------------------------------------------------------------- the head and what's on it (y up, z to the front)
/** Point of the head in a direction: a skull with brow, eye sockets, cheekbones and a jaw. */
function skull(d: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  const { x, y, z } = d, f = Math.max(0, z);
  const jaw = Math.max(0, -y);
  let r = 1;
  r -= 0.075 * f * (bump(x, 0.33, 0.16) + bump(x, -0.33, 0.16)) * bump(y, 0.12, 0.13); // sockets
  r += 0.03 * f * bump(y, 0.32, 0.12); // brow
  r += 0.035 * f * (bump(x, 0.5, 0.2) + bump(x, -0.5, 0.2)) * bump(y, -0.12, 0.18); // cheekbones
  r += 0.07 * f * bump(x, 0, 0.28) * bump(y, -0.72, 0.2); // chin
  r += 0.03 * f * bump(x, 0, 0.22) * bump(y, -0.4, 0.09); // lips
  return out.set(x * 0.088 * (1 - 0.24 * jaw ** 1.4), y * (y > 0 ? 0.113 : 0.122), z * (z > 0 ? 0.098 : 0.106) * (1 - 0.12 * jaw * (z < 0 ? 1.6 : 0.4))).multiplyScalar(r);
}
const dirOf = (u: number, v: number, out: THREE.Vector3) => { const th = u * Math.PI * 2, ph = v * Math.PI; return out.set(-Math.cos(th) * Math.sin(ph), Math.cos(ph), Math.sin(th) * Math.sin(ph)); };
const plain = (g: THREE.BufferGeometry) => { const uv = g.getAttribute('uv') as THREE.BufferAttribute; for (let i = 0; i < uv.count; i++) uv.setY(i, 0.02 + (uv.getY(i) % 1) * (SKIN_STRIP - 0.04)); return g; };
export const plainSkin = plain;

export const headShape = () => once('g-head', () => {
  const d = new THREE.Vector3();
  const head = grid(LITE ? 20 : 32, LITE ? 14 : 24, (u, v, p) => { skull(dirOf(u, v, d), p); }, { closed: true, uv: (u, v) => [u, SKIN_STRIP + (1 - v) * (1 - SKIN_STRIP)] });
  const nose = plain(grid(10, 8, (u, v, p) => {
    const th = u * Math.PI * 2, w = Math.sin(v * Math.PI) ** 0.7, k = v; // from the bridge down to the tip
    p.set(Math.cos(th) * w * (0.007 + 0.009 * k), 0.016 - k * 0.045, 0.088 + 0.02 * k * w + Math.sin(th) * w * (0.007 + 0.009 * k));
  }, { closed: true }));
  const ears = [-1, 1].map((s) => plain(blob(0.008, 0.03, 0.018, 1, 0.003, 10)).rotateX(-0.15).translate(s * 0.088, -0.004, -0.008));
  return join([head, nose, ...ears]);
});
/** A shell just outside the skull, down to `low(front)` radians from the top (front runs -1 at the back to 1). */
function shell(off: number, low: (front: number) => number, seg: number, rough = 0, freq = 60): THREE.BufferGeometry {
  const d = new THREE.Vector3();
  return grid(seg, Math.round(seg * 0.5), (u, v, p) => {
    dirOf(u, (v * low(Math.sin(u * Math.PI * 2))) / Math.PI, d);
    const n = rough ? noise3(d.x * freq * 0.1, d.y * freq * 0.1, d.z * freq * 0.1) * rough : 0;
    skull(d, p); p.addScaledVector(d, off + n);
  }, { closed: true, uv: (u, v) => [u * 2, v] });
}
export const hairShape = () => once('g-hair', () => shell(0.006, (f) => 2.2 - 1.12 * clamp01(f * 0.9 + 0.62), LITE ? 18 : 28, 0.006, 110));
/** A cap or helmet peak: a curved tongue from the brow. */
function peak(w: number, len: number, y: number, z: number, droop: number): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(-w, 0); s.bezierCurveTo(-w * 1.02, len * 0.75, -w * 0.5, len, 0, len); s.bezierCurveTo(w * 0.5, len, w * 1.02, len * 0.75, w, 0); s.quadraticCurveTo(0, len * 0.34, -w, 0);
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.004, bevelEnabled: true, bevelSize: 0.0015, bevelThickness: 0.0015, bevelSegments: 1, curveSegments: 10 });
  g.rotateX(Math.PI / 2);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), zz = p.getZ(i); p.setY(i, p.getY(i) - (x * x) / (w * 3.2) - droop * zz * zz * 6 - zz * droop); }
  const uv = g.getAttribute('uv') as THREE.BufferAttribute; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 6, uv.getY(i) * 6);
  g.computeVertexNormals();
  return g.translate(0, y, z);
}
export const capShape = () => once('g-cap', () => {
  const crown = shell(0.012, (f) => 1.34 - 0.06 * f, 28, 0.003, 30);
  const band = grid(28, 2, (u, v, p) => { const th = u * Math.PI * 2; p.set(Math.cos(th) * 0.099, 0.014 + v * 0.02 + 0.006 * Math.sin(th), Math.sin(th) * 0.112); }, { closed: true });
  return join([crown, band, blob(0.008, 0.005, 0.008, 1, 0, 8).translate(0, 0.137, 0), peak(0.074, 0.082, 0.034, 0.076, 0.35)]);
});
export const sunhatShape = () => once('g-hat', () => {
  const prof: [number, number][] = [[0.001, 0.142], [0.05, 0.142], [0.078, 0.136], [0.094, 0.118], [0.104, 0.075], [0.112, 0.042], [0.15, 0.036], [0.19, 0.026], [0.2, 0.021], [0.2, 0.016], [0.19, 0.02], [0.15, 0.029], [0.108, 0.034]];
  return grid(32, prof.length - 1, (u, v, p) => { const [r, y] = prof[Math.round(v * (prof.length - 1))], th = u * Math.PI * 2, b = clamp01((r - 0.11) / 0.09); p.set(Math.cos(th) * r * 0.95, y + b * 0.012 * Math.sin(th * 2 + 0.6) + 0.002 * noise3(Math.cos(th) * 3, y * 20, Math.sin(th) * 3), Math.sin(th) * r * 1.04); }, { closed: true, uv: (u, v) => [u * 2, v] });
});
export const helmetShape = () => once('g-helmet', () => {
  // Shell with a raised ridge and vents, ear pieces that come down at the sides, and a peak.
  const d = new THREE.Vector3();
  const sh = grid(LITE ? 24 : 36, 16, (u, v, p) => {
    const f = Math.sin(u * Math.PI * 2), side = Math.abs(Math.cos(u * Math.PI * 2));
    dirOf(u, (v * (1.72 - 0.42 * clamp01(f * 1.3) + 0.4 * side ** 3)) / Math.PI, d);
    const ridge = 0.004 * bump(d.x, 0, 0.18) * clamp01(d.y * 2) * clamp01((1 - d.y) * 8) - 0.003 * (bump(Math.abs(d.x), 0.42, 0.05) * clamp01(d.y * 3 - 0.6)), lip = 0.004 * clamp01((v - 0.93) * 14);
    skull(d, p); p.addScaledVector(d, 0.024 + ridge + lip); p.y -= 0.012 * d.y ** 6;
  }, { closed: true, uv: (u, v) => [u * 2, v] });
  return join([sh, peak(0.088, 0.062, 0.05, 0.096, 0.25), blob(0.062, 0.034, 0.006, 0.6, 0, 12).rotateX(0.2).translate(0, -0.06, -0.104)]);
});
/** The steel grille: bars bowed round the face, with uprights. */
export const grilleShape = () => once('g-grille', () => {
  const arc = (y: number, r: number) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(Array.from({ length: 9 }, (_, i) => { const a = Math.PI * (0.06 + 0.11 * i); return new THREE.Vector3(Math.cos(a) * 0.106, y - 0.012 * Math.sin(a), Math.sin(a) * r); })), LITE ? 10 : 18, 0.0026, 5);
  const ups = [-0.045, 0.045].map((x) => rod(new THREE.Vector3(x, 0.024, 0.128), new THREE.Vector3(x, -0.108, 0.126), 0.0024, 0.0024, 5));
  return join([arc(0.012, 0.142), arc(-0.022, 0.147), arc(-0.056, 0.146), arc(-0.09, 0.138), ...ups]);
});

// ---------------------------------------------------------------- hands and feet (a hand hangs down -Y from the wrist; toes point along +Z)
const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
/** A hand with curled fingers and a thumb; gloves are padded, with rolls on the fingers and a cuff. */
export const handShape = (kind: 'bare' | 'batting' | 'keeping') => once(`g-hand-${kind}`, () => {
  const parts: THREE.BufferGeometry[] = [], seg = LITE ? 5 : 7;
  if (kind === 'keeping') {
    parts.push(blob(0.062, 0.07, 0.032, 0.65, 0.003, 14).translate(0, -0.055, 0.004));
    for (let i = 0; i < 4; i++) { const x = (i - 1.5) * 0.028; parts.push(rod(v3(x, -0.09, 0), v3(x * 1.25, -0.165 + Math.abs(i - 1.5) * 0.008, 0.026), 0.019, 0.016, seg)); }
    parts.push(rod(v3(0.05, -0.04, 0.01), v3(0.092, -0.1, 0.03), 0.02, 0.017, seg));
    parts.push(grid(5, 4, (u, v, p) => p.set(0.05 + 0.036 * u * (0.4 + 0.6 * v), -0.05 - 0.06 * v, 0.02 + 0.006 * Math.sin(u * 3.1)))); // webbing
    parts.push(new THREE.LatheGeometry([[0.04, -0.012], [0.05, 0.02], [0.06, 0.075], [0.054, 0.078], [0.038, 0.02]].map(([r, y]) => new THREE.Vector2(r, y)), 14));
    return join(parts);
  }
  const fat = kind === 'batting' ? 1.5 : 1;
  parts.push(blob(0.041 * (0.8 + 0.2 * fat), 0.052, 0.0165 * fat, 0.6, 0.002, 12).translate(0, -0.04, 0));
  for (let i = 0; i < 4; i++) {
    const x = (i - 1.5) * 0.0205, l = 1 - 0.13 * Math.abs(i - 1.3), r = 0.0092 * fat;
    const a = v3(x, -0.082, 0), b = v3(x, -0.082 - 0.032 * l, 0.012), c = v3(x, -0.078 - 0.034 * l, 0.04), e = v3(x, -0.052, 0.05);
    parts.push(rod(a, b, r, r * 0.95, seg), rod(b, c, r * 0.95, r * 0.9, seg), rod(c, e, r * 0.9, r * 0.8, seg));
    // Padded rolls across the backs of the fingers and hand.
    if (kind === 'batting') for (const [y, z] of [[-0.03, -0.02], [-0.058, -0.021], [-0.088, -0.014], [-0.112, 0.004]]) parts.push(blob(0.0105, 0.0125, 0.011, 0.75, 0, LITE ? 5 : 7).translate(x, y, z));
  }
  parts.push(rod(v3(0.036, -0.03, 0.006), v3(0.05, -0.066, 0.026), 0.0115 * fat, 0.0095 * fat, seg), rod(v3(0.05, -0.066, 0.026), v3(0.034, -0.086, 0.044), 0.0095 * fat, 0.008 * fat, seg));
  if (kind === 'batting') parts.push(new THREE.LatheGeometry([[0.03, -0.01], [0.04, 0.01], [0.044, 0.05], [0.04, 0.053], [0.028, 0.01]].map(([r, y]) => new THREE.Vector2(r, y)), 12));
  return join(parts);
});
/** A cricket shoe's upper: lofted heel to toe, with a tongue and collar. */
export const shoeShape = () => once('g-shoe', () => {
  const upper = grid(LITE ? 10 : 14, 12, (u, v, p) => {
    const z = -0.092 + 0.262 * v, th = u * Math.PI * 2, end = Math.sin(Math.min(1, Math.min(v, 1 - v) * 5) * (Math.PI / 2)) ** 0.7;
    const w = (0.036 + 0.014 * bump(v, 0.72, 0.28)) * end, top = (0.03 + 0.05 * clamp01(1.25 - v * 1.9) + 0.012 * bump(v, 0.55, 0.2)) * (0.35 + 0.65 * end);
    const s = Math.sin(th);
    p.set(Math.cos(th) * w * (s > 0 ? 1 - 0.3 * s * clamp01(1 - v) : 1), 0.02 + (s > 0 ? s * top : s * 0.006), z);
  }, { closed: true, uv: (u, v) => [u * 2, v * 1.5] });
  const laces = [0, 1, 2, 3].map((i) => rod(v3(-0.02, 0.083 - i * 0.0085, 0.032 + i * 0.02), v3(0.02, 0.085 - i * 0.0085, 0.036 + i * 0.02), 0.0028, 0.0028, 5));
  return join([upper, ...laces]);
});
/** The sole: the outline of a foot, extruded, with spikes. */
export const soleShape = () => once('g-sole', () => {
  const s = new THREE.Shape();
  s.moveTo(0, -0.1); s.bezierCurveTo(0.05, -0.1, 0.038, -0.02, 0.04, 0.03); s.bezierCurveTo(0.06, 0.09, 0.05, 0.175, 0, 0.178); s.bezierCurveTo(-0.05, 0.175, -0.06, 0.09, -0.04, 0.03); s.bezierCurveTo(-0.038, -0.02, -0.05, -0.1, 0, -0.1);
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.014, bevelEnabled: true, bevelSize: 0.003, bevelThickness: 0.003, bevelSegments: 1, curveSegments: 6 });
  const uv = g.getAttribute('uv') as THREE.BufferAttribute; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 6, uv.getY(i) * 6);
  // Shape y becomes toe-ward z, extrusion becomes height.
  g.applyMatrix4(new THREE.Matrix4().makeBasis(v3(-1, 0, 0), v3(0, 0, 1), v3(0, 1, 0)));
  return g.translate(0, 0.004, 0);
});

// ---------------------------------------------------------------- scattered detail
/** A clump of bent grass blades about 1 unit tall. Normals point up, so it's lit like the ground. */
export const tuftShape = () => once('g-tuft', () => {
  const r = rng(17), pos: number[] = [], nrm: number[] = [], uv: number[] = [];
  for (let i = 0; i < (LITE ? 5 : 7); i++) {
    const a = r() * 6.283, x = (r() - 0.5) * 1.6, y = (r() - 0.5) * 1.6, h = 0.6 + r() * 0.5, l = 0.25 + r() * 0.5, w = 0.07;
    const ax = Math.cos(a), ay = Math.sin(a), at = (k: number, s: number) => [x + ax * l * k * k + -ay * w * s * (1 - k), y + ay * l * k * k + ax * w * s * (1 - k), h * k];
    const [p0, p1, p2, p3, tip] = [at(0, -1), at(0, 1), at(0.55, -1), at(0.55, 1), at(1, 0)];
    for (const [p, k] of [[p0, 0], [p1, 0], [p2, 0.55], [p1, 0], [p3, 0.55], [p2, 0.55], [p2, 0.55], [p3, 0.55], [tip, 1]] as [number[], number][]) { pos.push(...p); nrm.push(0, 0, 1); uv.push(0.5, k); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
});
/** A lump of dirt or stone, radius about 1. */
export const clodShape = (detail = 1) => once(`g-clod${detail}`, () => {
  const g = new THREE.IcosahedronGeometry(1, detail), p = g.getAttribute('position') as THREE.BufferAttribute, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); v.multiplyScalar(1 + 0.32 * noise3(v.x * 1.3, v.y * 1.3, v.z * 1.3) + 0.1 * noise3(v.x * 4, v.y * 4, v.z * 4)); p.setXYZ(i, v.x, v.y, v.z * 0.8); }
  g.computeVertexNormals();
  return g;
});
/** A gum tree about 1 unit tall: trunk and canopy, coloured by vertex. */
export const treeShape = () => once('g-tree', () => {
  const paint = (g: THREE.BufferGeometry, c: string) => { const n = g.getAttribute('position').count, k = new THREE.Color(c), a = new Float32Array(n * 3); for (let i = 0; i < n; i++) k.toArray(a, i * 3); g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g; };
  const trunk = rod(v3(0, 0, 0), v3(0.03, 0, 0.6), 0.03, 0.016, 7);
  const parts = [paint(trunk.toNonIndexed(), '#a3917a')];
  for (const [x, y, z, s] of [[0, 0, 0.72, 0.24], [0.16, 0.08, 0.6, 0.17], [-0.15, 0.05, 0.64, 0.18], [0.02, -0.16, 0.58, 0.16]]) {
    const g = new THREE.IcosahedronGeometry(1, 1), p = g.getAttribute('position') as THREE.BufferAttribute, v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); v.multiplyScalar(s * (1 + 0.34 * noise3(v.x * 2.2 + x * 9, v.y * 2.2, v.z * 2.2))); p.setXYZ(i, v.x + x, v.y + y, v.z * 0.8 + z); }
    g.computeVertexNormals(); parts.push(paint(g, '#5d7a45'));
  }
  return mergeGeometries(parts)!;
});
/** A seated spectator facing +x, about 0.9 m from seat to crown: body (takes the shirt colour) and head (takes the skin tone). */
export const fanShapes = () => once('g-fan', () => {
  const n = 6;
  const body = join([
    grid(n, 4, (u, v, p) => { const r = [0.17, 0.19, 0.21, 0.2, 0.05][Math.round(v * 4)], th = u * Math.PI * 2; p.set(Math.cos(th) * r * 0.62, Math.sin(th) * r, v * 0.56); }, { closed: true }),
    grid(5, 1, (u, v, p) => { const th = u * Math.PI * 2; p.set(v * 0.42, Math.sin(th) * 0.17, 0.08 + Math.cos(th) * 0.07); }, { closed: true }), // lap
  ]);
  const head = grid(n, 4, (u, v, p) => { const ph = (v - 0.5) * Math.PI, th = u * Math.PI * 2; p.set(Math.cos(th) * Math.cos(ph) * 0.1, Math.sin(th) * Math.cos(ph) * 0.085, 0.68 + Math.sin(ph) * 0.125); }, { closed: true });
  // Hair, or a cap, on top.
  const p = head.getAttribute('position') as THREE.BufferAttribute, col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) col.fill(p.getZ(i) > 0.72 || p.getX(i) < -0.05 ? 0.16 : 1, i * 3, i * 3 + 3);
  head.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return { body, head };
});
/** A moulded plastic stadium seat, facing +x: a curved profile, extruded. */
export const seatShape = () => once('g-seat', () => {
  const s = new THREE.Shape();
  s.moveTo(0.36, 0.36); s.lineTo(0.03, 0.33); s.lineTo(-0.05, 0.42); s.lineTo(-0.12, 0.78); s.lineTo(-0.16, 0.78); s.lineTo(-0.09, 0.36); s.lineTo(0.02, 0.28); s.lineTo(0.36, 0.31);
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.42, bevelEnabled: false, curveSegments: 2 });
  return g.applyMatrix4(new THREE.Matrix4().makeBasis(v3(1, 0, 0), v3(0, 0, 1), v3(0, -1, 0))).translate(0, 0.21, 0);
});
