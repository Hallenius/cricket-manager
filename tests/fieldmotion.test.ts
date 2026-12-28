import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Take, type TakePlan } from '../visualiser/fieldmotion.ts';
import { V, jointsOf, standPose } from '../visualiser/scene3d.ts';

const face = V(-1, 0, 0);
/** A fielder at the origin facing the batter, and a ball `gap` metres off to the side at height `z`, `time` seconds after they set off. */
const plan = (gap: number, z: number, time: number, o: Partial<TakePlan> = {}) => new Take({
  before: () => standPose(V(), face, 1, 0.4, 0.8), h: 1, ball: V(0, gap, z), ballT: time, from: 0, source: V(-30, 0, 0), ground: z < 0.25, ...o,
});

describe('how fielders get to the ball in the 3D replay', () => {
  const cases: [string, number, number, number, string][] = [
    ['a straight one', 0.3, 1.2, 0.6, 'stand'], ['a low one', 0.4, 0.3, 0.8, 'stand'], ['a pick-up', 4, 0.04, 1.6, 'stand'], ['a skier', 9, 1.4, 3.5, 'stand'],
    ['one over the head', 1, 2.1, 1.2, 'jump'], ['a slip catch', 2, 0.7, 0.6, 'dive'], ['a high edge', 2.3, 2, 0.5, 'dive'], ['a long chase', 13, 0.8, 2, 'dive'],
  ];
  for (const [name, gap, z, time, style] of cases) {
    it(`${name}: ${style}, with a body that stays the same size and hands on the ball`, () => {
      const take = plan(gap, z, time);
      assert.equal(take.style, style);
      let was = take.at(0).pose;
      for (let t = 0; t < time + 1.4; t += 1 / 120) {
        const { pose, held } = take.at(t);
        if (t > 0) {
          assert.ok(Math.abs(pose.chest.distanceTo(pose.pelvis) - 0.5) < 1e-6 && Math.abs(pose.head.distanceTo(pose.chest) - 0.25) < 1e-6, `stretched at ${t.toFixed(2)}`);
          assert.ok(Math.min(pose.pelvis.z, pose.chest.z, pose.head.z) > 0.1, `in the ground at ${t.toFixed(2)}`);
          assert.ok(pose.pelvis.distanceTo(was.pelvis) < 0.13, `teleported at ${t.toFixed(2)}`);
        }
        assert.equal(!!held, t >= time);
        was = pose;
      }
      const at = take.at(time);
      assert.ok(at.held!.distanceTo(V(0, gap, z)) < 0.06, `ball ${at.held!.distanceTo(V(0, gap, z)).toFixed(2)} m from the hands`);
      // The arms really reach: the joints don't pull the hands back.
      const wrists = jointsOf(at.pose, 1).side.map((s) => s.wrist);
      assert.ok(wrists[0].distanceTo(at.pose.handL) < 0.05 && wrists[1].distanceTo(at.pose.handR) < 0.05);
    });
  }
  it('stays on its feet when there is a throw to make, and holds nothing after a drop', () => {
    assert.notEqual(plan(5, 0.4, 0.8, { upright: true }).style, 'dive');
    assert.equal(plan(2, 0.7, 0.6, { dropped: true }).at(1).held, null);
  });
});
