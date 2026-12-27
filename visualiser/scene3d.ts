// The 3D world for replays: the ground, pitch, stands and sky, the stumps,
// and jointed player figures that are posed from a handful of body points.
// Engine coordinates throughout: x down the pitch (bowler's stumps at 0),
// y across it, z up, in metres.
import * as THREE from 'three';
import { type Light, type Rope, ROUND_ROPE } from '../src/engine/index.ts';
import { BATTER_STUMPS_X, BATTER_POPPING_X, BOWLER_POPPING_X, PITCH } from '../src/engine/index.ts';

export type V3 = THREE.Vector3;
export const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const UP = V(0, 0, 1);
export const X_END = BATTER_STUMPS_X;
export const MID = X_END / 2;
export const BOUNDARY = 65;
/** Seats drawn in the stands, and the share filled when the crowd isn't known. */
const SEATS_SHOWN = 8000, BUSY = 0.62;
const Y_AXIS = V(0, 1, 0);

export const clamp01 = (k: number) => Math.max(0, Math.min(1, k));
export const smooth = (k: number) => { const q = clamp01(k); return q * q * (3 - 2 * q); };
export const mixV = (a: V3, b: V3, k: number) => a.clone().lerp(b, k);

// ---------------------------------------------------------------- textures
function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')!] as const;
}
/** Small repeatable random numbers (so the ground looks the same every time). */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

