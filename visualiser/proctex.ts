// Procedural textures for the 3D view. Everything is drawn on offscreen 2D
// canvases when first needed: a colour picture and a grey height picture for
// each surface, from which the normal and roughness maps are worked out. So
// there are no image files, and no surface is one flat colour.
import * as THREE from 'three';

/** Phones and tablets get smaller textures and fewer scattered details. */
export const LITE = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

/** Small repeatable random numbers (so the ground looks the same every time). */
export function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

// ---------------------------------------------------------------- noise
const PERM = (() => {
  const r = rng(1234), p = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; }
  return new Uint8Array([...p, ...p]);
})();
const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
const grad = (h: number, x: number, y: number) => { const a = (h & 15) * (Math.PI / 8); return Math.cos(a) * x + Math.sin(a) * y; };
const GX = Float32Array.from({ length: 16 }, (_, i) => grad(i, 1, 0)), GY = Float32Array.from({ length: 16 }, (_, i) => grad(i, 0, 1));
/** Perlin noise (about -1..1) that repeats every `px` by `py` cells, so tiles join up. */
export function perlin(x: number, y: number, px: number, py = px): number {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const x0 = ((xi % px) + px) % px, y0 = ((yi % py) + py) % py, x1 = (x0 + 1) % px, y1 = (y0 + 1) % py;
  const at = (cx: number, cy: number, dx: number, dy: number) => { const h = PERM[PERM[cx & 255] + (cy & 255)] & 15; return GX[h] * dx + GY[h] * dy; };
  const u = fade(fx), v = fade(fy);
  const a = at(x0, y0, fx, fy), b = at(x1, y0, fx - 1, fy), c = at(x0, y1, fx, fy - 1), d = at(x1, y1, fx - 1, fy - 1);
  return (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * 1.5;
}
/** Layers of noise over a unit tile: `cells` across (and `cellsY` down) at the coarsest. */
export function fbm(u: number, v: number, cells: number, octaves: number, cellsY = cells): number {
  let sum = 0, amp = 0.5;
  for (let o = 0; o < octaves; o++) { sum += amp * perlin(u * cells, v * cellsY, cells, cellsY); cells *= 2; cellsY *= 2; amp *= 0.5; }
  return sum;
}

// ---------------------------------------------------------------- canvases to maps
type G2 = CanvasRenderingContext2D;
export function canvas(w: number, h: number): [HTMLCanvasElement, G2] {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d', { willReadFrequently: true })!];
}
function texture(c: HTMLCanvasElement, colour: boolean, repeat: boolean, aniso = 8): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  if (colour) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = LITE ? Math.min(4, aniso) : aniso;
  return t;
}

/** The three maps of a surface, ready to spread into a MeshStandardMaterial. */
export interface Maps { map: THREE.Texture; normalMap: THREE.Texture; roughnessMap: THREE.Texture }
export interface Recipe {
  w: number; h: number;
  /** Paint the colour. */
  colour: (g: G2, w: number, h: number) => void;
  /** Paint the height: mid grey is level, white is raised. */
  height: (g: G2, w: number, h: number) => void;
  /** Noise added to the height (and, times `tint`, to the colour), at a point of the unit tile. */
  noise?: (u: number, v: number) => number;
  tint?: number;
  /** How steep the relief looks. */
  relief: number;
  /** Roughness of the high ground and of the hollows. */
  rough: [number, number];
  repeat?: boolean;
}
/** Draw a surface: colour and height with 2D canvas calls, then the normal and roughness maps from the height. */
export function surface(r: Recipe): Maps {
  const { w, h } = r;
  const [cc, cg] = canvas(w, h), [hc, hg] = canvas(w, h);
  r.colour(cg, w, h);
  hg.fillStyle = '#808080'; hg.fillRect(0, 0, w, h);
  r.height(hg, w, h);
  const hd = hg.getImageData(0, 0, w, h).data;
  const H = new Float32Array(w * h);
  for (let i = 0; i < H.length; i++) H[i] = hd[i * 4] / 255;
  if (r.noise) {
    const img = cg.getImageData(0, 0, w, h), d = img.data, tint = (r.tint ?? 0) * 255;
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
      const n = r.noise(x / w, y / h);
      H[i] += n;
      if (tint) { d[i * 4] += n * tint; d[i * 4 + 1] += n * tint; d[i * 4 + 2] += n * tint; }
    }
    if (tint) cg.putImageData(img, 0, 0);
  }
  const [nc, ng] = canvas(w, h), [rc, rg] = canvas(w, h);
  const ni = ng.createImageData(w, h), ri = rg.createImageData(w, h);
  const [hi, lo] = r.rough, wrap = r.repeat !== false;
  for (let y = 0, i = 0; y < h; y++) {
    const up = (wrap ? (y + h - 1) % h : Math.max(0, y - 1)) * w, dn = (wrap ? (y + 1) % h : Math.min(h - 1, y + 1)) * w;
    for (let x = 0; x < w; x++, i++) {
      const lf = wrap ? (x + w - 1) % w : Math.max(0, x - 1), rt = wrap ? (x + 1) % w : Math.min(w - 1, x + 1);
      const dx = (H[y * w + lf] - H[y * w + rt]) * r.relief, dy = (H[dn + x] - H[up + x]) * r.relief;
      const k = 127.5 / Math.sqrt(dx * dx + dy * dy + 1), o = i * 4;
      ni.data[o] = 127.5 + dx * k; ni.data[o + 1] = 127.5 + dy * k; ni.data[o + 2] = 127.5 + k; ni.data[o + 3] = 255;
      const q = (lo + (hi - lo) * Math.max(0, Math.min(1, H[i]))) * 255;
      ri.data[o] = 255; ri.data[o + 1] = q; ri.data[o + 2] = 0; ri.data[o + 3] = 255;
    }
  }
  ng.putImageData(ni, 0, 0); rg.putImageData(ri, 0, 0);
  return { map: texture(cc, true, wrap), normalMap: texture(nc, false, wrap), roughnessMap: texture(rc, false, wrap, 4) };
}

