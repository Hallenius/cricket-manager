import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_WEATHER, PITCH_PRESETS, SAMPLE_BATTERS, SAMPLE_BOWLERS, TRAITS, alongGroundChance, creaseChances, creaseError, stanceOf, asBatter, asBowler, ballAfterOvers, batterMood, bowl, chooseShot, clashes, createPitch, createRng,
  newSeason, planDelivery, playShot, pushesFieldBack, startStyle, styleTraitChances, targetBoost, teachTrait, teachableTraits, withDevelopment,
  type MatchConditions, type MockBatter, type Perceived, type StyleTraitId,
} from '../src/engine/index.ts';

const STYLE: StyleTraitId[] = ['targetsSpin', 'targetsPace', 'slowStarter', 'fastStarter', 'batOnBall', 'metronome', 'offStump'];
const cond: MatchConditions = { pitch: createPitch(PITCH_PRESETS['Balanced (day 1)']), weather: DEFAULT_WEATHER, ball: ballAfterOvers(30) };
const base: MockBatter = { ...SAMPLE_BATTERS[0], traits: [] };
const all = [11, 12].flatMap((s) => newSeason(s, 0).squads.flatMap((q) => q.players));

describe('batting-style traits', () => {
  it('targeting one kind of bowling only shows against that kind', () => {
    assert.ok(targetBoost({ traits: ['targetsSpin'] }, true, true) > 0.1);
    assert.equal(targetBoost({ traits: ['targetsSpin'] }, false, true), 0);
    assert.ok(targetBoost({ traits: ['targetsPace'] }, false, true) > 0.1);
    assert.equal(targetBoost({ traits: ['targetsPace'] }, true, true), 0);
  });

  it('a slow starter is watchful early and a fast starter quick, and both wear off', () => {
    const slow = startStyle(['slowStarter'], 5), fast = startStyle(['fastStarter'], 5);
    assert.ok(slow.level < -0.15 && slow.eyeBalls < 5 && slow.guard > 0.8);
    assert.ok(fast.level > 0.15);
    assert.ok(Math.abs(startStyle(['slowStarter'], 80).level) < 1e-9 && startStyle(['fastStarter'], 80).level === 0);
    const mood = (t: string[]) => batterMood({ ...base, traits: t }, { card: { [base.name]: { runs: 5, balls: 10 } } }).mindset;
    const order = ['Cautious', 'Balanced', 'Positive'];
    assert.ok(order.indexOf(mood(['slowStarter'])) < order.indexOf(mood(['fastStarter'])), 'the mood on the scoreboard agrees');
  });

  it('a fast starter who gets away pushes the field back', () => {
    assert.ok(pushesFieldBack({ traits: ['fastStarter'] }, 30, 30) > 1.2);
    assert.equal(pushesFieldBack({ traits: ['fastStarter'] }, 5, 30), 0);
    assert.equal(pushesFieldBack({ traits: [] }, 30, 30), 0);
  });

  it('a batter who likes bat on ball leaves less in the channel', () => {
    const channel: Perceived = { lengthM: 6.8, fullToss: false, lineOffCrease: 0.3, zCrease: 0.75, lineOffStumps: 0.3, zStumps: 0.6, speedKph: 135 };
    const left = (t: string[]) => { const rng = createRng(3); let n = 0; for (let i = 0; i < 4000; i++) if (chooseShot(channel, { ...base, traits: t }, 'balanced', rng, 0.5) === 'leave') n++; return n / 4000; };
    assert.ok(left(['batOnBall']) < left([]) - 0.05, `${left(['batOnBall'])} v ${left([])}`);
  });

  it('a batter who keeps it along the ground hits far fewer in the air', () => {
    const air = (t: string[]) => {
      let up = 0, hits = 0;
      for (let i = 0; i < 1500; i++) {
        const d = bowl(SAMPLE_BOWLERS[3], { type: 'stock', batter: 'right', wicket: 'over', lengthM: 2 + (i % 10) * 0.9, lineOffM: 0.05 + (i % 4) * 0.1 }, cond, 100 + i).result;
        const r = playShot(d, { ...base, traits: t }, cond, 500 + i, { intent: 'attack', loft: 0.5 });
        if (r.contact !== 'middle') continue;
        hits++; if (r.launchAngleDeg > 10) up++;
      }
      return up / hits;
    };
    assert.ok(air(['alongGround']) < 0.5 * air([]), `${air(['alongGround'])} v ${air([])}`);
  });

  it('deep in the crease suits the short ball, forward of it the full one', () => {
    assert.ok(creaseError('deep', 10, 138) < 0.8 && creaseError('deep', 4, 138) > 1.2);
    assert.ok(creaseError('forward', 11, 138) > 1.3 && creaseError('forward', 4, 138) < 0.85);
    assert.ok(creaseError('forward', 6.5, 85) < creaseError('forward', 10, 138), 'a slow short ball is less of a worry');
    const middled = (trait: string, stance: 'deep' | 'forward', lengthM: number) => {
      let n = 0;
      for (let i = 0; i < 500; i++) {
        const d = bowl(SAMPLE_BOWLERS[0], { type: 'stock', batter: 'right', wicket: 'over', lengthM, lineOffM: 0.1 }, cond, 100 + i).result;
        if (playShot(d, { ...base, technique: 9, skill: 9, traits: [trait], stance }, cond, 500 + i, { shot: lengthM > 8 ? 'pull' : 'straight' }).contact === 'middle') n++;
      }
      return n;
    };
    assert.ok(middled('deepCrease', 'deep', 10) > middled('forwardCrease', 'forward', 10));
    assert.ok(middled('deepCrease', 'deep', 4) < middled('forwardCrease', 'forward', 4));
  });

  it('an off-stump guard puts the pads in the way of the straight ball, worst with slow reflexes', () => {
    const pads = (t: string[], a: number) => {
      const b: MockBatter = { ...base, traits: t, technique: a, skill: a, mental: { ...base.mental, anticipation: a } as MockBatter['mental'] };
      let hit = 0;
      for (let i = 0; i < 1500; i++) {
        const d = bowl(SAMPLE_BOWLERS[3], { type: 'stock', batter: 'right', wicket: 'over', lengthM: 5 + (i % 5) * 0.4, lineOffM: -0.05 }, cond, 100 + i).result;
        const r = playShot(d, b, cond, 500 + i, { intent: 'balanced' });
        if (r.contact === 'missed' && d.atStumps?.hitting) hit++;
      }
      return hit;
    };
    assert.ok(pads(['offStump'], 5) > 1.2 * pads([], 5), 'misses more straight balls with slow reflexes');
    assert.ok(pads(['offStump'], 17) - pads([], 17) < pads(['offStump'], 5) - pads([], 5));
  });
});

