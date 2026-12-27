import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AUS_TEAM, aiXI, ensureSeasonDev, newSeason, nextSeason, nextStep, recordResult, seasonLine, seasonStats, statKey, type Fixture, type FixtureResult, type Season } from '../src/engine/index.ts';
import { selectionHtml } from '../visualiser/national.ts';

/** A quick made-up scorecard: each side bats once, the scores and wickets vary by player and match. */
let n = 0;
function result(x: Season, f: Fixture): FixtureResult {
  const xi = [aiXI(x, f, f.home), aiXI(x, f, f.away)].map((t) => t.players.map((p) => p.name));
  n++;
  const innings = [0, 1].map((b) => {
    const order = xi[b], bowlers = xi[1 - b].slice(6);
    return {
      battingTeam: b, order, bowlingOrder: bowlers,
      card: Object.fromEntries(order.map((name, i) => [name, { runs: (n * 7 + i * 13) % 90, balls: 60, fours: 1, sixes: 0, out: i < 9 }])),
      figures: Object.fromEntries(bowlers.map((name, i) => [name, { balls: 90, maidens: 1, runs: 30 + ((n + i) % 40), wickets: (n + i) % 4 }])),
    };
  });
  return { text: 'x', winner: 0, bonus: [{ bat: 0, bowl: 0 }, { bat: 0, bowl: 0 }], teams: xi, innings } as unknown as FixtureResult;
}
const play = (x: Season, f: Fixture) => recordResult(x, f.id, result(x, f));
const round = (x: Season) => { const st = nextStep(x)!; return (st.kind === 'test' ? [st.fixture] : st.fixtures).reduce(play, x); };
function year(x: Season): Season { while (nextStep(x)) x = round(x); return x; }

const ui = { state: 'all', kind: 'all', search: '' } as const;
const first = newSeason(31, AUS_TEAM, { mode: 'full' });
const done = year(first);
const lines = new Map(done.squads.flatMap((q, t) => { const st = seasonStats(done); return q.players.map((p) => [p.id, seasonLine(st.get(statKey(t, p.name)))] as const); }));
const second = nextSeason(done);
const all = (x: Season) => x.squads.flatMap((q) => q.players);

describe('last season in the player pool', () => {
  it('stays with every player, whoever they play for now', () => {
    const kept = all(second).filter((p) => lines.has(p.id));
    assert.ok(kept.filter((p) => p.dev!.last).length > 60);
    for (const p of kept) assert.deepEqual(p.dev!.last, lines.get(p.id), p.name);
    assert.ok(all(second).filter((p) => !lines.has(p.id)).every((p) => !p.dev!.last), 'new players have none');
  });

  it('shows from the second season, before a ball is bowled', () => {
    assert.ok(!selectionHtml(first, ui, false).includes('Last runs'));
    const html = selectionHtml(second, ui, false);
    assert.ok(html.includes('Last runs') && html.includes('Last wkts'));
    const top = all(second).filter((p) => p.dev!.last?.outs).sort((a, b) => b.dev!.last!.runs - a.dev!.last!.runs)[0].dev!.last!;
    assert.ok(html.includes(`<td class="r">${top.runs}<span class="role">${(top.runs / top.outs).toFixed(1)}</span></td>`));
  });

  it('is replaced a year on, not added to', () => {
    const end = year(second), st = seasonStats(end);
    const want = new Map(end.squads.flatMap((q, t) => q.players.map((p) => [p.id, seasonLine(st.get(statKey(t, p.name)))] as const)));
    for (const p of all(nextSeason(end))) if (want.has(p.id)) assert.deepEqual(p.dev!.last, want.get(p.id));
  });

  it('is worked out for a second-season save from before it was kept, even part-way through', () => {
    let x = second;
    for (let i = 0; i < 5; i++) x = round(x);
    const old: Season = { ...x, lastKept: undefined, squads: x.squads.map((q) => ({ ...q, players: q.players.map((p) => ({ ...p, dev: { ...p.dev!, last: undefined } })) })) };
    const back = new Map(all(ensureSeasonDev(old)).map((p) => [p.id, p.dev!.last]));
    for (const p of all(x)) assert.deepEqual(back.get(p.id), p.dev!.last, p.name);
  });
});
