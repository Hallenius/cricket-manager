import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  AUS_TEAM, LOG_SEASONS, OPENINGS, PATTERNS, aiXI, allAttrKeys, batRecord, closeBatLog, coachViews,  fullTeam, generatePlayer, leagueOuts, newSeason, nextSeason, nextStep, openings, packOut,
  patternsIn, recordResult, scoutViews, scoutingPlan, softSpot, unpackOut, wicketBall, withDevelopment, withSuggestions,
  type Fixture, type FixtureResult, type InningsSummary, type Out, type Player, type Scout, type Season, type ShotSkills,
} from '../src/engine/index.ts';

const even = (v: number): ShotSkills => ({ frontFoot: { defence: v, drive: v, flick: v, sweep: v, loftedDrive: v }, backFoot: { defence: v, drive: v, cut: v, pull: v, glance: v } });

/** The home side is all out every time, everybody to the same ball: a back-of-a-length one, nicked to the keeper. */
function result(x: Season, f: Fixture): FixtureResult {
  const xi = [aiXI(x, f, f.home), aiXI(x, f, f.away)].map((t) => t.players.map((p) => p.name));
  const inn = (t: 0 | 1, wickets: number): InningsSummary => ({
    battingTeam: t, runs: 200, wickets, overs: 60, balls: 360, order: xi[t], bowlingOrder: xi[1 - t].slice(7), fallOfWickets: [], figures: {},
    card: Object.fromEntries(xi[t].map((n, i) => [n, {
      runs: 18, balls: 33, fours: 1, sixes: 0,
      ...(i < wickets ? { out: 'x', dismissal: { kind: 'caught behind', bowler: xi[1 - t][9], bowling: 'pace', length: 'short', line: 'off', shot: 'backDefence', ballsFaced: 33, lengthM: 8.6, move: 'away', style: 'fast', arm: 'left' } } : {}),
    }])),
  } as unknown as InningsSummary);
  return { text: 'Away win', winner: 1, bonus: [{ bat: 0, bowl: 0 }, { bat: 0, bowl: 0 }], teams: xi, innings: [inn(0, 10), inn(1, 2)] } as unknown as FixtureResult;
}
function year(x: Season): Season {
  for (let st = nextStep(x); st; st = nextStep(x)) x = (st.kind === 'test' ? [st.fixture] : st.fixtures).reduce((a, f) => recordResult(a, f.id, result(a, f)), x);
  return x;
}
const done = year(newSeason(31, 2, { mode: 'full' }));
const next = nextSeason(done);
const opener = done.squads[2].players.map((p) => ({ p, r: batRecord(done, p.id) })).sort((a, b) => b.r.outs.length - a.r.outs.length)[0];
const scout = (id: string, judgement: number): Scout => ({ id, name: `Scout ${id}`, judgement } as Scout);
const withScouts = (s: Season, scouts: Scout[]): Season => ({ ...s, scouting: { ...(s.scouting ?? {}), scouts } as Season['scouting'] });

describe('soft spots', () => {
  it('an evenly skilled batter has none, good or bad', () => {
    for (const v of [4, 11, 18]) assert.equal(softSpot(even(v), 'pull'), 1);
    assert.equal(softSpot(undefined, 'pull'), 1);
  });
  it('a shot well below the rest goes wrong more, and the worse the more', () => {
    const at = (pull: number) => { const s = even(12); s.backFoot.pull = pull; return softSpot(s, 'pull'); };
    assert.ok(at(8) > 1 && at(4) > at(8) && at(1) <= 2);
  });
  it('a poor puller is found out by quick short bowling whatever they play', () => {
    const s = even(12);
    s.backFoot.pull = 4;
    assert.ok(softSpot(s, 'backDefence', true) > 1.3);
    assert.ok(softSpot(s, 'backDefence') < 1.05);
  });
});