function grassTexture(): THREE.Texture {
  const N = 2048, SPAN = 160;
  const [c, g] = canvas(N, N);
  const px = N / SPAN;
  const r = rng(7);
  g.fillStyle = '#7d8087'; g.fillRect(0, 0, N, N);
  // Outfield.
  g.save();
  g.beginPath(); g.arc(N / 2, N / 2, (BOUNDARY + 2.2) * px, 0, Math.PI * 2); g.clip();
  g.fillStyle = '#3f774b'; g.fillRect(0, 0, N, N);
  // Mown in bands both ways: a soft chequerboard.
  const band = 5 * px;
  for (let i = 0; i * band < N; i++) {
    g.fillStyle = i % 2 ? 'rgba(255,255,220,0.07)' : 'rgba(0,30,10,0.07)';
    g.fillRect(0, i * band, N, band);
    g.fillStyle = i % 2 ? 'rgba(255,255,220,0.035)' : 'rgba(0,30,10,0.035)';
    g.fillRect(i * band, 0, band, N);
  }
  for (let i = 0; i < 26000; i++) {
    g.fillStyle = r() < 0.5 ? 'rgba(255,255,200,0.05)' : 'rgba(0,25,0,0.06)';
    g.fillRect(r() * N, r() * N, 1 + r() * 2, 1 + r() * 2);
  }
  // The square: the mown block the pitches are cut on.
  g.fillStyle = 'rgba(205,205,130,0.20)';
  g.fillRect(N / 2 - 15 * px, N / 2 - 11 * px, 30 * px, 22 * px);
  g.restore();
  // Just outside the rope: a darker strip of grass before the fence.
  g.lineWidth = 2.2 * px; g.strokeStyle = '#346140';
  g.beginPath(); g.arc(N / 2, N / 2, (BOUNDARY + 1.1) * px, 0, Math.PI * 2); g.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function pitchTexture(): THREE.Texture {
  const L = PITCH.stumpsGap + 2 * 2.44, W = 2048, H = 256;
  const [c, g] = canvas(W, H);
  const px = W / L, py = H / (PITCH.halfWidth * 2);
  const r = rng(11);
  g.fillStyle = '#cdb780'; g.fillRect(0, 0, W, H);
  for (let i = 0; i < 2600; i++) {
    g.fillStyle = r() < 0.5 ? 'rgba(255,245,200,0.10)' : 'rgba(120,95,50,0.08)';
    g.fillRect(r() * W, r() * H, 8 + r() * 60, 1 + r() * 2);
  }
  const X = (x: number) => (x + 2.44) * px;
  const Yc = (y: number) => H / 2 + y * py;
  // Wear: the bowlers' landing areas and the batters' guard marks.
  const scuff = (x: number, y: number, rx: number, ry: number, a: number) => {
    const gr = g.createRadialGradient(X(x), Yc(y), 0, X(x), Yc(y), rx * px);
    gr.addColorStop(0, `rgba(120,96,58,${a})`); gr.addColorStop(1, 'rgba(120,96,58,0)');
    g.save(); g.translate(X(x), Yc(y)); g.scale(1, (ry * py) / (rx * px)); g.translate(-X(x), -Yc(y));
    g.fillStyle = gr; g.fillRect(X(x) - rx * px, Yc(y) - rx * px, 2 * rx * px, 2 * rx * px); g.restore();
  };
  for (const x of [BOWLER_POPPING_X + 0.4, BATTER_POPPING_X - 0.4]) { scuff(x, 0.45, 1.3, 0.35, 0.5); scuff(x, -0.45, 1.3, 0.35, 0.5); }
  scuff(BATTER_POPPING_X + 0.3, 0, 0.5, 0.3, 0.45); scuff(BOWLER_POPPING_X - 0.3, 0, 0.5, 0.3, 0.45);
  scuff(X_END - 6, 0, 2.6, 0.5, 0.18); scuff(6, 0, 2.6, 0.5, 0.18);
  // Creases.
  g.strokeStyle = '#fdfdf6'; g.lineWidth = Math.max(2, 0.05 * px);
  const ln = (x0: number, y0: number, x1: number, y1: number) => { g.beginPath(); g.moveTo(X(x0), Yc(y0)); g.lineTo(X(x1), Yc(y1)); g.stroke(); };
  for (const [stumps, pop, back] of [[0, BOWLER_POPPING_X, -2.44], [X_END, BATTER_POPPING_X, X_END + 2.44]] as const) {
    ln(stumps, -1.32, stumps, 1.32);
    ln(pop, -PITCH.halfWidth, pop, PITCH.halfWidth);
    ln(pop, -1.32, back, -1.32); ln(pop, 1.32, back, 1.32);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function crowdTexture(full: number): THREE.Texture {
  const W = 1024, H = 256;
  const [c, g] = canvas(W, H);
  const r = rng(23);
  g.fillStyle = '#39424f'; g.fillRect(0, 0, W, H);
  const shirts = ['#e8e4d8', '#d9534f', '#f0c040', '#4f8fd9', '#58a65c', '#f2f2f2', '#c9773c', '#8a6fc0', '#2d3440', '#e79ab0'];
  const rows = 22, cols = 128;
  for (let y = 0; y < rows; y++) {
    // Aisles and a lighter concourse band.
    for (let x = 0; x < cols; x++) {
      if (x % 16 === 0) continue;
      const fill = r() < full;
      g.fillStyle = fill ? shirts[Math.floor(r() * shirts.length)] : '#566273';
      g.fillRect(x * (W / cols) + 1, 14 + y * ((H - 28) / rows), W / cols - 2, (H - 28) / rows - 3);
      if (fill) { g.fillStyle = '#caa07c'; g.fillRect(x * (W / cols) + 2, 14 + y * ((H - 28) / rows) - 1, W / cols - 4, 2); }
    }
  }
  g.fillStyle = '#e9e6dc'; g.fillRect(0, 0, W, 8);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.repeat.set(5, 1);
  t.anisotropy = 4;
  return t;
}

/** A tile of grass blades, mostly white (no change when multiplied) with darker strokes. */
function grassDetailTexture(): THREE.Texture {
  const N = 256;
  const [c, g] = canvas(N, N);
  const r = rng(31);
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, N, N);
  for (let i = 0; i < 5200; i++) {
    const x = r() * N, y = r() * N, l = 2 + r() * 5, a = r() * Math.PI;
    const v = 165 + Math.floor(r() * 60);
    g.strokeStyle = r() < 0.75 ? `rgb(${v - 24},${v},${v - 32})` : 'rgb(255,255,240)';
    g.lineWidth = 0.6 + r() * 0.8;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(90, 90);
  t.anisotropy = 8;
  return t;
}

/** The big screen: a replay caption. */
function screenTexture(): THREE.Texture {
  const [c, g] = canvas(512, 186);
  const gr = g.createLinearGradient(0, 0, 0, 186);
  gr.addColorStop(0, '#0e2a4a'); gr.addColorStop(1, '#061527');
  g.fillStyle = gr; g.fillRect(0, 0, 512, 186);
  g.fillStyle = '#ffd34d'; g.fillRect(0, 150, 512, 8);
  g.fillStyle = '#ffffff';
  g.font = 'bold 84px "Barlow Condensed", Arial Narrow, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('REPLAY', 256, 80);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function boardsTexture(): THREE.Texture {
  const W = 1024, H = 32;
  const [c, g] = canvas(W, H);
  const cols = ['#1f4e8c', '#f3f1e8', '#b8312f', '#f3f1e8', '#1d6b47', '#f3f1e8', '#e0a526', '#f3f1e8'];
  const n = 16;
  for (let i = 0; i < n; i++) { g.fillStyle = cols[i % cols.length]; g.fillRect((i * W) / n, 0, W / n - 2, H); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.repeat.set(6, 1);
  return t;
}

// ---------------------------------------------------------------- the ground
export interface World {
  scene: THREE.Scene;
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  sky: THREE.Mesh;
  clouds: THREE.Group;
  /** Set the shape of the ground, and how many people are in (a busy ground if left out). */
  setGround(rope: Rope, crowd?: number): void;
  /** Set the light for the weather: 0 clear to 1 overcast, by day, at dusk or under floodlights. */
  setWeather(cloud: number, light?: Light): void;
}

/** A surface of revolution about the vertical axis through the middle of the ground. */
function ring(profile: [number, number][], mat: THREE.Material, segs = 96) {
  const geo = new THREE.LatheGeometry(profile.map(([r, h]) => new THREE.Vector2(r, h)), segs);
  const m = new THREE.Mesh(geo, mat);
  m.rotation.x = Math.PI / 2;
  m.position.set(MID, 0, 0);
  return m;
}

export function buildWorld(): World {
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog('#cfe0ea', 160, 520);

  // Sky dome with a gradient to the horizon.
  const skyGeo = new THREE.SphereGeometry(480, 32, 16);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { top: { value: new THREE.Color('#4f8fd0') }, low: { value: new THREE.Color('#d6e8f2') } },
    vertexShader: 'varying float h; void main(){ h = normalize(position).z; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: 'uniform vec3 top; uniform vec3 low; varying float h; void main(){ float k = pow(clamp(h,0.0,1.0),0.55); gl_FragColor = vec4(mix(low, top, k),1.0); }',
  });
  const sky = new THREE.Mesh(skyGeo, skyMat);
  sky.position.set(MID, 0, 0);
  scene.add(sky);

  // Clouds: flat soft blobs high up.
  const clouds = new THREE.Group();
  const [cc, cg] = canvas(128, 128);
  const gr = cg.createRadialGradient(64, 64, 4, 64, 64, 62);
  gr.addColorStop(0, 'rgba(255,255,255,0.95)'); gr.addColorStop(0.6, 'rgba(255,255,255,0.5)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  cg.fillStyle = gr; cg.fillRect(0, 0, 128, 128);
  const cloudTex = new THREE.CanvasTexture(cc);
  const cr = rng(5);
  for (let i = 0; i < 46; i++) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: cloudTex, transparent: true, depthWrite: false, fog: false, opacity: 0.85 }));
    const a = cr() * Math.PI * 2, d = 120 + cr() * 300;
    m.position.set(MID + Math.cos(a) * d, Math.sin(a) * d, 120 + cr() * 60);
    m.scale.set(70 + cr() * 110, 40 + cr() * 50, 1);
    m.rotation.x = Math.PI; // face down
    m.userData.order = cr();
    clouds.add(m);
  }
  scene.add(clouds);

  // Light.
  const hemi = new THREE.HemisphereLight('#dcebff', '#476d4b', 1.5);
  hemi.position.set(0, 0, 1);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight('#fff3dc', 2.6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera;
  sc.left = -13; sc.right = 13; sc.top = 13; sc.bottom = -13; sc.near = 10; sc.far = 220;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  scene.add(sun, sun.target);

  // The ground is built round, with a 65 m rope, then stretched to the shape of the real one.
  const arena = new THREE.Group();
  scene.add(arena);
  // Outfield, out to the foot of the stands.
  const ground = new THREE.Mesh(new THREE.CircleGeometry(80, 96), new THREE.MeshLambertMaterial({ map: grassTexture() }));
  // The texture spans 160 m; the circle's UVs span its 160 m diameter.
  ground.position.set(MID, 0, 0);
  ground.receiveShadow = true;
  arena.add(ground);

  // Close up, the grass needs texture of its own: a fine, tiled pattern of blades multiplied over the outfield.
  const detail = new THREE.Mesh(new THREE.CircleGeometry(BOUNDARY + 2.2, 96), new THREE.MeshBasicMaterial({
    map: grassDetailTexture(), transparent: true, blending: THREE.MultiplyBlending, premultipliedAlpha: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8,
  }));
  detail.position.set(MID, 0, 0.003);
  detail.renderOrder = 1;
  arena.add(detail);

  const L = PITCH.stumpsGap + 2 * 2.44;
  const pitch = new THREE.Mesh(new THREE.PlaneGeometry(L, PITCH.halfWidth * 2), new THREE.MeshLambertMaterial({ map: pitchTexture() }));
  pitch.position.set(MID, 0, 0.006);
  pitch.receiveShadow = true;
  scene.add(pitch);

  // The rope.
  const rope = new THREE.Mesh(new THREE.TorusGeometry(BOUNDARY, 0.11, 8, 160), new THREE.MeshLambertMaterial({ color: '#f6f4ea' }));
  rope.position.set(MID, 0, 0.09);
  arena.add(rope);

  // Advertising boards, stands with a crowd, and a roof.
  const boards = ring([[BOUNDARY + 2.3, 0], [BOUNDARY + 2.3, 0.85]], new THREE.MeshLambertMaterial({ map: boardsTexture(), side: THREE.DoubleSide }), 128);
  arena.add(boards);
  const concrete = new THREE.MeshLambertMaterial({ color: '#9aa0a8', side: THREE.DoubleSide });
  arena.add(ring([[70, 0], [70, 1.6], [72.5, 1.6]], concrete));
  const seats = new THREE.MeshLambertMaterial({ map: crowdTexture(BUSY), side: THREE.DoubleSide });
  arena.add(ring([[72.5, 1.6], [98, 17]], seats));
  arena.add(ring([[98, 17], [98, 23], [101, 23], [101, 0]], new THREE.MeshLambertMaterial({ color: '#7f8791', side: THREE.DoubleSide })));
  const roof = ring([[84, 22.5], [103, 26], [103, 25.4], [84, 22]], new THREE.MeshLambertMaterial({ color: '#eef0f2', side: THREE.DoubleSide }));
  arena.add(roof);
  // Roof posts.
  const postMat = new THREE.MeshLambertMaterial({ color: '#d7dbe0' });
  for (let i = 0; i < 28; i++) {
    const a = (i / 28) * Math.PI * 2;
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 9, 6), postMat);
    p.rotation.x = Math.PI / 2;
    p.position.set(MID + Math.cos(a) * 98.5, Math.sin(a) * 98.5, 19.5);
    arena.add(p);
  }
  // Sightscreens behind each bowler's arm.
  const white = new THREE.MeshLambertMaterial({ color: '#fbfbf7' });
  for (const s of [-1, 1]) {
    const scr = new THREE.Mesh(new THREE.BoxGeometry(0.4, 12, 7), white);
    scr.position.set(MID + s * (BOUNDARY + 3.6), 0, 4.2);
    arena.add(scr);
  }
  // A big screen above the stand at one end.
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(22, 8), new THREE.MeshBasicMaterial({ map: screenTexture(), fog: false }));
  screen.position.set(MID, BOUNDARY + 38, 31);
  screen.rotation.x = Math.PI / 2;
  screen.rotation.y = Math.PI;
  const frame = new THREE.Mesh(new THREE.BoxGeometry(23, 1.2, 9), new THREE.MeshLambertMaterial({ color: '#2b3038' }));
  frame.position.set(MID, BOUNDARY + 38.7, 31);
  const legs = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.2, 9), new THREE.MeshLambertMaterial({ color: '#2b3038' }));
  legs.position.set(MID, BOUNDARY + 38.7, 22.5);
  arena.add(frame, screen, legs);
  // Floodlight towers.
  const dark = new THREE.MeshLambertMaterial({ color: '#5d646e' });
  const lamp = new THREE.MeshBasicMaterial({ color: '#fffbe8', fog: false });
  const halos: THREE.Sprite[] = [];
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + (i * Math.PI) / 2;
    const cx = MID + Math.cos(a) * 108, cy = Math.sin(a) * 108;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 1.1, 52, 8), dark);
    pole.rotation.x = Math.PI / 2; pole.position.set(cx, cy, 26);
    const head = new THREE.Mesh(new THREE.BoxGeometry(1.2, 11, 7), dark);
    head.position.set(cx, cy, 54); head.rotation.z = a;
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(10, 6), lamp);
    glow.position.set(cx - Math.cos(a) * 0.7, cy - Math.sin(a) * 0.7, 54);
    glow.lookAt(MID, 0, 30);
    // The glare around the lamps when they're on.
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: cloudTex, color: '#fff8e0', transparent: true, opacity: 0.55, depthWrite: false, fog: false, blending: THREE.AdditiveBlending }));
    halo.position.copy(glow.position); halo.scale.set(30, 22, 1); halo.visible = false;
    halos.push(halo);
    arena.add(pole, head, glow, halo);
  }

  let shape: Rope = ROUND_ROPE, full = BUSY;
  const setGround = (rope: Rope, crowd?: number) => {
    if (rope.straight !== shape.straight || rope.square !== shape.square) {
      shape = rope;
      const sx = rope.straight / BOUNDARY;
      arena.scale.set(sx, rope.square / BOUNDARY, 1);
      arena.position.x = MID * (1 - sx); // stays centred on the pitch
    }
    const want = crowd === undefined ? BUSY : Math.max(0.03, Math.min(0.9, crowd / SEATS_SHOWN));
    if (Math.abs(want - full) > 0.005) { full = want; seats.map!.dispose(); seats.map = crowdTexture(full); }
  };

  const setWeather = (cloud: number, light: Light = 'day') => {
    const k = clamp01(cloud);
    sun.intensity = 2.9 - 2.1 * k;
    sun.color.set(k > 0.6 ? '#f1f1ee' : '#fff3dc');
    hemi.intensity = 1.35 + 0.75 * k;
    (skyMat.uniforms.top.value as THREE.Color).set('#4f8fd0').lerp(new THREE.Color('#8f9aa6'), k);
    (skyMat.uniforms.low.value as THREE.Color).set('#d6e8f2').lerp(new THREE.Color('#c4cad0'), k);
    scene.fog!.color.set('#cfe0ea').lerp(new THREE.Color('#c0c6cc'), k);
    const show = 0.12 + 0.88 * k;
    for (const m of clouds.children as THREE.Mesh[]) {
      m.visible = (m.userData.order as number) < show;
      const mat = m.material as THREE.MeshBasicMaterial;
      mat.color.set('#ffffff').lerp(new THREE.Color('#aeb4bb'), k * 0.8);
      mat.opacity = 0.75 + 0.2 * k;
    }
    for (const h of halos) h.visible = light !== 'day';
    if (light === 'day') return;
    // The floodlights take over from the sun: white, from high up, with softer shadows.
    const night = light === 'night';
    sun.intensity = night ? 1.9 : 1.6;
    sun.color.set(night ? '#eef3ff' : '#ffe3c4');
    hemi.intensity = night ? 1.25 : 1.3;
    (skyMat.uniforms.top.value as THREE.Color).set(night ? '#050914' : '#2b3a66').lerp(new THREE.Color(night ? '#0c1018' : '#4a5160'), k);
    (skyMat.uniforms.low.value as THREE.Color).set(night ? '#16203a' : '#f0a070').lerp(new THREE.Color(night ? '#1c222e' : '#a08d8c'), k);
    scene.fog!.color.set(night ? '#121a2c' : '#a98d8c');
    for (const m of clouds.children as THREE.Mesh[]) {
      const mat = m.material as THREE.MeshBasicMaterial;
      mat.color.set(night ? '#1d2436' : '#d99a86');
      mat.opacity = night ? 0.35 : 0.6;
    }
  };
  setWeather(0.3);
  return { scene, sun, hemi, sky, clouds, setGround, setWeather };
}

