import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { adjudicate } from '../src/engine/match/over.ts';
import { BATTER_STUMPS_X } from '../src/engine/physics/constants.ts';

// An inside edge dribbling straight at middle stump from 1.5 m in front of it.
function edgeOnToStumps(stance: object[]) {
  const samples = Array.from({ length: 15 }, (_, i) => {
    const t = i * 0.02;
    return { t, p: { x: BATTER_STUMPS_X - 1.5 + 10 * t, y: 0, z: 0.25 }, v: { x: 10, y: 0, z: 0 }, omega: { x: 0, y: 0, z: 0 }, seam: { x: 0, y: 0, z: 1 } };
  });
  return { contact: 'thin edge', shot: 'forwardDefence', family: 'defence', intent: 'survive', contactTime: 0, contactPoint: samples[0].p, samples, stance, edgeSide: -1 } as any;
}
const delivery = { bounces: [{}], atPoppingCrease: { x: 21.3, y: 0, z: 0.3 }, samples: [] } as any;
const leg = { part: 'leg', cx: BATTER_STUMPS_X - 0.9, cy: 0.02, hx: 0.08, hy: 0.09, z0: 0, z1: 0.85 };
const batter = { hand: 'right', heightM: 1.8 } as any;

describe('played on', () => {
  it('an edge with nothing in the way goes on to the stumps', () => {
    const o = adjudicate(delivery, edgeOnToStumps([]), batter, [], {} as any, 1, false);
    assert.equal(o.wicket?.kind, 'played on');
  });
  it('the pad stops most inside edges; a few still trickle on', () => {
    let out = 0;
    const n = 400;
    for (let seed = 1; seed <= n; seed++) {
      const o = adjudicate(delivery, edgeOnToStumps([leg]), batter, [], {} as any, seed, false);
      assert.equal(o.hitBody, 'leg');
      if (o.wicket) { assert.equal(o.wicket.kind, 'played on'); out++; }
      else { assert.equal(o.runs, 0); assert.equal(o.fielding?.kind, 'stopped'); }
    }
    assert.ok(out / n > 0.04 && out / n < 0.2, `pad then stumps ${out}/${n}`);
  });
});
