import test from 'node:test';
import assert from 'node:assert/strict';
import {
  type Player, type Season, BAT_SPOTS, aiXI, batLift, batSpotAt, bowlLift, bowlSpotAt, confidenceFor, liftAt, matchSpots, naturalBatSpot, newSeason, playNextOver,
  positionsOf, preferredBat, preferredBowl, recordResult, recordSpots, resultFrom, startFixture, tossFor,
} from '../src/engine/index.ts';

const season = newSeason(3, 0);
const everyone = season.squads.flatMap((s) => s.players);
const use = (p: Player, place: number, n: number, success = 0.3) => { for (let i = 0; i < n; i++) p = recordSpots(p, { bat: [{ place, success }], bowl: [] }); return p; };

test('preferred positions', async (t) => {
  await t.test('attributes give a believable spread', () => {
    assert.ok(everyone.filter((p) => preferredBat(p) === 'opener').length >= 6, 'openers for every state');
    for (const p of everyone) {
      if (p.role.kind === 'bowler') assert.ok(!['opener', 'three'].includes(naturalBatSpot(p)));
      if (!p.role.bowling) assert.equal(preferredBowl(p), null);
      if (p.bowlStyle === 'offSpin' || p.bowlStyle === 'legSpin') assert.notEqual(preferredBowl(p), 'newBall');
    }
  });
  await t.test('places map to spots', () => {
    assert.deepEqual([1, 2, 3, 5, 6, 9, 11, 12].map(batSpotAt), ['opener', 'opener', 'three', 'middle', 'lowerMiddle', 'lower', 'tail', 'tail']);
    assert.deepEqual([1, 2, 3, 4, 5, 7].map(bowlSpotAt), ['newBall', 'newBall', 'firstChange', 'secondChange', 'later', 'later']);
  });
  await t.test('time in a position grows on them, faster with runs', () => {
    const mids = everyone.filter((p) => p.role.kind === 'batter' && preferredBat(p) === 'middle');
    const turned = mids.filter((p) => preferredBat(use(p, 3, 40)) === 'three');
    assert.ok(turned.length > mids.length / 2);
    assert.ok(mids.every((p) => preferredBat(use(p, 11, 100)) !== 'tail'), 'a batter never takes to No. 11');
    const p = mids[0];
    assert.ok(positionsOf(use(p, 1, 5, 1)).bat.opener! > positionsOf(use(p, 1, 5, 0)).bat.opener!);
    assert.ok(positionsOf(use(p, 1, 500, 1)).bat.opener! <= 1);
  });
  await t.test('a small lift in the preferred spot only, gone once set', () => {
    for (const p of everyone) {
      const l = batLift(p), at = BAT_SPOTS[preferredBat(p)].from;
      assert.ok(l.by >= 0.04 && l.by <= 0.08);
      assert.equal(liftAt(l, at), l.by);
      assert.equal(liftAt(l, at > 2 ? 1 : 5), 0);
    }
    assert.ok(Math.abs(confidenceFor(10, 0, 0.06) - confidenceFor(10, 0) - 0.06) < 1e-9);
    assert.ok(confidenceFor(10, 80, 0.06) - confidenceFor(10, 80) < 0.005);
  });
  await t.test('a match: the bowler gets the lift, and everyone who batted or bowled remembers where', () => {
    const f = season.fixtures[0];
    const m0 = startFixture(season, f, [aiXI(season, f, f.home), aiXI(season, f, f.away)], tossFor(season, f));
    const side = m0.teams[1 - m0.inningsTeams[0]];
    const bowler = side.players.find((p) => preferredBowl(p) === 'newBall' && p.id !== side.keeperId)!;
    const run = (p: Player) => playNextOver({ ...m0, teams: m0.teams.map((x) => ({ ...x, players: x.players.map((q) => (q.id === p.id ? p : q)) })) as typeof m0.teams }, { bowling: { nextBowlerId: bowler.id } }).condition[bowler.id].confidence!;
    // The same bowler, but at home coming on later.
    const other = { ...bowler, dev: { ...bowler.dev!, positions: { bat: {}, bowl: { later: 5 } } } };
    assert.equal(preferredBowl(other), 'later');
    assert.ok(bowlLift(bowler) && run(bowler) > run(other));

    let m = m0;
    for (let i = 0; i < 700 && !m.result; i++) m = playNextOver(m, {});
    const r = resultFrom(m);
    const opener = r.innings[0].order[0], homeSide = r.innings[0].battingTeam as 0 | 1;
    assert.equal(matchSpots(r, homeSide, opener).bat[0].place, 1);
    const after: Season = recordResult(season, f.id, r);
    const team = homeSide === 0 ? f.home : f.away;
    const was = season.squads[team].players.find((p) => p.name === opener)!, now = after.squads[team].players.find((p) => p.name === opener)!;
    assert.ok(now.dev!.positions!.bat.opener! > (positionsOf(was).bat.opener ?? 0));
    assert.deepEqual(JSON.parse(JSON.stringify(now.dev!.positions)), now.dev!.positions);
  });
});
