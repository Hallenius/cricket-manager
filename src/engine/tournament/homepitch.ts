/**
 * The manager's home pitch, and what a home pitch does for the youngsters who
 * grow up on it.
 *
 * - Before the first match of a season the manager can have the square
 *   prepared differently: the soil it's built on, how long the grass is left,
 *   how much water it gets and how much rolling. New soil means digging up the
 *   square, so it costs far more than a new recipe for the old one. A pitch
 *   stays as it was left until it's changed again.
 * - With the state's own soil and every setting where it started, the pitch is
 *   exactly the ground's usual one (grounds.ts). Every setting moves it from there,
 *   and each match still gets the season's weather and the groundsman's variation.
 * - Second XI players come up on their state's pitch: more turn brings slightly
 *   better spinners, pace and grass better quicks, a true surface better
 *   batters. What one kind gains the others give up, so no state gets more
 *   talent than another (`youthLean`).
 */
import { clamp } from '../physics/math.ts';
import { type PitchConditions, agePitch } from '../physics/pitch.ts';
import type { Lean } from '../players/generate.ts';
import { GROUNDS, type Ground } from './grounds.ts';
import { type Fixture, type Season, STATES, involves } from './shield.ts';

export type Surface = Ground['pitch'];
export type SoilId = 'black' | 'grey' | 'red' | 'loam';
/** Firmness, dust, cracks and unevenness each soil gives, prepared in an ordinary way. */
export const SOILS: Record<SoilId, { name: string; text: string; base: Pick<Surface, 'hardness' | 'dustiness' | 'cracking' | 'unevenness'> }> = {
  black: { name: 'Black clay', text: 'Bakes rock hard: pace and steep bounce, with cracks late on.', base: { hardness: 0.86, dustiness: 0.05, cracking: 0.45, unevenness: 0.2 } },
  grey: { name: 'Grey clay', text: 'True and even: the best to bat on, and it lasts.', base: { hardness: 0.64, dustiness: 0.1, cracking: 0.22, unevenness: 0.13 } },
  red: { name: 'Red clay', text: 'Good carry early, then it crumbles and turns.', base: { hardness: 0.66, dustiness: 0.34, cracking: 0.42, unevenness: 0.22 } },
  loam: { name: 'Sandy loam', text: 'Slow and low, and it breaks up into dust.', base: { hardness: 0.46, dustiness: 0.42, cracking: 0.3, unevenness: 0.28 } },
};
/** What each state's square is made of to begin with. */
const NATIVE: Record<string, SoilId> = { nsw: 'red', vic: 'grey', qld: 'black', sa: 'grey', wa: 'black', tas: 'grey' };
/** Reference grass and water for soil that isn't the state's own: less of either than this dries it out. */
const ORDINARY = { grass: 0.4, moisture: 0.3 };

/** A recipe for the square: settings are 0-1. */
export interface PitchDesign { soil: SoilId; grass: number; moisture: number; rolling: number }
export const NEW_SOIL_COST = 90;
export const RECIPE_COST = 15;

const groundOf = (team: number): Ground => GROUNDS[STATES[team].ground];
export const nativeSoil = (team: number): SoilId => NATIVE[STATES[team].id];
/** The state's usual pitch, as a recipe. */
export const usualDesign = (team: number): PitchDesign => ({ soil: nativeSoil(team), grass: groundOf(team).pitch.grassCover, moisture: groundOf(team).pitch.moisture, rolling: 0.5 });

/** The surface a recipe produces at a state's ground. */
export function surfaceFrom(team: number, d: PitchDesign): Surface {
  const usual = groundOf(team).pitch, own = d.soil === nativeSoil(team);
  const base = own ? usual : { ...usual, ...SOILS[d.soil].base };
  const ref = own ? { grass: usual.grassCover, moisture: usual.moisture } : ORDINARY;
  const roll = d.rolling - 0.5;
  // Drier and barer than usual: it breaks up sooner. More of either holds it together.
  const dry = ref.moisture - d.moisture, bare = ref.grass - d.grass;
  const v = (x: number) => clamp(x, 0.02, 0.98);
  return {
    ...base,
    grassCover: v(d.grass), moisture: v(d.moisture),
    hardness: v(base.hardness + 0.3 * roll + 0.12 * dry),
    dustiness: v(base.dustiness + 0.3 * dry + 0.22 * bare - 0.12 * roll),
    cracking: v(base.cracking + 0.35 * dry + 0.1 * roll),
    unevenness: v(base.unevenness - 0.18 * roll + 0.08 * dry),
  };
}
export const designOf = (s: Season): PitchDesign => s.finance?.pitch ?? usualDesign(s.managed);
/** The surface at a state's home ground this season. */
export const homeSurface = (s: Season, team: number): Surface => (team === s.managed && s.finance?.pitch ? surfaceFrom(team, s.finance.pitch) : groundOf(team).pitch);
/** A fixture's ground, with the manager's own pitch if it's played on it. */
export function groundFor(s: Season, f: Fixture): Ground {
  const g = GROUNDS[f.ground];
  return !f.test && f.home === s.managed && s.finance?.pitch && STATES[f.home]?.ground === f.ground ? { ...g, pitch: homeSurface(s, f.home) } : g;
}