// ---------------------------------------------------------------- stumps
const STUMP_Y = [-0.105, 0, 0.105];
const BAIL_Y = [-0.0525, 0.0525];

export class Wicket {
  group = new THREE.Group();
  private stumps: THREE.Mesh[] = [];
  private bails: THREE.Mesh[] = [];
  x: number;
  constructor(x: number) {
    this.x = x;
    const wood = new THREE.MeshLambertMaterial({ color: '#f1e3bd' });
    const bailWood = new THREE.MeshLambertMaterial({ color: '#d9a548' });
    for (let i = 0; i < 3; i++) {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.019, 1, 10), wood);
      m.castShadow = true;
      this.stumps.push(m); this.group.add(m);
    }
    for (let i = 0; i < 2; i++) {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 1, 8), bailWood);
      m.castShadow = true;
      this.bails.push(m); this.group.add(m);
    }
    this.rest();
  }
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
    STUMP_Y.forEach((y, i) => this.place(this.stumps[i], V(this.x, y, 0), V(this.x, y, h)));
    BAIL_Y.forEach((y, i) => this.place(this.bails[i], V(this.x, y - 0.054, h + 0.008), V(this.x, y + 0.054, h + 0.008)));
  }
  /** From the engine's stump simulation. */
  setFrame(stumps: { a: { x: number; y: number; z: number }; b: { x: number; y: number; z: number } }[], bails: { a: { x: number; y: number; z: number }; b: { x: number; y: number; z: number } }[]) {
    stumps.forEach((s, i) => this.stumps[i] && this.place(this.stumps[i], V(s.a.x, s.a.y, s.a.z), V(s.b.x, s.b.y, s.b.z)));
    bails.forEach((s, i) => this.bails[i] && this.place(this.bails[i], V(s.a.x, s.a.y, s.a.z), V(s.b.x, s.b.y, s.b.z)));
  }
  /** Broken by a throw: the bails jump and a stump rocks back (dt seconds after the hit, dir = the way the ball was going). */
  broken(dt: number, dirX: number) {
    const h = PITCH.stumpsHeight;
    const lean = Math.min(0.5, dt * 3) * dirX;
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
}

