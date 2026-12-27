import { BATTER_STUMPS_X } from './constants.ts';
import { clamp, lerp, smoothstep } from './math.ts';
import { createRng, deriveSeed, fbm2 } from './rng.ts';

/**
 * Groundsman-level description of a pitch. All 0..1 unless noted.
 * `day` ages the surface: it dries, cracks open and footmarks deepen.
 */
export interface PitchConditions {
  /** Firmness from rolling and clay content: pace and bounce. */
  hardness: number;
  /** Surface moisture: seam grip, softer, lower bounce, slicker top. */
  moisture: number;
  /** Live grass coverage: seam movement. */
  grassCover: number;
  /** Loose, dusty top: grip and turn, lower bounce. */
  dustiness: number;
  /** Tendency to crack as it dries. */
  cracking: number;
  /** General undulation of the surface: inconsistent bounce. */
  unevenness: number;
  /** Match day 1..5 (fractional allowed: 2.5 = middle of day 2). */
  day: number;
  /** Footmark intensity created by right-arm / left-arm bowlers' follow-through. */
  rightArmFootmarks: number;
  leftArmFootmarks: number;
  /** Seed for the pitch's own features (cracks, undulation), fixed for a match. */
  seed: number;
}

export const PITCH_PRESETS: Record<string, PitchConditions> = {
  'Balanced (day 1)': {
    hardness: 0.6, moisture: 0.3, grassCover: 0.35, dustiness: 0.15, cracking: 0.3,
    unevenness: 0.2, day: 1, rightArmFootmarks: 0.5, leftArmFootmarks: 0.2, seed: 11,
  },
  'Green seamer': {
    hardness: 0.55, moisture: 0.6, grassCover: 0.85, dustiness: 0.05, cracking: 0.15,
    unevenness: 0.25, day: 1, rightArmFootmarks: 0.4, leftArmFootmarks: 0.2, seed: 23,
  },
  'Hard and bouncy': {
    hardness: 0.95, moisture: 0.15, grassCover: 0.4, dustiness: 0.05, cracking: 0.5,
    unevenness: 0.15, day: 1, rightArmFootmarks: 0.4, leftArmFootmarks: 0.2, seed: 37,
  },
  'Flat road': {
    hardness: 0.7, moisture: 0.1, grassCover: 0.1, dustiness: 0.1, cracking: 0.1,
    unevenness: 0.05, day: 1, rightArmFootmarks: 0.3, leftArmFootmarks: 0.1, seed: 41,
  },
  'Dusty turner (day 4)': {
    hardness: 0.45, moisture: 0.05, grassCover: 0.05, dustiness: 0.75, cracking: 0.7,
    unevenness: 0.4, day: 4, rightArmFootmarks: 0.8, leftArmFootmarks: 0.5, seed: 53,
  },
  'Worn day 5': {
    hardness: 0.5, moisture: 0.05, grassCover: 0.15, dustiness: 0.5, cracking: 0.8,
    unevenness: 0.5, day: 5, rightArmFootmarks: 0.9, leftArmFootmarks: 0.6, seed: 67,
  },
};

/** Effective surface state after ageing to `day`. */
export interface AgedPitch {
  moisture: number;
  grass: number;
  dust: number;
  cracks: number;
  unevenness: number;
  hardness: number;
  footmarkDepth: number;
  /** Average properties before local variation. */
  baseCor: number;
  baseFriction: number;
  /** Std-dev (deg) of seam deflection for a new ball landing on a bolt-upright seam. */
  seamTiltSigmaDeg: number;
  /** Std-dev (deg) of random contact-normal tilt for any landing. */
  randomTiltSigmaDeg: number;
  /** Std-dev of the per-bounce COR jitter. */
  corJitter: number;
}

export function agePitch(c: PitchConditions): AgedPitch {
  const age = clamp((c.day - 1) / 4, 0, 1);
  const moisture = c.moisture * (1 - 0.75 * age);
  const grass = c.grassCover * (1 - 0.45 * age);
  const dust = clamp(c.dustiness + 0.45 * age * (1 - moisture), 0, 1);
  const cracks = clamp(c.cracking * (0.35 + 0.65 * age) + 0.15 * age, 0, 1);
  const unevenness = clamp(c.unevenness + 0.35 * age, 0, 1);
  const hardness = clamp(c.hardness - 0.15 * age * dust, 0, 1);
  const footmarkDepth = 0.15 + 0.85 * age;

  // Calibrated against the research archetypes: oblique e 0.40-0.65, μ 0.28-0.60.
  const baseCor = clamp(
    0.5 + 0.2 * hardness - 0.1 * moisture - 0.05 * dust + 0.02 * grass - 0.03 * age - 0.04 * cracks,
    0.35, 0.72,
  );
  // Wetter soil grips more; dense grass grips less than thin grass; dust grips most.
  const baseFriction = clamp(0.29 + 0.22 * dust + 0.22 * moisture - 0.05 * grass + 0.03 * age, 0.22, 0.65);
  // Seam movement sd (deg) of the deflection for a new, bolt-upright seam.
  // Research: base 0.5°, grass/moisture factor 0.6 (dry, bare) to 1.8 (green, damp).
  const greenDamp = clamp(0.65 * grass + 0.55 * moisture, 0, 1);
  const seamTiltSigmaDeg = 0.5 * (0.6 + 1.2 * greenDamp) * (1 + 0.3 * cracks);
  const randomTiltSigmaDeg = 0.15 + 0.6 * unevenness + 0.4 * dust;
  // Bounce consistency: CV ~4% on good pitches, 15-25% on worn turners.
  const corJitter = 0.012 + 0.06 * unevenness + 0.03 * dust + 0.03 * cracks;

  return {
    moisture, grass, dust, cracks, unevenness, hardness, footmarkDepth,
    baseCor, baseFriction, seamTiltSigmaDeg, randomTiltSigmaDeg, corJitter,
  };
}