const made = new Map<string, unknown>();
/** Make something once, and share it between figures and replays. */
export function once<T>(key: string, make: () => T): T {
  if (!made.has(key)) made.set(key, make());
  return made.get(key) as T;
}
/** The same maps repeated a different number of times. */
export function tiled(m: Maps, x: number, y: number): Maps {
  const c = (t: THREE.Texture) => { const q = t.clone(); q.repeat.set(x, y); return q; };
  return { map: c(m.map), normalMap: c(m.normalMap), roughnessMap: c(m.roughnessMap) };
}
/** Specks of two colours scattered over a canvas. */
function specks(g: G2, w: number, h: number, seed: number, n: number, cols: string[], min: number, max: number) {
  const r = rng(seed);
  for (let i = 0; i < n; i++) { g.fillStyle = cols[Math.floor(r() * cols.length)]; const s = min + r() * (max - min); g.fillRect(r() * w, r() * h, s, s * (0.6 + r() * 0.8)); }
}

// ---------------------------------------------------------------- the ground
export const GROUND_SPAN = 160;
/** The outfield from above: mown bands, the square, and patches of drier and lusher grass. */
export function outfieldTexture(boundary: number): THREE.Texture {
  return once('outfield', () => {
    const N = LITE ? 1024 : 2048, px = N / GROUND_SPAN;
    const [c, g] = canvas(N, N);
    g.fillStyle = '#346140'; g.fillRect(0, 0, N, N);
    g.save();
    g.beginPath(); g.arc(N / 2, N / 2, boundary * px, 0, Math.PI * 2); g.clip();
    g.fillStyle = '#42784a'; g.fillRect(0, 0, N, N);
    // Mown in bands both ways: a soft chequerboard.
    const band = 5 * px;
    for (let i = 0; i * band < N; i++) {
      g.fillStyle = i % 2 ? 'rgba(240,255,190,0.085)' : 'rgba(0,30,10,0.09)'; g.fillRect(0, i * band, N, band);
      g.fillStyle = i % 2 ? 'rgba(240,255,190,0.04)' : 'rgba(0,30,10,0.045)'; g.fillRect(i * band, 0, band, N);
    }
    // The square: the mown block the pitches are cut on, with old strips either side.
    const m = N / 2;
    g.fillStyle = 'rgba(205,205,130,0.18)'; g.fillRect(m - 15 * px, m - 11 * px, 30 * px, 22 * px);
    for (const [y, a] of [[-6.4, 0.2], [-3.2, 0.12], [3.2, 0.26], [6.4, 0.1]]) {
      g.fillStyle = `rgba(214,190,130,${a})`; g.fillRect(m - 12 * px, m + (y - 1.5) * px, 24 * px, 3 * px);
    }
    g.restore();
    // Uneven colour: broad patches of noise, stretched over the ground from a small picture.
    const n = 256, [pc, pg] = canvas(n, n), img = pg.createImageData(n, n);
    for (let y = 0, i = 0; y < n; y++) for (let x = 0; x < n; x++, i += 4) {
      const v = fbm(x / n, y / n, 9, 4);
      const dry = v > 0;
      img.data[i] = dry ? 196 : 4; img.data[i + 1] = dry ? 186 : 40; img.data[i + 2] = dry ? 96 : 14; img.data[i + 3] = Math.min(60, Math.abs(v) * 105);
    }
    pg.putImageData(img, 0, 0);
    g.imageSmoothingQuality = 'high';
    g.drawImage(pc, 0, 0, N, N);
    specks(g, N, N, 7, LITE ? 9000 : 30000, ['rgba(255,255,190,0.06)', 'rgba(0,25,0,0.08)'], 1, 3);
    return texture(c, true, false);
  });
}

