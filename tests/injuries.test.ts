import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  AUS_TEAM, INJURIES, NO_RISK, absenceFor, aiXI, battingSide, bowlingHazard, bowlingRating, bowlingSide, createRng, datesOf, daysBetween, fillLineup, formatOf, injure, injuredNow, injuryInOver,
  involves, isSpin, keeperOf, likeForLike, lineupChecks, lineupFrom, newSeason, nextSeason, nextTest, pickReserves, pickXI, playNextOver, recordResult, resultFrom, riskReport,
  seasonStart, selectorsSquad, squadOf, startFixture, substituteFielders, tossFor, unavailableFor, workloadOf,
  type Fixture, type FixtureResult, type InjuryId, type MatchInjury, type MatchState, type Season,
} from '../src/engine/index.ts';

const full = newSeason(7, 0, { mode: 'full' });
const short = newSeason(7, 0);
const start = (s: Season, f: Fixture): MatchState => startFixture(s, f, [aiXI(s, f, f.home), aiXI(s, f, f.away)], tossFor(s, f));
/** A result without the cricket; `overs` are bowled by the home side's players. */
const result = (s: Season, f: Fixture, injuries: MatchInjury[] = [], overs: Record<string, number> = {}): FixtureResult => ({
  text: 'x', winner: 0, bonus: [{ bat: 0, bowl: 0 }, { bat: 0, bowl: 0 }], injuries,
  innings: [{ battingTeam: 1, runs: 0, wickets: 0, overs: 0, balls: 0, card: {}, order: [], bowlingOrder: [], fallOfWickets: [], figures: Object.fromEntries(Object.entries(overs).map(([n, o]) => [n, { balls: o * 6, maidens: 0, runs: 0, wickets: 0 }])) }],
  teams: [aiXI(s, f, f.home).players.map((p) => p.name), aiXI(s, f, f.away).players.map((p) => p.name)],
});
const hurt = (p: { id: string; name: string }, injury: InjuryId, days: number, team: 0 | 1 = 0): MatchInjury => ({ team, playerId: p.id, name: p.name, injury, days });
/** A copy a test can injure people in. */
const copy = (m: MatchState): MatchState => ({ ...m, log: [...m.log], summaries: [...m.summaries], condition: { ...m.condition } });
const quickIn = (m: MatchState, t: 0 | 1) => m.teams[t].players.filter((p) => p.role.kind === 'bowler' && !isSpin(p.bowlStyle)).sort((a, b) => bowlingRating(b) - bowlingRating(a))[0];

describe('missing matches', () => {
  it('rules a player out of the matches inside the dates, and brings him back after', () => {
    const f = full.fixtures[0];
    const p = aiXI(full, f, f.home).players[3];
    const s = recordResult(full, f.id, result(full, f, [hurt(p, 'hamstring', 20)]));
    const later = s.fixtures.filter((x) => involves(x, f.home) && !x.result);
    for (const x of later) {
      const gap = daysBetween(f.end!, x.start!);
      assert.equal(!!absenceFor(s, x, p.id), gap <= 20, `${gap} days`);
      assert.equal(aiXI(s, x, f.home).players.some((q) => q.id === p.id) && gap <= 20, false);
    }
    assert.ok(unavailableFor(s, later[0]).includes(p.id));
    const [now] = injuredNow(s, f.home);
    assert.equal(now.player.id, p.id);
    assert.ok(now.misses >= 1);
  });

  it('works by rounds in the short season', () => {
    const f = short.fixtures[0];
    const p = aiXI(short, f, f.home).players[3];
    const s = recordResult(short, f.id, result(short, f, [hurt(p, 'side', 30)]));
    const out = s.fixtures.filter((x) => involves(x, f.home) && !x.result).map((x) => !!absenceFor(s, x, p.id));
    assert.deepEqual(out, [true, true, false, false]);
    assert.equal(injuredNow(s, f.home)[0].back, 'round 4');
  });

  it('never leaves a side without an eleven', () => {
    const f = full.fixtures[0];
    const s = recordResult(full, f.id, result(full, f, full.squads[f.home].players.slice(0, 16).map((p) => hurt(p, 'side', 40))));
    const next = s.fixtures.find((x) => involves(x, f.home) && !x.result)!;
    assert.ok(squadOf(s, f.home).players.length - new Set(unavailableFor(s, next)).size >= 11);
    assert.equal(new Set(aiXI(s, next, f.home).players.map((p) => p.id)).size, 11);
  });

  it('a long injury runs into next season, a short one does not', () => {
    const f = full.fixtures[0];
    const [a, b] = full.squads[f.home].players.filter((p) => p.age < 28);
    let s = recordResult(full, f.id, result(full, f, [hurt(a, 'acl', 400), hurt(b, 'calf', 15)]));
    s = nextSeason(s);
    assert.deepEqual(s.absences?.filter((x) => x.reason === 'injury').map((x) => x.playerId), [a.id]);
    assert.ok(s.absences!.find((x) => x.playerId === a.id)!.to >= seasonStart(s.startYear!));
  });

  it('Australia leave injured players at home, and send for cover during a series', () => {
    const f = full.fixtures[0];
    const star = squadOf(full, AUS_TEAM).players.find((p) => full.squads[f.home].players.includes(p))!;
    const s = recordResult(full, f.id, result(full, f, [hurt(star, 'stressFracture', 200)]));
    assert.ok(!selectorsSquad(s).includes(star.id));
    let x = full;
    for (const g of full.fixtures.filter((q) => q.end! < nextTest(full)!.start!)) x = recordResult(x, g.id, result(x, g));
    const t = nextTest(x)!;
    const ours = t.home === AUS_TEAM ? 0 : 1;
    const gone = aiXI(x, t, AUS_TEAM).players[2];
    const y = recordResult(x, t.id, result(x, t, [hurt(gone, 'side', 45, ours as 0 | 1)]));
    assert.ok(!y.intl!.callUps.includes(gone.id));
    assert.equal(y.intl!.callUps.length, x.intl!.callUps.length);
    assert.equal(absenceFor(y, nextTest(y)!, gone.id)?.reason, 'injury');
  });
});

