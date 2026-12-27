import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { newSeason, aiXI, startFixture, tossFor, playNextOver, type BallRecord, type MatchState } from '../src/engine/index.ts';
import { buildTimeline } from '../visualiser/replaytimeline.ts';
import { crowdLevel, renderSound, soundCues, type SoundName } from '../visualiser/replaysound.ts';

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
  it('makes clean samples', () => {
    for (const n of ['bat', 'nick', 'stumps', 'appeal', 'roar', 'murmur'] as SoundName[]) {
      const { data } = renderSound(n);
      let peak = 0;
      for (const v of data) { assert.ok(Number.isFinite(v)); peak = Math.max(peak, Math.abs(v)); }
      assert.ok(peak > 0.2 && peak <= 1, `${n} ${peak}`);
    }
  });
});
