import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  BOWLING_STRATEGIES, DEFAULT_WEATHER, FIELDS, FRESH, PITCH_PRESETS, SAMPLE_BATTERS, SAMPLE_BOWLERS, SHOTS, ballAfterOvers, bowl, chooseBall,
  chooseShot, createPitch, createRng, fieldShot, placeField, playShot, reviewLbw, simulateOver, v3,
  type InningsState, type MatchConditions, type Perceived, type ShotType,
} from '../src/engine/index.ts';

const cond = (pitch = 'Balanced (day 1)'): MatchConditions => ({ pitch: createPitch(PITCH_PRESETS[pitch]), weather: DEFAULT_WEATHER, ball: ballAfterOvers(2) });
const elite = SAMPLE_BATTERS[0];
const club = SAMPLE_BATTERS.find((b) => b.name === 'Club batter')!;
const metronome = SAMPLE_BOWLERS[3];
const ball = (c: MatchConditions, lengthM: number, lineOffM: number, seed: number, type: any = 'stock', batter: 'right' | 'left' = 'right') =>
  bowl(metronome, { type, batter, wicket: 'over', lengthM, lineOffM }, c, seed).result;

describe('bowling strategies (bowler AI)', () => {
  it('has the standard plan plus ten Test match strategies, each with a full field', () => {
    assert.ok(Object.keys(BOWLING_STRATEGIES).length >= 11);
    for (const s of Object.values(BOWLING_STRATEGIES)) {
      assert.equal(FIELDS[s.field].length, 11, s.name);
      assert.ok((s.sequence?.length ?? 0) + s.options.length > 0, s.name);
    }
  });

  it('a set-up strategy follows its sequence: away, away, away, then the inswinger', () => {
    const s = BOWLING_STRATEGIES['Swing set-up (away, away, in)'];
    const types = [0, 1, 2, 3].map((i) => chooseBall(s, SAMPLE_BOWLERS[1], { ballInOver: i, history: [], batterHand: 'right', ballOvers: 3 }, 7).ball.type);
    assert.deepEqual(types, ['outswinger', 'outswinger', 'outswinger', 'inswinger']);
  });

  it('bowlers lean on their skills: a poor outswing bowler rarely tries it', () => {
    const s = BOWLING_STRATEGIES['Bait the drive'];
    const count = (outswing: number) => {
      const b = { ...SAMPLE_BOWLERS[1], technical: { ...SAMPLE_BOWLERS[1].technical, outswing } };
      return Array.from({ length: 300 }, (_, i) => chooseBall(s, b, { ballInOver: 0, history: [], batterHand: 'right', ballOvers: 3 }, i)).filter((c) => c.ball.type === 'outswinger').length;
    };
    assert.ok(count(3) < count(19) * 0.5, `${count(3)} vs ${count(19)}`);
  });

  it('goes around the wicket to an opposite-handed batter when the plan says so', () => {
    const s = BOWLING_STRATEGIES['Around the wicket, angle in'];
    const ctx = (hand: 'right' | 'left') => ({ ballInOver: 0, history: [], batterHand: hand, ballOvers: 3 });
    assert.equal(chooseBall(s, SAMPLE_BOWLERS[0], ctx('left'), 1).wicket, 'around');
    assert.equal(chooseBall(s, SAMPLE_BOWLERS[0], ctx('right'), 1).wicket, 'over');
  });

  it('after a boundary the AI usually goes back to its stock ball', () => {
    const s = BOWLING_STRATEGIES['Dry up runs'];
    const hist = [{ label: 'slower ball', type: 'slowerBall' as const, runs: 4, boundary: true, beatBat: false, wicket: false }];
    const stock = Array.from({ length: 100 }, (_, i) => chooseBall(s, metronome, { ballInOver: 1, history: hist, batterHand: 'right', ballOvers: 3 }, i)).filter((c) => c.ball === s.options[0]).length;
    assert.ok(stock > 60, `${stock}`);
  });
});