/** A straight crack segment, with its width in metres. */
export interface Crack {
  x0: number; y0: number; x1: number; y1: number; width: number;
}

/** An elliptical rough patch made by bowlers' follow-through. */
export interface Footmark {
  cx: number; cy: number; rx: number; ry: number; intensity: number;
}

/** Local properties of the surface at one landing spot. */
export interface SurfacePatch {
  cor: number;
  friction: number;
  /** Deterministic surface slope (radians) toward +x and +y. */
  slopeX: number;
  slopeY: number;
  randomTiltSigmaDeg: number;
  seamTiltSigmaDeg: number;
  corJitter: number;
  inCrack: boolean;
  footmark: number;
}

/**
 * Wear built up during a match at one end of the pitch (the end the ball is
 * bowled TO), in that end's frame: y+ is the bowler's left. Loads are summed
 * "footfalls", weighted by how hard each bowler lands.
 */
export interface EndWear {
  /** Follow-through rough on the -y side (right-arm over, left-arm around). */
  minusY: number;
  /** Follow-through rough on the +y side (left-arm over, right-arm around). */
  plusY: number;
  /** Balls pitched at this end: general abrasion of the surface on a length. */
  length: number;
}

/** Wear at both ends, and the overs bowled so far (the pitch ages through the match). */
export interface PitchWear {
  ends: [EndWear, EndWear];
  overs: number;
}

export const newWear = (): PitchWear => ({ ends: [{ minusY: 0, plusY: 0, length: 0 }, { minusY: 0, plusY: 0, length: 0 }], overs: 0 });

/** A day's play is about 90 overs. */
export const OVERS_PER_DAY = 90;

/**
 * One delivery's wear. The follow-through lands on one side of the pitch at
 * the batter's end: right-arm over the wicket on the -y side (outside a
 * left-hander's off stump), around the wicket on the +y side; left-arm the
 * mirror. Quicks land far harder than spinners.
 */
export function addDeliveryWear(w: PitchWear, end: 0 | 1, arm: 'right' | 'left', wicket: 'over' | 'around', speedKph: number): PitchWear {
  const side = (arm === 'right' ? -1 : 1) * (wicket === 'over' ? 1 : -1);
  const load = lerp(0.15, 1, clamp((speedKph - 75) / 70, 0, 1));
  const e = { ...w.ends[end] };
  if (side < 0) e.minusY += load; else e.plusY += load;
  e.length += 1;
  const ends: [EndWear, EndWear] = [...w.ends] as [EndWear, EndWear];
  ends[end] = e;
  return { ends, overs: w.overs };
}

/** Footmark intensity (0..1) from a wear load: it deepens quickly at first, then slowly. */
export const roughFromLoad = (load: number): number => 1 - Math.exp(-load / 220);

export interface Pitch {
  conditions: PitchConditions;
  aged: AgedPitch;
  cracks: Crack[];
  footmarks: Footmark[];
  surfaceAt(x: number, y: number): SurfacePatch;
}

function distToSegment(px: number, py: number, c: Crack): number {
  const dx = c.x1 - c.x0;
  const dy = c.y1 - c.y0;
  const t = clamp(((px - c.x0) * dx + (py - c.y0) * dy) / (dx * dx + dy * dy), 0, 1);
  return Math.hypot(px - (c.x0 + t * dx), py - (c.y0 + t * dy));
}

/**
 * Build the pitch. With `wear` (the wear at the end being bowled to, and the
 * overs bowled in the match) the footmarks there are deepened by the bowlers'
 * follow-through, the length is scuffed (dustier, less even) and the surface
 * has aged by the overs bowled.
 */
