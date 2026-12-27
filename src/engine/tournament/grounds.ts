import { clamp } from '../physics/math.ts';
import type { PitchConditions } from '../physics/pitch.ts';
import { createRng, deriveSeed } from '../physics/rng.ts';
import type { Weather } from '../physics/weather.ts';
import type { Rope } from '../match/rope.ts';
import { heatDrainFactor } from '../bowling/stamina.ts';

/**
 * Home grounds of the six states, each with a typical pitch and a climate.
 *
 * Climate: average maximum temperature and 3 pm relative humidity by month
 * for the season (October to March), roughly from Bureau of Meteorology
 * long-term averages, plus typical cloud and afternoon wind. Each match draws
 * its own weather from these, day by day and session by session, so most
 * Perth Tests are hot with the Fremantle Doctor in the afternoon and Hobart is
 * often cool and cloudy, but any day can surprise.
 */
export interface Climate {
  /** Average max temperature (°C), October..March. */
  maxC: [number, number, number, number, number, number];
  /** 3 pm relative humidity (0..1), October..March. */
  rh3pm: [number, number, number, number, number, number];
  /** Typical cloud cover (0..1). */
  cloud: number;
  /** Typical afternoon wind (m/s). */
  windMs: number;
  /** Afternoon sea breeze that strengthens after lunch (Perth's Fremantle Doctor). */
  seaBreeze?: number;
  /** Direction the afternoon wind usually blows toward, relative to the pitch (degrees, engine convention). */
  windToDeg: number;
  pressureHpa: number;
}

export interface Ground {
  id: string;
  name: string;
  city: string;
  /** The pitch it usually produces. */
  pitch: Omit<PitchConditions, 'day' | 'seed'>;
  /** Distance from the middle of the pitch to the rope (m): see ROPES. */
  rope: Rope;
  /** One line for the pitch report. */
  character: string;
  climate: Climate;
  /** Hosts day-night matches: the usual start, and sunset by month, October..March (hours, local time). */
  lights?: { start: number; sunset: [number, number, number, number, number, number] };
}

/**
 * How far it is from the middle of the pitch to the rope, straight and square
 * (m), to the nearest metre or so, from cricketboundary.com (CC BY-NC 4.0).
 * Adelaide and the WACA are the ground staff's figures and the MCG is from a
 * Test broadcast; most others were measured off satellite pictures (give or
 * take 2 m). The SCG, Gabba and Lord's are published to the fence, so the
 * rope is taken as 4.5 m inside it, as Adelaide's is for Tests. Ropes move a
 * little from match to match. The P. Sara Oval has no figures: it plays as a
 * round 65 m ground.
 */
const ROPES: Record<string, [straight: number, square: number]> = {
  scg: [73, 63.5], junction: [69, 66], gabba: [70.5, 80.8], adelaide: [80, 62], waca: [62, 75], bellerive: [81, 60],
  perth: [70.5, 76.5], mcg: [65, 81],
  mumbai: [65, 71], chennai: [65, 71], kolkata: [71, 66], ahmedabad: [66, 68.5], nagpur: [71, 77], guwahati: [67, 67], ranchi: [69, 69],
  lords: [74.3, 61.2], nottingham: [67.5, 63.5], leeds: [66, 65], theoval: [71.5, 72.5], birmingham: [64, 70], southampton: [76, 73],
  centurion: [67, 57], johannesburg: [74, 64.5], capetown: [75, 71], durban: [66, 57],
  wellington: [73, 73.5], christchurch: [70.5, 74], hamilton: [60.6, 64.8], tauranga: [68, 68],
  karachi: [77, 69], lahore: [67, 72], rawalpindi: [75, 74], multan: [63, 62],
  galle: [79, 71], colombo: [68, 69], kandy: [64, 58],
  bridgetown: [68.5, 68], kingston: [57, 63], portofspain: [70, 68], northsound: [66, 68],
};
const ropeOf = (id: string): Rope => { const [straight, square] = ROPES[id] ?? [65, 65]; return { straight, square }; };