/** A tile of grass blades: mostly white, to be multiplied over the outfield, with matching relief. */
export function turfMaps(): Maps {
  return once('turf', () => {
    const N = LITE ? 256 : 512, k = N / 256;
    const blades = (g: G2, seed: number, n: number, col: (q: number) => string) => {
      const r = rng(seed);
      g.lineCap = 'round';
      for (let i = 0; i < n; i++) {
        const x = r() * N, y = r() * N, l = (6 + r() * 12) * k, a = r() * Math.PI * 2, bend = (r() - 0.5) * 3 * k;
        g.strokeStyle = col(r()); g.lineWidth = (0.6 + r() * 0.8) * k;
        for (const ox of [-N, 0, N]) for (const oy of [-N, 0, N]) {
          const X = x + ox, Y = y + oy;
          if (X < -19 * k || Y < -19 * k || X > N + 19 * k || Y > N + 19 * k) continue;
          g.beginPath(); g.moveTo(X, Y); g.quadraticCurveTo(X + Math.cos(a) * l * 0.5 + bend, Y + Math.sin(a) * l * 0.5, X + Math.cos(a) * l, Y + Math.sin(a) * l); g.stroke();
        }
      }
    };
    return surface({
      w: N, h: N, relief: 2.4 * k, rough: [0.78, 1],
      colour: (g) => { g.fillStyle = '#c9d2bd'; g.fillRect(0, 0, N, N); blades(g, 31, 7000, (q) => { const v = 150 + q * 105; return `rgb(${v - 8},${v},${v - 34})`; }); },
      height: (g) => { g.fillStyle = '#404040'; g.fillRect(0, 0, N, N); blades(g, 31, 7000, (q) => { const v = 70 + q * 170; return `rgb(${v},${v},${v})`; }); },
    });
  });
}

/** The pitch: rolled clay with cracks, footholes, ball marks and the painted creases. `L` by `W` metres, `X0` behind the bowler's stumps. */
export function pitchMaps(L: number, W: number, X0: number, creases: [number, number, number, number][], marks: { feet: [number, number][]; good: [number, number][] }): Maps {
  return once('pitch', () => {
    const w = 2048, h = 256, px = w / L, py = h / W;
    const X = (x: number) => (x + X0) * px, Y = (y: number) => h / 2 + y * py;
    const cracks = (g: G2, col: string, width: number) => {
      const r = rng(77);
      g.strokeStyle = col; g.lineJoin = 'bevel'; g.lineCap = 'butt';
      const crack = (x: number, y: number, a: number, steps: number, lw: number) => {
        for (let s = 0; s < steps; s++) {
          const l = 3 + r() * 8, turn = a + (r() - 0.5) * 1.9;
          g.lineWidth = Math.max(0.4, lw * (1 - s / steps)); g.beginPath(); g.moveTo(x, y);
          x += Math.cos(turn) * l; y += Math.sin(turn) * l * 1.1; g.lineTo(x, y); g.stroke();
          if (r() < 0.14 && steps > 5) crack(x, y, a + (r() < 0.5 ? 1 : -1) * (0.7 + r() * 0.6), steps >> 1, lw * 0.7);
        }
      };
      for (let i = 0; i < 70; i++) crack(r() * w, r() * h, r() * Math.PI * 2, 6 + r() * 12, width * (0.4 + r() * 0.6));
    };
    const spot = (g: G2, x: number, y: number, rx: number, ry: number, inner: string, outer: string) => {
      g.save(); g.translate(X(x), Y(y)); g.scale(rx * px, ry * py);
      const gr = g.createRadialGradient(0, 0, 0, 0, 0, 1); gr.addColorStop(0, inner); gr.addColorStop(1, outer);
      g.fillStyle = gr; g.fillRect(-1, -1, 2, 2); g.restore();
    };
    const paint = (g: G2, col: string) => {
      g.strokeStyle = col; g.lineWidth = 0.05 * px;
      for (const [x0, y0, x1, y1] of creases) {
        g.lineWidth = x0 === x1 ? 0.05 * px : 0.05 * py;
        g.beginPath(); g.moveTo(X(x0), Y(y0)); g.lineTo(X(x1), Y(y1)); g.stroke();
      }
    };
    const scrapes = (g: G2, dark: string, light: string) => {
      const r = rng(19);
      for (const [fx, fy] of marks.feet) for (let i = 0; i < 26; i++) {
        g.strokeStyle = r() < 0.6 ? dark : light; g.lineWidth = 1 + r() * 3;
        const x = X(fx + (r() - 0.5) * 1.5), y = Y(fy + (r() - 0.5) * 0.5), l = 5 + r() * 18;
        g.beginPath(); g.moveTo(x, y); g.lineTo(x + l, y + (r() - 0.5) * 8); g.stroke();
      }
    };
    return surface({
      w, h, relief: 3.2, rough: [0.72, 1], repeat: false, tint: 0.5,
      noise: (u, v) => fbm(u, v, 48, 4, 6) * 0.16 + fbm(u, v, 160, 2, 20) * 0.09,
      colour: (g) => {
        g.fillStyle = '#c9b27c'; g.fillRect(0, 0, w, h);
        const r = rng(11);
        // Roller streaks along the pitch, and a tinge of live grass.
        for (let i = 0; i < 2200; i++) { g.fillStyle = r() < 0.5 ? 'rgba(255,245,205,0.09)' : 'rgba(112,88,46,0.08)'; g.fillRect(r() * w, r() * h, 10 + r() * 90, 1 + r() * 2); }
        for (let i = 0; i < 900; i++) { g.fillStyle = `rgba(118,136,66,${0.05 + r() * 0.12})`; g.fillRect(r() * w, r() * h, 3 + r() * 12, 1 + r() * 3); }
        for (const [x, y] of marks.feet) spot(g, x, y, 1.2, 0.36, 'rgba(110,84,48,0.62)', 'rgba(110,84,48,0)');
        for (const [x, y] of marks.good) {
          spot(g, x, y, 2.6, 0.55, 'rgba(120,96,58,0.2)', 'rgba(120,96,58,0)');
          for (let i = 0; i < 26; i++) spot(g, x + (r() - 0.5) * 4.6, y + (r() - 0.5) * 1.1, 0.07, 0.035, 'rgba(120,70,48,0.5)', 'rgba(120,80,48,0)');
        }
        cracks(g, 'rgba(96,72,40,0.42)', 1.5);
        paint(g, 'rgba(252,252,245,0.94)');
        scrapes(g, 'rgba(120,92,54,0.4)', 'rgba(222,204,156,0.4)');
      },
      height: (g) => {
        for (const [x, y] of marks.feet) spot(g, x, y, 0.8, 0.3, 'rgba(60,60,60,0.7)', 'rgba(60,60,60,0)');
        cracks(g, '#4a4a4a', 1.6); scrapes(g, '#565656', '#a8a8a8'); paint(g, 'rgba(160,160,160,0.7)');
      },
    });
  });
}

