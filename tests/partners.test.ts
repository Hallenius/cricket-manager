import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  newSeason, aiXI, startFixture, tossFor, playNextOver, setNextIn, reorderToCome, keeperOf, buildRapport, rapportBoost, ensureSeasonDev,
  BOWLING_STRATEGIES, type MatchState,
} from '../src/engine/index.ts';

const start = () => {
  const s = newSeason(31, 0);
  const f = s.fixtures[0];
  return { s, f, m: startFixture(s, f, [aiXI(s, f, f.home), aiXI(s, f, f.away)], tossFor(s, f)) };
};

describe('batting order, nightwatchman and the keeper', () => {
  it('sends a chosen batter in next and keeps the scorecard order in step', () => {
    const { m } = start();
    const last = m.innings.toCome[m.innings.toCome.length - 1].name;
    const m2 = setNextIn(m, last);
    assert.equal(m2.innings.toCome[0].name, last);
    assert.equal(m2.summaries[m2.inningsNo].order[2], last);
    const names = m.innings.toCome.map((b) => b.name).reverse();
    assert.deepEqual(reorderToCome(m, names).innings.toCome.map((b) => b.name), names);
  });

  it('never lets the keeper bowl', () => {
    let { m } = start() as { m: MatchState };
    for (let i = 0; i < 40 && !m.result; i++) {
      const inn = m.inningsNo;
      const keeper = keeperOf(m.teams[1 - m.inningsTeams[inn]])!;
      m = playNextOver(m);
      if (m.inningsNo === inn) assert.notEqual(m.lastOver!.balls[0].bowler, keeper.name);
    }
  });

  it('has a plan for bowling at the tail full of wicket-taking balls', () => {
    const p = BOWLING_STRATEGIES['Bowling to the tail'];
    assert.ok(p);
    const attacking = p.options.filter((o) => ['yorker', 'bouncer'].includes(o.type) || Math.abs(o.lineOffM) < 0.13).reduce((a, o) => a + o.weight, 0);
    assert.ok(attacking > 0.8, `attacking share ${attacking}`);
  });
});

describe('partnerships', () => {
  it('builds with time together and lifts a close pair', () => {
    const { s, f, m } = start();
    const xi = m.teams[0].players;
    const [a, b] = [xi[0], xi[1]];
    const key = a.name < b.name ? `${a.name}|${b.name}` : `${b.name}|${a.name}`;
    const r = { text: '', winner: -1, innings: [], bonus: [{ bat: 0, bowl: 0 }, { bat: 0, bowl: 0 }], teams: [[], []], together: { [key]: { balls: 120, runs: 80 } } } as never;
    let season = s;
    for (let i = 0; i < 12; i++) season = { ...season, ...buildRapport(season, f, r) };
    const idKey = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
    assert.ok(season.rapport![idKey] > 0.8, `rapport ${season.rapport![idKey]}`);
    // Batting together builds a batting partnership only.
    assert.equal(season.bowlRapport![idKey], undefined);
    assert.equal(rapportBoost(0.5), 0);
    assert.ok(rapportBoost(0.85) > 1 && rapportBoost(1) <= 2);
  });
});

describe('batting and bowling partnerships', () => {
  it('keeps them apart: bowling in tandem builds a bowling partnership only', () => {
    const { s, f, m } = start();
    const xi = m.teams[0].players;
    const [a, b] = [xi[9], xi[10]];
    const key = a.name < b.name ? `${a.name}|${b.name}` : `${b.name}|${a.name}`;
    const r = { text: '', winner: -1, innings: [], bonus: [{ bat: 0, bowl: 0 }, { bat: 0, bowl: 0 }], teams: [[], []], together: { [key]: { overs: 20 } } } as never;
    const out = buildRapport(s, f, r);
    const idKey = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
    assert.ok(out.bowlRapport[idKey] > 0);
    assert.equal(out.rapport[idKey], undefined);
  });

  it('carries an old shared partnership into both on loading an old save', () => {
    const { s } = start();
    const old = ensureSeasonDev({ ...s, rapport: { 'x|y': 0.6 }, bowlRapport: undefined });
    assert.equal(old.rapport!['x|y'], 0.6);
    assert.equal(old.bowlRapport!['x|y'], 0.6);
  });
});