const STATE_GROUNDS: Record<string, Ground> = {
  scg: {
    lights: { start: 14, sunset: [19.1, 19.55, 20, 20.15, 19.8, 19.2] },
    id: 'scg', name: 'Sydney Cricket Ground', city: 'Sydney', rope: ropeOf('scg'),
    character: 'Good for batting early, with turn for the spinners as it wears.',
    pitch: { hardness: 0.6, moisture: 0.3, grassCover: 0.35, dustiness: 0.25, cracking: 0.35, unevenness: 0.2, rightArmFootmarks: 0.6, leftArmFootmarks: 0.3 },
    climate: { maxC: [22.4, 24.0, 25.2, 26.0, 25.8, 24.7], rh3pm: [0.56, 0.6, 0.61, 0.62, 0.64, 0.62], cloud: 0.45, windMs: 5, windToDeg: 200, pressureHpa: 1014 },
  },
  junction: {
    id: 'junction', name: 'Junction Oval', city: 'Melbourne', rope: ropeOf('junction'),
    character: 'True and even: a little help for the seamers on day one, then a good batting surface.',
    pitch: { hardness: 0.6, moisture: 0.35, grassCover: 0.45, dustiness: 0.1, cracking: 0.25, unevenness: 0.15, rightArmFootmarks: 0.5, leftArmFootmarks: 0.25 },
    climate: { maxC: [19.6, 22.0, 24.2, 26.4, 26.3, 24.1], rh3pm: [0.53, 0.52, 0.48, 0.46, 0.48, 0.51], cloud: 0.55, windMs: 5.5, windToDeg: 150, pressureHpa: 1015 },
  },
  gabba: {
    lights: { start: 14, sunset: [17.8, 18.25, 18.65, 18.8, 18.55, 18.1] },
    id: 'gabba', name: 'The Gabba', city: 'Brisbane', rope: ropeOf('gabba'),
    character: 'Pace and bounce, often a green tinge: the quicks love it, especially when it\u2019s humid.',
    pitch: { hardness: 0.78, moisture: 0.45, grassCover: 0.6, dustiness: 0.05, cracking: 0.25, unevenness: 0.2, rightArmFootmarks: 0.4, leftArmFootmarks: 0.2 },
    climate: { maxC: [26.8, 28.2, 29.1, 30.0, 29.6, 28.6], rh3pm: [0.52, 0.56, 0.58, 0.6, 0.62, 0.6], cloud: 0.5, windMs: 4, windToDeg: 300, pressureHpa: 1013 },
  },
  adelaide: {
    lights: { start: 14.5, sunset: [19.4, 19.9, 20.4, 20.5, 20.2, 19.55] },
    id: 'adelaide', name: 'Adelaide Oval', city: 'Adelaide', rope: ropeOf('adelaide'),
    character: 'Flat and hard-baked under a dry heat: big runs, and the spinners come in late.',
    pitch: { hardness: 0.68, moisture: 0.18, grassCover: 0.25, dustiness: 0.25, cracking: 0.45, unevenness: 0.15, rightArmFootmarks: 0.6, leftArmFootmarks: 0.3 },
    climate: { maxC: [22.4, 25.3, 27.4, 29.4, 29.5, 26.4], rh3pm: [0.42, 0.36, 0.33, 0.32, 0.33, 0.37], cloud: 0.32, windMs: 4.5, windToDeg: 30, pressureHpa: 1015 },
  },
  waca: {
    lights: { start: 13.5, sunset: [18.4, 18.85, 19.25, 19.4, 19.1, 18.5] },
    id: 'waca', name: 'WACA Ground', city: 'Perth', rope: ropeOf('waca'),
    character: 'Hard, fast and bouncy, with cracks opening up: the Fremantle Doctor blows in the afternoon.',
    pitch: { hardness: 0.95, moisture: 0.14, grassCover: 0.4, dustiness: 0.05, cracking: 0.6, unevenness: 0.2, rightArmFootmarks: 0.4, leftArmFootmarks: 0.2 },
    climate: { maxC: [22.4, 25.6, 28.6, 31.2, 31.6, 29.6], rh3pm: [0.46, 0.41, 0.38, 0.36, 0.37, 0.4], cloud: 0.25, windMs: 4, seaBreeze: 4.5, windToDeg: 60, pressureHpa: 1013 },
  },
  bellerive: {
    lights: { start: 14, sunset: [19.4, 20.1, 20.75, 20.8, 20.3, 19.5] },
    id: 'bellerive', name: 'Bellerive Oval', city: 'Hobart', rope: ropeOf('bellerive'),
    character: 'Green and seaming under cool, cloudy skies: a bowlers\u2019 ground early in the season.',
    pitch: { hardness: 0.55, moisture: 0.55, grassCover: 0.75, dustiness: 0.05, cracking: 0.2, unevenness: 0.25, rightArmFootmarks: 0.4, leftArmFootmarks: 0.2 },
    climate: { maxC: [17.3, 19.0, 20.8, 21.9, 21.8, 20.3], rh3pm: [0.53, 0.53, 0.53, 0.52, 0.54, 0.56], cloud: 0.6, windMs: 6, windToDeg: 250, pressureHpa: 1012 },
  },
};

