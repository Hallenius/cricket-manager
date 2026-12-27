import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { newSeason, simulateFixture, recordResult, getAttr, allAttrKeys, type Season } from '../src/engine/index.ts';
import { devNews } from '../visualiser/devnews.ts';

describe('post-match development alert', () => {
  // A season where every managed player is one block from finishing a trait lesson.
  const s0 = newSeason(5, 0);
  const squads = s0.squads.map((sq, t) => t !== 0 ? sq : { ...sq, players: sq.players.map((p) => ({ ...p, dev: { ...p.dev!, traits: [], learning: { trait: p.role.kind === 'bowler' ? 'heavyBall' as const : 'leavesWell' as const, blocks: 3, season: 1 } } })) });
  const before: Season = { ...s0, squads };
  let after = before;
  for (const f of before.fixtures.filter((x) => x.round === 1)) after = recordResult(after, f.id, simulateFixture(after, f));

  it('lists every attribute that went up, with the old and new values', () => {
    const n = devNews(before, after, 'After round 1');
    assert.ok(n && n.players.length > 0);
    for (const x of n.players) {
      const o = before.squads[0].players.find((p) => p.id === x.id)!;
      const p = after.squads[0].players.find((q) => q.id === x.id)!;
      const ups = allAttrKeys(p).filter((k) => getAttr(p, k) > getAttr(o, k));
      assert.deepEqual(x.ups.map((a) => a.key), ups);
      for (const a of x.ups) assert.equal(a.to, getAttr(p, a.key));
    }
  });

  it('reports each finished lesson as learned or not taken', () => {
    const n = devNews(before, after, 'After round 1')!;
    const learned = n.players.flatMap((x) => x.learned).length;
    const missed = n.players.flatMap((x) => x.missed).length;
    assert.equal(learned + missed, before.squads[0].players.length);
    assert.ok(learned > 0);
  });

  it('has nothing to say when nothing changed', () => {
    assert.equal(devNews(after, after, 'x'), undefined);
  });
});
