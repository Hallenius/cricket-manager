// The ground the 3D replays are played on: outfield, pitch, stands, sky and
// lights, with instanced detail (grass, crowd, seats, crumbs of turf, trees).
// Engine coordinates: x down the pitch (bowler's stumps at 0), y across, z up.
import * as THREE from 'three';
import { BATTER_POPPING_X, BOWLER_POPPING_X, PITCH, ROUND_ROPE, type Light, type Rope } from '../src/engine/index.ts';
import { BOUNDARY, MID, UP, V, X_END, clamp01, type V3 } from './scene3d.ts';
import {
  GROUND_SPAN, LITE, boardMaps, concreteMaps, metalMaps, mottleMaps, once, outfieldTexture, pitchMaps, puffTexture, rng, ropeMaps, screenTexture, slatMaps, tiled, turfMaps, type Maps,
} from './proctex.ts';
import { clodShape, fanShapes, lathe, noise3, seatShape, treeShape, tuftShape } from './procgeo.ts';

/** Where the sun is. */
export const SUN_DIR = V(-0.35, -0.55, 0.8).normalize();
/** The share of the seats filled when the crowd isn't known, and the crowd that fills the stands. */
const SEATS_SHOWN = 8000, BUSY = 0.62;
/** Metres of outfield either side of the camera's subject that get blades of grass. */
const TURF = 13;

export interface World {
  scene: THREE.Scene;
  sun: THREE.DirectionalLight;
  /** Set the shape of the ground, and how many people are in (a busy ground if left out). */
  setGround(rope: Rope, crowd?: number): void;
  /** Set the light for the weather: 0 clear to 1 overcast, by day, at dusk or under floodlights. */
  setWeather(cloud: number, light?: Light): void;
  /** Fit the sun's shadow map tightly round a circle on the ground. */
  aimSun(centre: V3, radius: number): void;
  /** Put the blades of grass round a point (`null` when they'd be too small to see). */
  setTurf(at: V3 | null): void;
  /** Turn the scattered detail down (1 is all of it), for slow devices. */
  setDetail(share: number): void;
  /** Draw the parkland outside, which the stands hide from anywhere low down. */
  setOutside(on: boolean): void;
  dispose(): void;
}

const std = (maps: Maps, o: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ ...maps, ...o });
/** Scatter copies of a shape; `place` fills in each one's position, turn, size and (if wanted) colour. */
function scatter(geo: THREE.BufferGeometry, material: THREE.Material, n: number, place: (i: number, o: THREE.Object3D, c: THREE.Color) => void, tint = true): THREE.InstancedMesh {
  const m = new THREE.InstancedMesh(geo, material, n), o = new THREE.Object3D(), c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    o.position.set(0, 0, 0); o.rotation.set(0, 0, 0); o.scale.setScalar(1); c.set('#ffffff');
    place(i, o, c);
    o.updateMatrix(); m.setMatrixAt(i, o.matrix);
    if (tint) m.setColorAt(i, c);
  }
  m.computeBoundingSphere();
  return m;
}

// ---------------------------------------------------------------- grass
interface Turf { mesh: THREE.InstancedMesh; focus: THREE.Vector2; shape: THREE.Vector2; full: number }
/**
 * Blades of grass over a square patch that follows the camera's subject: each
 * clump keeps its place on the ground as the patch moves, and wraps round to the far side
 * when it falls off the edge, so a few thousand cover the whole outfield. Each
 * takes the outfield's colour where it stands, mown bands and all.
 */
