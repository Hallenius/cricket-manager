import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SAMPLE_BOWLERS, bowlerStyle, releaseHeightM } from '../src/engine/index.ts';
import { BowlAction, LEGAL_ANKLE } from '../visualiser/bowlaction.ts';
import { V, jointsOf } from '../visualiser/scene3d.ts';

const FPS = 120;
const setups = SAMPLE_BOWLERS.flatMap((b) => (['over', 'around'] as const).map((wicket) => {
  const style = bowlerStyle(b), kind = style === 'offSpin' ? 'finger' as const : style === 'legSpin' ? 'wrist' as const : style;
  const spin = kind === 'finger' || kind === 'wrist', g = b.arm === 'right' ? 1 : -1;
  const y = wicket === 'over' ? g * (spin ? 0.22 : 0.28) : -g * (spin ? 0.55 : 0.75), z = releaseHeightM(b);
  const h = Math.max(0.92, Math.min(1.1, z / 2));
  return { what: `${b.name}, ${b.arm} arm ${wicket}`, spin, h, rel: V(1.47, y, z), a: new BowlAction({ rel: V(1.47, y, z), arm: b.arm, h, kind, name: b.name, home: V(5.5, y > 0 ? 1.5 : -1.5, 0), startT: spin ? -2.2 : -3.2 }) };
}));

describe('bowling actions in the 3D replay', () => {
  for (const { what, a, h, rel } of setups) {
    it(`${what}: runs in, lets go from the right place and stays in one piece`, () => {
      assert.ok(a.at(0).ball.distanceTo(rel) < 1e-6, 'the ball leaves from where the engine has it');
      const arm = a.side > 0 ? 0 : 1;
      let last = a.at(-3.2), wasUp = [false, false];
      for (let t = -3.2 + 1 / FPS; t < a.settled + 1; t += 1 / FPS) {
        const now = a.at(t), j = jointsOf(now.pose, h), at = `at ${t.toFixed(2)}`;
        assert.ok(Object.values(now.pose).every((q) => typeof q !== 'object' || !('x' in q) || Number.isFinite(q.x + q.y + q.z)), at);
        assert.ok(now.pose.pelvis.distanceTo(last.pose.pelvis) * FPS < 8, `hips jump ${at}`);
        for (const k of ['handL', 'handR', 'footL', 'footR', 'head'] as const) assert.ok(now.pose[k].distanceTo(last.pose[k]) * FPS < 26, `${k} jumps ${at}: ${now.pose[k].distanceTo(last.pose[k]) * FPS}`);
        // Knees and elbows bend the right way because the limbs always reach.
        for (const s of j.side) assert.ok(s.hip.distanceTo(s.ankle) <= 0.912 * h, `leg stretched ${at}`);
        // The ball stays in the hand.
        if (t <= 0) assert.ok(now.ball.distanceTo(j.side[arm].wrist) < 0.16, `ball out of the hand ${at}`);
        // A planted foot is where it was put, and the leg reaches it.
        for (const [i, foot] of (['L', 'R'] as const).entries()) {
          const f = a.steps.find((q) => q.foot === foot && t >= q.t0 && t <= q.t1);
          const p = now.pose[foot === 'L' ? 'footL' : 'footR'];
          if (f) assert.ok(p.distanceTo(f.p) < 1e-6, `${foot} foot slides ${at}`);
          if (f) { const an = j.side[i].ankle; assert.ok(Math.hypot(an.x - p.x, an.y - p.y) < 0.2 && an.z < 0.27, `${foot} foot dragged off its spot ${at} ${(an.x - p.x).toFixed(2)} ${an.z.toFixed(2)}`); }
          assert.ok(p.z >= -1e-9, `${foot} foot in the ground ${at}`);
          wasUp[i] ||= !f;
        }
        last = now;
      }
      assert.ok(wasUp[0] && wasUp[1]);
    });
    it(`${what}: legal feet, the right way round`, () => {
      const back = a.steps.find((s) => s.what === 'back')!, front = a.steps.find((s) => s.what === 'front')!, gather = a.steps.find((s) => s.what === 'gather')!;
      assert.equal(back.foot, a.side > 0 ? 'L' : 'R', 'back foot is on the bowling-arm side');
      assert.ok(gather.foot === front.foot && front.foot !== back.foot);
      assert.ok(front.p.x < LEGAL_ANKLE, 'some of the front foot behind the line');
      assert.ok(Math.abs(back.p.y) < 1.2, 'back foot inside the return crease');
      for (let i = 1; i < a.steps.length; i++) assert.notEqual(a.steps[i].foot, a.steps[i - 1].foot, 'left, right, left');
      // Clear of the umpire on the way past, and of the stumps.
      for (let t = -2.5; t < 0; t += 0.01) {
        const p = a.at(t).pose.pelvis;
        if (Math.abs(p.x + 2.4) < 0.3) assert.ok(Math.abs(p.y) > 0.6, 'past the umpire');
        if (Math.abs(p.x) < 0.12) assert.ok(Math.abs(p.y) > 0.27, `past the stumps ${p.y}`);
      }
    });
  }
  it('gives quicks a faster run-up, a longer stride and a bigger bound than spinners', () => {
    const pace = setups.filter((s) => !s.spin).map((s) => s.a.style), slow = setups.filter((s) => s.spin).map((s) => s.a.style);
    for (const k of ['v', 'stride', 'hang'] as const) assert.ok(Math.min(...pace.map((s) => s[k])) > Math.max(...slow.map((s) => s[k])), k);
  });
  it('steps over the line when the ball was a front-foot no ball', () => {
    const s = setups[0], a = new BowlAction({ rel: s.rel, arm: 'right', h: s.h, kind: 'fast', name: 'x', home: V(5, 1, 0), startT: -3, overstepped: true });
    assert.ok(a.steps.find((q) => q.what === 'front')!.p.x > LEGAL_ANKLE);
  });
});