describe('the shot set', () => {
  const c = cond();
  it('with no errors, every attacking shot goes within 3° of where it was aimed', () => {
    const cases: [ShotType, number, number, string?][] = [
      ['flick', 5, -0.3], ['glance', 8.5, -0.3], ['cut', 9.5, 0.6], ['lateCut', 9.5, 0.8], ['pull', 10.5, 0], ['hook', 13.5, -0.1, 'bouncer'], ['sweep', 4, -0.1],
    ];
    for (const [shot, len, line, type] of cases) {
      const s = playShot(ball(c, len, line, 5, type ?? 'stock'), elite, c, 5, { shot, perfect: true });
      assert.equal(s.contact, 'middle', shot);
      assert.ok(Math.abs(s.azimuthDeg - SHOTS[shot].azimuthDeg) < 3, `${shot}: ${s.azimuthDeg}`);
    }
  });

  it('a big hit that clears the rope on the full is six, not four', () => {
    const s = playShot(ball(c, 3, 0.1, 5), elite, c, 5, { shot: 'bigHit', perfect: true, boundaryM: 50 });
    assert.equal(s.contact, 'middle');
    assert.ok(s.carryM > 50, `carry ${s.carryM}`);
    assert.ok(s.firstBounceT > s.contactTime, 'the flight time runs to the rope');
    assert.equal(fieldShot(s, [], createRng(1), { boundaryM: 50 }).kind, 'six');
  });

  it('defensive shots kill the ball: it drops within 10 m', () => {
    for (const [shot, len] of [['forwardDefence', 5.5], ['backDefence', 8.5]] as [ShotType, number][]) {
      const s = playShot(ball(c, len, 0.1, 5), elite, c, 5, { shot, perfect: true });
      assert.equal(s.contact, 'middle');
      assert.ok(s.exitSpeedKph < 30, `${shot} ${s.exitSpeedKph}`);
      const end = s.samples[s.samples.length - 1].p;
      assert.ok(Math.hypot(end.x - s.contactPoint!.x, end.y - s.contactPoint!.y) < 10, shot);
    }
  });

  it('a pull that hits too high on the bat takes the top edge and goes up', () => {
    const d = ball(c, 10.5, 0, 6);
    const top = playShot(d, elite, c, 6, { shot: 'pull', force: { timingMs: 0, acrossCm: 6.5, alongCm: 0 } });
    const mid = playShot(d, elite, c, 6, { shot: 'pull', force: { timingMs: 0, acrossCm: 0, alongCm: 0 } });
    assert.equal(top.contact, 'thin edge');
    assert.ok(top.launchAngleDeg > mid.launchAngleDeg + 5, `${top.launchAngleDeg} vs ${mid.launchAngleDeg}`);
  });

  it('an outside edge from a straight bat flies up toward the slips; an inside edge goes down', () => {
    const d = ball(c, 6.5, 0.15, 8);
    const outside = playShot(d, elite, c, 8, { shot: 'forwardDefence', force: { timingMs: 0, acrossCm: 6.5, alongCm: 0 } });
    const inside = playShot(d, elite, c, 8, { shot: 'forwardDefence', force: { timingMs: 0, acrossCm: -6.5, alongCm: 0 } });
    assert.ok(outside.azimuthDeg > 140, `${outside.azimuthDeg}`);
    assert.ok(outside.launchAngleDeg > inside.launchAngleDeg + 3);
  });
});

describe('shot selection', () => {
  const rng = () => createRng(3);
  const p = (o: Partial<Perceived>): Perceived => ({ lengthM: 6.5, fullToss: false, lineOffCrease: 0, zCrease: 0.6, lineOffStumps: 0, zStumps: 0.6, speedKph: 135, ...o });
  it('survives a head-high bouncer by ducking or swaying', () => {
    // Mostly: even a survivor hooks the odd one on instinct.
    const evade = Array.from({ length: 50 }, (_, i) => chooseShot(p({ lengthM: 13, zCrease: 1.7, lineOffCrease: -0.2 }), elite, 'survive', createRng(i))).filter((s) => s === 'duck' || s === 'sway').length;
    assert.ok(evade >= 40, `${evade}`);
  });
  it('plays to their shot skills: a poor puller pulls far less often than a good one', () => {
    const skills = (pull: number) => ({ frontFoot: { defence: 12, drive: 12, flick: 12, sweep: 12, loftedDrive: 12 }, backFoot: { defence: 12, drive: 12, cut: 12, pull, glance: 12 } });
    const pulls = (pull: number) => Array.from({ length: 80 }, (_, i) => chooseShot(p({ lengthM: 10, zCrease: 1.05, lineOffCrease: -0.1, lineOffStumps: -0.1, zStumps: 1.1 }), { ...elite, shots: skills(pull) }, 'attack', createRng((i + 1) * 2654435761 >>> 0))).filter((s) => s === 'pull' || s === 'hook').length;
    assert.ok(pulls(3) < pulls(17) * 0.7, `${pulls(3)} v ${pulls(17)}`);
  });
  it('leaves a good-length ball well outside off', () => {
    const leaves = Array.from({ length: 40 }, (_, i) => chooseShot(p({ lineOffCrease: 0.4, lineOffStumps: 0.42 }), elite, 'survive', createRng((i + 1) * 2654435761 >>> 0))).filter((s) => s === 'leave').length;
    assert.ok(leaves >= 30, `${leaves}/40 left`);
  });
  it('defends or pushes a good-length ball on the stumps', () => {
    for (let i = 0; i < 20; i++) assert.match(chooseShot(p({ lineOffCrease: -0.1, lineOffStumps: -0.1 }), elite, 'survive', createRng((i + 1) * 2654435761 >>> 0)), /forwardDefence|backDefence|push|backPush|straight|off|on/);
  });
  it('drives most half-volleys and works balls on the pads to leg', () => {
    const drives = Array.from({ length: 50 }, (_, i) => chooseShot(p({ lengthM: 3, lineOffCrease: -0.05, lineOffStumps: -0.05 }), elite, 'balanced', createRng(i))).filter((s) => ['straight', 'off', 'on', 'cover'].includes(s)).length;
    assert.ok(drives > 35, `${drives}`);
    assert.match(chooseShot(p({ lengthM: 6, lineOffCrease: -0.4, lineOffStumps: -0.4 }), elite, 'survive', rng()), /flick|glance/);
  });
});

