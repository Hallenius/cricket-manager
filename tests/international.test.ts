import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  AUS_TEAM, NATIONS, ELITE_REPUTATION, SQUAD_MAX, aiXI, ausTests, canTakeAustralia, classLevel, datesOf, ensureInternational, findFixture, fixturesDuring, isSpin,
  involves, newSeason, nextSeason, nextStep, nextTest, playWorld, rankings, recordResult, reputationChange, selectorsSquad, seriesNames, seriesScore, seriesWindow, setCallUps, setNationalCaptain, setupFor, sideStrength,
  squadChecks, squadOf, startFixture, stateOf, takeAustraliaJob, testOdds, testView, testsDue, tossFor, unavailableFor, seasonStats,
  type Fixture, type FixtureResult, type Season,
} from '../src/engine/index.ts';

const s = newSeason(31, AUS_TEAM, { mode: 'full' });
const state = newSeason(31, 2, { mode: 'full' });
/** A result without the cricket: the winner and who played. */
const result = (x: Season, f: Fixture, winner = 0): FixtureResult => ({
  text: 'x', winner, innings: [], bonus: [{ bat: 0, bowl: 0 }, { bat: 0, bowl: 0 }],
  teams: [aiXI(x, f, f.home).players.map((p) => p.name), aiXI(x, f, f.away).players.map((p) => p.name)],
});
const play = (x: Season, f: Fixture, winner = 0) => recordResult(x, f.id, result(x, f, winner));
/** Play a whole year as Australia. */
function year(x: Season, winner: (f: Fixture) => number = () => 0): Season {
  for (let st = nextStep(x); st; st = nextStep(x)) for (const f of st.kind === 'test' ? [st.fixture] : st.fixtures) x = play(x, f, winner(f));
  return x;
}
const ca = (x: Season, t: number) => squadOf(x, t).players.map((p) => p.ca);

describe('the selectors', () => {
  it('go by bowling form for bowlers, and take no notice of their batting', () => {
    const quick = (p: { role: { kind: string }; bowlStyle: Parameters<typeof isSpin>[0] }) => p.role.kind === 'bowler' && !isSpin(p.bowlStyle);
    const picked = new Set(selectorsSquad(s));
    // The best quick left out, against the quicks in the squad.
    const out = s.squads.flatMap((q) => q.players).filter((p) => quick(p) && !picked.has(p.id)).sort((a, b) => b.ca - a.ca)[0];
    const set = (bat: number, bowl: number): Season => ({ ...s, squads: s.squads.map((q) => ({ ...q, players: q.players.map((p) => (!quick(p) ? p : p.id === out.id
      ? { ...p, ca: 150, form: bat, dev: { ...p.dev!, pa: 150, bowlForm: bowl } } : picked.has(p.id) ? { ...p, ca: 152, form: 10, dev: { ...p.dev!, pa: 152, bowlForm: 10 } } : p)) })) });
    assert.ok(selectorsSquad(set(10, 20)).includes(out.id), 'in form with the ball');
    assert.ok(!selectorsSquad(set(20, 1)).includes(out.id), 'only in form with the bat');
  });
});

