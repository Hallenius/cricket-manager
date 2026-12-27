import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_WEATHER, PITCH_PRESETS, SAMPLE_BATTERS, SAMPLE_BOWLERS, SHOTS, TRAITS, asBatter, ballAfterOvers, bowl, createPitch, newSeason,
  playShot, sloggerChance, withDevelopment, type MatchConditions, type MockBatter,
} from '../src/engine/index.ts';

const cond: MatchConditions = { pitch: createPitch(PITCH_PRESETS['Balanced (day 1)']), weather: DEFAULT_WEATHER, ball: ballAfterOvers(30) };

function faceSpell(b: MockBatter) {
  let defended = 0, boundaries = 0, mistimed = 0, n = 0;
  for (let i = 0; i < 600; i++) {
    const lengthM = 2 + (i % 10) * 0.8, lineOffM = -0.1 + ((i >> 3) % 5) * 0.12;
    const d = bowl(SAMPLE_BOWLERS[3], { type: 'stock', batter: 'right', wicket: 'over', lengthM, lineOffM }, cond, 100 + i).result;
    const r = playShot(d, b, cond, 500 + i, { intent: 'survive', loft: 0.3 });
    n++;
    if (r.family === 'defence' || r.contact === 'left alone') defended++;
    if (r.reachedBoundary) boundaries++;
    if (r.contact !== 'middle' && r.contact !== 'left alone') mistimed++;
  }
  return { defended: defended / n, boundaries: boundaries / n, mistimed: mistimed / n };
}

describe('the Slogger trait', () => {
  const base: MockBatter = { ...SAMPLE_BATTERS[0], traits: [] };
  it('swings for the boundary even when told to survive, at a cost', () => {
    const plain = faceSpell(base), slog = faceSpell({ ...base, traits: ['slogger'] });
    assert.ok(slog.defended < plain.defended * 0.5, `defended ${slog.defended} vs ${plain.defended}`);
    assert.ok(slog.boundaries > plain.boundaries * 2, `boundaries ${slog.boundaries} vs ${plain.boundaries}`);
    assert.ok(slog.mistimed > plain.mistimed, `mistimed ${slog.mistimed} vs ${plain.mistimed}`);
  });

  it('is born, and spawns mostly among strong, aggressive players with weak defence', () => {
    assert.ok(TRAITS.slogger.born);
    const all = [11, 12].flatMap((s) => newSeason(s, 0).squads.flatMap((q) => q.players));
    const sl = all.filter((p) => p.dev!.traits.includes('slogger'));
    const share = sl.length / all.length;
    assert.ok(share > 0.02 && share < 0.25, `share ${share}`);
    assert.ok(!sl.some((p) => p.dev!.traits.includes('accumulator') || p.dev!.traits.includes('leavesWell')));
    const p = all[0];
    const brute = { ...p, physical: { ...p.physical, strength: 18 }, mental: { ...p.mental, aggression: 18 }, batting: { ...p.batting, technique: 5, shots: { frontFoot: { ...p.batting.shots.frontFoot, defence: 4, loftedDrive: 15 }, backFoot: { ...p.batting.shots.backFoot, defence: 4, pull: 15 } } } };
    const blocker = { ...p, physical: { ...p.physical, strength: 7 }, mental: { ...p.mental, aggression: 4 }, batting: { ...p.batting, technique: 16, shots: { frontFoot: { ...p.batting.shots.frontFoot, defence: 17, loftedDrive: 8 }, backFoot: { ...p.batting.shots.backFoot, defence: 17, pull: 8 } } } };
    assert.ok(sloggerChance(brute) > 0.2 && sloggerChance(blocker) < 0.01, `${sloggerChance(brute)} ${sloggerChance(blocker)}`);
  });

  it('older saves roll it once on load and the engine sees it', () => {
    const p = [11, 12, 13].flatMap((s) => newSeason(s, 0).squads.flatMap((q) => q.players)).find((q) => q.dev!.traits.includes('slogger'))!;
    const old = { ...p, dev: { ...p.dev!, traits: p.dev!.traits.filter((t) => t !== 'slogger'), slogRolled: undefined } };
    const loaded = withDevelopment(old);
    assert.ok(loaded.dev!.traits.includes('slogger') && loaded.dev!.slogRolled);
    assert.equal(withDevelopment(loaded), loaded);
    assert.ok(asBatter(loaded).traits!.includes('slogger'));
    void SHOTS;
  });
});
