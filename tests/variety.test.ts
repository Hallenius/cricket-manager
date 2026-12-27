import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  newSeason, heatDrainFactor, drainForDelivery, DEFAULT_PHYSICAL, FRESH, callToss, tossCoin, tossFor, aiTossCall,
  teachTrait, teachableTraits, disciplineAttrs, disciplinesFor, autoDiscipline, generatePlayer, withDevelopment, TRAITS, planDelivery, asBowler,
} from '../src/engine/index.ts';

describe('heat and humidity', () => {
  it('drains bowlers faster on hot, humid days and not on mild ones', () => {
    assert.equal(heatDrainFactor({ temperatureC: 20, humidity: 0.6 }), 1);
    const warm = heatDrainFactor({ temperatureC: 30, humidity: 0.6 });
    const steamy = heatDrainFactor({ temperatureC: 34, humidity: 0.75 });
    assert.ok(warm > 1.15 && steamy > warm && steamy <= 1.6, `${warm} ${steamy}`);
    assert.ok(heatDrainFactor({ temperatureC: 32, humidity: 0.7 }) > heatDrainFactor({ temperatureC: 32, humidity: 0.3 }));
    const mild = drainForDelivery(FRESH, DEFAULT_PHYSICAL, 140, 'stock', 0, 1).energy;
    const hot = drainForDelivery(FRESH, DEFAULT_PHYSICAL, 140, 'stock', 0, steamy).energy;
    assert.ok(hot < mild);
  });
});

describe('the toss', () => {
  const s = newSeason(5, 0);
  it('the away side wins when its call matches the coin', () => {
    for (const f of s.fixtures.slice(0, 8)) {
      const coin = tossCoin(s, f);
      assert.equal(callToss(s, f, coin).winner, 1);
      assert.equal(callToss(s, f, coin === 'heads' ? 'tails' : 'heads').winner, 0);
      assert.equal(tossFor(s, f).winner, callToss(s, f, aiTossCall(s, f)).winner);
    }
  });
});

describe('batting variety', () => {
  it('generates opener, top, middle and lower order archetypes', () => {
    for (const a of ['opener', 'topOrder', 'middleOrder', 'lowerOrder'] as const) {
      const p = generatePlayer(a, 3, { ca: 120 });
      assert.ok(Math.abs(p.ca - 120) <= 6, `${a} ${p.ca}`);
    }
    let top = 0, lower = 0;
    for (let i = 0; i < 20; i++) { top += generatePlayer('topOrder', i, { ca: 110 }).batting.technique; lower += generatePlayer('lowerOrder', i, { ca: 110 }).batting.technique; }
    assert.ok(top > lower + 20, `${top} ${lower}`);
  });
  it('has training presets for each batting position', () => {
    const p = generatePlayer('topOrder', 4, { ca: 110 });
    for (const d of ['opener', 'topOrder', 'middleOrder', 'lowerOrder'] as const) assert.ok(Object.keys(disciplineAttrs(p, d)).length >= 6, d);
  });
  it('Accumulator and Counter puncher can be taught; Maverick cannot', () => {
    const p = withDevelopment(generatePlayer('middleOrder', 7, { ca: 110 }));
    const can = teachableTraits(p);
    assert.ok(can.includes('accumulator') && can.includes('counterPuncher'));
    assert.ok(!can.includes('maverick') && TRAITS.maverick.born);
    const clean = { ...p, dev: { ...p.dev!, traits: [] } };
    assert.equal(teachTrait(clean, 'maverick', 1), clean);
    assert.ok(teachTrait(clean, 'accumulator', 1).dev!.learning);
  });
  it('some players are born mavericks', () => {
    const s = newSeason(21, 0);
    const n = s.squads.flatMap((q) => q.players).filter((p) => p.dev?.traits.includes('maverick')).length;
    assert.ok(n >= 1 && n <= 25, String(n));
  });
  it('a maverick spinner ripping it gets more turn and less control', () => {
    const p = generatePlayer('offSpin', 2, { ca: 130 });
    const b = asBowler(p);
    let turn = [0, 0], err = [0, 0];
    for (let i = 0; i < 200; i++) {
      for (const [k, ripIt] of [[0, false], [1, true]] as const) {
        const d = planDelivery(b, { type: 'stockSpin', batter: 'right', wicket: 'over', lengthM: 4.6, lineOffM: 0.1, ripIt }, i);
        turn[k] += Math.abs(d.input.spin.turnRps);
        err[k] += Math.abs(d.executed.lengthM - 4.6);
      }
    }
    assert.ok(turn[1] > turn[0] * 1.15 && err[1] > err[0], `${turn} ${err}`);
  });
});