export function createPitch(base: PitchConditions, wear?: { end: EndWear; overs: number }): Pitch {
  const scuff = wear ? clamp(wear.end.length / 1500, 0, 1) : 0;
  const conditions: PitchConditions = wear
    ? {
      ...base,
      day: Math.min(5.5, base.day + wear.overs / OVERS_PER_DAY),
      dustiness: clamp(base.dustiness + 0.25 * scuff, 0, 1),
      unevenness: clamp(base.unevenness + 0.2 * scuff, 0, 1),
    }
    : base;
  const aged = agePitch(conditions);
  const rng = createRng(deriveSeed(conditions.seed, 'pitch-features'));
  const noiseSeed = deriveSeed(conditions.seed, 'undulation');

  // Cracks: mostly running along the pitch, concentrated on a length.
  const cracks: Crack[] = [];
  const nCracks = Math.round(aged.cracks * 16);
  const width = 0.003 + 0.012 * aged.cracks;
  for (let i = 0; i < nCracks; i++) {
    let x = rng.range(5, BATTER_STUMPS_X - 1.5);
    let y = rng.range(-1.1, 1.1);
    const segs = 2 + Math.floor(rng.next() * 3);
    for (let s = 0; s < segs; s++) {
      const lengthwise = rng.next() < 0.7;
      const l = rng.range(0.15, 0.6);
      const ang = lengthwise ? rng.gauss() * 0.35 : Math.PI / 2 + rng.gauss() * 0.35;
      const x1 = x + Math.cos(ang) * l;
      const y1 = clamp(y + Math.sin(ang) * l, -1.4, 1.4);
      cracks.push({ x0: x, y0: y, x1, y1, width: width * rng.range(0.5, 1.3) });
      x = x1;
      y = y1;
    }
  }

  // Footmarks at both ends: right-armers' follow-through roughs up the -y
  // side (outside a left-hander's off stump), left-armers the +y side
  // (outside a right-hander's off stump). Batter's end matters most for
  // deliveries; bowler's end marks matter when the ends swap.
  const footmarks: Footmark[] = [];
  // Match wear deepens the marks at the batter's end; a drier pitch breaks up more.
  const addMarks = (side: 1 | -1, strength: number, load: number) => {
    const baseI = strength * aged.footmarkDepth;
    const wearI = roughFromLoad(load) * lerp(0.55, 1, aged.footmarkDepth);
    const intensity = 1 - (1 - baseI) * (1 - wearI);
    if (intensity <= 0.001) return;
    footmarks.push({ cx: BATTER_STUMPS_X - 2.6, cy: side * 0.65, rx: 1.3, ry: 0.35, intensity });
    if (baseI > 0) footmarks.push({ cx: 2.6, cy: -side * 0.65, rx: 1.3, ry: 0.35, intensity: baseI });
  };
  addMarks(-1, conditions.rightArmFootmarks, wear?.end.minusY ?? 0);
  addMarks(1, conditions.leftArmFootmarks, wear?.end.plusY ?? 0);

  const height = (x: number, y: number) => 0.0025 * aged.unevenness * fbm2(x, y, 0.4, noiseSeed, 3);

  function surfaceAt(x: number, y: number): SurfacePatch {
    const h = 0.01;
    const slopeX = (height(x + h, y) - height(x - h, y)) / (2 * h);
    const slopeY = (height(x, y + h) - height(x, y - h)) / (2 * h);
    const corVar = 1 + 0.05 * aged.unevenness * fbm2(x, y, 0.8, noiseSeed + 7, 2);

    let footmark = 0;
    for (const f of footmarks) {
      const d = Math.hypot((x - f.cx) / f.rx, (y - f.cy) / f.ry);
      footmark = Math.max(footmark, f.intensity * (1 - smoothstep(0.6, 1.0, d)));
    }
    let inCrack = false;
    for (const c of cracks) {
      if (distToSegment(x, y, c) < c.width / 2 + 0.012) {
        inCrack = true;
        break;
      }
    }

    let cor = aged.baseCor * corVar * lerp(1, 0.9, footmark);
    // Rough grips: much more of the spin turns into deviation, and the bounce is up and down.
    let friction = aged.baseFriction * lerp(1, 1.9, footmark);
    let randomTilt = aged.randomTiltSigmaDeg * lerp(1, 2.5, footmark);
    let corJitter = aged.corJitter * lerp(1, 2, footmark);
    let seamSigma = aged.seamTiltSigmaDeg * lerp(1, 1.3, footmark);
    if (inCrack) {
      // Landing on the edge of a crack: the ball can shoot low, kick or jag.
      randomTilt += 3 + 5 * aged.cracks;
      corJitter += 0.08;
      cor *= 0.95;
      seamSigma *= 1.6;
    }
    friction = clamp(friction, 0.15, lerp(0.7, 0.8, footmark));
    return {
      cor, friction, slopeX, slopeY,
      randomTiltSigmaDeg: randomTilt,
      seamTiltSigmaDeg: seamSigma,
      corJitter, inCrack, footmark,
    };
  }

  return { conditions, aged, cracks, footmarks, surfaceAt };
}