// ---------------------------------------------------------------- cloth, leather, skin and wood
/** Cricket whites: a fine weave with soft creases. Near white, so it takes the kit colour. */
export function clothMaps(): Maps {
  return once('cloth', () => {
    const N = LITE ? 256 : 512;
    // Broad creases: a soft ridge with a shadow beside it, built up from wide faint strokes.
    const folds = (g: G2, light: string, dark: string) => {
      const r = rng(3);
      g.lineCap = 'round';
      for (let i = 0; i < 16; i++) {
        const x = r() * N, y = r() * N, l = N * (0.25 + r() * 0.35), a = (r() - 0.5) * 1.1 + (r() < 0.7 ? Math.PI / 2 : 0.3), b = (r() - 0.5) * N * 0.22;
        for (const [o, col] of [[0, dark], [N * 0.03, light]] as const) for (let w = 6; w > 0; w--) for (const ox of [-N, 0, N]) for (const oy of [-N, 0, N]) {
          g.strokeStyle = col; g.lineWidth = N * 0.011 * w;
          const X = x + ox + o, Y = y + oy, q = l * (0.75 + 0.05 * w);
          g.beginPath(); g.moveTo(X, Y); g.quadraticCurveTo(X + Math.cos(a) * q * 0.5 + b, Y + Math.sin(a) * q * 0.5, X + Math.cos(a) * q, Y + Math.sin(a) * q); g.stroke();
        }
      }
    };
    return surface({
      w: N, h: N, relief: N / 60, rough: [0.75, 0.95], tint: 0.12,
      noise: (u, v) => fbm(u, v, 3, 2) * 0.5 + (((Math.floor(u * N) + Math.floor(v * N)) & 1) - 0.5) * 0.012,
      colour: (g) => { g.fillStyle = '#f1f1f1'; g.fillRect(0, 0, N, N); folds(g, 'rgba(255,255,255,0.04)', 'rgba(70,74,90,0.006)'); },
      height: (g) => folds(g, 'rgba(255,255,255,0.03)', 'rgba(0,0,0,0.03)'),
    });
  });
}
/** Grained leather and canvas for pads, gloves and shoes: near white, with stitching. */
export function leatherMaps(): Maps {
  return once('leather', () => {
    const N = 256;
    const stitch = (g: G2, col: string) => {
      g.strokeStyle = col; g.lineWidth = 2; g.setLineDash([6, 5]);
      for (const y of [32, 160]) { g.beginPath(); g.moveTo(0, y); g.lineTo(N, y); g.stroke(); }
      g.setLineDash([]);
    };
    return surface({
      w: N, h: N, relief: 1.6, rough: [0.45, 0.75], tint: 0.2, noise: (u, v) => fbm(u, v, 40, 2) * 0.16 + fbm(u, v, 4, 2) * 0.16,
      colour: (g) => {
        g.fillStyle = '#eeeeec'; g.fillRect(0, 0, N, N);
        specks(g, N, N, 51, 260, ['rgba(120,110,80,0.10)', 'rgba(70,90,50,0.10)', 'rgba(255,255,255,0.3)'], 1, 7);
        stitch(g, 'rgba(90,86,76,0.35)');
      },
      height: (g) => stitch(g, '#c8c8c8'),
    });
  });
}
/** Glossy moulded shell for helmets: near white, with faint scuffs. */
export function shellMaps(): Maps {
  return once('shell', () => surface({
    w: 256, h: 256, relief: 0.8, rough: [0.2, 0.42], tint: 0.12, noise: (u, v) => fbm(u, v, 6, 4) * 0.3,
    colour: (g) => { g.fillStyle = '#f0f0f0'; g.fillRect(0, 0, 256, 256); specks(g, 256, 256, 9, 90, ['rgba(255,255,255,0.35)', 'rgba(0,0,0,0.12)'], 1, 4); },
    height: (g) => { const r = rng(8); g.strokeStyle = 'rgba(60,60,60,0.5)'; for (let i = 0; i < 40; i++) { const x = r() * 256, y = r() * 256; g.beginPath(); g.moveTo(x, y); g.lineTo(x + r() * 20 - 10, y + r() * 8 - 4); g.stroke(); } },
  }));
}