describe('the Test nations', () => {
  it('eight sides of sixteen, ranked by reputation, nobody sharing a name', () => {
    assert.equal(s.intl!.nations.length, 8);
    const r = rankings(s.intl!);
    assert.deepEqual(r.slice(0, 4).map((x) => x.nation.id), ['aus', 'ind', 'eng', 'sa']);
    assert.equal(r[7].nation.id, 'wi');
    const names = [...s.squads, ...s.intl!.squads].flatMap((q) => q.players.map((p) => p.name));
    assert.equal(new Set(names).size, names.length);
    for (let t = AUS_TEAM; t < AUS_TEAM + 8; t++) {
      const sq = squadOf(s, t);
      assert.equal(sq.players.length, 16);
      assert.ok(sq.players.some((p) => p.id === sq.captainId));
      assert.ok(squadChecks(sq.players).filter((c) => !c.ok).length <= 1, `${sq.name}: ${squadChecks(sq.players).map((c) => c.text)}`);
    }
  });

  it('Australia is mostly 140 to 180, with a few either side', () => {
    const all = Array.from({ length: 12 }, (_, i) => ca(newSeason(i + 1, AUS_TEAM, { mode: 'full' }), AUS_TEAM)).flat();
    const share = (f: (x: number) => boolean) => all.filter(f).length / all.length;
    assert.ok(share((x) => x >= 140 && x <= 180) > 0.8);
    const above = share((x) => x > 180), below = share((x) => x < 140);
    assert.ok(above > 0 && above < 0.12, `above ${above}`);
    assert.ok(below > 0 && below < 0.12, `below ${below}`);
  });

  it('a bigger reputation brings better players, with an extra step up at the top', () => {
    const slope = (a: number, b: number) => (classLevel(b) - classLevel(a)) / (b - a);
    assert.ok(slope(ELITE_REPUTATION, 1000) > 2 * slope(400, ELITE_REPUTATION));
    const strength = (i: number) => Array.from({ length: 10 }, (_, k) => sideStrength(newSeason(k + 1, 0, { mode: 'full' }).intl!.squads[i])).reduce((a, b) => a + b) / 10;
    const [ind, nz, wi] = [strength(0), strength(3), strength(6)];
    assert.ok(ind > nz + 3 && nz > wi + 3, `${ind} ${nz} ${wi}`);
  });

  it('countries lean the way their cricket does', () => {
    const squads = Array.from({ length: 25 }, (_, k) => newSeason(k + 1, 0, { mode: 'full' }).intl!.squads);
    const of = (id: string) => squads.flatMap((q) => q[NATIONS.findIndex((n) => n.id === id) - 1].players);
    const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    const bats = (id: string) => of(id).filter((p) => p.role.kind === 'batter');
    // Relative to the player's own ability, so reputation doesn't come into it.
    const lean = (id: string, f: (p: ReturnType<typeof of>[number]) => number) => mean(bats(id).map((p) => f(p) - p.ca / 10));
    assert.ok(lean('ind', (p) => p.batting.shots.frontFoot.sweep) > lean('sa', (p) => p.batting.shots.frontFoot.sweep) + 0.8);
    assert.ok(lean('eng', (p) => p.batting.technique) > lean('wi', (p) => p.batting.technique) + 0.8);
    assert.ok(lean('wi', (p) => p.batting.shots.frontFoot.loftedDrive) > lean('eng', (p) => p.batting.shots.frontFoot.loftedDrive) + 1);
    assert.ok(lean('sa', (p) => p.fielding.catching) > lean('pak', (p) => p.fielding.catching) + 0.6);
    assert.ok(lean('nz', (p) => p.mental.composure) > lean('wi', (p) => p.mental.composure) + 0.8);
    const spin = (id: string) => mean(of(id).filter((p) => p.role.kind === 'bowler' && isSpin(p.bowlStyle)).map((p) => p.ca)) - mean(of(id).filter((p) => p.role.kind === 'bowler' && !isSpin(p.bowlStyle)).map((p) => p.ca));
    assert.ok(spin('ind') > spin('eng') + 2);
  });
});

describe('reputation', () => {
  it('an upset moves it dramatically, an expected win hardly at all', () => {
    const [up, down] = reputationChange(560, 960, 0);
    assert.ok(up > 35 && down === -up, `${up}`);
    assert.ok(reputationChange(960, 560, 0)[0] < 3);
    assert.ok(reputationChange(960, 560, -1)[0] < -5, 'a draw with a minnow costs the favourite');
    assert.ok(reputationChange(1000, 990, 0)[0] === 0 && reputationChange(5, 900, 1)[0] >= -5, 'stays between 0 and 1,000');
  });

  it('a run of wins over years makes a weak nation strong, and a fallen one weak', () => {
    const boost = (rep: number) => [31, 32, 33].reduce((sum, seed) => {
      const s0 = newSeason(seed, AUS_TEAM, { mode: 'full' });
      let x: Season = { ...s0, intl: { ...s0.intl!, nations: s0.intl!.nations.map((n, i) => (i === 7 ? { ...n, reputation: rep } : n)) } };
      for (let y = 0; y < 7; y++) { x = nextSeason({ ...x, champion: 0, intl: { ...x.intl!, world: [], tests: [] } }); }
      return sum + sideStrength(x.intl!.squads[6]) / 3;
    }, 0);
    const strong = boost(980), weak = boost(300);
    assert.ok(strong > weak + 8, `${strong} v ${weak}`);
  });

  it('the better side usually wins, and the odds add up', () => {
    for (const d of [-30, 0, 10, 30]) { const o = testOdds(d); assert.ok(Math.abs(o.home + o.draw + o.away - 1) < 1e-9); }
    assert.ok(testOdds(20).home > 0.75 && testOdds(20).away > 0.01);
  });
});