describe('bowling workload', () => {
  const f = full.fixtures[0];
  const bowler = aiXI(full, f, f.home).players.find((p) => p.role.kind === 'bowler' && !isSpin(p.bowlStyle))!;
  const next = full.fixtures.find((x) => involves(x, f.home) && x !== f)!;
  const after = (overs: number) => recordResult(full, f.id, result(full, f, [], { [bowler.name]: overs }));

  it('a big match raises the risk in the next one, and rest brings it down', () => {
    const chance = (s: Season, g: Fixture) => riskReport(s, g, bowler).chance;
    assert.ok(chance(after(55), next) > 1.3 * chance(after(15), next));
    const summer = full.fixtures.find((x) => involves(x, f.home) && x.round === 7)!;
    assert.ok(chance(after(55), summer) < 1.02 * chance(full, next));
    assert.equal(Math.round(workloadOf(after(55), next, bowler.name).season), 55);
  });

  it('quicks break down more than spinners, and both more with overs in the legs', () => {
    assert.ok(bowlingHazard({ bowlStyle: 'fast' }, NO_RISK, 20) > 3 * bowlingHazard({ bowlStyle: 'offSpin' }, NO_RISK, 20));
    assert.ok(bowlingHazard({ bowlStyle: 'fast' }, { ...NO_RISK, load: 60 }, 20) > 1.5 * bowlingHazard({ bowlStyle: 'fast' }, NO_RISK, 20));
  });

  it('about one injury a match, bowlers most of all', () => {
    const m = start(full, f);
    const side = m.teams[0], rng = createRng(5);
    const quicks = side.players.filter((p) => p.role.kind !== 'batter').slice(0, 5);
    const by: Record<string, number> = {};
    let n = 0;
    const matches = 400;
    for (let i = 0; i < matches * 320; i++) {
      const b = quicks[i % quicks.length];
      const x = injuryInOver({ bowler: b, bowlerOvers: 15, energy: 0.8, fielders: side.players.filter((p) => p !== b), keeperId: keeperOf(side)?.id, batters: m.teams[1].players.slice(0, 2).map((player) => ({ player, hits: [] })), risk: () => ({ frailty: 1, load: 25, seasonOvers: 100 }) }, rng);
      if (x) { n++; by[x.injury] = (by[x.injury] ?? 0) + 1; assert.ok(x.days >= INJURIES[x.injury].days[0] && x.days <= INJURIES[x.injury].days[1]); }
    }
    assert.ok(n / matches > 0.5 && n / matches < 1.6, `${n / matches}`);
    assert.ok(by.hamstring > by.calf && by.side > by.spinningFinger, JSON.stringify(by));
  });
});