/** The bottom of a skin texture is plain skin, for arms and hands; the rest wraps the head. */
export const SKIN_STRIP = 0.22;
/** Skin of one tone, with a face painted where the front of the head is (u = 0.25). */
export function skinMaps(tone: string): Maps {
  return once(`skin${tone}`, () => {
    const N = LITE ? 256 : 512, k = N / 512, headH = N * (1 - SKIN_STRIP);
    const col = new THREE.Color(tone), dark = col.clone().multiplyScalar(0.42).getStyle(), lum = col.r + col.g + col.b;
    const hair = lum > 1.75 ? '#5a4030' : '#17110d';
    const fx = (d: number) => (0.25 + d) * N, fy = (v: number) => (1 - v) * headH;
    const soft = (g: G2, x: number, y: number, rx: number, ry: number, c: string, a: number) => {
      g.save(); g.translate(x, y); g.scale(rx, ry); g.globalAlpha = a;
      const gr = g.createRadialGradient(0, 0, 0, 0, 0, 1); gr.addColorStop(0, c); gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr; g.fillRect(-1, -1, 2, 2); g.restore();
    };
    const oval = (g: G2, x: number, y: number, rx: number, ry: number, c: string) => { g.fillStyle = c; g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); g.fill(); };
    return surface({
      w: N, h: N, relief: 1.6 * k, rough: [0.46, 0.68], tint: 0.16, noise: (u, v) => fbm(u, v, 40, 3) * 0.26 + fbm(u, v, 5, 3) * 0.2,
      colour: (g) => {
        g.fillStyle = tone; g.fillRect(0, 0, N, N);
        // Warmth in the cheeks and nose, stubble round the jaw.
        for (const s of [-1, 1]) soft(g, fx(s * 0.075), fy(0.45), 26 * k, 24 * k, '#c0503c', 0.22);
        soft(g, fx(0), fy(0.47), 14 * k, 20 * k, '#c0503c', 0.16);
        soft(g, fx(0), fy(0.29), 84 * k, 46 * k, hair, 0.3);
        for (const s of [-1, 1]) {
          const x = fx(s * 0.056), y = fy(0.545);
          soft(g, x, y, 22 * k, 17 * k, dark, 0.55);
          oval(g, x, y, 10.5 * k, 5.6 * k, '#ece7de'); oval(g, x, y, 4.8 * k, 5.2 * k, '#3a271a'); oval(g, x, y, 2.4 * k, 2.6 * k, '#050403');
          oval(g, x - 1.6 * k, y - 1.8 * k, 1.1 * k, 1.1 * k, '#ffffff');
          g.strokeStyle = hair; g.lineWidth = 2.2 * k; g.beginPath(); g.ellipse(x, y + 0.6 * k, 11 * k, 6.4 * k, 0, Math.PI * 1.05, Math.PI * 1.95); g.stroke();
          g.lineWidth = 5 * k; g.beginPath(); g.moveTo(x - s * 12 * k, y - 15 * k); g.quadraticCurveTo(x + s * 4 * k, y - 21 * k, x + s * 15 * k, y - 13 * k); g.stroke();
        }
        soft(g, fx(0), fy(0.335), 24 * k, 9 * k, '#a04a42', 0.75);
        g.strokeStyle = dark; g.lineWidth = 2.2 * k; g.beginPath(); g.moveTo(fx(-0.036), fy(0.34)); g.quadraticCurveTo(fx(0), fy(0.328), fx(0.036), fy(0.34)); g.stroke();
      },
      height: () => {},
    });
  });
}