describe('Metronome', () => {
  it('a bowler lands it on the spot more often', () => {
    const spread = (t: string[]) => { let e = 0; for (let i = 0; i < 3000; i++) { const x = planDelivery({ ...SAMPLE_BOWLERS[1], traits: t }, { type: 'stock', batter: 'right', wicket: 'over', lengthM: 6.5, lineOffM: 0.15 }, i).executed.lengthM - 6.5; e += x * x; } return Math.sqrt(e / 3000); };
    assert.ok(spread(['metronome']) < 0.88 * spread([]));
  });
  it('is about bowling for a bowler and batting for a batter', () => {
    const give = (kind: string) => { const p = all.find((q) => q.role.kind === kind)!; return { ...p, dev: { ...p.dev!, traits: ['metronome' as const] } }; };
    assert.ok(!asBatter(give('bowler')).traits!.includes('metronome') && asBowler(give('bowler')).traits!.includes('metronome'));
    assert.ok(asBatter(give('batter')).traits!.includes('metronome') && !asBowler(give('batter')).traits!.includes('metronome'));
  });
});

describe('who gets the style traits', () => {
  it('the crease traits set where a player stands, never both, and reach older saves', () => {
    const deep = all.filter((p) => p.dev!.traits.includes('deepCrease')), fwd = all.filter((p) => p.dev!.traits.includes('forwardCrease'));
    for (const g of [deep, fwd]) assert.ok(g.length / all.length > 0.02 && g.length / all.length < 0.2, `${g.length / all.length}`);
    assert.ok(!deep.some((p) => fwd.includes(p)));
    assert.ok(deep.every((p) => asBatter(p).stance === 'deep') && fwd.every((p) => stanceOf(p) === 'forward'));
    assert.equal(creaseChances({ ...deep[0], stance: 'deep' }).deepCrease, 1);
    const p = deep[0];
    const loaded = withDevelopment({ ...p, dev: { ...p.dev!, traits: p.dev!.traits.filter((t) => t !== 'deepCrease'), creaseRolled: undefined } });
    assert.ok(loaded.dev!.traits.includes('deepCrease'));
    assert.equal(withDevelopment(loaded), loaded);
    const plain = { ...p, stance: 'balanced' as const, dev: { ...p.dev!, traits: [], learning: undefined, taughtSeason: undefined } };
    assert.ok(teachableTraits(plain).includes('forwardCrease') || p.role.kind === 'bowler');
    assert.equal(teachTrait(p, 'forwardCrease', 99), p, 'can\'t learn the opposite');
  });
  it('keeping it along the ground can be taught, goes to patient drivers, and reaches players in saves that had the other traits', () => {
    const share = all.filter((p) => p.dev!.traits.includes('alongGround')).length / all.length;
    assert.ok(share > 0.02 && share < 0.2, `${share}`);
    assert.ok(!TRAITS.alongGround.born);
    const p = all.find((q) => q.dev!.traits.includes('alongGround'))!;
    const temper = (aggression: number) => alongGroundChance({ ...p, mental: { ...p.mental, aggression } });
    assert.ok(temper(6) > temper(15));
    const loaded = withDevelopment({ ...p, dev: { ...p.dev!, traits: p.dev!.traits.filter((t) => t !== 'alongGround'), groundRolled: undefined } });
    assert.ok(loaded.dev!.traits.includes('alongGround') && asBatter(loaded).traits!.includes('alongGround'));
    assert.equal(withDevelopment(loaded), loaded);
  });
  it('each turns up now and then, never with one that contradicts it', () => {
    for (const t of STYLE) {
      const share = all.filter((p) => p.dev!.traits.includes(t)).length / all.length;
      assert.ok(share > 0.01 && share < 0.2, `${t} ${share}`);
    }
    for (const p of all) for (const t of p.dev!.traits) assert.ok(!clashes(p, t), `${p.name}: ${p.dev!.traits}`);
  });
  it('bat on ball goes to the aggressive, Metronome to accurate and consistent bowlers', () => {
    const p = all.find((q) => q.role.kind === 'batter')!, b = all.find((q) => q.role.kind === 'bowler')!;
    const temper = (aggression: number) => styleTraitChances({ ...p, mental: { ...p.mental, aggression } }).batOnBall;
    assert.ok(temper(17) > 2 * temper(8));
    const acc = (control: number, consistency: number) => styleTraitChances({ ...b, bowling: { ...b.bowling, control } }, consistency).metronome;
    assert.ok(acc(17, 17) > 3 * acc(10, 10));
  });
  it('born ones can\'t be taught, nor ones that clash', () => {
    const p = all.find((q) => q.role.kind === 'batter')!;
    const clean = { ...p, dev: { ...p.dev!, traits: ['targetsPace' as const], learning: undefined, taughtSeason: undefined } };
    assert.ok(TRAITS.slowStarter.born && TRAITS.fastStarter.born && TRAITS.batOnBall.born && TRAITS.offStump.born);
    assert.ok(teachableTraits(clean).includes('metronome') && !teachableTraits(clean).includes('targetsSpin') && !teachableTraits(clean).includes('maverick'));
    assert.equal(teachTrait(clean, 'targetsSpin', 1), clean);
    assert.ok(teachTrait(clean, 'metronome', 1).dev!.learning);
  });
  it('older saves roll them once on load', () => {
    const p = all.find((q) => q.dev!.traits.includes('fastStarter'))!;
    const old = { ...p, dev: { ...p.dev!, traits: p.dev!.traits.filter((t) => !(STYLE as string[]).includes(t)), styleRolled: undefined } };
    const loaded = withDevelopment(old);
    assert.deepEqual([...loaded.dev!.traits].sort(), [...p.dev!.traits].sort());
    assert.equal(withDevelopment(loaded), loaded);
  });
});