/** Turn from one horizontal direction to another the short way round, without shrinking through the middle. */
function turn(a: V3, b: V3, k: number): V3 {
  const from = Math.atan2(a.y, a.x);
  const d = Math.atan2(a.x * b.y - a.y * b.x, a.x * b.x + a.y * b.y);
  return V(Math.cos(from + d * k), Math.sin(from + d * k), 0);
}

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
    const kneePole = hipFront.clone().addScaledVector(hipAcross, sg * 0.15);
    if (p.kneel && p.kneel.foot === (sg > 0 ? 'L' : 'R')) kneePole.addScaledVector(UP, -2.5 * p.kneel.k);
    const knee = bend(hip, ankle, 0.46 * h, 0.45 * h, kneePole);
    return { shoulder, elbow, wrist, hip, knee, ankle };
  });
  return { up, across, front, hipAcross, hipFront, side };
}

const geoCache = new Map<string, THREE.BufferGeometry>();
function sphere(r: number): THREE.BufferGeometry {
  const k = `s${r}`;
  let g = geoCache.get(k);
  if (!g) { g = new THREE.SphereGeometry(r, 16, 12); geoCache.set(k, g); }
  return g;
}
const matCache = new Map<string, THREE.MeshLambertMaterial>();
export function mat(color: string): THREE.MeshLambertMaterial {
  let m = matCache.get(color);
  if (!m) { m = new THREE.MeshLambertMaterial({ color }); matCache.set(color, m); }
  return m;
}
/** Cloth and skin: a soft, physically based finish (cloth rough, skin a touch of sheen). */
const stdCache = new Map<string, THREE.MeshStandardMaterial>();
function cloth(color: string, roughness = 0.82): THREE.MeshStandardMaterial {
  const k = `${color}|${roughness}`;
  let m = stdCache.get(k);
  if (!m) { m = new THREE.MeshStandardMaterial({ color, roughness, metalness: 0 }); stdCache.set(k, m); }
  return m;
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
// (torso, neck, and two bones in each arm and leg). The replay poses the body
// from a handful of points (pelvis, chest, head, hands, feet); inverse
// kinematics finds the elbows and knees, and every bone is then set from the
// two joints it spans. Skin near a joint is shared between the two bones that
// meet there, so knees, elbows, hips and shoulders bend smoothly instead of
// showing the seams of separate pieces. Hands, shoes and the head (with its
// cap or helmet) are rigid.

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

/** One ring of a tube: t along the bone (0 at its start, 1 at its end), half-widths across and front-to-back, and an offset to the front. */
type Ring = [t: number, rx: number, rz: number, front?: number];
/**
 * A smooth tube around a bone, built in the rest pose and skinned: near each
 * end the skin is shared with the bone that joins there. `bulge` shapes the
 * front of a pad (vertical ridges).
 */
function tube(bone: BoneName, rings: Ring[], opts: { segs?: number; ridges?: number; frontOnly?: boolean; blend?: number } = {}): THREE.BufferGeometry {
  const segs = opts.segs ?? 18;
  const blend = opts.blend ?? 0.22;
  const { mats } = rest();
  const M = mats[BI[bone]];
  const len = REST_LEN[bone];
  const pos: number[] = [], nrm: number[] = [], skinI: number[] = [], skinW: number[] = [], idx: number[] = [];
  const p = new THREE.Vector3(), n = new THREE.Vector3();
  const rot = new THREE.Matrix3().setFromMatrix4(M);
  const parent = PARENT[bone], child = CHILD[bone];
  const cols = segs + 1;
  rings.forEach(([t, rx, rz, front = 0]) => {
    for (let s = 0; s <= segs; s++) {
      // Local frame: x across, y along, z front (the rest basis of the bone, before scaling).
      const a = opts.frontOnly ? -Math.PI / 2 + (s / segs) * Math.PI : (s / segs) * Math.PI * 2;
      let rr = 1;
      if (opts.ridges) rr += 0.06 * Math.max(0, Math.cos(a * opts.ridges * 2)) * Math.max(0, Math.sin(a + Math.PI / 2));
      p.set(Math.sin(a) * rx * rr, t * len, Math.cos(a) * rz * rr + front);
      p.applyMatrix4(M);
      pos.push(p.x, p.y, p.z);
      // Smooth normals straight from the ellipse (no seam where the ring closes).
      n.set(Math.sin(a) / rx, 0, Math.cos(a) / rz).applyMatrix3(rot).normalize();
      nrm.push(n.x, n.y, n.z);
      // Weights: share with the parent near the start and the child near the end.
      let wp = 0, wc = 0;
      if (parent && t < blend) wp = 0.5 * (1 - smooth(Math.max(0, t) / blend)) + (t < 0 ? Math.min(0.4, -t * 2) : 0);
      if (child && t > 1 - blend) wc = 0.5 * smooth((Math.min(1, t) - (1 - blend)) / blend);
      skinI.push(BI[bone], parent ? BI[parent] : 0, child ? BI[child] : 0, 0);
      skinW.push(1 - wp - wc, wp, wc, 0);
    }
  });
  for (let r = 0; r < rings.length - 1; r++) {
    for (let s = 0; s < segs; s++) {
      const a = r * cols + s, b = a + 1, c = a + cols, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  // Close the ends with a fan to the middle of the end ring.
  const cap = (r: number, flip: boolean) => {
    const base = r * cols;
    let cx = 0, cy = 0, cz = 0;
    for (let s = 0; s < segs; s++) { cx += pos[(base + s) * 3]; cy += pos[(base + s) * 3 + 1]; cz += pos[(base + s) * 3 + 2]; }
    const ci = pos.length / 3;
    pos.push(cx / segs, cy / segs, cz / segs);
    const ax = new THREE.Vector3(0, flip ? 1 : -1, 0).applyMatrix3(rot).normalize();
    nrm.push(ax.x, ax.y, ax.z);
    skinI.push(...skinI.slice((base) * 4, base * 4 + 4)); skinW.push(...skinW.slice(base * 4, base * 4 + 4));
    for (let s = 0; s < segs; s++) flip ? idx.push(ci, base + s + 1, base + s) : idx.push(ci, base + s, base + s + 1);
  };
  if (!opts.frontOnly) { cap(0, false); cap(rings.length - 1, true); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinI, 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinW, 4));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setIndex(idx);
  return g;
}

/** Body parts by what they're made of; cached, as every figure shares the same shapes. */
let bodyCache: Record<string, THREE.BufferGeometry> | null = null;
function bodyParts() {
  if (bodyCache) return bodyCache;
  const merge = (gs: THREE.BufferGeometry[]) => {
    // Simple merge: positions, skinning and indices.
    const out = new THREE.BufferGeometry();
    const names = ['position', 'normal', 'skinIndex', 'skinWeight'];
    const arrays: Record<string, number[]> = { position: [], normal: [], skinIndex: [], skinWeight: [] };
    const idx: number[] = [];
    let off = 0;
    for (const g of gs) {
      for (const n of names) arrays[n].push(...Array.from(g.getAttribute(n).array as ArrayLike<number>));
      for (const i of Array.from(g.getIndex()!.array as ArrayLike<number>)) idx.push(i + off);
      off += g.getAttribute('position').count;
    }
    out.setAttribute('position', new THREE.Float32BufferAttribute(arrays.position, 3));
    out.setAttribute('normal', new THREE.Float32BufferAttribute(arrays.normal, 3));
    out.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(arrays.skinIndex, 4));
    out.setAttribute('skinWeight', new THREE.Float32BufferAttribute(arrays.skinWeight, 4));
    out.setIndex(idx);
    return out;
  };
  const arm = (sd: 'L' | 'R') => tube(`ua${sd}` as BoneName, [[-0.16, 0.05, 0.05], [0, 0.06, 0.058], [0.3, 0.054, 0.056], [0.7, 0.046, 0.046], [1.02, 0.04, 0.042]]);
  const fore = (sd: 'L' | 'R') => tube(`fa${sd}` as BoneName, [[-0.04, 0.041, 0.043], [0.25, 0.044, 0.042], [0.7, 0.035, 0.032], [1.0, 0.028, 0.025]]);
  const thigh = (sd: 'L' | 'R') => tube(`th${sd}` as BoneName, [[-0.12, 0.1, 0.1], [0, 0.095, 0.098], [0.45, 0.08, 0.082], [0.85, 0.062, 0.064], [1.03, 0.058, 0.06]]);
  const shin = (sd: 'L' | 'R') => tube(`sh${sd}` as BoneName, [[-0.03, 0.057, 0.06], [0.3, 0.056, 0.062, -0.012], [0.65, 0.045, 0.046, -0.005], [1.0, 0.04, 0.042]]);
  const pad = (sd: 'L' | 'R') => tube(`sh${sd}` as BoneName, [[-0.22, 0.07, 0.06, 0.03], [-0.1, 0.085, 0.07, 0.04], [0.1, 0.088, 0.075, 0.035], [0.6, 0.085, 0.07, 0.03], [0.98, 0.075, 0.06, 0.035], [1.04, 0.06, 0.04, 0.035]], { ridges: 3, segs: 24 });
  const waist = () => tube('torso', [[-0.24, 0.07, 0.07], [-0.14, 0.15, 0.105], [0.0, 0.172, 0.118], [0.12, 0.168, 0.116]], { segs: 24 });
  bodyCache = {
    // Shirt from the waistband up, trousers from the waist down; collar and neck in skin.
    shirt: merge([
      tube('torso', [[0.06, 0.168, 0.116], [0.25, 0.152, 0.104], [0.55, 0.172, 0.114, 0.006], [0.8, 0.198, 0.122, 0.01], [0.95, 0.212, 0.112], [1.04, 0.17, 0.085], [1.1, 0.075, 0.06]], { segs: 24 }),
      arm('L'), arm('R'),
    ]),
    trousers: merge([waist(), thigh('L'), thigh('R'), shin('L'), shin('R')]),
    // With pads on, the trousers only show down to the knee.
    trousersToKnee: merge([waist(), thigh('L'), thigh('R')]),
    skin: merge([tube('neck', [[0.05, 0.05, 0.05], [0.35, 0.048, 0.05], [0.62, 0.045, 0.046]], { segs: 10 }), fore('L'), fore('R')]),
    pads: merge([pad('L'), pad('R')]),
    // A collar and a V of team colour at the neck.
    collar: tube('torso', [[1.0, 0.19, 0.1], [1.045, 0.172, 0.088], [1.075, 0.12, 0.075], [1.1, 0.078, 0.062]], { segs: 24 }),
  };
  return bodyCache;
}

export class Figure {
  group = new THREE.Group();
  h: number;
  shadow: THREE.Mesh;
  private bones: THREE.Bone[];
  private hands: THREE.Object3D[];
  private feet: THREE.Object3D[];
  private headG = new THREE.Group();
  private m4 = new THREE.Matrix4();

  constructor(kit: Kit) {
    this.h = kit.height ?? 1;
    const parts = bodyParts();
    this.bones = BONES.map(() => new THREE.Bone());
    for (const b of this.bones) this.group.add(b);
    const skeleton = new THREE.Skeleton(this.bones, rest().inv.map((m) => m.clone()));
    const skinned = (geo: THREE.BufferGeometry, m: THREE.Material) => {
      const mesh = new THREE.SkinnedMesh(geo, m);
      mesh.bind(skeleton, new THREE.Matrix4());
      mesh.castShadow = true;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      return mesh;
    };
    skinned(parts.shirt, cloth(kit.shirt));
    if (kit.hat && !kit.widebrim) skinned(parts.collar, cloth(kit.hat, 0.8));
    // Pads cover the shins: the trousers then stop at the knee.
    skinned(kit.pads ? parts.trousersToKnee : parts.trousers, cloth(kit.trousers));
    skinned(parts.skin, cloth(kit.skin, 0.6));
    if (kit.pads) skinned(parts.pads, cloth('#f7f5ec', 0.7));
    // Hands: a glove (a padded box with fingers) or a bare hand.
    this.hands = [0, 1].map(() => {
      const g = new THREE.Group();
      const m = kit.gloves ? cloth(kit.gloves, 0.7) : cloth(kit.skin, 0.6);
      const s = kit.bigGloves ? 1.45 : kit.gloves ? 1.15 : 0.9;
      const palm = new THREE.Mesh(new THREE.BoxGeometry(0.085 * s, 0.1 * s, 0.045 * s), m);
      palm.position.y = -0.04 * s;
      const fingers = new THREE.Mesh(new THREE.CapsuleGeometry(0.022 * s, 0.05 * s, 3, 8), m);
      fingers.rotation.z = Math.PI / 2;
      fingers.position.set(0, -0.1 * s, 0.006);
      for (const o of [palm, fingers]) { o.castShadow = true; g.add(o); }
      this.group.add(g);
      return g;
    });
    // Shoes: an upper and a sole.
    this.feet = [0, 1].map(() => {
      const g = new THREE.Group();
      const upper = new THREE.Mesh(new THREE.CapsuleGeometry(0.048, 0.17, 4, 10), cloth('#f4f2ec', 0.6));
      upper.rotation.x = Math.PI / 2; upper.scale.set(1.05, 1, 0.75); upper.position.set(0, 0.035, 0.04);
      const sole = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.022, 0.28), cloth('#9aa0a6', 0.9));
      sole.position.set(0, 0.011, 0.04);
      for (const o of [upper, sole]) { o.castShadow = true; g.add(o); }
      this.group.add(g);
      return g;
    });
    // Head: skull, ears and nose, then a cap, helmet or wide-brimmed hat.
    const skinM = cloth(kit.skin, 0.6);
    const skull = new THREE.Mesh(sphere(0.1), skinM);
    skull.scale.set(0.92, 1.08, 1);
    const nose = new THREE.Mesh(sphere(0.022), skinM);
    nose.position.set(0, -0.015, 0.098);
    const ears = [-1, 1].map((sg) => { const e = new THREE.Mesh(sphere(0.024), skinM); e.position.set(sg * 0.093, -0.005, 0); e.scale.set(0.5, 1, 0.8); return e; });
    this.headG.add(skull, nose, ...ears);
    if (kit.hat) {
      const hatM = cloth(kit.hat, kit.helmet ? 0.35 : 0.85);
      if (kit.helmet) {
        const shell = new THREE.Mesh(new THREE.SphereGeometry(0.128, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.62), hatM);
        shell.position.y = 0.012;
        const peak = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.016, 0.09), hatM);
        peak.position.set(0, 0.045, 0.13);
        const steel = cloth('#5d6268', 0.4);
        const grille = new THREE.Group();
        for (let i = 0; i < 3; i++) {
          const bar = new THREE.Mesh(new THREE.TorusGeometry(0.125, 0.004, 4, 16, Math.PI * 0.62), steel);
          bar.rotation.set(Math.PI / 2, 0, Math.PI * 0.19);
          bar.position.set(0, -0.025 - i * 0.03, 0.0);
          grille.add(bar);
        }
        const guard = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.06, 0.012), hatM);
        guard.position.set(0, -0.06, -0.11);
        this.headG.add(shell, peak, grille, guard);
      } else if (kit.widebrim) {
        const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.108, 0.09, 16), hatM);
        crown.position.y = 0.085;
        const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.012, 24), hatM);
        brim.position.y = 0.045;
        this.headG.add(crown, brim);
      } else {
        const crown = new THREE.Mesh(new THREE.SphereGeometry(0.108, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), hatM);
        crown.position.y = 0.02;
        const peak = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.012, 16, 1, false, -Math.PI / 2, Math.PI), hatM);
        peak.scale.set(1, 1, 1.25);
        peak.position.set(0, 0.03, 0.08);
        this.headG.add(crown, peak);
      }
    }
    this.headG.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
    this.group.add(this.headG);
    // A soft blob on the grass for when the figure is outside the sun's shadow map.
    this.shadow = new THREE.Mesh(new THREE.CircleGeometry(0.42, 16), new THREE.MeshBasicMaterial({ color: '#000', transparent: true, opacity: 0.26, depthWrite: false }));
    this.shadow.position.z = 0.02;
    this.group.add(this.shadow);
  }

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
      const toe = (p.hips ?? p.fwd).clone().addScaledVector(hipAcross, sg * 0.18).setZ(0).normalize();
      const f = this.feet[i];
      this.m4.makeBasis(UP.clone().cross(toe).normalize(), UP, toe);
      f.quaternion.setFromRotationMatrix(this.m4);
      f.position.copy(ankle).addScaledVector(UP, -0.07).addScaledVector(toe, 0.01);
      f.scale.setScalar(h);
    });
    // Head: mostly upright, turned the way the body faces.
    const hu = UP.clone().multiplyScalar(0.65).addScaledVector(up, 0.35).normalize();
    const look = p.look ?? p.fwd;
    const hf = look.clone().addScaledVector(hu, -look.dot(hu)).normalize();
    this.m4.makeBasis(hu.clone().cross(hf).normalize(), hu, hf);
    this.headG.quaternion.setFromRotationMatrix(this.m4);
    this.headG.position.copy(p.head);
    this.headG.scale.setScalar(h);
    this.shadow.position.set(p.pelvis.x, p.pelvis.y, 0.02);
    return { handL: J.side[0].wrist, handR: J.side[1].wrist };
  }
}

/** A cricket bat: local -Y runs from the hands down to the toe. */
export class Bat {
  group = new THREE.Group();
  private m4 = new THREE.Matrix4();
  constructor() {
    const wood = mat('#e3cf9b');
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.108, 0.56, 0.04), wood);
    blade.position.y = -0.58;
    const shoulder = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.06, 0.035), wood);
    shoulder.position.y = -0.285;
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.46, 8), mat('#2c2f33'));
    handle.position.y = -0.03;
    for (const m of [blade, shoulder, handle]) { m.castShadow = true; this.group.add(m); }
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
