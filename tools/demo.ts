import {
  DELIVERY_PRESETS, DEFAULT_WEATHER, PITCH_PRESETS, ballAfterOvers, createPitch, simulateDelivery,
} from '../src/engine/index.ts';

const pitch = createPitch(PITCH_PRESETS[process.argv[2] ?? 'Balanced (day 1)']);
const overs = Number(process.argv[3] ?? 0);
const ball = ballAfterOvers(overs);
const f = (n: number, d = 2) => n.toFixed(d);
for (const [name, input] of Object.entries(DELIVERY_PRESETS)) {
  const b = name.includes('Reverse') ? ballAfterOvers(Math.max(overs, 50)) : ball;
  const r = simulateDelivery(input, { pitch, weather: DEFAULT_WEATHER, ball: b }, 7);
  const bo = r.bounces[0];
  console.log(`\n${name}  el ${f(r.release.elevationDeg)}° az ${f(r.release.azimuthDeg)}°  flight ${f(r.air.flightTime, 3)}s  air loss ${f(r.air.speedLossPct, 1)}%`);
  console.log(`  air lateral ${f(r.air.totalLateralM)} m (swing ${f(r.air.swingM)}, drift ${f(r.air.driftM)})  regime ${f(r.air.regimeAtRelease)}`);
  if (bo) console.log(`  pitched ${f(bo.lengthFromStumpsM)} m (${bo.zone}) y=${f(bo.position.y)}  ${f(bo.speedInKph, 0)}→${f(bo.speedOutKph, 0)} km/h  pace ${f(bo.paceRatio)}  angle ${f(bo.incidentAngleDeg, 1)}→${f(bo.reboundAngleDeg, 1)} (${f(bo.bounceAngleRatio)})  e=${f(bo.cor)} μ=${f(bo.friction)} ${bo.gripped ? 'GRIP' : 'slide'}  seam ${f(bo.seamDeflectionDeg)}° dev ${f(bo.deviationDeg)}°`);
  if (r.atStumps) console.log(`  at stumps y=${f(r.atStumps.y)} z=${f(r.atStumps.z)} ${f(r.atStumps.speedKph, 0)} km/h ${r.atStumps.hitting ? 'HITTING' : ''}  t=${f(r.atStumps.t, 3)}`);
}