function buildTurf(ground: THREE.Texture): Turf {
  const n = LITE ? 3200 : 11000, r = rng(41);
  const focus = new THREE.Vector2(), shape = new THREE.Vector2(1, 1);
  const m = new THREE.MeshStandardMaterial({ roughness: 0.9, side: THREE.DoubleSide });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uGround: { value: ground }, uFocus: { value: focus }, uShape: { value: shape } });
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D uGround; uniform vec2 uFocus; uniform vec2 uShape; varying vec3 vTurf;`)
      .replace('#include <project_vertex>', `
        vec4 turfPos = instanceMatrix * vec4(transformed, 1.0);
        vec2 root = instanceMatrix[3].xy;
        vec2 here = mod(root - uFocus + ${TURF.toFixed(1)} * 0.5, ${TURF.toFixed(1)}) - ${TURF.toFixed(1)} * 0.5 + uFocus;
        turfPos.xy += here - root;
        vec2 onGround = (here - vec2(${MID.toFixed(4)}, 0.0)) / uShape;
        float grow = 1.0 - smoothstep(${(TURF * 0.32).toFixed(2)}, ${(TURF * 0.5).toFixed(2)}, distance(here, uFocus));
        // None on the pitch, and none past the boards.
        vec2 strip = abs(here - vec2(${MID.toFixed(4)}, 0.0)) - vec2(${(PITCH.stumpsGap / 2 + 2.5).toFixed(2)}, ${(PITCH.halfWidth + 0.06).toFixed(3)});
        grow *= step(0.0, max(strip.x, strip.y)) * step(length(onGround), ${(BOUNDARY + 2.1).toFixed(1)});
        turfPos.z *= grow;
        turfPos.xy = mix(here, turfPos.xy, grow);
        vTurf = texture2D(uGround, onGround / ${GROUND_SPAN.toFixed(1)} + 0.5).rgb * (0.6 + 0.95 * uv.y);
        vec4 mvPosition = modelViewMatrix * turfPos;
        gl_Position = projectionMatrix * mvPosition;`)
      .replace('#include <worldpos_vertex>', 'vec4 worldPosition = modelMatrix * turfPos;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTurf;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= vTurf;')
      // Lit from above on both sides, like the ground they stand in.
      .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;');
  };
  const mesh = scatter(tuftShape(), m, n, (_, o, c) => {
    o.position.set(r() * TURF, r() * TURF, 0); o.rotation.z = r() * 6.283;
    const s = 0.018 + r() ** 2 * 0.022; o.scale.set(s * 1.7, s * 1.7, s * (0.8 + r() * 0.5));
    const v = 0.85 + r() * 0.35; c.setRGB(v * (0.95 + r() * 0.15), v, v * 0.9);
  });
  mesh.frustumCulled = false; mesh.receiveShadow = true;
  return { mesh, focus, shape, full: n };
}

// ---------------------------------------------------------------- the crowd
const ROWS = 22, SECTORS = 16, ROW0 = 72.5, ROW_DEPTH = 25.5 / ROWS, ROW_RISE = 15.4 / ROWS, FLOOR0 = 1.6;
const SHIRTS = ['#e8e4d8', '#c94a45', '#e2b23a', '#4a84c9', '#4f9a55', '#f2f2f2', '#c0713a', '#7d64b0', '#2d3440', '#d98fa6', '#8fb8d8', '#5b6470'];
const FACES = ['#e8c4a0', '#d9a77e', '#c68e63', '#a8744c', '#8a5a3a', '#f0d2b4'];
/** The seats and the people in them: a block for each part of the stand, so only the ones in view are drawn. */
class Crowd {
  group = new THREE.Group();
  private blocks: { body: THREE.InstancedMesh; head: THREE.InstancedMesh; seat: THREE.InstancedMesh }[] = [];
  private cols = LITE ? 26 : 44;
  private full = -1;
  constructor() {
    const { body, head } = fanShapes(), n = ROWS * this.cols;
    const bodyM = std(mottleMaps()), headM = new THREE.MeshStandardMaterial({ roughness: 0.7, vertexColors: true, map: mottleMaps().map }), seatM = std(mottleMaps(), { roughness: 0.55 });
    for (let s = 0; s < SECTORS; s++) {
      const mk = (g: THREE.BufferGeometry, m: THREE.Material) => {
        const q = new THREE.InstancedMesh(g, m, n);
        q.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
        this.group.add(q);
        return q;
      };
      this.blocks.push({ body: mk(body, bodyM), head: mk(head, headM), seat: mk(seatShape(), seatM) });
    }
  }
  fill(full: number) {
    if (Math.abs(full - this.full) < 0.005) return;
    this.full = full;
    const r = rng(23), o = new THREE.Object3D(), c = new THREE.Color();
    const wide = LITE ? 1.4 : 1.15;
    this.blocks.forEach(({ body, head, seat }, s) => {
      let people = 0, seats = 0;
      // Some parts of the ground are fuller than others.
      const here = full * (0.85 + 0.3 * (0.5 + 0.5 * noise3(s * 0.7, 3, 1)));
      for (let row = 0; row < ROWS; row++) for (let k = 0; k < this.cols; k++) {
        const rad = ROW0 + (row + 0.62) * ROW_DEPTH, a = ((s + (k + 1.6) / (this.cols + 2.2)) / SECTORS) * Math.PI * 2;
        o.position.set(MID + Math.cos(a) * rad, Math.sin(a) * rad, FLOOR0 + row * ROW_RISE + 0.02);
        o.rotation.set(0, 0, a + Math.PI); o.scale.set(1, wide, 1);
        if (r() < here) {
          // Somebody: a few are on their feet, and nobody sits quite straight.
          const up = r() < 0.07 ? 1.35 : 1, z = 1.1 + r() * 0.25;
          o.rotation.z += (r() - 0.5) * 0.7; o.position.z += 0.36; o.scale.set(z, z * wide, z * up);
          o.updateMatrix(); body.setMatrixAt(people, o.matrix); head.setMatrixAt(people, o.matrix);
          c.set(SHIRTS[Math.floor(r() * SHIRTS.length)]).multiplyScalar(0.75 + r() * 0.35); body.setColorAt(people, c);
          c.set(FACES[Math.floor(r() * FACES.length)]); head.setColorAt(people++, c);
        } else {
          o.updateMatrix(); seat.setMatrixAt(seats, o.matrix);
          c.set(s % 4 === 0 ? '#4d7ba8' : '#2f5f93').multiplyScalar(0.85 + r() * 0.25); seat.setColorAt(seats++, c);
        }
      }
      for (const [m, n] of [[body, people], [head, people], [seat, seats]] as const) {
        m.count = n; m.instanceMatrix.needsUpdate = true; m.instanceColor!.needsUpdate = true; m.computeBoundingSphere();
      }
    });
  }
}

// ---------------------------------------------------------------- the world
export function buildWorld(renderer: THREE.WebGLRenderer): World {
  const scene = new THREE.Scene();
  const fog = new THREE.FogExp2('#cfe0ea', 0.0032);
  scene.fog = fog;

  // The sky, fading to the colour of the fog at the horizon. Drawn again with the
  // sun (or floodlights) and the ground in it for the reflections.
  const skyU = { top: { value: new THREE.Color() }, low: { value: new THREE.Color() }, gain: { value: 0.62 } };
  const vertexShader = 'varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }';
  const skyGeo = new THREE.SphereGeometry(480, 32, 16);
  const sky = new THREE.Mesh(skyGeo, new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false, uniforms: skyU, vertexShader,
    fragmentShader: 'uniform vec3 top; uniform vec3 low; uniform float gain; varying vec3 d; void main(){ float k = pow(clamp(normalize(d).z,0.0,1.0),0.55); gl_FragColor = vec4(mix(low, top, k) * gain, 1.0); }',
  }));
  sky.position.set(MID, 0, 0);
  scene.add(sky);
  const envU = { ...skyU, sunDir: { value: SUN_DIR }, sunCol: { value: new THREE.Color() }, lamps: { value: 0 } };
  const envScene = new THREE.Scene();
  envScene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 48, 32), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, uniforms: envU, vertexShader,
    fragmentShader: `uniform vec3 top; uniform vec3 low; uniform vec3 sunDir; uniform vec3 sunCol; uniform float gain; uniform float lamps; varying vec3 d;
      void main(){
        vec3 n = normalize(d);
        vec3 c = mix(low, top, pow(clamp(n.z,0.0,1.0),0.55)) * gain;
        c += sunCol * (7.0 * smoothstep(0.985, 0.997, dot(n, sunDir)) + 0.5 * pow(max(dot(n, sunDir), 0.0), 24.0));
        // The four floodlights.
        vec2 q = abs(n.xy);
        c += lamps * vec3(1.0, 0.98, 0.92) * 14.0 * smoothstep(0.08, 0.04, abs(q.x - q.y)) * smoothstep(0.09, 0.05, abs(n.z - 0.44));
        // The stands (speckled with the crowd) and the grass.
        float seats = 0.5 + 0.5 * sin(atan(n.y, n.x) * 90.0) * sin(n.z * 160.0);
        c = mix(c, vec3(0.16, 0.17, 0.19) * gain * (0.6 + 0.8 * seats) * (0.35 + low.g), smoothstep(0.27, 0.25, n.z));
        c = mix(c, vec3(0.05, 0.13, 0.05) * (0.3 + low.g), smoothstep(0.02, -0.02, n.z));
        gl_FragColor = vec4(c, 1.0);
      }`,
  })));
  const pmrem = new THREE.PMREMGenerator(renderer);
  let env: THREE.WebGLRenderTarget | null = null;

  // Clouds: ragged puffs high up.
  const clouds = new THREE.Group(), cr = rng(5), puff = puffTexture(false);
  const cloudGeo = new THREE.PlaneGeometry(1, 1);
  for (let i = 0; i < 46; i++) {
    const m = new THREE.Mesh(cloudGeo, new THREE.MeshBasicMaterial({ map: puff, transparent: true, depthWrite: false, fog: false }));
    const a = cr() * Math.PI * 2, d = 120 + cr() * 300;
    m.position.set(MID + Math.cos(a) * d, Math.sin(a) * d, 120 + cr() * 60);
    m.scale.set(80 + cr() * 120, 50 + cr() * 60, 1);
    m.rotation.set(Math.PI, 0, cr() * 6); // face down
    m.userData.order = cr();
    clouds.add(m);
  }
  scene.add(clouds);

  // Light. Kept low enough that sunlit whites stay under the bloom threshold; the renderer's exposure lifts the picture.
  const hemi = new THREE.HemisphereLight('#dcebff', '#476d4b', 0.5);
  hemi.position.set(0, 0, 1);
  const sun = new THREE.DirectionalLight('#fff3dc', 1.8);
  sun.castShadow = true;
  sun.shadow.mapSize.setScalar(LITE ? 1024 : 2048);
  sun.shadow.bias = -0.0003;
  scene.add(hemi, sun, sun.target);
  const right = V(0, 1, 0).cross(SUN_DIR).normalize(), upward = SUN_DIR.clone().cross(right);
  const aimSun = (centre: V3, radius: number) => {
    // Move in whole texels, so the edges of shadows don't crawl as it follows the ball.
    const texel = (2 * radius) / sun.shadow.mapSize.x, snap = (v: number) => Math.round(v / texel) * texel;
    const c = right.clone().multiplyScalar(snap(centre.dot(right))).addScaledVector(upward, snap(centre.dot(upward))).addScaledVector(SUN_DIR, centre.dot(SUN_DIR));
    sun.target.position.copy(c); sun.target.updateMatrixWorld();
    sun.position.copy(c).addScaledVector(SUN_DIR, 60);
    const cam = sun.shadow.camera;
    if (cam.right !== radius) {
      cam.left = cam.bottom = -radius; cam.right = cam.top = radius;
      cam.near = 60 - radius - 5; cam.far = 60 + radius + 3;
      sun.shadow.normalBias = texel * 1.4;
      cam.updateProjectionMatrix();
    }
  };

  // The ground is built round, with a 65 m rope, then stretched to the shape of the real one.
  const arena = new THREE.Group();
  scene.add(arena);
  const outfield = outfieldTexture(BOUNDARY + 2.2), turf = turfMaps();
  const blades = tiled(turf, 190, 190);
  const groundM = new THREE.MeshStandardMaterial({ map: outfield, normalMap: blades.normalMap, roughnessMap: blades.roughnessMap, normalScale: new THREE.Vector2(0.35, 0.35) });
  groundM.onBeforeCompile = (s) => {
    // The blades' own shading, multiplied over the mown bands; a second, bigger copy hides the repeat.
    s.uniforms.uBlades = { value: turf.map };
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D uBlades;')
      .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb *= mix(vec3(1.0), texture2D(uBlades, vMapUv * 190.0).rgb * 1.5, 0.8) * mix(vec3(1.0), texture2D(uBlades, vMapUv.yx * 23.0).rgb * 1.5, 0.35);');
  };
  const ground = new THREE.Mesh(new THREE.CircleGeometry(GROUND_SPAN / 2, 96), groundM);
  ground.position.set(MID, 0, 0);
  ground.receiveShadow = true;
  arena.add(ground);

  const grass = buildTurf(outfield);
  scene.add(grass.mesh);

  // The pitch: a rolled strip that isn't quite flat.
  const back = 2.44, L = PITCH.stumpsGap + 2 * back, W = PITCH.halfWidth * 2, H = PITCH.halfWidth;
  const creases: [number, number, number, number][] = [];
  for (const [st, pop, end] of [[0, BOWLER_POPPING_X, -back], [X_END, BATTER_POPPING_X, X_END + back]]) {
    creases.push([st, -1.32, st, 1.32], [pop, -H, pop, H], [pop, -1.32, end, -1.32], [pop, 1.32, end, 1.32]);
  }
  const feet: [number, number][] = [];
  for (const x of [BOWLER_POPPING_X + 0.4, BATTER_POPPING_X - 0.4]) feet.push([x, 0.5], [x, -0.5]);
  feet.push([BATTER_POPPING_X + 0.3, 0.05], [BOWLER_POPPING_X - 0.3, 0.05]);
  const pitchGeo = new THREE.PlaneGeometry(L, W, 120, 14), pp = pitchGeo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pp.count; i++) {
    const x = pp.getX(i), y = pp.getY(i), edge = clamp01((H - Math.abs(y)) * 6) * clamp01((L / 2 - Math.abs(x)) * 4);
    const holes = feet.reduce((q, [fx, fy]) => q + Math.exp(-(((x + MID - fx) / 0.5) ** 2) - ((y - fy) / 0.2) ** 2), 0);
    pp.setZ(i, 0.004 + edge * (0.005 + 0.0016 * noise3(x * 0.8, y * 1.6, 0) - 0.003 * Math.min(1, holes)));
  }
  pitchGeo.computeVertexNormals();
  const pitch = new THREE.Mesh(pitchGeo, std(pitchMaps(L, W, back, creases, { feet, good: [[X_END - 6, 0], [6, 0]] })));
  pitch.position.set(MID, 0, 0);
  pitch.receiveShadow = true;
  scene.add(pitch);

  // Crumbs of clay round the footholes, and cut grass on the square.
  const r = rng(88), dirtM = std(mottleMaps());
  const crumbs = scatter(clodShape(0), dirtM, LITE ? 260 : 700, (i, o, c) => {
    const [fx, fy] = feet[i % feet.length], a = r() * 6.283, d = r() ** 1.5;
    o.position.set(fx + Math.cos(a) * d * 1.3, fy + Math.sin(a) * d * 0.7, 0.009);
    o.rotation.set(r() * 6, r() * 6, r() * 6); o.scale.setScalar(0.002 + r() ** 3 * 0.007);
    c.set(r() < 0.8 ? '#b59a62' : '#7d6238').multiplyScalar(0.8 + r() * 0.5);
  });
  const clippings = scatter(tuftShape(), new THREE.MeshStandardMaterial({ roughness: 0.95, side: THREE.DoubleSide, map: mottleMaps().map }), LITE ? 200 : 700, (_, o, c) => {
    const side = r() < 0.5 ? -1 : 1;
    o.position.set(MID + (r() - 0.5) * 26, side * (H + r() ** 2 * 4), 0.012);
    o.rotation.set(Math.PI / 2 - r() * 0.3, 0, r() * 6.283, 'ZXY'); o.scale.setScalar(0.012 + r() * 0.014);
    c.set(r() < 0.6 ? '#9aa558' : '#c3b777');
  });
  crumbs.receiveShadow = clippings.receiveShadow = true;
  scene.add(crumbs, clippings);

  // The rope, the boards and the terraces.
  const rope = new THREE.Mesh(new THREE.TorusGeometry(BOUNDARY, 0.1, LITE ? 6 : 10, 200), std(tiled(ropeMaps(), 900, 2)));
  rope.position.set(MID, 0, 0.085);
  arena.add(rope);
  const round = (g: THREE.BufferGeometry, m: THREE.Material) => { const q = new THREE.Mesh(g, m); q.position.set(MID, 0, 0); arena.add(q); return q; };
  const B = BOUNDARY + 2.3, boards = tiled(boardMaps(), 6, 1);
  const face = lathe([[B, 0.02], [B, 0.9]], 128, 1), fuv = face.getAttribute('uv') as THREE.BufferAttribute, around = Math.max(...Array.from({ length: fuv.count }, (_, i) => fuv.getX(i)));
  for (let i = 0; i < fuv.count; i++) fuv.setXY(i, 1 - fuv.getX(i) / around, fuv.getY(i) / 0.88);
  round(face, std(boards, { side: THREE.DoubleSide }));
  const concrete = concreteMaps(), metal = metalMaps();
  const cement = std(concrete, { side: THREE.DoubleSide });
  round(lathe([[B, 0.9], [B + 0.12, 0.9], [B + 0.5, 0]], 128, 2), std(metal, { side: THREE.DoubleSide, color: '#8a9098' }));
  const steps: [number, number][] = [[70, 0], [70, 1.9], [70.25, 1.9], [70.25, FLOOR0], [ROW0, FLOOR0]];
  for (let i = 0; i < ROWS; i++) { const x = ROW0 + (i + 1) * ROW_DEPTH, z = FLOOR0 + i * ROW_RISE; steps.push([x, z], [x, z + ROW_RISE]); }
  round(lathe(steps, LITE ? 64 : 96, 4), std(concrete, { side: THREE.DoubleSide, color: '#77808c' }));
  // The back of the stand, with a glazed row of boxes; and the roof, with a gutter.
  round(lathe([[98, 17], [98, 18.6]], 96, 4), cement);
  round(lathe([[98, 18.6], [98, 21.2]], 96, 3), std(metal, { side: THREE.DoubleSide, color: '#33485c', roughness: 0.25, metalness: 0.7 }));
  round(lathe([[98, 21.2], [98, 23], [101, 23], [101, 0]], 96, 4), cement);
  round(lathe([[84, 22.1], [84, 22.7], [90, 24.2], [103, 26.2], [103, 25.5], [90, 23.6], [84, 22.1]], 96, 5), std(metal, { side: THREE.DoubleSide }));
  // Columns, and the beams that hold the roof up.
  const steelM = std(metal, { color: '#c3c9d0', metalness: 0.35 });
  const NP = 32, ang = (i: number) => (i / NP) * Math.PI * 2;
  const post = new THREE.LatheGeometry([[0.42, 0], [0.42, 0.5], [0.24, 0.8], [0.2, 7.2], [0.4, 8], [0.4, 8.2]].map(([x, y]) => new THREE.Vector2(x, y)), 10).rotateX(Math.PI / 2);
  const beam = new THREE.Shape(); beam.moveTo(0, 0); beam.lineTo(13.2, 2.4); beam.lineTo(13.2, 1.3); beam.lineTo(9, 0.5); beam.lineTo(0, -0.25);
  const beamGeo = new THREE.ExtrudeGeometry(beam, { depth: 0.24, bevelEnabled: false }).rotateX(Math.PI / 2);
  const put = (rad: number, z: number) => (i: number, o: THREE.Object3D) => { o.position.set(MID + Math.cos(ang(i)) * rad, Math.sin(ang(i)) * rad, z); o.rotation.z = ang(i); };
  arena.add(scatter(post, steelM, NP, put(96.6, 16.2), false), scatter(beamGeo, steelM, NP, put(84.4, 22), false));

  // Gangway steps between the blocks.
  arena.add(scatter(new THREE.BoxGeometry(ROW_DEPTH * 0.55, 1.5, ROW_RISE / 2), std(concrete, { color: '#e6e2c8' }), SECTORS * ROWS, (i, o) => {
    const row = i % ROWS, a = (Math.floor(i / ROWS) / SECTORS) * Math.PI * 2, rad = ROW0 + (row + 0.72) * ROW_DEPTH;
    o.position.set(MID + Math.cos(a) * rad, Math.sin(a) * rad, FLOOR0 + row * ROW_RISE + ROW_RISE / 4); o.rotation.z = a;
  }, false));
  const crowd = new Crowd();
  arena.add(crowd.group);
  // Cups and wrappers blown against the foot of the boards.
  arena.add(scatter(new THREE.LatheGeometry([[0.03, 0], [0.042, 0.11], [0.038, 0.11], [0.027, 0.006]].map(([x, y]) => new THREE.Vector2(x, y)), 7), std(mottleMaps(), { side: THREE.DoubleSide }), 90, (_, o, c) => {
    const a = r() * 6.283, d = B + 0.6 + r() * 2;
    o.position.set(MID + Math.cos(a) * d, Math.sin(a) * d, 0.04); o.rotation.set(r() * 3, r() * 3, r() * 6); o.scale.setScalar(0.8 + r() * 0.7); c.set(SHIRTS[Math.floor(r() * SHIRTS.length)]);
  }));

  // Sightscreens behind each bowler's arm: white boards on a wheeled frame.
  const slats = tiled(slatMaps(), 3, 2);
  for (const s of [-1, 1]) {
    const g = new THREE.Group(); g.position.set(MID + s * (BOUNDARY + 3.6), 0, 0);
    const scr = new THREE.Mesh(new THREE.BoxGeometry(0.16, 12, 6.8), std(slats)); scr.position.z = 4.2;
    const rail = (y: number, z: number, w: number, h: number) => { const q = new THREE.Mesh(new THREE.BoxGeometry(0.3, w, h), steelM); q.position.set(0, y, z); g.add(q); };
    rail(0, 0.72, 12.4, 0.16); rail(0, 7.66, 12.4, 0.16); rail(-6.1, 4.2, 0.16, 7); rail(6.1, 4.2, 0.16, 7);
    const wheels = scatter(new THREE.TorusGeometry(0.24, 0.09, 8, 14).rotateX(Math.PI / 2).rotateZ(Math.PI / 2), std(mottleMaps(), { color: '#30343a' }), 4, (i, o) => { o.position.set(0, -5 + i * 3.33, 0.33); }, false);
    g.add(scr, wheels); arena.add(g);
  }

  // A big screen above the stand at one end.
  const screenM = new THREE.MeshStandardMaterial({ color: '#000', emissive: '#fff', emissiveMap: screenTexture(), emissiveIntensity: 0.6, roughness: 0.4 });
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(22, 8), screenM);
  screen.position.set(MID, BOUNDARY + 38, 31);
  screen.rotation.x = Math.PI / 2; screen.rotation.y = Math.PI;
  const dark = std(metal, { color: '#4a525c', metalness: 0.4 });
  const frame = new THREE.Mesh(new THREE.BoxGeometry(23, 1.2, 9), dark); frame.position.set(MID, BOUNDARY + 38.7, 31);
  arena.add(frame, screen);
  for (const x of [-8, 0, 8]) { const l = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.8, 9), dark); l.position.set(MID + x, BOUNDARY + 38.7, 22.5); arena.add(l); }

  // Floodlight towers: a tapered mast, and a bank of lamps on each.
  const lampM = new THREE.MeshStandardMaterial({ color: '#dfe6ee', roughness: 0.15, metalness: 0.2, emissive: '#fff6dc', emissiveIntensity: 0 });
  const mast = new THREE.LatheGeometry([[1.6, 0], [1.6, 0.8], [1.1, 1.2], [1.0, 17], [1.12, 17.2], [0.9, 17.4], [0.8, 34], [0.92, 34.2], [0.7, 34.4], [0.6, 52]].map(([x, y]) => new THREE.Vector2(x, y)), 12).rotateX(Math.PI / 2);
  const muv = mast.getAttribute('uv') as THREE.BufferAttribute; for (let i = 0; i < muv.count; i++) muv.setXY(i, muv.getX(i) * 2, muv.getY(i) * 14);
  const TOW = [0, 1, 2, 3].map((i) => { const a = Math.PI / 4 + (i * Math.PI) / 2; return { a, x: MID + Math.cos(a) * 108, y: Math.sin(a) * 108 }; });
  arena.add(scatter(mast, dark, 4, (i, o) => { o.position.set(TOW[i].x, TOW[i].y, 0); }, false));
  arena.add(scatter(new THREE.BoxGeometry(0.7, 11.4, 7.4), dark, 4, (i, o) => { o.position.set(TOW[i].x, TOW[i].y, 54); o.rotation.set(0, 0.3, TOW[i].a + Math.PI, 'ZYX'); }, false));
  const bowlShape = new THREE.LatheGeometry([[0.001, 0.42], [0.5, 0.4], [0.62, 0.3], [0.5, 0]].map(([x, y]) => new THREE.Vector2(x, y)), 12).rotateZ(-Math.PI / 2);
  const tilt = new THREE.Matrix4(), e = new THREE.Euler(0, 0, 0, 'ZYX');
  arena.add(scatter(bowlShape, lampM, 4 * 35, (i, o) => {
    const t = TOW[Math.floor(i / 35)], k = i % 35;
    e.set(0, 0.3, t.a + Math.PI); tilt.makeRotationFromEuler(e);
    o.position.set(0.36, ((k % 7) - 3) * 1.55, (Math.floor(k / 7) - 2) * 1.42).applyMatrix4(tilt).add(V(t.x, t.y, 54)); o.rotation.copy(e);
  }, false));
  const haloM = new THREE.SpriteMaterial({ map: puffTexture(true), color: '#fff8e0', transparent: true, opacity: 0.28, depthWrite: false, fog: false, blending: THREE.AdditiveBlending });
  const halos = TOW.map((t) => { const h = new THREE.Sprite(haloM); h.position.set(t.x - Math.cos(t.a) * 2, t.y - Math.sin(t.a) * 2, 54); h.scale.set(34, 26, 1); arena.add(h); return h; });

  // Outside: parkland with gum trees and a few boulders, seen from the air.
  const park = new THREE.Mesh(new THREE.RingGeometry(79, 470, 64, 1), std(tiled(mottleMaps(), 60, 60), { color: '#6d7d4c' }));
  park.position.set(MID, 0, -0.05);
  const outside = new THREE.Group(); outside.add(park); scene.add(outside);
  const ringSpot = (o: THREE.Object3D, near: number) => { const a = r() * 6.283, d = near + r() ** 1.4 * 190; o.position.set(MID + Math.cos(a) * d, Math.sin(a) * d, 0); };
  outside.add(scatter(treeShape(), std(mottleMaps(), { vertexColors: true }), LITE ? 110 : 240, (_, o, c) => {
    ringSpot(o, 150); o.rotation.z = r() * 6.283; const s = 13 + r() * 16; o.scale.set(s * (0.8 + r() * 0.5), s * (0.8 + r() * 0.5), s); c.setHSL(0.24 + r() * 0.06, 0.25, 0.62 + r() * 0.25);
  }), scatter(clodShape(1), std(mottleMaps()), 70, (_, o, c) => { ringSpot(o, 140); o.rotation.z = r() * 6; o.scale.setScalar(0.5 + r() * 2); c.set('#9a9488').multiplyScalar(0.7 + r() * 0.5); }));

  let shape: Rope = ROUND_ROPE;
  const setGround = (rp: Rope, people?: number) => {
    if (rp.straight !== shape.straight || rp.square !== shape.square) {
      shape = rp;
      const sx = rp.straight / BOUNDARY, sy = rp.square / BOUNDARY;
      arena.scale.set(sx, sy, 1);
      arena.position.x = MID * (1 - sx); // stays centred on the pitch
      grass.shape.set(sx, sy);
    }
    crowd.fill(people === undefined ? BUSY : Math.max(0.03, Math.min(0.92, people / SEATS_SHOWN)));
  };

  const mix = (c: THREE.Color, a: string, b: string, k: number) => c.set(a).lerp(new THREE.Color(b), k);
  let sky0 = '';
  const setWeather = (cloud: number, light: Light = 'day') => {
    const k = clamp01(cloud), key = `${k.toFixed(2)}${light}`;
    if (key === sky0) return;
    sky0 = key;
    const night = light === 'night', day = light === 'day';
    const top = skyU.top.value, low = skyU.low.value;
    if (day) {
      sun.intensity = 1.95 - 1.45 * k; sun.color.set(k > 0.6 ? '#f1f1ee' : '#fff0d6'); hemi.intensity = 0.3 + 0.35 * k;
      mix(top, '#3f82cc', '#8f9aa6', k); mix(low, '#cfe2ee', '#c0c6cc', k);
    } else {
      // The floodlights take over from the sun: white, from high up, with softer shadows.
      sun.intensity = night ? 1.45 : 1.15; sun.color.set(night ? '#eef3ff' : '#ffdcb8'); hemi.intensity = night ? 0.5 : 0.45;
      mix(top, night ? '#050914' : '#2b3a66', night ? '#0c1018' : '#4a5160', k); mix(low, night ? '#121a2e' : '#e09a70', night ? '#1a202b' : '#a08d8c', k);
    }
    // Distant things fade into the bottom of the sky.
    fog.color.copy(low).multiplyScalar(skyU.gain.value);
    fog.density = (night ? 0.0022 : 0.0026) + 0.0012 * k;
    scene.background = fog.color;
    for (const m of clouds.children as THREE.Mesh[]) {
      const cm = m.material as THREE.MeshBasicMaterial;
      m.visible = (m.userData.order as number) < 0.12 + 0.88 * k;
      if (day) mix(cm.color, '#ffffff', '#aeb4bb', k * 0.8); else cm.color.set(night ? '#1d2436' : '#d99a86');
      cm.color.multiplyScalar(0.8);
      cm.opacity = day ? 0.8 + 0.15 * k : night ? 0.4 : 0.65;
    }
    for (const h of halos) h.visible = !day;
    lampM.emissiveIntensity = day ? 0 : 6;
    screenM.emissiveIntensity = day ? 0.6 : 0.9;
    // Reflections and the light from the sky, for every material.
    envU.sunCol.value.copy(sun.color).multiplyScalar(day ? 1 - k * 0.9 : 0);
    envU.lamps.value = day ? 0 : 1;
    const next = pmrem.fromScene(envScene, 0, 0.1, 100);
    env?.dispose(); env = next;
    scene.environment = next.texture;
    scene.environmentIntensity = day ? 0.6 : 0.85;
  };
  setGround(ROUND_ROPE);
  setWeather(0.3);

  return {
    scene, sun, setGround, setWeather, aimSun,
    setTurf(at) { grass.mesh.visible = !!at; if (at) grass.focus.set(at.x, at.y); },
    setDetail(share) { grass.mesh.count = Math.round(grass.full * share); },
    setOutside(on) { outside.visible = on; },
    dispose() { env?.dispose(); pmrem.dispose(); sun.shadow.dispose(); },
  };
}

// ---------------------------------------------------------------- dirt and dust
/** Something that throws up dirt: a ball pitching, or stumps being broken. */
export interface Kick { t: number; at: V3; dir: V3; power: number; grass: boolean }
/** Crumbs and a puff of dust for each kick, worked out from the time alone, so replays can run backwards. */
export class Dirt {
  group = new THREE.Group();
  kicks: Kick[] = [];
  private bits: THREE.InstancedMesh;
  private puffs: THREE.Sprite[] = [];
  private seeds: number[][];
  constructor() {
    const n = LITE ? 26 : 54, r = rng(61);
    this.seeds = Array.from({ length: n }, () => Array.from({ length: 7 }, () => r()));
    this.bits = scatter(clodShape(0), std(mottleMaps()), n, () => {});
    this.bits.frustumCulled = false; this.bits.castShadow = true;
    this.group.add(this.bits);
    for (let i = 0; i < 4; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: puffTexture(false), transparent: true, depthWrite: false, rotation: i * 1.7 }));
      this.puffs.push(s); this.group.add(s);
    }
  }
  /** Show the last kick before `t`, if it's still in the air. */
  set(t: number) {
    const k = this.kicks.filter((q) => q.t <= t && t - q.t < 1.3).pop();
    this.group.visible = !!k;
    if (!k) return;
    const dt = t - k.t, o = new THREE.Object3D(), c = new THREE.Color();
    this.seeds.forEach(([a, b, d, e, f, g, h], i) => {
      const th = a * 6.283, sp = (0.25 + b * 1.1) * k.power, vz = (0.5 + d * 1.7) * k.power;
      const land = (2 * vz) / 9.81, q = Math.min(dt, land);
      o.position.set(Math.cos(th) * sp, Math.sin(th) * sp, 0).addScaledVector(k.dir, 0.7 * k.power * e).multiplyScalar(q).add(k.at);
      o.position.z = 0.012 + Math.max(0, vz * q - 4.905 * q * q);
      o.rotation.set(f * 6 + q * 14, g * 6 + q * 9, 0); o.scale.setScalar((0.0025 + h ** 2 * 0.0075) * (k.grass ? 0.8 : 1));
      o.updateMatrix(); this.bits.setMatrixAt(i, o.matrix);
      this.bits.setColorAt(i, c.set(k.grass && f < 0.7 ? '#6f9a4a' : f < 0.5 ? '#c4a86c' : '#97784a'));
    });
    this.bits.instanceMatrix.needsUpdate = true; this.bits.instanceColor!.needsUpdate = true;
    this.puffs.forEach((s, i) => {
      const grow = 1 - Math.exp(-dt * 5);
      s.position.copy(k.at).addScaledVector(k.dir, (0.1 + i * 0.09) * grow).addScaledVector(UP, 0.04 + 0.13 * grow * (1 + i * 0.4));
      s.scale.setScalar((0.08 + 0.34 * grow) * (0.7 + 0.2 * i) * k.power);
      s.material.color.set(k.grass ? '#8d9a68' : '#c9b184').multiplyScalar(0.62);
      s.material.opacity = 0.34 * Math.exp(-dt * 3.6) * (k.grass ? 0.5 : 1);
    });
  }
}
