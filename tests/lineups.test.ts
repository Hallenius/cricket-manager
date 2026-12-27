import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  newSeason, pickXI, lineupFrom, placeInLineup, dropFromLineup, lineupPlayers, lineupKeeper, lineupCaptain, lineupBalance, lineupChecks, lineupIds,
  keepSide, matchDayLineup, noteChange, similarPlayers, playerDistance, fillLineup, cleanLineup, teamFromXI, isKeeper, isSpin, bowlingRating, startFixture, tossFor, aiXI, playNextOver, nextSeason, involves, bowlingSide,
  type BowlRole, type BatRole, type MatchState,
} from '../src/engine/index.ts';

const s = newSeason(11, 2);
const sq = s.squads[2];
const base = lineupFrom(pickXI(sq), 'a', 'First XI');
const bench = sq.players.filter((p) => !base.slots.includes(p.id));
const check = (l: typeof base, id: string, o = {}) => lineupChecks(l, sq, o).find((c) => c.id === id);

describe('line-ups', () => {
  it('a new player takes a slot over; two in the side swap places', () => {
    const a = placeInLineup(base, bench[0].id, 4);
    assert.equal(a.slots[4], bench[0].id);
    assert.ok(!a.slots.includes(base.slots[4]));
    const b = placeInLineup(base, base.slots[0]!, 6);
    assert.equal(b.slots[6], base.slots[0]);
    assert.equal(b.slots[0], base.slots[6]);
    assert.equal(new Set(lineupIds(b)).size, 11);
  });
  it('dropping the captain and keeper hands their jobs on', () => {
    const l = dropFromLineup(dropFromLineup(base, base.captainId!), base.keeperId!);
    assert.equal(l.captainId, undefined);
    assert.equal(l.keeperId, undefined);
    assert.ok(lineupCaptain(l, sq) && lineupKeeper(l, sq));
    assert.equal(lineupPlayers(l, sq).length, base.captainId === base.keeperId ? 10 : 9);
    assert.equal(check(l, 'eleven')!.ok, false);
  });
  it('the selectors\u2019 side passes the main checks, and taking the keepers and bowlers out fails them', () => {
    for (const id of ['eleven', 'keeper', 'attack', 'newBall']) assert.ok(check(base, id)!.ok, id);
    let l = base;
    for (const p of lineupPlayers(base, sq)) if (isKeeper(p) || bowlingRating(p) >= 9.5) l = dropFromLineup(l, p.id);
    for (const id of ['keeper', 'attack', 'newBall']) assert.equal(check(l, id)!.ok, false, id);
    assert.equal(lineupBalance(l, sq).pace, null);
  });
  it('the keeper and anyone told not to bowl are not bowling options', () => {
    const n = lineupBalance(base, sq);
    const p = lineupPlayers(base, sq).find((q) => bowlingRating(q) >= 9.5 && q.id !== base.keeperId)!;
    const m = lineupBalance({ ...base, bowlRoles: { [p.id]: 'none' } }, sq);
    assert.equal(m.paceBowlers + m.spinners, n.paceBowlers + n.spinners - 1);
  });
  it('similar players do the same job', () => {
    for (const q of s.squads) {
      const keepers = q.players.filter(isKeeper);
      if (keepers.length > 1) assert.ok(isKeeper(similarPlayers(keepers[0], q)[0]));
    }
    // The same bowler, but quick rather than slow: a different job.
    const spinner = sq.players.find((p) => p.role.kind === 'bowler' && isSpin(p.bowlStyle))!;
    const other = { ...spinner, bowling: { ...spinner.bowling } };
    assert.equal(playerDistance(spinner, other), 0);
    assert.ok(playerDistance(spinner, { ...other, bowlStyle: 'fast' }) > 5);
  });
  it('fills gaps and replaces anyone away, keeping the rest where they bat', () => {
    const gone = base.keeperId!;
    const holed = { ...base, slots: base.slots.map((x, i) => (i === 3 ? null : x)) };
    const { lineup, changes } = fillLineup(holed, sq, { unavailable: [gone] });
    assert.equal(new Set(lineupIds(lineup)).size, 11);
    assert.ok(!lineup.slots.includes(gone));
    assert.equal(changes.length, 2);
    base.slots.forEach((id, i) => { if (id !== gone && i !== 3) assert.equal(lineup.slots[i], id); });
    if (sq.players.filter(isKeeper).length > 1) assert.ok(isKeeper(lineupKeeper(lineup, sq)!));
    assert.deepEqual(fillLineup(base, sq).changes, []);
  });
  it('an empty line-up fills into a side with a keeper and an attack', () => {
    const { lineup } = fillLineup({ id: 'b', name: 'Blank', slots: Array(11).fill(null) }, sq);
    assert.equal(lineupIds(lineup).length, 11);
    assert.ok(check(lineup, 'keeper')!.ok && check(lineup, 'attack')!.ok);
  });
  it('line-ups carry over to the next season, minus anyone who has gone', () => {
    const n = nextSeason({ ...s, lineups: { list: [base], first: 'a' } });
    assert.equal(n.lineups?.first, 'a');
    const l = cleanLineup(n.lineups!.list[0], n.squads[2]);
    assert.ok(lineupIds(l).every((id) => n.squads[2].players.some((p) => p.id === id)));
  });
});