describe('the batting file', () => {
  it('packs and unpacks a dismissal', () => {
    const outs: Out[] = [
      { year: 3, kind: 'caught', bowling: 'pace', style: 'fast', arm: 'left', length: 'back', line: 'off', move: 'away', shot: 'cut', balls: 47, at: 'slips' },
      { year: 3, kind: 'lbw', bowling: 'spin', length: 'good', line: 'stumps', shot: 'forwardDefence', balls: 312 },
      { year: 3, kind: 'bowled', bowling: 'pace', length: 'full', line: 'stumps', shot: 'left', balls: 1 },
      { year: 3, kind: 'run out', bowling: 'spin', length: 'good', line: 'leg', shot: 'switchHit', balls: 9 },
    ];
    for (const o of outs) {
      assert.equal(packOut(o).length, 10);
      assert.deepEqual(unpackOut(packOut(o), 3), o);
    }
  });
  it('knows where the ball pitched and which way it went', () => {
    const ball = (lateral: number, hand: 'right' | 'left') => wicketBall({ strikerHand: hand, delivery: { release: { speedKph: 138 }, bounces: [{ lengthFromStumpsM: 7, deviationDeg: 0 }], air: { totalLateralM: lateral } } } as never);
    assert.deepEqual(ball(0.3, 'right'), { lengthM: 7, move: 'away' });
    assert.deepEqual(ball(0.3, 'left'), { lengthM: 7, move: 'in' });
    assert.deepEqual(ball(0.02, 'right'), { lengthM: 7 });
  });
  it('carries every season on to the next', () => {
    const { p, r } = opener;
    assert.ok(r.outs.length >= 6);
    assert.deepEqual([r.outs[0].length, r.outs[0].at, r.outs[0].move, r.outs[0].arm], ['back', 'keeper', 'away', 'left']);
    const kept = [...next.squads.flatMap((q) => q.players)].find((q) => batRecord(done, q.id).outs.length)!;
    const was = batRecord(done, kept.id), now = batRecord(next, kept.id);
    assert.deepEqual({ ...now, seasons: 0 }, { ...was, seasons: 0 });
    assert.equal(batRecord(next, kept.id, 1).outs.length, 0);
    const two = batRecord(year(next), kept.id);
    assert.ok(two.outs.length > was.outs.length && two.outs.at(-1)!.year === 2);
    assert.ok(batRecord(JSON.parse(JSON.stringify(next)) as Season, p.id));
  });
  it('drops batters who have left the game, keeps a dozen seasons, and stays small', () => {
    const here = new Set([...next.squads, ...(next.second?.sides ?? []), ...(next.intl?.squads ?? [])].flatMap((q) => q.players.map((p) => p.id)).concat((next.market?.freeAgents ?? []).map((f) => f.player.id)));
    assert.ok(Object.keys(next.batLog!).length > 50);
    assert.ok(Object.keys(next.batLog!).every((id) => here.has(id)));
    const id = Object.keys(next.batLog!)[0], one = next.batLog![id][0];
    const old = { ...next, batLog: { [id]: Array.from({ length: 20 }, (_, i) => [i - 19, ...one.slice(1)] as typeof one) } };
    assert.equal(closeBatLog(old, next)[id].length, LOG_SEASONS);
    assert.ok(JSON.stringify(next.batLog).length < 60_000);
  });
  it('reads a save from before any of this was kept', () => {
    const bare = JSON.parse(JSON.stringify(done), (k, v) => (['lengthM', 'move', 'style', 'arm', 'at', 'batLog'].includes(k) ? undefined : v)) as Season;
    const r = batRecord(bare, opener.p.id);
    assert.equal(r.outs[0].length, 'short');
    assert.equal(r.outs[0].style, undefined);
    assert.ok(nextSeason(bare).batLog);
  });
});

