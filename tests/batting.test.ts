import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_WEATHER, DRIVES, PITCH_PRESETS, SAMPLE_BATTERS, SAMPLE_BOWLERS, ballAfterOvers, batCollision, bowl, createPitch,
  playDrive, v3, type DriveShot, type MatchConditions,
} from '../src/engine/index.ts';

const cond = (pitch = 'Balanced (day 1)'): MatchConditions => ({ pitch: createPitch(PITCH_PRESETS[pitch]), weather: DEFAULT_WEATHER, ball: ballAfterOvers(2) });
const elite = SAMPLE_BATTERS[0];
const lefty = SAMPLE_BATTERS[1];
const ball = (c: MatchConditions, lengthM: number, lineOffM: number, seed: number, batter: 'right' | 'left' = 'right', bowler = SAMPLE_BOWLERS[3]) =>
  bowl(bowler, { type: 'stock', batter, wicket: 'over', lengthM, lineOffM }, c, seed).result;

describe('bat-ball collision (research report targets)', () => {
  it('a 24 m/s sweet-spot hit off a 25 m/s ball exits at 33-36 m/s', () => {
    const out = batCollision(v3(25, 0, 0), v3(0, 0, 0), v3(-1, 0, 0), 24, 0);
    const s = Math.hypot(out.v.x, out.v.y, out.v.z);
    assert.ok(s > 33 && s < 36, `${s}`);
  });

  it('a firm drive (18 m/s) off a 30 m/s ball exits at about 100 km/h', () => {
    const out = batCollision(v3(30, 0, 0), v3(0, 0, 0), v3(-1, 0, 0), 18, 0);
    const kph = 3.6 * Math.hypot(out.v.x, out.v.y, out.v.z);
    assert.ok(kph > 90 && kph < 110, `${kph}`);
  });

  it('hitting near the toe is much weaker than the sweet spot', () => {
    const sweet = batCollision(v3(30, 0, 0), v3(0, 0, 0), v3(-1, 0, 0), 18, 0).v.x;
    const toe = batCollision(v3(30, 0, 0), v3(0, 0, 0), v3(-1, 0, 0), 18, -17).v.x;
    assert.ok(Math.abs(toe) < Math.abs(sweet) * 0.85);
  });
});

describe('the mock batter', () => {
  const c = cond();
  it('with no errors, every drive goes within 2° of its target direction', () => {
    const cases: [DriveShot, number, number][] = [
      ['straight', 3, 0.05], ['off', 3, 0.2], ['cover', 3.5, 0.45], ['square', 4, 0.7], ['on', 3, -0.1],
      ['backFootStraight', 8.5, 0.1], ['backFootOff', 8.5, 0.2], ['backFootCover', 8.5, 0.4],
    ];
    for (const [shot, len, line] of cases) {
      const s = playDrive(ball(c, len, line, 3), elite, c, 3, { shot, perfect: true });
      assert.equal(s.contact, 'middle', shot);
      assert.ok(Math.abs(s.azimuthDeg - DRIVES[shot].azimuthDeg) < 2, `${shot}: ${s.azimuthDeg}`);
    }
  });

  it('picks the drive from the line: straight at the stumps, cover outside off, on drive on the pads', () => {
    // Lines are at pitching; a right-armer over the wicket angles it a little wider by the crease.
    // The bowler's own execution error moves each ball a little: judge by the majority of seven.
    const most = (len: number, line: number, re: RegExp) => [1, 2, 3, 4, 5, 6, 7].filter((sd) => re.test(playDrive(ball(c, len, line, sd), elite, c, sd, { perfect: true }).shot ?? '')).length;
    assert.ok(most(3, 0.03, /^straight$/) >= 4, 'straight');
    assert.ok(most(3, 0.35, /^cover$/) >= 4, 'cover');
    assert.ok(most(3, -0.3, /^on$/) >= 4, 'on');
    assert.ok(most(9, 0.3, /^backFoot/) >= 4, 'back foot');
  });

  it('a late drive goes lower, an early one higher (chipped)', () => {
    const d = ball(c, 3, 0.4, 2);
    const late = playDrive(d, elite, c, 2, { force: { timingMs: 8, acrossCm: 0, alongCm: 0 } });
    const on = playDrive(d, elite, c, 2, { force: { timingMs: 0, acrossCm: 0, alongCm: 0 } });
    const early = playDrive(d, elite, c, 2, { force: { timingMs: -8, acrossCm: 0, alongCm: 0 } });
    assert.ok(late.launchAngleDeg < on.launchAngleDeg - 3 && early.launchAngleDeg > on.launchAngleDeg + 3);
    assert.ok(early.carryM > on.carryM);
  });

  it('a middled drive off a 130 km/h ball comes off at 85-120 km/h', () => {
    const s = playDrive(ball(c, 3, 0.4, 4), elite, c, 4, { perfect: true });
    assert.ok(s.exitSpeedKph > 85 && s.exitSpeedKph < 120, `${s.exitSpeedKph}`);
  });

  it('works for a left-hander: cover drives go to their off side (-y)', () => {
    const s = playDrive(ball(c, 3, 0.45, 5, 'left'), lefty, c, 5, { perfect: true });
    assert.equal(s.shot, 'cover');
    const end = s.samples[s.samples.length - 1].p;
    assert.ok(end.y < -5, `${end.y}`);
  });

  it('on a green seamer, good-length drives find the edge far more than half-volleys', () => {
    const g = cond('Green seamer');
    const edgeRate = (len: number) => {
      const shots = Array.from({ length: 150 }, (_, i) => playDrive(ball(g, len, 0.2, i + 1, 'right', SAMPLE_BOWLERS[1]), elite, g, i + 1));
      return shots.filter((s) => s.contact === 'thick edge' || s.contact === 'thin edge' || s.contact === 'missed').length / shots.length;
    };
    const good = edgeRate(7);
    const half = edgeRate(3);
    assert.ok(good > half * 1.8, `good ${good} vs half-volley ${half}`);
    assert.ok(good > 0.1 && good < 0.4, `good-length edge/miss rate ${good}`);
  });

  it('a club batter middles fewer than an elite one', () => {
    const rate = (b: typeof elite) => Array.from({ length: 120 }, (_, i) => playDrive(ball(c, 5, 0.2, i + 1), b, c, i + 1)).filter((s) => s.contact === 'middle').length;
    assert.ok(rate(SAMPLE_BATTERS.find((b) => b.name === 'Club batter')!) < rate(elite) - 15);
  });
});