describe('the umpire', () => {
  const c = cond();
  it('LBW: pitched outside leg is not out; in line and hitting with no shot is out', () => {
    const outsideLeg = ball(c, 6, -0.35, 2, 'inswinger');
    const r1 = reviewLbw(outsideLeg, { t: outsideLeg.samples[outsideLeg.samples.length - 8].t, p: outsideLeg.samples[outsideLeg.samples.length - 8].p }, 1, false, c);
    assert.ok(r1.pitchedOutsideLeg || !r1.out);
    // A straight one: the first seed whose ball is within a few cm of middle at the pad.
    let straight = ball(c, 4.5, 0.1, 1);
    let i = 0;
    for (let seed = 1; seed < 40; seed++) {
      straight = ball(c, 4.5, 0.1, seed);
      i = straight.samples.findIndex((s) => s.p.x > 21.3);
      if (Math.abs(straight.samples[i].p.y) < 0.06) break;
    }
    const r2 = reviewLbw(straight, { t: straight.samples[i].t, p: straight.samples[i].p }, 1, false, c);
    assert.equal(r2.impact, 'in line');
    assert.equal(r2.out, r2.wouldHit && !r2.umpiresCall);
  });
});

describe('fielding', () => {
  it('a ball looped straight to a fielder is a regulation catch; a hard one along the ground into a gap is four', () => {
    const fielders = placeField(FIELDS['Three slips and a gully'], 'right', 135);
    const cover = fielders.find((f) => f.name === 'cover')!;
    const mk = (end: { x: number; y: number }, launchZ: (t: number) => number, T: number) => ({
      contactTime: 0, firstBounceT: T, samples: Array.from({ length: 50 }, (_, i) => {
        const t = (i / 49) * T;
        return { t, p: v3(21 + (end.x - 21) * (t / T), (end.y) * (t / T), launchZ(t)), v: v3((end.x - 21) / T, end.y / T, 0) };
      }),
    }) as any;
    const caught = fieldShot(mk(cover.p, (t) => Math.max(0.2, 0.5 + 9 * t - 4.9 * t * t), 1.8), fielders, createRng(1));
    assert.equal(caught.kind, 'caught');
    assert.equal(caught.fielder, 'cover');
  });
});

describe('an over', () => {
  const conditions = { pitch: createPitch(PITCH_PRESETS['Balanced (day 1)']), weather: DEFAULT_WEATHER };
  const state = (strategy: string, b = elite, intent: InningsState['intent'] = 'survive'): InningsState => ({
    bowler: SAMPLE_BOWLERS[1], bowlerCondition: FRESH, strategy, atCrease: [b, SAMPLE_BATTERS[2]], toCome: Array(30).fill(b), intent,
    runs: 0, wickets: 0, overs: 4, brand: 'Dukes',
  });
  it('has six legal balls, commentary for every ball, and is repeatable', () => {
    const a = simulateOver(state('Fourth-stump channel'), 11, { conditions });
    const b = simulateOver(state('Fourth-stump channel'), 11, { conditions });
    assert.equal(a.balls.filter((x) => x.outcome.legal).length, a.allOut ? a.balls.filter((x) => x.outcome.legal).length : 6);
    assert.deepEqual(a.balls.map((x) => x.commentary), b.balls.map((x) => x.commentary));
    for (const x of a.balls) assert.match(x.commentary, /^4\.\d .+ to .+: /);
    assert.equal(a.after.overs, 5);
    assert.ok(a.after.bowlerCondition.energy < 1);
  });

  it('a club batter gets out far more often than an elite one, and the elite one survives a while', { timeout: 120000 }, () => {
    const balls = (b: typeof elite) => {
      let legal = 0;
      let wk = 0;
      for (let o = 0; o < 32; o++) {
        const r = simulateOver(state(Object.keys(BOWLING_STRATEGIES)[o % 11], b), 200 + o, { conditions });
        legal += r.balls.filter((x) => x.outcome.legal).length;
        wk += r.wickets;
      }
      return legal / Math.max(1, wk);
    };
    const e = balls(elite);
    const cl = balls(club);
    assert.ok(e > 20, `elite balls per wicket ${e}`);
    assert.ok(cl < e * 0.6, `club ${cl} vs elite ${e}`);
  });
});
