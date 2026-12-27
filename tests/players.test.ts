import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  generateFiveAside, generatePlayer, battingRating, bowlingRating, runTimes, newMatch, playNextOver, PITCH_PRESETS, DEFAULT_WEATHER, isSpin,
} from '../src/engine/index.ts';

describe('generated players', () => {
  const [bat, bowl] = generateFiveAside(3);
  it('gives each side five players at CA 100-140, with at least two specialist batters and two specialist bowlers', () => {
    for (let seed = 1; seed <= 8; seed++) {
      for (const t of generateFiveAside(seed)) {
        assert.equal(t.players.length, 5);
        for (const p of t.players) assert.ok(p.ca >= 99 && p.ca <= 141, `${p.name} ${p.ca}`);
        assert.ok(t.players.filter((p) => battingRating(p) > bowlingRating(p) + 2).length >= 2, `${t.name} batters`);
        // (A bowler may hold a bat now and then, so only ask that they bowl better than they bat.)
        assert.ok(t.players.filter((p) => bowlingRating(p) > battingRating(p)).length >= 2, `${t.name} bowlers`);
        assert.ok(t.players.some((p) => isSpin(p.bowlStyle) && bowlingRating(p) > battingRating(p)), `${t.name} spinner`);
      }
    }
  });
  it('weights attributes toward the archetype', () => {
    const quick = generatePlayer('fast', 99, { ca: 120, partTimeChance: 0 });
    assert.ok(quick.batting.technique <= 10, `${quick.batting.technique}`);
    assert.ok(quick.bowling.pace >= 15);
  });
  it('reads a role from the attributes', () => {
    for (const p of [...bat.players, ...bowl.players]) assert.ok(p.role.label.length > 5);
    assert.ok(bowl.players.some((p) => /spinner/i.test(p.role.label)));
  });
});

describe('running between the wickets', () => {
  it('quicker pairs run faster, and the slower runner sets the pace', () => {
    const fast = runTimes(18, 18), slow = runTimes(4, 4), mixed = runTimes(18, 4);
    assert.ok(fast.firstRun < slow.firstRun && fast.nextRun < slow.nextRun);
    assert.equal(mixed.firstRun, slow.firstRun);
  });
});

describe('a five-a-side match', () => {
  it('plays to a result with consistent figures', () => {
    let s = newMatch(generateFiveAside(2), PITCH_PRESETS['Balanced (day 1)'], DEFAULT_WEATHER, 17);
    for (let i = 0; i < 200 && !s.result; i++) s = playNextOver(s, {});
    assert.ok(s.result, 'result reached');
    for (const sum of s.summaries) {
      const conceded = Object.values(sum.figures).reduce((a, f) => a + f.runs, 0);
      // Byes and leg byes are in the total but not charged to a bowler.
      assert.equal(conceded + (sum.byes ?? 0) + (sum.legByes ?? 0), sum.runs);
      // Run-outs aren't credited to a bowler.
      const credited = Object.values(sum.figures).reduce((a, f) => a + f.wickets, 0);
      const runOuts = Object.values(sum.card).filter((c) => c.out?.startsWith('run out')).length;
      assert.equal(credited + runOuts, sum.wickets);
    }
  });
});

describe('the manager\'s target area', () => {
  it('moves most of the Standard Test plan to the chosen length and line', async () => {
    const { BOWLING_STRATEGIES, withTargetArea } = await import('../src/engine/index.ts');
    const s = withTargetArea(BOWLING_STRATEGIES['Standard Test plan'], { length: 'short', line: 'straight' });
    const total = s.options.reduce((a, o) => a + o.weight, 0);
    const aimed = s.options.filter((o) => o.lengthM === 9.2 && o.lineOffM === 0.03).reduce((a, o) => a + o.weight, 0);
    assert.ok(aimed / total > 0.7, `${aimed / total}`);
    assert.equal(withTargetArea(BOWLING_STRATEGIES['Standard Test plan'], {}), BOWLING_STRATEGIES['Standard Test plan']);
  });
});

describe('fielding', () => {
  it('gives every player fielding attributes, generates keepers, and reads a fielding role', () => {
    const k = generatePlayer('keeper', 7, { ca: 120 });
    assert.ok(k.fielding.keeping >= 13, `${k.fielding.keeping}`);
    assert.equal(k.role.fielding, 'Wicket-keeper');
    const q = generatePlayer('fast', 7, { ca: 120 });
    assert.ok(q.fielding.keeping <= 11);
    assert.ok(['Slip cordon', 'Infielder', 'Outfielder', 'Fielder'].includes(q.role.fielding));
  });
  it('puts the best gloveman behind the stumps and the bowler at the bowler\'s spot', async () => {
    const { assignFielders, placeField, FIELDS, AVERAGE_FIELDER } = await import('../src/engine/index.ts');
    const side = [
      { name: 'A', skills: { ...AVERAGE_FIELDER, keeping: 3 } }, { name: 'B', skills: { ...AVERAGE_FIELDER, keeping: 17 } },
      { name: 'C', skills: { ...AVERAGE_FIELDER, catching: 19, anticipation: 18 } }, { name: 'D', skills: AVERAGE_FIELDER },
    ];
    const f = assignFielders(placeField(FIELDS['Three slips and a gully'], 'right', 140), side, 'D');
    assert.equal(f.find((x) => x.keeper)?.player, 'B');
    assert.equal(f.find((x) => x.bowler)?.player, 'D');
    assert.equal(f.find((x) => x.player === 'C')?.d! < 21, true);
  });
});