import { newMatch, pitchRead, generateFiveAside, DEFAULT_WEATHER, PITCH_PRESETS, GROUNDS } from '../src/engine/index.ts';
describe('the captain reads the pitch', () => {
  it('rates the WACA and the Gabba as pace pitches and the SCG as not', () => {
    const teams = generateFiveAside(1);
    const read = (id: string) => pitchRead(newMatch(teams, { ...Object.values(GROUNDS).find((g) => g.id === id)!.pitch, day: 1, seed: 1 }, DEFAULT_WEATHER, 1)).pace;
    assert.ok(read('waca') > 0.4 && read('gabba') > 0.3, `${read('waca')} ${read('gabba')}`);
    assert.ok(read('scg') < 0.1);
    assert.ok(pitchRead(newMatch(teams, PITCH_PRESETS['Green seamer'], DEFAULT_WEATHER, 1)).pace > 0.2);
  });
});

import { playNextOver, type MatchState, type BattingPlan } from '../src/engine/index.ts';
describe('batting plans', () => {
  const run = (plan: BattingPlan | undefined) => {
    let off = 0, leg = 0, pulls = 0, balls = 0;
    // Four short matches: a couple of early wickets in one shouldn't decide it.
    for (let seed = 1; seed <= 4; seed++) {
      let m: MatchState = newMatch(generateFiveAside(seed), PITCH_PRESETS['Balanced (day 1)'], DEFAULT_WEATHER, seed, { managed: 0 });
      for (let o = 0; o < 20 && !m.result && m.inningsNo === 0; o++) {
        m = playNextOver(m, { batting: { plan } });
        for (const b of m.lastOver?.balls ?? []) {
          balls++;
          if (b.shot.shot === 'pull' || b.shot.shot === 'hook') pulls++;
          if (b.outcome.runs > 0) b.shot.azimuthDeg > 0 ? (off += b.outcome.runs) : (leg += b.outcome.runs);
        }
      }
    }
    return { offShare: off / (off + leg), pulls: pulls / balls };
  };
  it('scoring through one side moves the runs there, and attacking the short ball brings out the pull', () => {
    const legSide = run('legSide'), offSide = run('offSide'), none = run(undefined), short = run('attackShort');
    assert.ok(offSide.offShare > none.offShare && legSide.offShare < none.offShare, `${legSide.offShare} ${none.offShare} ${offSide.offShare}`);
    assert.ok(short.pulls > none.pulls * 1.4, `${short.pulls} ${none.pulls}`);
  });
});

import { newSeason as newSeason2, aiXI, startFixture, tossFor as tossFor2, resultFrom, milestonePoints } from '../src/engine/index.ts';
describe('milestones', () => {
  it('records every fifty, hundred and five-for, and they count toward development', () => {
    const s = newSeason2(9, 0);
    const f = s.fixtures[0];
    let m = startFixture(s, f, [aiXI(s, f, f.home), aiXI(s, f, f.away)], tossFor2(s, f));
    for (let i = 0; i < 700 && !m.result; i++) m = playNextOver(m, {});
    const ms = m.milestones ?? [];
    m.summaries.forEach((sm, k) => {
      for (const [name, c] of Object.entries(sm.card)) {
        assert.equal(ms.filter((x) => x.innings === k && x.name === name && (x.kind === 'fifty' || x.kind === 'hundred')).length, Math.floor(c.runs / 50), `${name} ${c.runs}`);
      }
      for (const [name, fg] of Object.entries(sm.figures)) assert.equal(ms.some((x) => x.innings === k && x.name === name && x.kind === 'fiveFor'), fg.wickets >= 5, name);
    });
    const r = resultFrom(m);
    const star = ms[0];
    if (star) assert.ok(milestonePoints(r, star.team as 0 | 1, star.name) >= 0.5);
  });
});

import { pitchReport } from '../src/engine/index.ts';
describe('pitch report', () => {
  it('shows the pitch drying, cracking and roughing up through a match', () => {
    const s = newSeason2(4, 0);
    const f = s.fixtures[0];
    let m = startFixture(s, f, [aiXI(s, f, f.home), aiXI(s, f, f.away)], tossFor2(s, f));
    const first = pitchReport(m);
    for (let i = 0; i < 230 && !m.result; i++) m = playNextOver(m, {});
    const later = pitchReport(m);
    assert.ok(later.day > first.day + 1.5);
    assert.ok(later.now.moisture < first.now.moisture && later.now.cracks > first.now.cracks && later.now.dust > first.now.dust);
    const rough = (r: typeof first) => Math.max(...r.ends.flatMap((e) => [e.rhOff, e.lhOff]));
    assert.ok(rough(later) > rough(first) + 0.2, `${rough(first)} ${rough(later)}`);
    assert.ok(later.summary.length > 10);
  });
});

