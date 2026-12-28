import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { BufferGeometry } from 'three';
import { fbm, perlin } from '../visualiser/proctex.ts';
import { bailShape, ballShape, bladeShape, capShape, clodShape, fanShapes, handShape, handleShape, headShape, helmetShape, seatShape, shoeShape, soleShape, stumpShape, sunhatShape, treeShape, tuftShape } from '../visualiser/procgeo.ts';
import { layersFor, type Kit } from '../visualiser/scene3d.ts';

const box = (g: BufferGeometry) => { g.computeBoundingBox(); return g.boundingBox!; };
const tris = (g: BufferGeometry) => (g.index ? g.index.count : g.getAttribute('position').count) / 3;
const sound = (g: BufferGeometry, name: string) => { for (const [k, a] of Object.entries(g.attributes)) for (let i = 0; i < a.array.length; i++) assert.ok(Number.isFinite(a.array[i]), `${name} ${k} ${i}`); };

describe('procedural 3D visuals', () => {
  it('has noise that joins up at the edges of a tile', () => {
    for (let i = 0; i < 20; i++) {
      assert.ok(Math.abs(fbm(0, i / 20, 5, 4) - fbm(1, i / 20, 5, 4)) < 1e-9);
      assert.ok(Math.abs(fbm(i / 20, 0, 5, 4, 3) - fbm(i / 20, 1, 5, 4, 3)) < 1e-9);
      assert.ok(Math.abs(perlin(i * 0.37, i * 0.21, 8)) <= 1.5);
    }
  });

  it('makes sound shapes', () => {
    const fan = fanShapes();
    const all = { stump: stumpShape(), bail: bailShape(), ball: ballShape(0.036), blade: bladeShape(), handle: handleShape(), head: headShape(), cap: capShape(), hat: sunhatShape(), helmet: helmetShape(), shoe: shoeShape(), sole: soleShape(), bare: handShape('bare'), batting: handShape('batting'), keeping: handShape('keeping'), tuft: tuftShape(), clod: clodShape(1), tree: treeShape(), seat: seatShape(), body: fan.body, face: fan.head };
    for (const [k, g] of Object.entries(all)) { sound(g, k); assert.ok(g.getAttribute('uv') && g.getAttribute('normal'), k); }
  });

  it('keeps the real sizes: the replays and bat swings rely on them', () => {
    const bat = box(bladeShape()), stump = box(stumpShape()), ball = box(ballShape(0.036));
    assert.ok(bat.max.x - bat.min.x <= 0.1081 && bat.max.x - bat.min.x > 0.1, 'the legal width of a bat');
    assert.ok(Math.abs(bat.min.y + 0.86) < 0.01, 'the toe');
    assert.ok(Math.abs(stump.max.y - stump.min.y - 1) < 0.01);
    assert.ok(ball.max.x < 0.0375 && ball.max.y > 0.035);
  });

  it('draws a whole player in at most five pieces, with every vertex held by its bones', () => {
    const base: Kit = { shirt: '#f6f3ea', trousers: '#f0ede2', skin: '#c68e63', hat: '#1f4e8c' };
    for (const kit of [base, { ...base, helmet: true, pads: true, gloves: '#f4f2ea' }, { ...base, pads: true, gloves: '#c9772e', bigGloves: true }, { ...base, widebrim: true }]) {
      const layers = Object.entries(layersFor(kit));
      assert.ok(layers.length <= 5);
      assert.equal(layersFor(kit), layersFor({ ...kit }), 'shared between players in the same kit');
      let n = 0;
      for (const [name, g] of layers) {
        sound(g, name); n += tris(g);
        const w = g.getAttribute('skinWeight');
        for (let i = 0; i < w.count; i++) assert.ok(Math.abs(w.getX(i) + w.getY(i) + w.getZ(i) + w.getW(i) - 1) < 1e-5, `${name} ${i}`);
      }
      assert.ok(n < 24000, `${n} triangles`);
      const cloth = box(layersFor(kit).cloth!);
      assert.ok(cloth.max.z < 1.75 && cloth.min.z > -0.25, 'nothing sticks out of the figure');
    }
  });
});