describe('roles in a match', () => {
  const f = s.fixtures.find((x) => involves(x, 2))!;
  const home = f.home === 2;
  const start = (roles: { batRoles?: Record<string, BatRole>; bowlRoles?: Record<string, BowlRole> }, choice: 'bat' | 'bowl') => {
    const mine = teamFromXI(sq, lineupIds(base), lineupIds(base), { captainId: base.captainId, keeperId: base.keeperId, ...roles });
    const opp = aiXI(s, f, home ? f.away : f.home);
    return startFixture(s, f, home ? [mine, opp] : [opp, mine], { winner: home ? 0 : 1, choice }, { managedIndex: home ? 0 : 1 });
  };
  const overs = (m: MatchState, n: number) => { for (let i = 0; i < n; i++) m = playNextOver(m, {}); return m; };
  it('new-ball bowlers open, and someone who doesn\u2019t bowl isn\u2019t used', () => {
    const m0 = start({}, 'bowl');
    const usual = overs(m0, 30).summaries[0].bowlingOrder;
    const byName = (n: string) => sq.players.find((p) => p.name === n)!;
    const attack = lineupPlayers(base, sq).filter((p) => p.id !== base.keeperId).sort((a, b) => bowlingRating(b) - bowlingRating(a)).slice(0, 5);
    const pair = attack.filter((p) => !usual.slice(0, 2).includes(p.name)).slice(0, 2);
    const out = byName(usual[0]);
    const m = overs(start({ bowlRoles: { [pair[0].id]: 'newBall', [pair[1].id]: 'newBall', [out.id]: 'none' } }, 'bowl'), 30);
    assert.deepEqual([...m.summaries[0].bowlingOrder.slice(0, 2)].sort(), pair.map((p) => p.name).sort());
    assert.ok(!m.summaries[0].bowlingOrder.includes(out.name));
    assert.equal(bowlingSide(m).name, sq.name);
  });
  it('batting roles set the tempo, and a team order overrides them', () => {
    const all = (r: BatRole) => Object.fromEntries(lineupIds(base).map((id) => [id, r]));
    const rate = (m: MatchState) => m.summaries[0].runs / Math.max(1, m.summaries[0].overs);
    const play = (r: BatRole, opts = {}) => { let m = start({ batRoles: all(r) }, 'bat'); while (m.inningsNo === 0 && m.matchOvers < 40) m = playNextOver(m, opts); return m; };
    assert.ok(rate(play('hitter')) > rate(play('blocker')) + 0.5);
    const order = { batting: { tempo: { approach: 'defensive' as const } } };
    assert.equal(play('hitter', order).summaries[0].runs, play('blocker', order).summaries[0].runs);
  });
});

describe('last match\u2019s side is the default', () => {
  const xi = pickXI(sq);
  // A side no selector would name: the order turned round and a reserve in.
  const order = [...xi.order!].reverse();
  order[10] = bench[0].id;
  const team = teamFromXI(sq, order, order, { captainId: order[3], keeperId: order[5], batRoles: { [order[0]]: 'aggressor' as BatRole }, reserves: [bench[1], bench[2]] });
  const played = keepSide(s, team);

  it('the selectors pick only before the first match', () => {
    assert.equal(matchDayLineup(s), undefined);
    const l = matchDayLineup(played)!;
    assert.deepEqual(l.slots, order);
    assert.equal(l.captainId, order[3]);
    assert.equal(l.keeperId, order[5]);
    assert.deepEqual(l.batRoles, team.batRoles);
    assert.deepEqual(l.reserves, [bench[1].id, bench[2].id]);
    assert.deepEqual(fillLineup(l, sq).lineup.slots, order);
  });
  it('only a missing player is replaced', () => {
    const { lineup, changes } = fillLineup(matchDayLineup(played)!, sq, { unavailable: [order[4]] });
    assert.equal(changes.length, 1);
    assert.deepEqual(lineup.slots.filter((_, i) => i !== 4), order.filter((_, i) => i !== 4));
  });
  it('it beats the starred line-up until that is changed', () => {
    const list = { list: [base, { ...base, id: 'b', name: 'Other' }], first: 'a' };
    assert.equal(matchDayLineup({ ...s, lineups: list })!.id, 'a');
    const after = keepSide({ ...s, lineups: { ...list, changed: true } }, team);
    assert.equal(matchDayLineup(after)!.id, 'last');
    const set = (next: typeof list) => matchDayLineup({ ...after, lineups: noteChange(after.lineups!, next) })!.id;
    assert.equal(set({ ...list, list: [placeInLineup(base, bench[0].id, 4), list.list[1]] }), 'a');
    assert.equal(set({ ...list, list: [{ ...base, name: 'New name' }, list.list[1]] }), 'last');
    assert.equal(set({ ...list, list: [base, placeInLineup(list.list[1], bench[0].id, 4)] }), 'last');
  });
  it('a save from before it was kept uses the last scorecard', () => {
    const f = s.fixtures.find((x) => involves(x, 2))!;
    const side = f.home === 2 ? 0 : 1;
    const names = order.map((id) => sq.players.find((p) => p.id === id)!.name);
    const result = { text: '', winner: -1, innings: [{ battingTeam: side, order: names.slice(0, 6) }], teams: side ? [[], names] : [names, []] } as never;
    const old = { ...s, fixtures: s.fixtures.map((x) => (x === f ? { ...x, result } : x)), roles: { captainId: order[3], keeperId: order[5] } };
    assert.deepEqual(matchDayLineup(old)!.slots, order);
    assert.equal(matchDayLineup(old)!.captainId, order[3]);
  });
});