describe('changing orders mid-over', () => {
  it('keeps the balls already bowled and applies the new orders from the next ball', () => {
    let m: MatchState = newMatch(generateFiveAside(3), PITCH_PRESETS['Balanced (day 1)'], DEFAULT_WEATHER, 3, { managed: 0 });
    for (let o = 0; o < 4; o++) m = playNextOver(m, {});
    const a = playNextOver(m, { batting: { plan: undefined } });
    const sig = (s: MatchState) => s.lastOver!.balls.map((b) => `${b.striker}:${b.shot.shot}:${b.outcome.runs}:${!!b.outcome.wicket}:${b.delivery.release.speedKph.toFixed(2)}`);
    const changed = playNextOver(m, { batting: { plan: undefined } }, [{ fromBall: 3, opts: { batting: { plan: 'attackShort', tempo: { approach: 'attacking' } } } }]);
    assert.deepEqual(sig(changed).slice(0, 3), sig(a).slice(0, 3));
    const same = playNextOver(m, { batting: { plan: undefined } }, [{ fromBall: 3, opts: { batting: { plan: undefined } } }]);
    assert.deepEqual(sig(same), sig(a));
    assert.equal(changed.innings.changes, undefined);
  });
});

import { ballReport } from '../src/engine/index.ts';
describe('ball condition', () => {
  const flagged = (preset: string, seed = 5) => {
    let m: MatchState = newMatch(generateFiveAside(5), PITCH_PRESETS[preset], { ...DEFAULT_WEATHER, humidity: 0.3 }, seed, {});
    let rev = 0, maxWear = 0, keep = false, advice = '';
    for (let i = 0; i < 70 && !m.result; i++) {
      m = playNextOver(m, {});
      const r = ballReport(m);
      if (r.state === 'Reversing') { rev++; keep ||= r.keepOld; advice = r.advice; }
      maxWear = Math.max(maxWear, r.wear);
    }
    return { rev, maxWear, keep, advice };
  };
  it('flags reverse swing only when the quicks are actually getting it, and advises keeping that ball', () => {
    // Reverse needs the old ball in the quicks' hands for a while: not every innings lasts that long, so try a few matches.
    const worn = [5, 6, 7, 8, 9, 10, 11, 12].map((seed) => flagged('Worn day 5', seed)).find((x) => x.rev > 0) ?? flagged('Worn day 5');
    const flats = [5, 6, 7].map((seed) => flagged('Flat road', seed));
    assert.ok(worn.rev > 0 && worn.keep, JSON.stringify(worn));
    assert.match(worn.advice, /Keep the old ball/);
    assert.ok(flats.every((f) => f.rev === 0));
    // At least one of them lasted long enough for the ball to get old.
    assert.ok(Math.max(...flats.map((f) => f.maxWear)) > 0.5);
  });
});

describe('all-rounder training', () => {
  it('trains the right bowling for pace and spin all-rounders', () => {
    const pace = generatePlayer('middleOrder', 11, { ca: 115, allRounder: true, bowlStyle: 'fastMedium' });
    const spin = generatePlayer('middleOrder', 12, { ca: 115, allRounder: true, bowlStyle: 'offSpin' });
    assert.ok(disciplinesFor(pace).includes('paceAllRound') && !disciplinesFor(pace).includes('spinAllRound'));
    assert.ok(disciplinesFor(spin).includes('spinAllRound') && !disciplinesFor(spin).includes('paceAllRound'));
    const pa = disciplineAttrs(pace, 'paceAllRound'), sa = disciplineAttrs(spin, 'spinAllRound');
    assert.ok(pa['bowl.seam'] && pa['bowl.pace'] && pa['bat.technique'] && !pa['bowl.flight'], JSON.stringify(pa));
    assert.ok(sa['bowl.spin'] && sa['bowl.flight'] && sa['ff.sweep'] && !sa['bowl.seam'], JSON.stringify(sa));
    if (pace.role.kind === 'allRounder') assert.equal(autoDiscipline(pace), 'paceAllRound');
    if (spin.role.kind === 'allRounder') assert.equal(autoDiscipline(spin), 'spinAllRound');
  });
});