describe('Australia\u2019s Tests', () => {
  it('tours are in the host\u2019s season, with weather for every ground', () => {
    for (let y = 2026; y < 2040; y++) {
      const x = newSeason(y, AUS_TEAM, { mode: 'full', startYear: y });
      for (const f of ausTests(y)) {
        assert.equal(setupFor(x, f).weather.length, 15);
        assert.equal(NATIONS[f.home - AUS_TEAM].winter ?? false, f.month >= 5 && f.month <= 8, f.id);
      }
    }
  });

  it('players picked for a tour miss the Shield rounds it clashes with, and only those', () => {
    let x = s;
    for (let st = nextStep(x)!; !(st.kind === 'shield' && st.round === 7); st = nextStep(x)!) for (const f of st.kind === 'test' ? [st.fixture] : st.fixtures) {
      if (!f.test) assert.deepEqual(unavailableFor(x, f), [], `round ${f.round}`);
      x = play(x, f);
    }
    const tour = seriesNames(x.intl!)[1];
    const clash = fixturesDuring(x, seriesWindow(x.intl!.tests, tour));
    assert.deepEqual([...new Set(clash.map((f) => f.round))], [7, 8, 9]);
    assert.deepEqual(new Set(unavailableFor(x, clash[0])), new Set(x.intl!.callUps));
    // Swap one player: he's away and the other is back.
    const out = x.intl!.callUps[0];
    const into = x.squads.flatMap((q) => q.players).find((p) => !x.intl!.callUps.includes(p.id))!.id;
    const y = setCallUps(x, [...x.intl!.callUps.slice(1), into]);
    assert.ok(unavailableFor(y, clash[0]).includes(into) && !unavailableFor(y, clash[0]).includes(out));
    // Being with Australia is no bar to playing for Australia.
    assert.deepEqual(unavailableFor(y, nextTest(y)!), []);
    for (const f of clash.filter((g) => g.round === 7)) assert.ok(!aiXI(y, f, f.home).players.some((p) => y.intl!.callUps.includes(p.id)));
  });

  it('a result counts for caps, careers, reputations and the series', () => {
    const f = s.intl!.tests[0];
    const x = play(s, f, 0);
    assert.equal(Object.values(x.intl!.records).filter((r) => r.caps === 1).length, 11);
    const capped = squadOf(x, AUS_TEAM).players.find((p) => x.intl!.records[p.id])!;
    assert.equal(capped.dev!.career.matches, 1);
    assert.equal(squadOf(x, f.away).players.filter((p) => p.dev!.career.matches === 1).length, 11);
    assert.ok(x.intl!.nations[0].reputation > s.intl!.nations[0].reputation);
    assert.equal(x.intl!.nations[0].won, 1);
    assert.equal(seriesScore(x.intl!.tests, f.test!.series), 'Australia lead 1-0');
    assert.equal(play(x, f, 1), x, 'a Test is only recorded once');
    assert.ok(seasonStats(testView(x)).size > 0);
  });

  it('plays a real Test between two nations', () => {
    const f = s.intl!.tests[0];
    const m = startFixture(s, f, [aiXI(s, f, f.home), aiXI(s, f, f.away)], tossFor(s, f));
    assert.equal(m.format.followOn, 200);
    assert.equal(m.teams[1].name, 'New Zealand');
    assert.equal(m.teams[0].players.length, 11);
  });
});

