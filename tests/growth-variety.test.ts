import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  PACE_TYPES, SAMPLE_BOWLERS, SPIN_TYPES, allAttrKeys, asBatter, battingRating, createRng, deliveryAttr, deliverySkill, developBlock, ensureSeasonDev, getAttr, guided, isTailender,
  matchSkills, naturalBatSpot, newSeason, performance, tailGuideChance, withDevelopment, TRAITS, TAIL_GUIDE_LIFT,
} from '../src/engine/index.ts';

const all = [11, 12, 13].flatMap((n) => newSeason(n, 0).squads.flatMap((s) => s.players));
const young = all.filter((p) => p.age <= 22 && p.dev!.pa - p.ca >= 15 && p.role.kind === 'batter');

describe('attributes grow out of step', () => {
  it('most rounds only a few attributes go up at once', () => {
    let ticks = 0, together = 0;
    for (const p0 of young) {
      let p = p0; const r = createRng(3);
      for (let b = 0; b < 20; b++) {
        const q = developBlock(p, { played: 1, season: 1 + Math.floor(b / 10) }, r);
        const ups = allAttrKeys(p).filter((k) => getAttr(q, k) > getAttr(p, k)).length;
        ticks += ups; if (ups >= 6) together += ups;
        p = q;
      }
    }
    assert.ok(ticks > 100, `ticks ${ticks}`);
    assert.ok(together / ticks < 0.4, `${together} of ${ticks} came six or more at a time`);
  });

  it('spreads out an older save once, with nothing going up on the spot', () => {
    const p0 = young[0];
    const progress = Object.fromEntries(allAttrKeys(p0).map((k) => [k, 0.5]));
    const old = { ...p0, dev: { ...p0.dev!, progress, staggered: undefined } };
    const q = developBlock(old, { played: 1, season: 1, weight: 0 }, createRng(1));
    const v = Object.values(q.dev!.progress);
    assert.ok(q.dev!.staggered && v.every((x) => x >= 0 && x < 1));
    assert.ok(Math.max(...v) - Math.min(...v) > 0.5);
    for (const k of allAttrKeys(p0)) assert.equal(getAttr(q, k), getAttr(p0, k));
    assert.deepEqual(developBlock(q, { played: 1, season: 1, weight: 0 }, createRng(1)).dev!.progress, q.dev!.progress);
  });
});

describe('skills used in a match', () => {
  it('grow noticeably faster, without more growth overall', () => {
    const grow = (key: string | null) => young.map((p0) => {
      let p = p0; const r = createRng(8);
      for (let b = 0; b < 10; b++) p = developBlock(p, { played: 1, season: 1, used: key ? { [key]: 1 } : undefined }, r);
      const by = Object.fromEntries(allAttrKeys(p).map((k) => [k, getAttr(p, k) - getAttr(p0, k) + p.dev!.progress[k]]));
      return { drive: by['ff.drive'], ca: p.ca - p0.ca };
    });
    const sum = (xs: { drive: number; ca: number }[], k: 'drive' | 'ca') => xs.reduce((a, x) => a + x[k], 0);
    const plain = grow(null), used = grow('ff.drive');
    assert.ok(sum(used, 'drive') > 1.5 * sum(plain, 'drive'), `${sum(used, 'drive')} vs ${sum(plain, 'drive')}`);
    assert.ok(Math.abs(sum(used, 'ca') - sum(plain, 'ca')) / young.length < 1.2, `${sum(used, 'ca')} vs ${sum(plain, 'ca')}`);
  });

  it('come from the shots and deliveries themselves, and what a long innings asks', () => {
    const k = matchSkills({ used: { '0|A': { 'ff.drive': 60, 'bf.cut': 6 } } })!['0|A'];
    assert.ok(k['ff.drive'] > 0.8 && k['bf.cut'] < 0.25);
    const { used } = performance(young[0], { bat: [{ runs: 60, out: true }], bowl: null }, k);
    assert.equal(used['ff.drive'], k['ff.drive']);
    assert.equal(used['bat.technique'], 1);
    assert.equal(used['bowl.control'], undefined);
  });

  it('knows which attribute each delivery draws on', () => {
    for (const b of SAMPLE_BOWLERS) {
      const spin = b.style === 'offSpin' || b.style === 'legSpin';
      for (const t of spin ? SPIN_TYPES : PACE_TYPES) assert.equal(deliverySkill(b, t), b.technical[deliveryAttr(t, b.style === 'legSpin')], t);
    }
  });
});

describe('good at batting with the tail', () => {
  it('turns up mostly in lower-order batters, and can\u2019t be taught', () => {
    const share = (ps: typeof all) => ps.filter((p) => p.dev!.traits.includes('tailGuide')).length / ps.length;
    const lower = all.filter((p) => ['lowerMiddle', 'lower'].includes(naturalBatSpot(p)));
    const rest = all.filter((p) => !lower.includes(p));
    assert.ok(share(lower) > 0.07 && share(lower) < 0.35, `lower ${share(lower)}`);
    assert.ok(share(rest) < share(lower) / 2, `rest ${share(rest)}`);
    assert.ok(TRAITS.tailGuide.born);
    assert.ok(all.every((p) => tailGuideChance(p) <= 0.4));
  });

  it('lifts a tail-ender batting with them, and nobody else', () => {
    const guide = { ...asBatter(all.find((p) => naturalBatSpot(p) === 'lowerMiddle')!), traits: ['tailGuide'] };
    const rabbit = asBatter([...all].sort((a, b) => battingRating(a) - battingRating(b))[0]);
    const top = asBatter([...all].sort((a, b) => battingRating(b) - battingRating(a))[0]);
    assert.ok(isTailender(rabbit) && !isTailender(top));
    const g = guided(rabbit, guide);
    assert.equal(g.technique, rabbit.technique! + TAIL_GUIDE_LIFT);
    assert.ok(g.shots!.frontFoot.defence > rabbit.shots!.frontFoot.defence && g.mental!.composure! > rabbit.mental!.composure!);
    assert.equal(guided(top, guide), top);
    assert.equal(guided(rabbit, { ...guide, traits: [] }).technique, rabbit.technique);
  });

  it('is rolled once for players from an older save', () => {
    const p = all.find((x) => x.dev!.traits.includes('tailGuide'))!;
    const old = { ...p, dev: { ...p.dev!, traits: p.dev!.traits.filter((t) => t !== 'tailGuide'), tailRolled: undefined } };
    const loaded = withDevelopment(old);
    assert.ok(loaded.dev!.traits.includes('tailGuide'));
    assert.equal(withDevelopment(loaded), loaded);
    // Opening the save does it for every squad.
    const s = newSeason(11, 0);
    const before = { ...s, squads: s.squads.map((q) => ({ ...q, players: q.players.map((x) => ({ ...x, dev: { ...x.dev!, traits: x.dev!.traits.filter((t) => t !== 'tailGuide'), tailRolled: undefined } })) })) };
    const opened = ensureSeasonDev(before);
    assert.ok(opened.squads.some((q) => q.players.some((x) => x.dev!.traits.includes('tailGuide'))));
    assert.equal(ensureSeasonDev(opened), opened);
  });
});