type Surface = [hardness: number, moisture: number, grass: number, dust: number, cracks: number, uneven: number];
/** An overseas Test ground. It is only played on in one part of the year, so one temperature and humidity will do. */
const testGround = (id: string, name: string, city: string, character: string, s: Surface, maxC: number, rh: number, cloud: number, windMs: number, pressureHpa = 1012): Ground => ({
  id, name, city, character, rope: ropeOf(id),
  pitch: { hardness: s[0], moisture: s[1], grassCover: s[2], dustiness: s[3], cracking: s[4], unevenness: s[5], rightArmFootmarks: 0.55, leftArmFootmarks: 0.28 },
  climate: { maxC: [maxC, maxC, maxC, maxC, maxC, maxC], rh3pm: [rh, rh, rh, rh, rh, rh], cloud, windMs, windToDeg: 200, pressureHpa },
});

/** Where Tests are played: the big Australian grounds the Shield doesn't use, and four or more in each other country. */
const TEST_GROUNDS: Ground[] = [
  { ...STATE_GROUNDS.waca, id: 'perth', name: 'Perth Stadium', rope: ropeOf('perth'), character: 'Hard, fast and bouncy, with cracks opening up as the match goes on.' },
  {
    ...STATE_GROUNDS.junction, id: 'mcg', name: 'Melbourne Cricket Ground', rope: ropeOf('mcg'),
    character: 'Grass for the seamers on day one, then true and slow.',
    pitch: { ...STATE_GROUNDS.junction.pitch, moisture: 0.4, grassCover: 0.52 },
    lights: { start: 14, sunset: [19.5, 20, 20.6, 20.7, 20.3, 19.6] },
  },
  testGround('mumbai', 'Wankhede Stadium', 'Mumbai', 'Red soil: true bounce early, then sharp turn.', [0.68, 0.25, 0.2, 0.42, 0.4, 0.25], 31, 0.5, 0.15, 4),
  testGround('chennai', 'M. A. Chidambaram Stadium', 'Chennai', 'Dry and dusty: the spinners are in the game by the second day.', [0.58, 0.2, 0.12, 0.5, 0.45, 0.3], 31, 0.6, 0.25, 4),
  testGround('kolkata', 'Eden Gardens', 'Kolkata', 'Good for batting, with a bit in it for the quicks in the mornings.', [0.6, 0.35, 0.35, 0.3, 0.3, 0.2], 30, 0.45, 0.2, 3),
  testGround('ahmedabad', 'Narendra Modi Stadium', 'Ahmedabad', 'Hot and flat, taking turn as it dries.', [0.6, 0.18, 0.18, 0.4, 0.4, 0.22], 34, 0.25, 0.08, 3.5),
  testGround('nagpur', 'Vidarbha Cricket Association Stadium', 'Nagpur', 'Dry at both ends: slow turn from the first day.', [0.56, 0.2, 0.14, 0.5, 0.42, 0.3], 30, 0.35, 0.12, 2.5),
  testGround('guwahati', 'Barsapara Stadium', 'Guwahati', 'Red soil with some carry, and turn from day three.', [0.62, 0.3, 0.28, 0.36, 0.35, 0.22], 26, 0.55, 0.25, 2),
  testGround('ranchi', 'JSCA International Stadium', 'Ranchi', 'Low and slow, with cracks for the spinners to aim at.', [0.52, 0.22, 0.16, 0.48, 0.48, 0.34], 27, 0.38, 0.15, 2.5),
  testGround('lords', 'Lord\u2019s', 'London', 'Movement up the slope when the clouds are over, runs when the sun is out.', [0.58, 0.42, 0.58, 0.08, 0.2, 0.2], 21, 0.58, 0.6, 4.5),
  testGround('nottingham', 'Trent Bridge', 'Nottingham', 'The home of swing bowling.', [0.55, 0.45, 0.6, 0.05, 0.18, 0.18], 20, 0.62, 0.65, 4),
  testGround('leeds', 'Headingley', 'Leeds', 'Look up, not down: hard work under cloud, a joy under the sun.', [0.55, 0.48, 0.6, 0.05, 0.22, 0.25], 20, 0.64, 0.68, 4.5),
  testGround('theoval', 'The Oval', 'London', 'The best batting pitch in the country, with pace and late turn.', [0.68, 0.3, 0.4, 0.18, 0.28, 0.15], 23, 0.52, 0.5, 4),
  testGround('birmingham', 'Edgbaston', 'Birmingham', 'The loudest ground in England. Swings early, then flattens out.', [0.6, 0.4, 0.5, 0.1, 0.2, 0.18], 21, 0.58, 0.6, 4),
  testGround('southampton', 'Rose Bowl', 'Southampton', 'Sea air for the swing bowlers, and a true surface once it dries.', [0.6, 0.42, 0.52, 0.12, 0.2, 0.18], 21, 0.66, 0.55, 5),
  testGround('centurion', 'Centurion Park', 'Centurion', 'Pace, seam and bounce that gets less even by the day.', [0.8, 0.38, 0.6, 0.08, 0.5, 0.35], 28, 0.45, 0.35, 3, 1016),
  testGround('johannesburg', 'Wanderers Stadium', 'Johannesburg', 'The Bullring: quick, bouncy and hard work for batters.', [0.82, 0.38, 0.6, 0.05, 0.45, 0.32], 25, 0.5, 0.4, 3.5, 1016),
  testGround('capetown', 'Newlands', 'Cape Town', 'Seam early under the mountain, and turn late.', [0.66, 0.35, 0.45, 0.2, 0.3, 0.25], 26, 0.52, 0.25, 6),
  testGround('durban', 'Kingsmead', 'Durban', 'Humid, with swing when the tide is in. Slower than the highveld.', [0.62, 0.42, 0.48, 0.18, 0.28, 0.25], 28, 0.72, 0.5, 5),
  testGround('wellington', 'Basin Reserve', 'Wellington', 'Green, and very windy.', [0.6, 0.48, 0.68, 0.05, 0.15, 0.18], 20, 0.66, 0.55, 8),
  testGround('christchurch', 'Hagley Oval', 'Christchurch', 'A green carpet that seams all day.', [0.62, 0.46, 0.68, 0.05, 0.15, 0.18], 21, 0.55, 0.5, 5.5),
  testGround('hamilton', 'Seddon Park', 'Hamilton', 'Slower and truer than it looks, with some swing.', [0.55, 0.42, 0.5, 0.12, 0.2, 0.15], 24, 0.58, 0.45, 4),
  testGround('tauranga', 'Bay Oval', 'Tauranga', 'The best batting pitch in the country, and it takes some turn.', [0.6, 0.38, 0.42, 0.18, 0.25, 0.15], 23, 0.64, 0.4, 5.5),
  testGround('karachi', 'National Stadium', 'Karachi', 'Flat and dry: reverse swing and spin.', [0.62, 0.15, 0.12, 0.38, 0.38, 0.2], 28, 0.42, 0.1, 5),
  testGround('lahore', 'Gaddafi Stadium', 'Lahore', 'Slow and low, and good for batting.', [0.55, 0.22, 0.15, 0.35, 0.35, 0.25], 24, 0.45, 0.25, 2.5),
  testGround('rawalpindi', 'Rawalpindi Cricket Stadium', 'Rawalpindi', 'Runs, runs and more runs.', [0.65, 0.25, 0.25, 0.25, 0.3, 0.15], 21, 0.48, 0.35, 3),
  testGround('multan', 'Multan Cricket Stadium', 'Multan', 'Baked and bare: flat for two days, then it spins.', [0.6, 0.12, 0.08, 0.48, 0.45, 0.28], 26, 0.35, 0.08, 2.5),
  testGround('galle', 'Galle International Stadium', 'Galle', 'Turns from the first morning.', [0.55, 0.2, 0.1, 0.55, 0.45, 0.32], 30, 0.7, 0.35, 5),
  testGround('colombo', 'Sinhalese Sports Club', 'Colombo', 'A batting ground that takes turn late.', [0.6, 0.25, 0.2, 0.35, 0.32, 0.18], 31, 0.65, 0.35, 4),
  testGround('kandy', 'Pallekele Stadium', 'Kandy', 'Some carry for the seamers in the hills, then spin.', [0.6, 0.35, 0.35, 0.32, 0.3, 0.22], 29, 0.6, 0.45, 2.5),
  testGround('psara', 'P. Sara Oval', 'Colombo', 'Some bounce for everyone, and turn all the way through.', [0.62, 0.28, 0.22, 0.42, 0.35, 0.24], 31, 0.66, 0.35, 4),
  testGround('bridgetown', 'Kensington Oval', 'Bridgetown', 'The quickest pitch in the Caribbean.', [0.76, 0.32, 0.48, 0.12, 0.35, 0.28], 30, 0.66, 0.35, 7),
  testGround('kingston', 'Sabina Park', 'Kingston', 'Hard and shiny: pace on, and uneven later.', [0.78, 0.25, 0.35, 0.15, 0.42, 0.32], 32, 0.62, 0.35, 6),
  testGround('portofspain', 'Queen\u2019s Park Oval', 'Port of Spain', 'Slower, with turn for the spinners.', [0.55, 0.3, 0.28, 0.32, 0.32, 0.25], 32, 0.65, 0.45, 4.5),
  testGround('northsound', 'Sir Vivian Richards Stadium', 'North Sound', 'Slow and even, with help for the seamers in the sea breeze.', [0.6, 0.34, 0.45, 0.15, 0.25, 0.2], 30, 0.68, 0.4, 7),
];

