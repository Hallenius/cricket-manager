import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  BOWLING_STRATEGIES, GAMBITS, SAMPLE_BOWLERS, TRAITS, type MatchState, type Player, aiXI, bowlerStyle, captainCalls, captainsBowler, fieldIsCaptains, fieldWarnings, gambitDoubt, gambitFor, generatePlayer, isSet, newSeason, playNextOver, planNamed,
  startFixture, tacticianChance, teachableTraits, tossFor, withDevelopment,
} from '../src/engine/index.ts';

const view = { name: 'B', short: 12, full: 12, technique: 12, footwork: 12, aggression: 10, faced: 80, aerial: 0 };
const s = newSeason(4, 0), f = s.fixtures[0];
const start = (traits: string[], tactical = 16) => {
  const teams = [aiXI(s, f, f.home), aiXI(s, f, f.away)].map((t) => ({ ...t, players: t.players.map((p) => (p.id === t.captainId ? { ...p, mental: { ...p.mental, tactical }, dev: { ...p.dev!, traits } } : { ...p, dev: { ...p.dev!, traits: p.dev!.traits.filter((x) => x !== 'tactician') } })) })) as MatchState['teams'];
  return startFixture(s, f, teams, tossFor(s, f));
};

describe('Tactician', () => {
  it('is a born trait, commoner among sharp readers of the game, and older saves roll it once', () => {
    assert.ok(TRAITS.tactician.born);
    const p = generatePlayer('topOrder', 7, { ca: 130 });
    assert.ok(!teachableTraits(p).includes('tactician'));
    const at = (tactical: number) => tacticianChance({ ...p, mental: { ...p.mental, tactical, flair: 10 } } as Player);
    assert.ok(at(18) > 0.3 && at(5) <= 0.02);
    const have = (tactical: number) => { let n = 0; for (let i = 0; i < 300; i++) { const q = generatePlayer('topOrder', 2000 + i, { ca: 120 }); if (withDevelopment({ ...q, dev: undefined, mental: { ...q.mental, tactical } }).dev!.traits.includes('tactician')) n++; } return n; };
    assert.ok(have(18) > 4 * Math.max(1, have(8)));
    const old = withDevelopment({ ...p, dev: undefined });
    const again = withDevelopment({ ...old, dev: { ...old.dev!, tacticianRolled: undefined, traits: old.dev!.traits.filter((t) => t !== 'tactician') } });
    assert.deepEqual([...again.dev!.traits].sort(), [...old.dev!.traits].sort());
  });
  it('every odd field is legal, has eleven men and is not on the manager\u2019s list', () => {
    for (const g of Object.values(GAMBITS)) {
      assert.deepEqual(fieldWarnings(g.strategy.spots!), [], g.strategy.name);
      assert.equal(new Set(g.strategy.spots!.map((x) => x.name)).size, 11, g.strategy.name);
      assert.equal(BOWLING_STRATEGIES[g.strategy.name], undefined);
      assert.equal(planNamed(g.strategy.name), g.strategy);
    }
  });
  it('awareness finds the idea that suits the batter', () => {
    const quick = SAMPLE_BOWLERS[0];
    const good = (t: number) => { let n = 0, all = 0; for (let i = 0; i < 1500; i++) { const g = gambitFor(quick, { ...view, short: 5, aggression: 6 }, t, i); if (!g) continue; all++; if (g.plan === 'Leg-side ambush') n++; } return n / all; };
    assert.ok(good(19) > 0.9 && good(2) < 0.75, `${good(19)} ${good(2)}`);
    for (const b of SAMPLE_BOWLERS) for (let i = 0; i < 30; i++) { const g = gambitFor(b, view, 12, i); if (g) assert.ok(GAMBITS[g.plan].strategy.styles.includes(bowlerStyle(b))); }
    assert.ok(gambitDoubt(18, 18) < gambitDoubt(5, 5));
  });
  it('only as captain, only against a set batter, and only when the field is his to set', () => {
    let m = start(['tactician']), plain = 0, ideas = 0, told = 0;
    for (let i = 0; i < 110; i++) {
      const b = captainsBowler(m), card = m.innings.card ?? {};
      const gs = captainCalls(m, b).filter((c) => c.gambit);
      for (const g of gs) assert.ok(isSet(card[g.batter]?.balls ?? 0, card[g.batter]?.runs ?? 0));
      assert.equal(captainCalls(m, b, () => false).filter((c) => c.gambit).length, 0);
      const without = { ...m, teams: m.teams.map((t) => ({ ...t, players: t.players.map((p) => ({ ...p, dev: { ...p.dev!, traits: [] } })) })) as unknown as MatchState['teams'] };
      plain += captainCalls(without, b).filter((c) => c.gambit).length;
      const name = m.teams[m.innings ? 1 - m.summaries[m.inningsNo].battingTeam : 0].players.find((p) => p.dev!.traits.includes('tactician'))!.name;
      m = playNextOver(m);
      ideas += gs.length;
      if (m.lastOver!.balls.some((x) => x.commentary.includes(`${name} tries something different`))) told++;
    }
    assert.equal(plain, 0);
    assert.ok(ideas > 0 && told > 0, `${ideas} ${told}`);
    assert.ok(told <= ideas);
  });
  it('knows when the manager has set the field', () => {
    assert.ok(fieldIsCaptains(undefined, 'p1')('B'));
    assert.ok(!fieldIsCaptains({ field: { mode: 'preset', name: 'Defensive ring' } }, 'p1')('B'));
    assert.ok(!fieldIsCaptains({ fieldByPair: { 'p1|B': { mode: 'preset', name: 'Defensive ring' } } }, 'p1')('B'));
    assert.ok(fieldIsCaptains({ fieldByPair: { 'p1|B': { mode: 'preset', name: 'Defensive ring' } } }, 'p1')('C'));
  });
});
