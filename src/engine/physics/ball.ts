import { clamp } from './math.ts';

/**
 * Surface state of the ball. Everything is normalised 0..1 so the aero and
 * bounce models can read it directly.
 */
export interface BallCondition {
  oversBowled: number;
  /** Factory lacquer remaining (1 = brand new). */
  lacquer: number;
  /** Seam height/sharpness: 1 = new Kookaburra, 1.2 = new Dukes, ~0.5 = flattened. */
  seamProminence: number;
  /** Roughness of the side the fielders keep polished. */
  shinySideRoughness: number;
  /** Roughness of the side left to scuff. */
  roughSideRoughness: number;
  /** Ball hardness (1 = new). Softer balls bounce less and come off slower. */
  hardness: number;
  /**
   * How far reverse swing is available (0..1): only a very old ball, scuffed
   * on a dry, abrasive surface, gets there. Default 1 (the physics alone).
   */
  reverseReady?: number;
  /** Friction off the pitch against an ordinary dry ball (default 1). Below 1 it skids on and turns less. */
  grip?: number;
}

export type BallBrand = 'Dukes' | 'Kookaburra' | 'SG';

/** Brand differences (tuning values from the research report). */
export const BALL_BRANDS: Record<BallBrand, { seamStart: number; seamDecayPerOver: number; lacquerLifeOvers: number }> = {
  // Hand-stitched, proud seam that lasts: swings and seams through the innings.
  Dukes: { seamStart: 1.2, seamDecayPerOver: 0.004, lacquerLifeOvers: 9 },
  // Hand-stitched thick seam, moderate swing life.
  SG: { seamStart: 1.1, seamDecayPerOver: 0.005, lacquerLifeOvers: 6 },
  // Machine-stitched outer rows, flatter seam, swing for ~20 overs.
  Kookaburra: { seamStart: 1.0, seamDecayPerOver: 0.012, lacquerLifeOvers: 5 },
};

/**
 * The pink ball of day-night Tests, whoever makes it. Its colour coat is
 * finished with extra lacquer, so it shines and swings for longer, scuffs
 * more slowly (hardly any reverse swing) and skids on for the spinners. Players
 * also find it goes soft sooner. The sizes are tuning values, set against
 * scores in real day-night Tests.
 */
export const PINK_BALL = { lacquerLife: 1.8, scuffing: 0.7, softening: 1.15, grip: 0.92, seam: 1.35 };

export interface WearContext {
  brand: BallBrand;
  /** How abrasive the pitch surface is (dry, dusty, cracked = high). 0..1 */
  pitchAbrasion: number;
  /** Dry, bare outfields scuff the ball faster. 0..1 */
  outfieldAbrasion: number;
  /** How well the fielding side maintains one shiny side. 0..1 */
  polishing: number;
  pink?: boolean;
}

export const DEFAULT_WEAR: WearContext = { brand: 'Kookaburra', pitchAbrasion: 0.4, outfieldAbrasion: 0.4, polishing: 0.7 };

/**
 * Ball condition after a number of overs. Simple exponential wear curves:
 * lacquer is mostly gone after ~15 overs, the seam flattens and the rough
 * side scuffs faster on abrasive surfaces. Tunable from the research report.
 */
export function ballAfterOvers(overs: number, ctx: WearContext = DEFAULT_WEAR): BallCondition {
  const o = Math.max(0, overs);
  const abr = 0.5 + 0.8 * ctx.pitchAbrasion + 0.5 * ctx.outfieldAbrasion; // ~0.5..1.8
  const brand = BALL_BRANDS[ctx.brand];
  const pink = ctx.pink ? PINK_BALL : { lacquerLife: 1, scuffing: 1, softening: 1, grip: undefined, seam: 1 };
  const lacquer = Math.exp(-o / (brand.lacquerLifeOvers * pink.lacquerLife));
  const seamProminence = Math.max(0.5, brand.seamStart * pink.seam * (1 - brand.seamDecayPerOver * o * abr));
  const roughSide = clamp(1 - Math.exp((-o * abr * pink.scuffing) / 28), 0, 1);
  // Polishing keeps one side smoother, but it still wears a little.
  const shinySide = clamp(roughSide * (1 - 0.75 * ctx.polishing), 0, 1);
  const hardness = 0.55 + 0.45 * Math.exp((-o * (0.6 + 0.4 * abr) * pink.softening) / 45);
  return {
    oversBowled: o,
    lacquer,
    seamProminence,
    shinySideRoughness: shinySide,
    roughSideRoughness: roughSide,
    hardness,
    // Reverse swing needs one side really scuffed (a very old ball) and a dry, abrasive square to do it.
    reverseReady: smooth(0.85, 0.96, roughSide) * smooth(0.45, 0.8, ctx.pitchAbrasion),
    ...(pink.grip ? { grip: pink.grip } : {}),
  };
}
const smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

export const NEW_BALL: BallCondition = ballAfterOvers(0);

export const meanRoughness = (b: BallCondition): number =>
  (b.shinySideRoughness + b.roughSideRoughness) / 2;

/** Rough/shiny difference that drives contrast (and reverse) swing. */
export const roughnessContrast = (b: BallCondition): number =>
  Math.max(0, b.roughSideRoughness - b.shinySideRoughness);