/** Every ground, by id. */
export const GROUNDS: Record<string, Ground> = { ...STATE_GROUNDS, ...Object.fromEntries(TEST_GROUNDS.map((g) => [g.id, g])) };

/** Start of play and sunset for a day-night match here, if the ground hosts them. */
export const dayNightAt = (g: Ground, month: number): { start: number; sunset: number } | undefined =>
  g.lights && { start: g.lights.start, sunset: g.lights.sunset[monthIndex(month)] };
/** "2.30 pm" from 14.5. */
export function clockText(hours: number): string {
  const min = Math.round(hours * 60), h = Math.floor(min / 60), m = min % 60;
  return `${h % 12 || 12}${m ? `.${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'am' : 'pm'}`;
}

const monthIndex = (month: number) => clamp(month >= 10 ? month - 10 : month + 2, 0, 5);

/**
 * Extra grass left on a day-night Test pitch so that the pink ball doesn't get
 * scuffed. Shield pitches get none: in 2024-25 its pink-ball matches were as
 * high-scoring as the rest.
 */
export const PINK_TEST_GRASS = 0.14;

/**
 * The pitch prepared for a match: the ground's usual surface with the
 * groundsman's variation, greener and damper early in the season, drier later.
 */
export function preparePitch(g: Ground, month: number, seed: number, extraGrass = 0): PitchConditions {
  const rng = createRng(deriveSeed(seed, `pitch-${g.id}`));
  const m = monthIndex(month);
  const early = 1 - m / 5; // 1 in October, 0 in March
  const v = (x: number, sd: number) => clamp(x + rng.gauss() * sd, 0.02, 0.98);
  const p = { ...g.pitch, grassCover: g.pitch.grassCover + extraGrass, moisture: g.pitch.moisture + extraGrass * 0.2 };
  return {
    hardness: v(p.hardness - 0.05 * early, 0.05),
    moisture: v(p.moisture + 0.1 * early - 0.05, 0.07),
    grassCover: v(p.grassCover + 0.12 * early - 0.05, 0.1),
    dustiness: v(p.dustiness - 0.05 * early + 0.03, 0.05),
    cracking: v(p.cracking, 0.07),
    unevenness: v(p.unevenness, 0.05),
    rightArmFootmarks: p.rightArmFootmarks, leftArmFootmarks: p.leftArmFootmarks,
    day: 1, seed: (seed >>> 0) % 100000,
  };
}

/**
 * Weather for every session of a match (3 a day). Each day is warm or cool,
 * clear or cloudy around the month's average, with some persistence from day
 * to day; mornings are cooler and more humid than the afternoon. In a
 * day-night match the first session is the hottest, and the last is cool, still and damp.
 */
export function weatherPlan(g: Ground, month: number, days: number, seed: number, dayNight = false): Weather[] {
  const cooler = dayNight ? [0, 2, 6.5] : [4, 1, 0], damper = dayNight ? [0, 0.04, 0.12] : [0.15, 0.05, 0];
  const windy = dayNight ? [1, 0.9, 0.6] : [0.7, 0.9, 1], breezy = dayNight ? [0.8, 1, 0.4] : [0, 0.6, 1];
  const rng = createRng(deriveSeed(seed, `weather-${g.id}`));
  const c = g.climate;
  const m = monthIndex(month);
  const out: Weather[] = [];
  let tempAnom = rng.gauss() * 2.5;
  let cloudAnom = rng.gauss() * 0.25;
  for (let d = 0; d < days; d++) {
    tempAnom = 0.6 * tempAnom + rng.gauss() * 2.5;
    cloudAnom = 0.5 * cloudAnom + rng.gauss() * 0.25;
    const max = c.maxC[m] + tempAnom;
    const cloud = clamp(c.cloud + cloudAnom, 0, 1);
    const windDir = c.windToDeg + rng.gauss() * 35;
    const windBase = Math.max(0.5, c.windMs + rng.gauss() * 1.5);
    for (let sess = 0; sess < 3; sess++) {
      // Morning cooler and damper; cloud keeps it cooler and more humid.
      const t = max - cooler[sess] - 2.5 * cloud;
      const rh = clamp(c.rh3pm[m] + damper[sess] + 0.15 * (cloud - c.cloud) - 0.015 * (t - c.maxC[m]), 0.15, 0.98);
      const breeze = c.seaBreeze ? c.seaBreeze * breezy[sess] : 0;
      out.push({
        temperatureC: Math.round(t * 10) / 10,
        humidity: Math.round(rh * 100) / 100,
        pressureHpa: c.pressureHpa + rng.gauss() * 4 - 6 * (cloud - 0.5),
        cloudCover: Math.round(clamp(cloud + rng.gauss() * 0.1, 0, 1) * 100) / 100,
        windSpeedMs: Math.round((windBase * windy[sess] + breeze) * 10) / 10,
        windToDeg: Math.round(c.seaBreeze && sess > 0 ? c.windToDeg + rng.gauss() * 15 : windDir),
      });
    }
  }
  return out;
}

/** "Hot and sunny, 31°C, a strong breeze" for the forecast. */
export function describeWeather(w: Weather): string {
  const sky = w.cloudCover > 0.75 ? 'Overcast' : w.light === 'night' ? (w.cloudCover > 0.45 ? 'Some cloud' : 'Clear night')
    : w.cloudCover > 0.45 ? 'Cloudy periods' : w.light === 'twilight' ? 'Clear dusk' : w.cloudCover > 0.2 ? 'Mostly sunny' : 'Sunny';
  const wind = w.windSpeedMs > 8 ? 'strong wind' : w.windSpeedMs > 5 ? 'fresh breeze' : w.windSpeedMs > 2.5 ? 'light breeze' : 'still';
  const heat = heatDrainFactor(w);
  const tiring = heat >= 1.3 ? ', bowlers tire much faster' : heat >= 1.1 ? ', bowlers tire faster' : '';
  return `${sky}, ${Math.round(w.temperatureC)}°C, humidity ${Math.round(w.humidity * 100)}%, ${wind}${tiring}`;
}

/** What the pitch looks like, for the pre-match report. */
export function describePitch(p: PitchConditions): string {
  const bits: string[] = [];
  bits.push(p.grassCover > 0.6 ? 'a green covering' : p.grassCover > 0.35 ? 'a light covering of grass' : 'very little grass');
  bits.push(p.hardness > 0.85 ? 'rock hard' : p.hardness > 0.65 ? 'firm' : 'on the softer side');
  if (p.moisture > 0.45) bits.push('some moisture in it');
  if (p.dustiness > 0.3) bits.push('dry and dusty');
  if (p.cracking > 0.5) bits.push('likely to crack');
  return bits.join(', ');
}