describe('the Australia job', () => {
  it('the squad is the manager\u2019s own: up to sixteen, and a captain', () => {
    const ids = s.squads.flatMap((q) => q.players.map((p) => p.id));
    assert.equal(setCallUps(s, ids).intl!.callUps.length, SQUAD_MAX);
    const x = setCallUps(s, ids.slice(0, 12));
    assert.deepEqual(squadOf(x, AUS_TEAM).players.map((p) => p.id), ids.slice(0, 12));
    assert.equal(squadOf(setNationalCaptain(x, ids[5]), AUS_TEAM).captainId, ids[5]);
    assert.equal(stateOf(x, ids[30]), 1);
    // The selectors don't overrule it.
    const f = x.fixtures[0];
    assert.deepEqual(play(x, f).intl!.callUps, ids.slice(0, 12));
  });

  it('opens up for good once a state manager wins the Shield, and leaves the state behind', () => {
    let x = state;
    assert.equal(canTakeAustralia(x), false);
    assert.equal(takeAustraliaJob(x), x);
    for (const f of x.fixtures) x = play(x, f, f.home === 2 ? 0 : f.away === 2 ? 1 : 0);
    const fin = x.fixtures.find((f) => f.final)!;
    assert.ok(involves(fin, 2));
    const lost = play(x, fin, fin.home === 2 ? 1 : 0);
    assert.equal(canTakeAustralia(lost), false);
    const won = play(x, fin, fin.home === 2 ? 0 : 1);
    assert.equal(canTakeAustralia(won), true);
    let next = won;
    for (const f of testsDue(next)) next = play(next, f);
    next = nextSeason(next);
    assert.equal(canTakeAustralia(next), true, 'and still next season');
    const aus = takeAustraliaJob({ ...next, lineups: { list: [] } });
    assert.equal(aus.managed, AUS_TEAM);
    assert.equal(aus.lineups, undefined);
    assert.equal(canTakeAustralia(aus), false);
    assert.equal(nextStep(aus)!.kind, 'shield');
  });

  it('a state manager\u2019s Tests come up between their own matches', () => {
    let x = state;
    assert.deepEqual(testsDue(x), []);
    for (const f of x.fixtures.filter((g) => g.round <= 6)) x = play(x, f);
    assert.equal(testsDue(x).length, 6, 'the home summer and two in India');
    assert.deepEqual(x.intl!.callUps, selectorsSquad(x));
    for (const f of testsDue(x)) x = play(x, f);
    assert.deepEqual(testsDue(x), []);
    for (const f of testsDue(x)) assert.ok(datesOf(f)!.to < nextTest(x)!.start!);
  });

  it('a year rolls over: new Tests, squads refilled, reputations kept, and it can be saved', () => {
    const done = year(s);
    const all = playWorld(done, '9999').intl!;
    assert.equal(all.world.length, 0);
    assert.equal(all.nations.reduce((n, x) => n + x.played, 0), 2 * all.results.length);
    const next = nextSeason(done);
    assert.equal(next.managed, AUS_TEAM);
    assert.ok(next.intl!.tests.every((f) => !f.result));
    assert.equal(findFixture(next, next.intl!.tests[0].id), next.intl!.tests[0]);
    assert.deepEqual(next.intl!.nations.map((n) => n.reputation), all.nations.map((n) => n.reputation));
    for (const sq of next.intl!.squads) assert.equal(sq.players.length, 16);
    assert.equal(next.intl!.series.length, 4);
    assert.deepEqual(JSON.parse(JSON.stringify(next)), JSON.parse(JSON.stringify(ensureInternational(next))));
  });

  it('a full season saved before Test cricket gets it, keeping its players', () => {
    let old: Season = { ...state, intl: undefined };
    for (const f of old.fixtures.filter((g) => g.round <= 7)) old = play(old, f);
    const x = ensureInternational(old);
    assert.equal(x.squads, old.squads);
    assert.ok(x.intl!.tests.every((f) => f.start! > '2027-02-10'));
    assert.equal(ensureInternational({ ...state, intl: undefined, history: [{ year: 1, champion: 2 }] }).intl!.unlocked, true);
    assert.equal(newSeason(3, 0).intl, undefined, 'the short season has no Tests');

  });
});
