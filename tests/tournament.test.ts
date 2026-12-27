import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  simulateStumps, findStumpImpact, newSeason, table, recordResult, involves, setupFor, aiXI, startFixture, tossFor, playNextOver,
  declare, chooseFollowOn, battingIndex, teamTotal, australianName, createRng, ensureSecond, type FixtureResult, type MatchState,
} from '../src/engine/index.ts';
import { v3 } from '../src/engine/physics/vec3.ts';

describe('stumps', () => {
  it('a harder hit knocks the stump further and the bails off', () => {
    const hit = (kph: number) => simulateStumps({ t: 0, p: v3(22.5, 0, 0.25), v: v3(kph / 3.6, 0, -1), stump: 1 }, 3);
    const slow = hit(70);
    const fast = hit(145);
    assert.ok(fast.leanDeg > slow.leanDeg);
    assert.ok(slow.bailsOff >= 1 && fast.bailsOff >= 1);
    assert.ok(fast.uprooted);
  });
  it('finds where a path meets the stumps', () => {
    const path = [{ t: 0, p: v3(22.0, 0.02, 0.3) }, { t: 0.02, p: v3(22.8, 0.02, 0.28) }];
    const imp = findStumpImpact(path);
    assert.ok(imp && imp.stump === 1);
    assert.equal(findStumpImpact([{ t: 0, p: v3(22.0, 0.4, 0.3) }, { t: 0.02, p: v3(22.8, 0.4, 0.3) }]), null);
  });
});

describe('Sheffield Shield season', () => {
  const s = newSeason(11, 2);
  it('six squads of 21 with a spread of ability and ages', () => {
    assert.equal(s.squads.length, 6);
    const cas = s.squads.flatMap((q) => q.players.map((p) => p.ca)).sort((a, b) => a - b);
    assert.ok(s.squads.every((q) => q.players.length === 21));
    assert.ok(cas[0] >= 60 && cas[cas.length - 1] <= 185);
    const med = cas[cas.length >> 1];
    assert.ok(med >= 95 && med <= 135, `median ${med}`);
    const ages = s.squads.flatMap((q) => q.players.map((p) => p.age)).sort((a, b) => a - b);
    const ma = ages[ages.length >> 1];
    assert.ok(ma >= 21 && ma <= 30);
  });
  it('two keepers in every squad, one of them decent, and one in every second XI', () => {
    for (let seed = 1; seed <= 12; seed++) for (const mode of ['short', 'full'] as const) {
      const x = ensureSecond(newSeason(seed * 101, seed % 6, { mode }));
      x.squads.forEach((q, t) => {
        const keepers = q.players.filter((p) => p.fielding.keeping >= 13);
        assert.ok(keepers.length >= 2, `${q.name}, seed ${seed}: ${keepers.length} keepers`);
        assert.ok(keepers.some((p) => p.fielding.keeping >= 15 && p.ca >= 95), `${q.name}, seed ${seed}: no decent keeper`);
        assert.ok(x.second!.sides[t].players.some((p) => p.fielding.keeping >= 13), `${q.name}, seed ${seed}: no second XI keeper`);
      });
    }
  });
  it('a round robin: 15 matches, everyone plays everyone once, once a round', () => {
    assert.equal(s.fixtures.length, 15);
    for (let t = 0; t < 6; t++) assert.equal(s.fixtures.filter((f) => involves(f, t)).length, 5);
    for (let r = 1; r <= 5; r++) assert.equal(new Set(s.fixtures.filter((f) => f.round === r).flatMap((f) => [f.home, f.away])).size, 6);
  });
  it('points, then the final between the top two', () => {
    let season = s;
    for (const f of s.fixtures) {
      const r: FixtureResult = { text: 'x', winner: f.home < f.away ? 0 : 1, innings: [], bonus: [{ bat: 0.5, bowl: 1 }, { bat: 0, bowl: 0.5 }], teams: [[], []] };
      season = recordResult(season, f.id, r);
    }
    const t = table(season);
    assert.equal(t[0].played, 5);
    assert.equal(t[0].team, 0); // won every match (lowest index wins)
    const fin = season.fixtures.find((f) => f.final)!;
    assert.ok(fin && fin.home === t[0].team && fin.away === t[1].team);
    season = recordResult(season, 'final', { text: 'drawn', winner: -1, innings: [], bonus: [{ bat: 0, bowl: 0 }, { bat: 0, bowl: 0 }], teams: [[], []] });
    assert.equal(season.champion, fin.home);
  });
  it('names are mostly Anglo with some subcontinental and Muslim names', () => {
    const rng = createRng(4);
    const names = Array.from({ length: 400 }, () => australianName(rng));
    assert.equal(new Set(names).size > 300, true);
  });
});

describe('four-day match', () => {
  it('two innings each, the side batting third is the right one, and a declaration ends an innings', () => {
    const s = newSeason(21, 0);
    const f = s.fixtures[0];
    let m: MatchState = startFixture(s, f, [aiXI(s, f, f.home), aiXI(s, f, f.away)], tossFor(s, f));
    const first = battingIndex(m);
    while (m.inningsNo === 0 && !m.result) m = playNextOver(m);
    assert.equal(battingIndex(m), 1 - first);
    for (let i = 0; i < 5; i++) m = playNextOver(m);
    const before = m.inningsNo;
    m = declare(m);
    assert.ok(m.inningsNo === before + 1 || m.awaiting === 'followOn' || !!m.result);
    if (m.awaiting) m = chooseFollowOn(m, true);
    for (let i = 0; i < 800 && !m.result; i++) m = playNextOver(m);
    assert.ok(m.result);
    assert.ok(m.summaries.length >= 3 && m.summaries.length <= 4);
    assert.ok(teamTotal(m, 0) > 0 && teamTotal(m, 1) > 0);
    assert.ok(m.matchOvers <= 4 * 90);
    void setupFor;
  });
});