/** The square is only touched before the season: until the manager's side has played. */
export const pitchOpen = (s: Season): boolean => !!s.finance && s.champion === undefined && !s.fixtures.some((f) => f.result && involves(f, s.managed));
const same = (a: number, b: number) => Math.abs(a - b) < 0.005;
/** What it costs to go from this season's pitch to a new recipe. */
export function pitchCost(s: Season, d: PitchDesign): number {
  const now = designOf(s);
  return (d.soil === now.soil ? 0 : NEW_SOIL_COST) + (same(d.grass, now.grass) && same(d.moisture, now.moisture) && same(d.rolling, now.rolling) ? 0 : RECIPE_COST);
}

/** How a surface plays, 0-1, for the pitch editor. */
export interface PitchFeel { pace: number; seam: number; spin: number; batting: number }
export function pitchFeel(p: Surface): PitchFeel {
  const at = (day: number) => agePitch({ ...p, day, seed: 1 } as PitchConditions);
  const one = at(1), four = at(4);
  const u = (x: number, lo: number, hi: number) => clamp((x - lo) / (hi - lo), 0, 1);
  const pace = u(one.baseCor, 0.46, 0.68), seam = u(one.seamTiltSigmaDeg, 0.3, 0.95);
  const spin = u(0.4 * one.baseFriction + 0.6 * four.baseFriction, 0.32, 0.56);
  const uneven = u(0.5 * (one.corJitter + four.corJitter), 0.025, 0.075);
  return { pace, seam, spin, batting: clamp(1.05 - 0.5 * seam - 0.35 * spin - 0.45 * uneven, 0, 1) };
}

// ---------------------------------------------------------------- the youngsters who grow up on it
export type YouthKind = 'batter' | 'pace' | 'spin';
export interface YouthLean {
  /** Ability and potential points for a youngster of each kind (about -4 to +4). */
  boost: Record<YouthKind, number>;
  /** What the quicks here learn: bounce on a hard deck, movement on a green one. */
  quick: Lean;
  /** Chance that a pace bowler comes through as an out-and-out quick. */
  fast: number;
}
/** How much a surface favours each kind, against the six states' usual pitches (mean and spread of each). */
const FAVOURS: Record<YouthKind, { of: (p: Surface) => number; mean: number; sd: number; share: number }> = {
  batter: { of: (p) => 1 - 0.6 * p.grassCover - 0.8 * p.unevenness - 0.4 * p.moisture, mean: 0.44, sd: 0.18, share: 0.5 },
  pace: { of: (p) => 0.5 * p.grassCover + 0.5 * p.hardness + 0.2 * p.moisture, mean: 0.645, sd: 0.115, share: 0.35 },
  spin: { of: (p) => p.dustiness + 0.3 * p.rightArmFootmarks, mean: 0.27, sd: 0.125, share: 0.15 },
};
const YOUTH_KINDS: YouthKind[] = ['batter', 'pace', 'spin'];
/** Points for each standard deviation a pitch is from the league's average. */
const YOUTH_POINTS = 2.5;
export function youthLean(p: Surface): YouthLean {
  const z = YOUTH_KINDS.map((k) => clamp((FAVOURS[k].of(p) - FAVOURS[k].mean) / FAVOURS[k].sd, -1.8, 1.8));
  const mean = YOUTH_KINDS.reduce((n, k, i) => n + FAVOURS[k].share * z[i], 0);
  const boost = Object.fromEntries(YOUTH_KINDS.map((k, i) => [k, clamp((z[i] - mean) * YOUTH_POINTS, -4, 4)])) as Record<YouthKind, number>;
  const hard = clamp((p.hardness - 0.65) / 0.25, 0, 1), green = clamp((p.grassCover - 0.4) / 0.35, 0, 1);
  return { boost, quick: { bounce: hard, bouncer: hard, seam: green, outswing: green }, fast: 0.15 + 0.35 * hard };
}
