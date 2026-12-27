import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { newSeason, recordResult, seasonStats, simulateFixture } from '../src/engine/index.ts';
import { kindsPie, overviewOf, pie, runSources, scoreBands, sumKinds } from '../visualiser/charts.ts';
import { statsHtml } from '../visualiser/stats.ts';

describe('stats charts', () => {
  let s = newSeason(11, 0);
  const f = s.fixtures[0];
  const r = simulateFixture(s, f);
  s = recordResult(s, f.id, r);
  const st = seasonStats(s);

  it('sort scores into bands and split runs by source', () => {
    assert.deepEqual(scoreBands([0, 0, 1, 9, 10, 24, 25, 49, 50, 99, 100, 230]), [2, 2, 2, 2, 2, 2]);
    assert.deepEqual(runSources({ runs: 50, fours: 5, sixes: 2 }), [18, 20, 12]);
  });

  it('add up to the scorecards', () => {
    const all = overviewOf(s, 'all');
    const wkts = r.innings.reduce((a, i) => a + i.wickets, 0);
    const runs = r.innings.reduce((a, i) => a + i.runs, 0);
    assert.equal([...all.batting.values()].reduce((a, x) => a + x.wickets, 0), wkts);
    assert.equal([...all.bowling.values()].reduce((a, x) => a + x.runs, 0), runs);
    assert.equal(all.byInnings.reduce((a, x) => a + x.runs, 0), runs);
    const kinds = sumKinds([...st.values()].map((x) => x.bat.dismissals));
    assert.equal(Object.values(kinds).reduce((a, n) => a + n, 0), wkts);
    assert.equal(all.positions.reduce((a, x) => a + x.outs, 0), wkts);
    assert.equal(Object.values(all.wicketMap).reduce((a, c) => a + c!.n, 0), wkts - (kinds['run out'] ?? 0));
    const home = overviewOf(s, f.home); const away = overviewOf(s, f.away);
    assert.equal(home.innings.length + away.innings.length, r.innings.length);
  });

  it('credit bowlers with everything but run-outs', () => {
    const taken = sumKinds([...st.values()].map((x) => x.bowl.kinds));
    assert.equal(taken['run out'], undefined);
    assert.equal(Object.values(taken).reduce((a, n) => a + n, 0), [...st.values()].reduce((a, x) => a + x.bowl.wickets, 0));
  });

  it('draw a pie with a slice and a key row for each kind, one kind included', () => {
    const html = kindsPie({ caught: 3, lbw: 1 }, 'Outs');
    assert.equal(html.match(/<path/g)!.length, 2);
    assert.match(html, /LBW<\/span><b>1<\/b><em>25%/);
    assert.equal(kindsPie({ bowled: 2 }, 'Outs').match(/<path/g)!.length, 1);
    assert.match(pie([], { title: 'x', unit: 'y' }), /Nothing yet/);
  });

  it('draw every page, for everyone, one side and a side yet to play, with no broken numbers', () => {
    const idle = s.squads.findIndex((_, t) => t !== f.home && t !== f.away);
    for (const view of ['overview', 'batting', 'bowling'] as const) for (const team of ['all', f.home, idle] as const) for (const player of [null, [...st.values()].find((x) => x.bowl.wickets && x.bat.inns)!.key]) {
      const html = statsHtml(s, st, { view, team, player });
      assert.doesNotMatch(html, /NaN|Infinity|undefined/, `${view} ${team}`);
    }
  });
});
