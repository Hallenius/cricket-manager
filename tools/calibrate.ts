// Calibration run: simulated sessions of specialist batters against specialist
// bowlers, measured against real Test numbers. Usage:
//   node tools/calibrate.ts <firstSeed> <count> [pitch]
// Prints one JSON line of raw counts; tools/calibrate-report.ts sums them.
import {
  generatePlayer, newMatch, playNextOver, PITCH_PRESETS, DEFAULT_WEATHER, isSpin, type Team, type Archetype, type MatchState,
} from '../src/engine/index.ts';

const [first = 1, count = 4] = process.argv.slice(2, 4).map(Number);
const pitchName = process.argv[4] ?? 'Balanced (day 1)';
const SESSION = 30;

const team = (name: string, arch: Archetype[], seed: number): Team => {
  const players = arch.map((a, i) => generatePlayer(a, seed * 100 + i, { ca: 100 + ((seed * 37 + i * 11) % 41) }));
  return { name, players, captainId: players[0].id };
};

const c: Record<string, number> = {};
const inc = (k: string, n = 1) => { c[k] = (c[k] ?? 0) + n; };
const sessions: number[] = [];
const kinds: Record<string, number> = {};

for (let seed = first; seed < first + count; seed++) {
  const bat = team('Bat', ['opener', 'opener', 'anchor', 'strokeMaker', 'strokeMaker'], seed);
  const bowl = team('Bowl', ['fast', 'fastMedium', 'fastMedium', 'offSpin', 'legSpin'], seed + 5000);
  let s: MatchState = newMatch([bat, bowl], PITCH_PRESETS[pitchName], DEFAULT_WEATHER, seed * 13);
  let sessionRuns = 0;
  for (let over = 0; over < SESSION * 2; over++) {
    if (s.result || s.inningsNo === 1) s = newMatch([bat, bowl], PITCH_PRESETS[pitchName], DEFAULT_WEATHER, seed * 13 + over);
    const before = s.innings.runs;
    s = playNextOver(s, {});
    const o = s.lastOver!;
    sessionRuns += o.balls.reduce((a, b) => a + b.outcome.runs + b.outcome.extras, 0);
    void before;
    for (const b of o.balls) {
      const spin = b.delivery.release.speedKph < 110;
      const k = spin ? 'spin' : 'pace';
      inc('balls'); inc(`balls.${k}`);
      const out = b.outcome;
      const shot = b.shot.shot ?? 'none';
      inc('runs', out.runs + out.extras);
      if (!out.runs && !out.extras) inc('dots');
      if (out.runs >= 1 && out.runs <= 3) inc(`r${out.runs}`);
      if (out.boundary === 4) inc('fours');
      if (out.boundary === 6) inc('sixes');
      if (out.wicket) { inc('wkts'); inc(`wkts.${k}`); { const kk = `${k}:${out.wicket.kind}${process.env.DETAIL ? `:${shot}:${b.shot.contact}` : ""}`; kinds[kk] = (kinds[kk] ?? 0) + 1; } }
      if (shot === 'leave') { inc('leaves'); inc(`leaves.${k}`); }
      if (b.shot.contact === 'missed' && shot !== 'leave' && shot !== 'duck' && shot !== 'sway') inc('missed');
      if (b.shot.contact === 'thin edge' || b.shot.contact === 'thick edge') inc('edges');
      if (out.fielding?.kind === 'dropped') inc('drops');
      // Loose balls: half-volleys and full tosses, long hops, and wide ones.
      const bounce = b.delivery.bounces[0];
      const len = bounce?.lengthFromStumpsM ?? -1;
      const lineOff = (b.delivery.atPoppingCrease?.y ?? 0) * (b.strikerHand === 'right' ? 1 : -1);
      const loose = !bounce ? 'fullToss' : len < 3.2 && len > 1.2 ? 'halfVolley' : len > 11 && (b.delivery.atPoppingCrease?.z ?? 2) < 1.0 ? 'longHop' : lineOff > 0.6 || lineOff < -0.35 ? 'wide' : '';
      if (loose) { inc("loose"); inc(`loose.${loose}`); inc(`looseR.${loose}`, out.runs); inc(`looseS.${loose}.${shot}`); inc('looseRuns', out.runs); if (out.boundary) inc('looseBoundaries'); }
    }
    if ((over + 1) % SESSION === 0) { sessions.push(sessionRuns); sessionRuns = 0; }
  }
}

void isSpin;
console.log(JSON.stringify({ c, sessions, kinds }));