describe('injured during a match', () => {
  const f = full.fixtures[0];
  const m0 = start(full, f);
  const bi = m0.inningsTeams[0] as 0 | 1, bo = (1 - bi) as 0 | 1;

  it('names a pace bowler and a batter in reserve', () => {
    for (const t of m0.teams) {
      assert.equal(t.reserves!.length, 2);
      assert.ok(t.reserves!.every((r) => !t.players.some((p) => p.id === r.id)));
      assert.ok(t.reserves![0].role.kind !== 'batter' && t.reserves![1].role.kind !== 'bowler');
    }
    const sq = full.squads[0], xi = pickXI(sq).players.map((p) => p.id);
    const wanted = sq.players.filter((p) => !xi.includes(p.id)).slice(-2).map((p) => p.id);
    assert.deepEqual(pickReserves(sq, xi, [], wanted).map((p) => p.id), wanted);
  });

  it('in the first two days a like-for-like reserve takes over', () => {
    const m = copy(m0), out = quickIn(m, bo), sub = m.teams[bo].reserves![0];
    assert.ok(likeForLike(out, sub));
    injure(m, bo, out, 'side', 30);
    assert.equal(m.teams[bo].players.length, 11);
    assert.ok(m.teams[bo].players.includes(sub) && !m.teams[bo].players.includes(out));
    assert.equal(m.hurt![0].replacedBy, sub.name);
    assert.equal(substituteFielders(m, bo).length, 0);
    // One a match: the next has to be covered in the field.
    injure(m, bo, quickIn(m, bo), 'calf', 15);
    assert.equal(m.teams[bo].players.length, 10);
    assert.equal(substituteFielders(m, bo).length, 1);
  });

  it('after that, or in a Test, the side is a bowler down and a substitute can only field', () => {
    const m = copy({ ...m0, matchOvers: 200 }), out = quickIn(m, bo);
    injure(m, bo, out, 'side', 30);
    assert.equal(m.teams[bo].players.length, 10);
    const [sub] = substituteFielders(m, bo);
    let x: MatchState = m;
    const seen = new Set<string>();
    for (let i = 0; i < 40 && x.inningsNo === 0; i++) { x = playNextOver(x, { bowling: { nextBowlerId: out.id } }); for (const b of x.lastOver!.balls) { seen.add(b.bowler); for (const q of b.fielders ?? []) if (q.player) seen.add(q.player); } }
    assert.ok(!seen.has(out.name) && !seen.has(sub.name), 'neither bowls');
    assert.ok(seen.has(`sub (${sub.name})`), 'the substitute fields');
    const test = full.intl!.tests[0];
    assert.equal(formatOf(test).days, 5);
    assert.equal(start(full, test).injuries!.untilOver, 0);
  });

  it('concussion is always replaced, and the replacement may not bowl for a batter', () => {
    const m = copy({ ...m0, matchOvers: 300 });
    const bat = m.teams[bi].players.find((p) => p.role.kind === 'batter' && !m.innings.atCrease.some((b) => b.name === p.name))!;
    injure(m, bi, bat, 'concussion', 10);
    assert.ok(m.hurt![0].replacedBy);
    const all = m.teams[bi].players.find((p) => p.name === m.hurt![0].replacedBy)!;
    if (all.role.kind !== 'batter') assert.equal(m.teams[bi].bowlRoles![all.id], 'none');
  });

  it('a batter retires hurt: not out, not a wicket, and the next one comes in', () => {
    const m = copy({ ...m0, matchOvers: 200 });
    const name = m.innings.atCrease[0].name, due = m.innings.toCome[0].name;
    const out = m.teams[bi].players.find((p) => p.name === name)!;
    assert.equal(injure(m, bi, out, 'hamstring', 20), false);
    assert.equal(m.innings.atCrease[0].name, due);
    assert.equal(m.innings.wickets, 0);
    assert.equal(m.innings.card![name].retired, true);
    assert.equal(m.innings.card![name].out, undefined);
    assert.equal(new Set(m.summaries[0].order).size, 11);
    // With nobody left to come in, the innings is over.
    m.innings.toCome = [];
    assert.equal(injure(m, bi, m.teams[bi].players.find((p) => p.name === due)!, 'calf', 20), true);
  });

  it('plays on to a result with a side short, and reports who was hurt', () => {
    let m = copy({ ...m0, matchOvers: 200 });
    injure(m, bi, m.teams[bi].players.find((p) => p.name === m.innings.atCrease[0].name)!, 'hamstring', 20);
    injure(m, bo, quickIn(m, bo), 'side', 30);
    const total = m.teams[bi].players.length;
    for (let i = 0; i < 400 && !m.result; i++) m = playNextOver(m);
    assert.ok(m.result);
    const second = m.summaries.slice(1).find((x) => x.battingTeam === bo);
    if (second) assert.equal(second.order[10], m.hurt!.find((h) => h.team === bo)!.name, 'a side strain bats last');
    assert.ok(total === 10 && battingSide(m).players.length <= 11 && bowlingSide(m).players.length <= 11);
    const r = resultFrom(m);
    assert.ok(r.injuries!.length >= 2 && r.injuries!.every((h) => !('player' in h)));
    assert.ok(r.teams[bi].includes(m.hurt![0].name), 'he still played');
    assert.ok(recordResult(full, f.id, r).absences!.some((a) => a.reason === 'injury' && a.match === f.id));
  });
});

describe('planning around injuries', () => {
  it('the planner flags injured and overworked players, and match day fills in', () => {
    const f = full.fixtures[0], sq = full.squads[f.home];
    const l = lineupFrom(pickXI(sq), 'a', 'First XI');
    const [out, tired] = [l.slots[1]!, l.slots[9]!];
    const checks = lineupChecks(l, sq, { unavailable: [out], injured: [out], overworked: [tired] });
    assert.ok(checks.some((c) => c.id === 'injured' && !c.ok) && checks.some((c) => c.id === 'workload' && !c.ok) && !checks.some((c) => c.id === 'away'));
    assert.ok(!fillLineup(l, sq, { unavailable: [out] }).lineup.slots.includes(out));
    assert.ok(datesOf(f));
  });
});
