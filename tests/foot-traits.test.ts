import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  SAMPLE_BATTERS, SHOTS, chooseShot, createRng, footTraitChances, newSeason, withDevelopment, asBatter, TRAITS,
  type MockBatter, type Perceived,
} from '../src/engine/index.ts';

const at = (lengthM: number, speedKph: number, lineOffCrease = 0.1): Perceived => ({
  lengthM, fullToss: false, lineOffCrease, zCrease: 0.75, lineOffStumps: lineOffCrease, zStumps: 0.5, speedKph,
});
/** Share of front-foot shots (of the shots played) over a spread of good and back-of-a-length balls. */
function frontShare(b: MockBatter, speedKph: number): number {
  const rng = createRng(5);
  let front = 0, played = 0;
  for (let i = 0; i < 4000; i++) {
    const slow = Math.min(1, Math.max(0.62, speedKph / 135));
    const shot = chooseShot(at((5.5 + (i % 9) * 0.5) * slow, speedKph), b, 'balanced', rng, 0.5);
    if (SHOTS[shot].family === 'none') continue;
    played++;
    if (SHOTS[shot].frontFoot) front++;
  }
  return front / played;
}

describe('front- and back-foot traits', () => {
  const base: MockBatter = { ...SAMPLE_BATTERS[0], traits: [] };
  const with_ = (...traits: string[]): MockBatter => ({ ...base, traits });

  it('a front-foot player gets forward more, a back-foot player less', () => {
    const n = frontShare(base, 135), f = frontShare(with_('frontFoot'), 135), b = frontShare(with_('backFoot'), 135);
    assert.ok(f > n + 0.05, `front ${f} vs ${n}`);
    assert.ok(b < n - 0.05, `back ${b} vs ${n}`);
  });

  it('playing spin off the back foot only changes how they play spin', () => {
    assert.ok(frontShare(with_('spinBackFoot'), 85) < frontShare(base, 85) - 0.08);
    assert.equal(frontShare(with_('spinBackFoot'), 135), frontShare(base, 135));
  });

  it('the foot traits are born, except playing spin off the back foot, which can be taught', () => {
    assert.ok(TRAITS.frontFoot.born && TRAITS.backFoot.born && !TRAITS.spinBackFoot.born);
  });

  it('players spawn with a foot preference that follows their front- and back-foot shots', () => {
    const all = newSeason(11, 0).squads.flatMap((s) => s.players);
    const share = (t: string) => all.filter((p) => p.dev!.traits.includes(t as never)).length / all.length;
    assert.ok(share('frontFoot') > 0.04 && share('frontFoot') < 0.35, `front ${share('frontFoot')}`);
    assert.ok(share('backFoot') > 0.04 && share('backFoot') < 0.35, `back ${share('backFoot')}`);
    assert.ok(share('spinBackFoot') > 0.01 && share('spinBackFoot') < 0.25, `spin ${share('spinBackFoot')}`);
    assert.ok(!all.some((p) => p.dev!.traits.includes('frontFoot') && p.dev!.traits.includes('backFoot')));
    // Weighting: a front-foot player's front-foot shots are better than their back-foot ones on average.
    const gap = (t: string) => {
      const ps = all.filter((p) => p.dev!.traits.includes(t as never));
      const g = (p: typeof all[number]) => Object.values(p.batting.shots.frontFoot).reduce((a, b) => a + b, 0) / 5 - Object.values(p.batting.shots.backFoot).reduce((a, b) => a + b, 0) / 5;
      return ps.reduce((a, p) => a + g(p), 0) / ps.length;
    };
    assert.ok(gap('frontFoot') > gap('backFoot') + 1, `${gap('frontFoot')} vs ${gap('backFoot')}`);
    const p = all[0];
    const ff = { ...p, batting: { ...p.batting, shots: { ...p.batting.shots, frontFoot: { defence: 16, drive: 17, flick: 15, sweep: 14, loftedDrive: 15 }, backFoot: { defence: 8, drive: 7, cut: 8, pull: 7, glance: 9 } } } };
    const c = footTraitChances(ff);
    assert.ok(c.frontFoot > 0.4 && c.backFoot <= 0.03, JSON.stringify(c));
  });

  it('players from an older save get their foot traits on load, once, and the engine sees them', () => {
    const p = newSeason(11, 0).squads[0].players.find((q) => q.dev!.traits.includes('frontFoot') || q.dev!.traits.includes('backFoot'))!;
    const old = { ...p, dev: { ...p.dev!, traits: p.dev!.traits.filter((t) => t !== 'frontFoot' && t !== 'backFoot' && t !== 'spinBackFoot'), footRolled: undefined } };
    const loaded = withDevelopment(old);
    assert.deepEqual([...loaded.dev!.traits].sort(), [...p.dev!.traits].sort());
    assert.equal(withDevelopment(loaded), loaded);
    assert.ok(asBatter(loaded).traits!.some((t) => t === 'frontFoot' || t === 'backFoot'));
  });
});
