import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { newSeason, aiXI, startFixture, tossFor, playNextOver, type BallRecord, type MatchState } from '../src/engine/index.ts';
import { buildTimeline } from '../visualiser/replaytimeline.ts';
import { crowdLevel, isBigCrowd, renderSound, soundCues, type SoundName } from '../visualiser/replaysound.ts';

describe('replay sound', () => {
  const s = newSeason(4, 0);
  const f = s.fixtures[0];
  let m: MatchState = startFixture(s, f, [aiXI(s, f, f.home), aiXI(s, f, f.away)], tossFor(s, f));
  const balls: BallRecord[] = [];
  while (m.matchOvers < 150 && !m.result) { m = playNextOver(m, {}); balls.push(...m.lastOver!.balls); }
  const all = balls.map((b, i) => { const tl = buildTimeline(b, i); return { b, tl, cues: soundCues(b, tl) }; });
  const has = (c: { sound: SoundName }[], ...n: SoundName[]) => c.some((x) => n.includes(x.sound));

  it('hears the bat exactly when the ball is hit, and only then', () => {
    for (const { tl, cues } of all) {
      const bat = cues.filter((c) => ['bat', 'block', 'edge', 'nick'].includes(c.sound));
      assert.equal(bat.length, tl.contactT < Infinity ? 1 : 0);
      if (bat[0]) assert.equal(bat[0].t, tl.contactT);
    }
  });
  it('keeps every sound inside the replay and in order', () => {
    for (const { tl, cues } of all) cues.forEach((c, i) => {
      assert.ok(c.t >= 0 && c.t <= tl.endT && c.gain > 0 && c.gain <= 1);
      if (i) assert.ok(c.t >= cues[i - 1].t);
    });
  });
  it('has the crowd roar for every wicket and six, and cheer every four', () => {
    let w = 0, four = 0;
    for (const { b, cues } of all) {
      if (b.outcome.wicket) { w++; assert.ok(has(cues, 'roar'), b.outcome.wicket.kind); if (/bowled|played on/.test(b.outcome.wicket.kind)) assert.ok(has(cues, 'stumps')); }
      else if (b.outcome.boundary === 6) assert.ok(has(cues, 'roar'));
      else if (b.outcome.boundary === 4) { four++; assert.ok(has(cues, 'cheer')); }
      else assert.ok(!has(cues, 'roar', 'cheer'));
    }
    assert.ok(w > 5 && four > 10);
  });
  it('lifts the crowd as a boundary nears the rope', () => {
    const x = all.find((a) => a.b.outcome.boundary === 4)!;
    assert.ok(crowdLevel(x.b, x.tl, x.tl.eventT) > crowdLevel(x.b, x.tl, 0) + 0.5);
  });
  it('has a Shield crowd applaud politely, and only a Shield crowd', () => {
    assert.ok(isBigCrowd() && !isBigCrowd(900));
    let walkBack = 0;
    for (const { b, tl, cues } of all) {
      assert.ok(!has(cues, 'polite'));
      const small = soundCues(b, tl, false);
      small.forEach((c, i) => assert.ok(c.t >= tl.startT && c.t <= tl.endT && (!i || c.t >= small[i - 1].t)));
      if (small.some((c) => c.sound === 'polite' && c.t < 0)) walkBack++;
      if (b.outcome.wicket) assert.ok(has(small, 'roar'));
    }
    assert.ok(walkBack > 0.2 * all.length && walkBack < 0.6 * all.length, `${walkBack} of ${all.length}`);
  });
  it('makes clean samples', () => {
    for (const big of [true, false]) for (const n of ['bat', 'block', 'edge', 'nick', 'stumps', 'appeal', 'ooh', 'polite', 'clap', 'cheer', 'roar', 'murmur'] as SoundName[]) {
      const { data, right } = renderSound(n, big);
      for (const side of right ? [data, right] : [data]) {
        let peak = 0;
        for (const v of side) { assert.ok(Number.isFinite(v)); peak = Math.max(peak, Math.abs(v)); }
        // A quiet ground really is quiet.
        assert.ok(peak > 0.05 && peak <= 1, `${n} ${peak}`);
      }
    }
  });
  it('knocks off the bat rather than ringing', () => {
    const { data, rate } = renderSound('bat');
    const energy = (a: number, z: number) => data.subarray(a * rate, z * rate).reduce((s, v) => s + v * v, 0);
    assert.ok(energy(0, 0.025) > 0.93 * energy(0, 0.4));
  });
  it('keeps the crowd clear: in stereo, with some top and no rumble', () => {
    // The share of a sound's energy above a frequency (one-pole high pass).
    const above = (d: Float32Array, rate: number, hz: number) => {
      const c = 1 - Math.exp(-2 * Math.PI * hz / rate);
      let low = 0, hi = 0, all = 0;
      for (const v of d) { low += c * (v - low); hi += (v - low) ** 2; all += v * v; }
      return hi / all;
    };
    for (const n of ['murmur', 'cheer', 'roar'] as SoundName[]) {
      const { data, right, rate } = renderSound(n);
      assert.ok(right && right.length === data.length && right.some((v, i) => v !== data[i]), n);
      // The murmur is talk, so it has less up there than shouting and clapping.
      assert.ok(above(data, rate, 2000) > (n === 'murmur' ? 0.06 : 0.12), `${n} top ${above(data, rate, 2000)}`);
      assert.ok(above(data, rate, 200) > 0.75, `${n} rumble ${above(data, rate, 200)}`);
    }
  });
});