describe('the batting coach', () => {
  // Everyone else is out all sorts of ways, so nicking off is this batter's own habit.
  const others = done.fixtures.map((f, i) => (f.result ? { ...f, result: { ...f.result, innings: f.result.innings.map((n) => ({ ...n, card: Object.fromEntries(Object.entries(n.card).map(([name, c], j) => [name, name === opener.p.name || !c.dismissal ? c : { ...c, dismissal: { ...c.dismissal, kind: (['bowled', 'lbw', 'caught'] as const)[(i + j) % 3], lengthM: 6, length: 'good' as const } }])) })) } } : f));
  const s = { ...done, fixtures: others } as Season;
  it('sees the pattern and names something that can be trained', () => {
    assert.equal(patternsIn(s, opener.p.id)[0].id, 'nickBack');
    assert.ok(leagueOuts(s).length > 100);
    const [v] = coachViews(s, opener.p, { id: 'c', skill: 20 });
    assert.equal(v.pattern, 'nickBack');
    assert.match(v.text, /nicking off to back-of-a-length balls/);
    assert.ok(allAttrKeys(opener.p).includes(v.focus as never));
  });
  it('only ever suggests real attributes', () => {
    const keys = new Set<string>(allAttrKeys(withDevelopment(generatePlayer('topOrder', 4, { ca: 120 }))));
    for (const p of Object.values(PATTERNS)) for (const k of p.remedies) assert.ok(keys.has(k), k);
  });
  it('says nothing about a batter who has hardly been out', () => {
    assert.deepEqual(coachViews(newSeason(31, 2), opener.p, { id: 'c', skill: 20 }), []);
  });
});

describe('scouts on opposing batters', () => {
  const s = newSeason(8, 2);
  const batters = s.squads.flatMap((q, t) => (t === 2 ? [] : q.players.filter((p) => p.role.kind !== 'bowler').map((p) => ({ p, t }))));
  it('nobody has a view without a scout, and a view holds from one look to the next', () => {
    assert.deepEqual(scoutViews(s, batters[0].t, batters[0].p), []);
    const j = scout('a', 10);
    for (const { p, t } of batters.slice(0, 20)) assert.deepEqual(scoutViews(s, t, p, j), scoutViews(s, t, p, j));
  });
  it('better judges are right more often', () => {
    /** How often the first thing they say is a real opening. */
    const right = (judgement: number) => {
      let n = 0, good = 0;
      for (let k = 0; k < 6; k++) for (const { p, t } of batters) {
        const [v] = scoutViews(s, t, p, scout(`j${k}`, judgement));
        if (!v) continue;
        n++;
        if (openings(p)[v.opening] > 0.2) good++;
      }
      return good / n;
    };
    const poor = right(4), fair = right(11), top = right(19);
    assert.ok(fair > poor + 0.05 && top > fair + 0.05, `${poor} ${fair} ${top}`);
  });
});

describe('the scouting team\u2019s bowling plan', () => {
  const s = newSeason(8, 2), them = s.squads[4].players.filter((p) => p.role.kind !== 'bowler'), us = s.squads[2].players;
  const two = withScouts(s, [scout('a', 14), scout('b', 14)]);
  it('needs a full team', () => {
    assert.equal(scoutingPlan(withScouts(s, [scout('a', 20)]), 4, them, us), undefined);
    assert.equal(fullTeam(two), true);
    assert.ok(Object.keys(scoutingPlan(two, 4, them, us)!).length > 0);
    assert.equal(fullTeam({ ...s, managed: AUS_TEAM }), true);
  });
  it('only uses bowlers in the side', () => {
    const noSpin = us.filter((p: Player) => p.bowlStyle !== 'offSpin' && p.bowlStyle !== 'legSpin');
    for (const x of Object.values(scoutingPlan(two, 4, them, noSpin)!)) assert.ok(x.plan.attack !== 'offSpin' && x.plan.attack !== 'legSpin');
  });
  it('is taken or left batter by batter', () => {
    const plan = scoutingPlan(two, 4, them, us)!, [first, second] = Object.keys(plan);
    const mine = { batters: { Somebody: { strategy: 'Mix-up' as const } } };
    const one = withSuggestions(mine, plan, [first]);
    assert.deepEqual(one.batters, { Somebody: { strategy: 'Mix-up' }, [first]: plan[first].plan });
    if (second) assert.ok(withSuggestions(mine, plan).batters[second]);
    assert.deepEqual(Object.keys(mine.batters), ['Somebody']);
    assert.ok(OPENINGS.includes(plan[first].opening));
  });
});