/** Willow: straight grain along the blade, stickers on the back and ball marks on the face. */
export function batMaps(): Maps {
  return once('bat', () => {
    const w = 256, h = LITE ? 512 : 1024, S = h / 1024;
    const grain = (g: G2, a: number, seed: number) => {
      const r = rng(seed);
      for (let i = 0; i < 30; i++) {
        let x = (i + 0.2 + r() * 0.6) * (w / 30);
        g.strokeStyle = `rgba(120,80,34,${a * (0.5 + r() * 0.7)})`; g.lineWidth = 0.8 + r() * 1.4;
        g.beginPath(); g.moveTo(x, 0);
        for (let y = 0; y <= h; y += h / 16) { x += (r() - 0.5) * 1.6; g.lineTo(x, y); }
        g.stroke();
      }
    };
    return surface({
      w, h, relief: 1.4, rough: [0.4, 0.62], repeat: false, tint: 0.2, noise: (u, v) => fbm(u, v, 24, 3, 6) * 0.2,
      colour: (g) => {
        g.fillStyle = '#e6cf9c'; g.fillRect(0, 0, w, h);
        g.fillStyle = 'rgba(176,112,58,0.16)'; g.fillRect(0, 0, 34, h); // a strip of darker heartwood
        grain(g, 0.42, 21);
        // u 0..0.44 is the face, 0.5..0.94 the back.
        const label = (x: number, y: number, W: number, H: number, up: boolean) => {
          g.save(); g.translate(x + W / 2, (y + H / 2) * S);
          g.fillStyle = '#c62331'; g.fillRect(-W / 2, (-H / 2) * S, W, H * S); g.fillStyle = '#f4f0e4'; g.fillRect(-W / 2, (H / 2 - 16) * S, W, 6 * S); g.fillStyle = '#15202e'; g.fillRect(-W / 2, (-H / 2) * S, W, 14 * S);
          g.rotate(up ? -Math.PI / 2 : Math.PI / 2); g.fillStyle = '#ffffff'; g.font = `bold ${Math.round(W * 0.42)}px Arial Narrow, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.scale(S, 1); g.fillText('YORKER', 0, 0);
          g.restore();
        };
        label(24, 120, 64, 250, true); label(140, 170, 86, 420, true);
        const r = rng(63);
        for (let i = 0; i < 26; i++) { g.fillStyle = `rgba(170,40,36,${0.08 + r() * 0.2})`; g.beginPath(); g.ellipse(14 + r() * 84, (520 + r() * 360) * S, 4 + r() * 5, (5 + r() * 8) * S, r(), 0, 7); g.fill(); }
        const toe = g.createLinearGradient(0, h * 0.93, 0, h); toe.addColorStop(0, 'rgba(90,70,40,0)'); toe.addColorStop(1, 'rgba(70,60,36,0.6)'); g.fillStyle = toe; g.fillRect(0, h * 0.93, w, h * 0.07);
      },
      height: (g) => grain(g, 0.9, 21),
    });
  });
}
/** Varnished ash for the stumps and bails, with bands of paint near the top. */
export function stumpMaps(): Maps {
  return once('stump', () => {
    const w = 128, h = 512;
    const grain = (g: G2, a: number) => { const r = rng(14); for (let i = 0; i < 26; i++) { const x = r() * w; g.strokeStyle = `rgba(110,70,26,${a * (0.4 + r())})`; g.lineWidth = 0.7 + r() * 1.6; g.beginPath(); g.moveTo(x, 0); g.bezierCurveTo(x + r() * 6 - 3, h * 0.3, x + r() * 8 - 4, h * 0.6, x + r() * 6 - 3, h); g.stroke(); } };
    return surface({
      w, h, relief: 1.2, rough: [0.3, 0.55], repeat: false, tint: 0.2, noise: (u, v) => fbm(u, v, 12, 3, 8) * 0.18,
      colour: (g) => {
        g.fillStyle = '#e8cf95'; g.fillRect(0, 0, w, h); grain(g, 0.35);
        g.fillStyle = '#1f4e8c'; g.fillRect(0, 40, w, 26); g.fillStyle = '#c62331'; g.fillRect(0, 70, w, 8);
        const mud = g.createLinearGradient(0, h * 0.86, 0, h); mud.addColorStop(0, 'rgba(120,90,50,0)'); mud.addColorStop(1, 'rgba(110,82,46,0.75)'); g.fillStyle = mud; g.fillRect(0, h * 0.86, w, h * 0.14);
      },
      height: (g) => grain(g, 0.8),
    });
  });
}
/** Rubber grip with a spiral of raised chevrons. */
export function gripMaps(): Maps {
  return once('grip', () => {
    const N = 128, lines = (g: G2, c: string, lw: number) => { g.strokeStyle = c; g.lineWidth = lw; for (let i = -N; i < N * 2; i += 16) { g.beginPath(); g.moveTo(0, i); g.lineTo(N, i + 32); g.stroke(); } };
    return surface({
      w: N, h: N, relief: 3, rough: [0.7, 0.95], tint: 0.3, noise: (u, v) => fbm(u, v, 16, 2) * 0.15,
      colour: (g) => { g.fillStyle = '#25282d'; g.fillRect(0, 0, N, N); lines(g, '#3d434b', 6); }, height: (g) => lines(g, '#e0e0e0', 7),
    });
  });
}
/** The ball: polished leather with the raised seam and its rows of stitches round the equator, scuffed on one side. */
export function ballMaps(pink: boolean): Maps {
  return once(`ball${pink}`, () => {
    const w = 512, h = 256, rows = [-13, -8, -3, 3, 8, 13];
    const stitches = (g: G2, c: string) => { g.strokeStyle = c; g.lineWidth = 2; for (const y of rows) for (let x = 0; x < w; x += 5.12) { g.beginPath(); g.moveTo(x, h / 2 + y); g.lineTo(x + 2.8, h / 2 + y + (y < 0 ? 1.6 : -1.6)); g.stroke(); } };
    const quarter = (g: G2, c: string) => { g.strokeStyle = c; g.lineWidth = 1.2; for (const [x, a, b] of [[0, 0, h / 2 - 16], [w / 2, 0, h / 2 - 16], [w / 4, h / 2 + 16, h], [(3 * w) / 4, h / 2 + 16, h]]) { g.beginPath(); g.moveTo(x + 0.5, a); g.lineTo(x + 0.5, b); g.stroke(); } };
    return surface({
      w, h, relief: 2.4, rough: [0.26, 0.5], tint: 0.22, noise: (u, v) => fbm(u, v, 24, 3, 12) * 0.16 * (v > 0.5 ? 1.8 : 0.7),
      colour: (g) => {
        g.fillStyle = pink ? '#f23a86' : '#9c1019'; g.fillRect(0, 0, w, h);
        specks(g, w, h / 2, 6, 60, ['rgba(255,220,200,0.12)'], 1, 4);
        g.save(); g.translate(0, h / 2); specks(g, w, h / 2, 7, 420, ['rgba(255,225,200,0.16)', 'rgba(40,0,0,0.2)'], 1, 6); g.restore();
        quarter(g, 'rgba(40,0,6,0.6)');
        g.fillStyle = 'rgba(232,190,96,0.8)'; g.font = 'bold 20px Georgia, serif'; g.textAlign = 'center'; for (const x of [128, 384]) g.fillText('COUNTY', x, 62);
        stitches(g, pink ? '#17131a' : '#f3ead2');
      },
      height: (g) => { g.fillStyle = '#a4a4a4'; g.fillRect(0, h / 2 - 16, w, 32); quarter(g, '#303030'); stitches(g, '#ffffff'); },
    });
  });
}

// ---------------------------------------------------------------- the stadium
export function concreteMaps(): Maps {
  return once('concrete', () => {
    const N = 256, joints = (g: G2, c: string) => { g.strokeStyle = c; g.lineWidth = 2; g.strokeRect(0, 0, N, N); g.beginPath(); g.moveTo(N / 2, 0); g.lineTo(N / 2, N); g.stroke(); };
    return surface({
      w: N, h: N, relief: 2, rough: [0.8, 1], tint: 0.5, noise: (u, v) => fbm(u, v, 5, 5) * 0.34,
      colour: (g) => {
        g.fillStyle = '#a5a8ab'; g.fillRect(0, 0, N, N); const r = rng(44);
        for (let i = 0; i < 24; i++) { const x = r() * N, gr = g.createLinearGradient(0, 0, 0, N * (0.3 + r() * 0.6)); gr.addColorStop(0, `rgba(60,58,52,${0.06 + r() * 0.12})`); gr.addColorStop(1, 'rgba(60,58,52,0)'); g.fillStyle = gr; g.fillRect(x, 0, 2 + r() * 9, N); }
        joints(g, 'rgba(60,62,66,0.45)');
      },
      height: (g) => { joints(g, '#303030'); specks(g, N, N, 45, 140, ['#585858', '#6a6a6a'], 1, 3); },
    });
  });
}
/** Painted ribbed metal, for the roof, towers and screens. Near white. */
export function metalMaps(): Maps {
  return once('metal', () => {
    const N = 256, ribs = (g: G2, hi: string, lo: string) => { for (let x = 0; x < N; x += 32) { g.fillStyle = hi; g.fillRect(x, 0, 6, N); g.fillStyle = lo; g.fillRect(x + 6, 0, 3, N); } };
    return surface({
      w: N, h: N, relief: 2.4, rough: [0.38, 0.62], tint: 0.3, noise: (u, v) => fbm(u, v, 4, 4) * 0.22,
      colour: (g) => {
        g.fillStyle = '#e2e5e8'; g.fillRect(0, 0, N, N); ribs(g, 'rgba(255,255,255,0.35)', 'rgba(50,56,64,0.3)');
        const r = rng(71); for (let i = 0; i < 26; i++) { g.fillStyle = `rgba(120,84,52,${r() * 0.14})`; g.fillRect(r() * N, r() * N, 2 + r() * 4, 10 + r() * 60); }
        g.fillStyle = 'rgba(50,56,64,0.5)'; for (let x = 19; x < N; x += 32) for (const y of [20, 148]) g.fillRect(x, y, 3, 3);
      },
      height: (g) => ribs(g, '#f0f0f0', '#505050'),
    });
  });
}
/** Sightscreen: white boards with gaps between them. */
export function slatMaps(): Maps {
  return once('slats', () => {
    const N = 256, gaps = (g: G2, c: string) => { g.fillStyle = c; for (let y = 0; y < N; y += 32) g.fillRect(0, y, N, 3); };
    return surface({
      w: N, h: N, relief: 2, rough: [0.7, 0.92], tint: 0.16, noise: (u, v) => fbm(u, v, 4, 4) * 0.25,
      colour: (g) => { g.fillStyle = '#f2f2ec'; g.fillRect(0, 0, N, N); gaps(g, 'rgba(120,124,126,0.55)'); specks(g, N, N, 5, 60, ['rgba(110,100,80,0.12)'], 1, 6); },
      height: (g) => gaps(g, '#202020'),
    });
  });
}
/** Boundary boards with made-up sponsors. */
export function boardMaps(): Maps {
  return once('boards', () => {
    const w = 2048, h = 64;
    const ads: [string, string, string][] = [['COVER DRIVE COFFEE', '#1f4e8c', '#ffffff'], ['GOOGLY', '#f3f1e8', '#b8312f'], ['SILLY POINT INSURANCE', '#b8312f', '#ffffff'], ['THIRD MAN MOVERS', '#f3f1e8', '#1d6b47'], ['MAIDEN OVER BAKERY', '#1d6b47', '#ffffff'], ['LONG HOP BREWING', '#f3f1e8', '#1f4e8c'], ['NIGHTWATCH SECURITY', '#e0a526', '#1c1c1c'], ['STICKY WICKET GLUE', '#f3f1e8', '#6a3a8c']];
    const W = w / ads.length;
    return surface({
      w, h, relief: 1.2, rough: [0.42, 0.7], tint: 0.12, noise: (u, v) => fbm(u, v, 64, 3, 2) * 0.24,
      colour: (g) => {
        g.textAlign = 'center'; g.textBaseline = 'middle';
        ads.forEach(([t, bg, fg], i) => { g.fillStyle = bg; g.fillRect(i * W, 0, W - 2, h); g.fillStyle = fg; g.font = 'bold 34px "Barlow Condensed", Arial Narrow, sans-serif'; g.fillText(t, i * W + W / 2, h / 2 + 2, W - 18); });
        g.fillStyle = 'rgba(40,40,30,0.25)'; g.fillRect(0, h - 5, w, 5);
      },
      height: (g) => { g.fillStyle = '#202020'; for (let i = 0; i < ads.length; i++) g.fillRect(i * W - 2, 0, 3, h); },
    });
  });
}
/** The boundary rope: twisted strands. */
export function ropeMaps(): Maps {
  return once('rope', () => {
    const N = 64, strands = (g: G2, c: string, lw: number) => { g.strokeStyle = c; g.lineWidth = lw; for (let i = -N; i <= N; i += 32) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i + N, N); g.stroke(); } };
    return surface({ w: N, h: N, relief: 4, rough: [0.75, 1], tint: 0.2, noise: (u, v) => fbm(u, v, 12, 2) * 0.2, colour: (g) => { g.fillStyle = '#f1eee0'; g.fillRect(0, 0, N, N); strands(g, 'rgba(110,100,76,0.6)', 5); }, height: (g) => { g.fillStyle = '#c0c0c0'; g.fillRect(0, 0, N, N); strands(g, '#202020', 9); } });
  });
}
/** Leaves, bark, dirt and stone: mottled near-white, tinted by the material or the instance. */
export function mottleMaps(): Maps {
  return once('mottle', () => surface({
    w: 128, h: 128, relief: 5, rough: [0.8, 1], tint: 0.9, noise: (u, v) => fbm(u, v, 8, 4) * 0.55,
    colour: (g) => { g.fillStyle = '#cfcfcf'; g.fillRect(0, 0, 128, 128); specks(g, 128, 128, 2, 700, ['rgba(255,255,255,0.4)', 'rgba(20,24,16,0.35)'], 1, 5); },
    height: (g) => specks(g, 128, 128, 2, 700, ['#d0d0d0', '#404040'], 1, 5),
  }));
}
/** A ragged puff of cloud (also dust, and the glare round a lamp when soft). */
export function puffTexture(soft: boolean): THREE.Texture {
  return once(`puff${soft}`, () => {
    const N = 128, [c, g] = canvas(N, N), img = g.createImageData(N, N);
    for (let y = 0, i = 0; y < N; y++) for (let x = 0; x < N; x++, i += 4) {
      const d = Math.hypot(x - N / 2 + 0.5, y - N / 2 + 0.5) / (N / 2);
      const edge = Math.max(0, 1 - d), n = soft ? 0 : fbm(x / N, y / N, 4, 4);
      const a = soft ? edge ** 2.2 : Math.max(0, Math.min(1, edge * 1.9 + n * 1.5 - 0.35)) * Math.min(1, edge * 5);
      const v = soft ? 255 : 226 + n * 60;
      img.data[i] = img.data[i + 1] = v; img.data[i + 2] = v + 3; img.data[i + 3] = a * 255;
    }
    g.putImageData(img, 0, 0);
    return texture(c, true, false, 1);
  });
}
/** The big screen: a replay caption. */
export function screenTexture(): THREE.Texture {
  return once('screen', () => {
    const [c, g] = canvas(512, 186);
    const gr = g.createLinearGradient(0, 0, 0, 186);
    gr.addColorStop(0, '#0e2a4a'); gr.addColorStop(1, '#061527');
    g.fillStyle = gr; g.fillRect(0, 0, 512, 186);
    g.fillStyle = '#ffd34d'; g.fillRect(0, 150, 512, 8);
    g.fillStyle = '#ffffff'; g.font = 'bold 84px "Barlow Condensed", Arial Narrow, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('REPLAY', 256, 80);
    g.fillStyle = 'rgba(0,0,0,0.16)'; for (let y = 0; y < 186; y += 3) g.fillRect(0, y, 512, 1); // the rows of LEDs
    return texture(c, true, false);
  });
}
