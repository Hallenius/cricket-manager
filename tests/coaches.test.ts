import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  newSeason, nextSeason, developBlock, createRng, getAttr, generatePlayer, withDevelopment,
  acceptChance, bestTechnical, technicalKeys, candidatesFrom, offerCoachJob, emptyStaff, coachesUnlocked, boostFor, coachingBoost, areaOf,
  COACH_AREA_BOOST, COACH_SPECIALTY_BOOST, USUAL_COACH, type CoachingStaff, type Player,
} from '../src/engine/index.ts';

describe('coaches', () => {
  it('are locked in the first season and open from the second', () => {
    assert.equal(coachesUnlocked(1), false);
    assert.equal(coachesUnlocked(undefined), false);
    assert.equal(coachesUnlocked(2), true);
  });

  it('come from the season\u2019s retirees, own club first, and coaches stay on', () => {
    let seed = 77;
    let s2 = nextSeason(newSeason(seed, 2));
    while (!s2.coaching?.candidates.length) s2 = nextSeason(newSeason(++seed, 2));
    const retired = s2.review!.squads.flatMap((q) => q.retired.map((r) => r.name));
    assert.ok(s2.coaching);
    assert.equal(s2.coaching!.slots, 3);
    assert.deepEqual([...s2.coaching!.candidates.map((c) => c.name)].sort(), [...retired].sort());
    const firstRival = s2.coaching!.candidates.findIndex((c) => c.team !== 2);
    if (firstRival >= 0) assert.ok(s2.coaching!.candidates.slice(firstRival).every((c) => c.team !== 2));
    // Hire someone and check they're still there a season later, with fresh candidates.
    const c = s2.coaching!.candidates[0];
    const staff: CoachingStaff = { ...s2.coaching!, coaches: [{ ...c, area: 'batting', hired: 2 }] };
    const s3 = nextSeason({ ...s2, coaching: staff });
    assert.equal(s3.coaching!.coaches.length, 1);
    assert.ok(!s3.coaching!.candidates.some((x) => x.id === c.id));
  });

  it('specialty is the best technical attribute', () => {
    const p = withDevelopment(generatePlayer('fast', 9, { ca: 130 }));
    const b = bestTechnical(p, 1);
    assert.equal(b.value, Math.max(...technicalKeys(p).map((k) => getAttr(p, k))));
    assert.equal(getAttr(p, b.key), b.value);
    assert.ok(!b.key.startsWith('mental') && !b.key.startsWith('phys'));
  });

  it('about 70% of retirees accept', () => {
    let sum = 0, n = 0;
    for (let i = 0; i < 400; i++) {
      const p = withDevelopment(generatePlayer(i % 2 ? 'anchor' : 'fastMedium', 1000 + i, { ca: 110 }), i);
      sum += acceptChance(p, i % 3 === 0); n++;
    }
    const mean = sum / n;
    assert.ok(mean > 0.64 && mean < 0.76, `mean acceptance ${mean.toFixed(3)}`);
  });

  it('an offer needs a free slot and area, and answers once', () => {
    const players = Array.from({ length: 5 }, (_, i) => withDevelopment(generatePlayer('anchor', 50 + i, { ca: 110 }), i));
    let st: CoachingStaff = { ...emptyStaff(), candidates: candidatesFrom(players.map((p) => ({ player: p, team: 0 })), 0, 3) };
    const ids = st.candidates.map((c) => c.id);
    const r1 = offerCoachJob(st, ids[0], 'batting', 3, 2);
    st = r1.staff;
    assert.equal(st.candidates[0].status, r1.accepted ? 'accepted' : 'declined');
    assert.equal(offerCoachJob(st, ids[0], 'pace', 3, 2).staff, st, 'no second offer');
    if (r1.accepted) assert.equal(offerCoachJob(st, ids[1], 'batting', 3, 2).staff, st, 'batting already coached');
    // Fill all three slots: the fourth is refused.
    st = { ...st, coaches: ['batting', 'pace', 'spin'].map((a, i) => ({ ...st.candidates[i], area: a as 'batting', hired: 2 })) };
    assert.equal(offerCoachJob(st, ids[4], 'fielding', 3, 2).staff, st);
  });

  it('a coached area and a trained specialty grow faster', () => {
    const p = withDevelopment(generatePlayer('anchor', 4, { ca: 100, age: 19 }));
    const coach = { ...candidatesFrom([{ player: p, team: 0 }], 0, 1)[0], area: 'batting' as const, hired: 2, skill: USUAL_COACH };
    const b = coachingBoost({ ...emptyStaff(), coaches: [coach] })!;
    assert.equal(areaOf('ff.drive', p), 'batting');
    assert.equal(boostFor(b, p, 'ff.drive', false), COACH_AREA_BOOST);
    assert.equal(boostFor(b, p, 'phys.stamina', true), 1);
    const sp = boostFor(b, p, coach.specialty, true);
    assert.ok(Math.abs(sp - (areaOf(coach.specialty, p) === 'batting' ? COACH_AREA_BOOST : 1) * COACH_SPECIALTY_BOOST) < 1e-9);
    // Over a season of blocks, the coached player gains more progress in batting.
    const train = (q: Player, boost?: (k: string, t: boolean) => number) => {
      let x: Player = { ...q, dev: { ...q.dev!, training: { discipline: 'topOrder' }, pa: 200 } };
      for (let i = 0; i < 10; i++) x = developBlock(x, { played: 1, season: 1, coachBoost: boost }, createRng(i));
      return x;
    };
    const batSum = (q: Player) => ['bat.technique', 'ff.drive', 'ff.defence', 'bf.defence'].reduce((t, k) => t + getAttr(q, k) + (q.dev!.progress[k] ?? 0), 0);
    const plain = train(p);
    const coached = train(p, (k, t) => boostFor(b, p, k, t));
    assert.ok(batSum(coached) > batSum(plain));
  });
});
