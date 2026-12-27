import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { newSeason, simulateFixture, recordResult, seasonStats, scoutBatter } from '../src/engine/index.ts';

describe('season stats', () => {
  it('rebuild runs and wickets from the scorecards, with zones and scouting', () => {
    let s = newSeason(11, 0);
    const f = s.fixtures[0];
    const r = simulateFixture(s, f);
    s = recordResult(s, f.id, r);
    const st = seasonStats(s);
    const runs = [...st.values()].reduce((a, x) => a + x.bat.runs, 0);
    const fromCards = r.innings.reduce((a, inn) => a + Object.values(inn.card).reduce((b, c) => b + c.runs, 0), 0);
    assert.equal(runs, fromCards);
    const wkts = [...st.values()].reduce((a, x) => a + x.bowl.wickets, 0);
    assert.equal(wkts, r.innings.reduce((a, inn) => a + Object.values(inn.figures).reduce((b, c) => b + c.wickets, 0), 0));
    const top = [...st.values()].sort((a, b) => b.bat.balls - a.bat.balls)[0];
    const zoneBalls = Object.values(top.bat.zones).reduce((a, c) => a + c![0], 0);
    assert.equal(zoneBalls, top.bat.balls);
    assert.equal(top.bat.vs.pace[0] + top.bat.vs.spin[0], top.bat.balls);
    const outs = [...st.values()].flatMap((x) => x.bat.innings).filter((i) => i.dismissal);
    assert.ok(outs.length > 10);
    const p = s.squads[top.team].players.find((q) => q.name === top.name)!;
    assert.ok(scoutBatter(p, top).length > 0);
  });
});
