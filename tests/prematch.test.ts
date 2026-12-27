import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  newSeason, aiXI, startFixture, playNextOver, withPrePlans, plannedBowler, fitsAttack, planFor, isTailEnder, battingIndex, bowlingSide,
  strategiesForAttack, BOWLING_STRATEGIES, renameOldPlans, type MatchState, type AttackType,
} from '../src/engine/index.ts';

/** A fixture with the bowling side managed. */
const start = (): MatchState => {
  const s = newSeason(31, 0);
  const f = s.fixtures[0];
  const m = startFixture(s, f, [aiXI(s, f, f.home), aiXI(s, f, f.away)], { winner: 0, choice: 'bat' }, { managedIndex: 1 });
  return m;
};

describe('renamed plans', () => {
  it('an older save keeps its plan under the new name', () => {
    const saved = JSON.stringify({ batters: { Smith: { strategy: 'Bowl dry' }, Jones: { strategy: 'Bait the drive' } } });
    const loaded = JSON.parse(saved, renameOldPlans);
    assert.equal(loaded.batters.Smith.strategy, 'Dry up runs');
    assert.ok(BOWLING_STRATEGIES[loaded.batters.Smith.strategy]);
    assert.equal(loaded.batters.Jones.strategy, 'Bait the drive');
  });
});

describe('pre-match plans', () => {
  it('brings on the planned type of bowling for the batter on strike', () => {
    const m0 = start();
    const side = bowlingSide(m0);
    const type: AttackType = side.players.some((p) => fitsAttack(p, 'offSpin')) ? 'offSpin' : 'legSpin';
    const striker = m0.innings.atCrease[0].name;
    const m: MatchState = { ...m0, prePlans: { batters: { [striker]: { attack: type } } } };
    const pb = plannedBowler(m);
    assert.ok(pb, 'a planned bowler');
    assert.equal(pb.player.bowlStyle, type);
    const next = playNextOver(m);
    const bowler = side.players.find((p) => p.name === next.lastOver!.balls[0].bowler)!;
    assert.equal(bowler.bowlStyle, type);
    // Without plans the captain opens with pace.
    const plain = playNextOver(m0);
    assert.notEqual(side.players.find((p) => p.name === plain.lastOver!.balls[0].bowler)!.bowlStyle, type);
  });

  it('fills in a plan and field for bowlers of the type, but leaves the manager\u2019s own orders alone', () => {
    const m0 = start();
    const side = bowlingSide(m0);
    const striker = m0.innings.atCrease[0].name;
    const strategy = strategiesForAttack('pace')[1];
    const m: MatchState = { ...m0, prePlans: { batters: { [striker]: { attack: 'pace', strategy, field: 'Drive trap' } } } };
    const quick = side.players.find((p) => fitsAttack(p, 'pace'))!;
    const other = side.players.find((p) => p.id !== quick.id && fitsAttack(p, 'pace'))!;
    const o = withPrePlans(m, { bowling: { strategyByPair: { [`${other.id}|${striker}`]: 'Dry up runs' } } });
    assert.equal(o.bowling!.strategyByPair![`${quick.id}|${striker}`], strategy);
    assert.deepEqual(o.bowling!.fieldByPair![`${quick.id}|${striker}`], { mode: 'preset', name: 'Drive trap' });
    assert.equal(o.bowling!.strategyByPair![`${other.id}|${striker}`], 'Dry up runs');
    const spinner = side.players.find((p) => fitsAttack(p, 'offSpin') || fitsAttack(p, 'legSpin'));
    if (spinner) assert.equal(o.bowling!.strategyByPair![`${spinner.id}|${striker}`], undefined);
    // Switched off, nothing changes.
    const off = withPrePlans({ ...m, prePlans: { ...m.prePlans!, off: true } }, {});
    assert.equal(off.bowling, undefined);
  });

  it('the tail plan covers the bowlers, not the batters or the keeper', () => {
    const m0 = start();
    const team = m0.teams[battingIndex(m0)];
    const m: MatchState = { ...m0, prePlans: { batters: {}, tail: { field: 'Pace: attacking' } } };
    for (const p of team.players) assert.equal(!!planFor(m, p.name), isTailEnder(p, team), p.name);
    assert.ok(team.players.some((p) => isTailEnder(p, team)));
  });

  it('does nothing when the managed side is batting', () => {
    const m0 = start();
    const m: MatchState = { ...m0, managed: 0, prePlans: { batters: { [m0.innings.atCrease[0].name]: { attack: 'offSpin' } } } };
    assert.equal(plannedBowler(m), undefined);
  });
});
