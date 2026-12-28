// Sound for the 3D replays. Every sound is worked out here from scratch when it
// is first needed, so the game stays one file with nothing to download:
//   soundCues()   what is heard on a ball, and when (replay time)
//   renderSound() the samples of each sound
//   ReplaySound   plays them in step with the replay, over a crowd murmur
import type { BallRecord } from '../src/engine/index.ts';
import type { Timeline } from './replaytimeline.ts';

export type SoundName =
  | 'bat' | 'block' | 'edge' | 'nick' | 'bounce' | 'pad' | 'body' | 'gloves' | 'stumps'
  | 'appeal' | 'ooh' | 'polite' | 'clap' | 'cheer' | 'roar' | 'murmur';
export interface Cue { t: number; sound: SoundName; gain: number }

const CROWD: ReadonlySet<SoundName> = new Set(['appeal', 'ooh', 'polite', 'clap', 'cheer', 'roar']);
/** From this many people in, the crowd is one big noise rather than a few hundred people. */
const BIG_CROWD = 5000;
/** Whether it sounds like a big crowd. Internationals leave the figure out: they are busy grounds. */
export const isBigCrowd = (people?: number): boolean => people === undefined || people >= BIG_CROWD;
/** How long after an LBW or a catch behind the umpire's finger goes up. */
const FINGER = 0.75;

// ---------------------------------------------------------------- what is heard when
export function soundCues(b: BallRecord, tl: Timeline, big = true): Cue[] {
  const cues: Cue[] = [];
  const add = (t: number, sound: SoundName, gain: number) => { if (Number.isFinite(t) && t <= tl.endT) cues.push({ t, sound, gain: Math.min(1, gain) }); };
  const sh = b.shot, o = b.outcome;
  const kind = o.wicket?.kind;
  const hit = tl.contactT < Infinity;

  // The pitch, unless the ball was met or stopped first.
  const bounce = b.delivery.bounces[0];
  if (bounce && bounce.t < Math.min(tl.contactT, tl.impactT)) add(bounce.t, 'bounce', tl.spin ? 0.3 : 0.5);

  // The bat.
  if (hit) {
    const k = Math.min(1, sh.exitSpeedKph / 110);
    if (sh.contact === 'thin edge') add(tl.contactT, 'nick', 0.75);
    else if (sh.contact === 'thick edge') add(tl.contactT, 'edge', 0.55 + 0.35 * k);
    else if (sh.family === 'defence' || k < 0.35) add(tl.contactT, 'block', 0.45 + 0.4 * k);
    else add(tl.contactT, 'bat', 0.6 + 0.4 * k);
  }

  // Stumps, pads and body.
  if (tl.stumps) add(tl.impactT, 'stumps', 1);
  else if (tl.impactT < Infinity) add(tl.impactT, o.hitBody && o.hitBody !== 'leg' ? 'body' : 'pad', 0.8);
  if (tl.throwHit) add(tl.throwHit.t, 'stumps', 0.9);

  // Hands: a catch, the keeper's take, or a stop in the field (quieter from further off).
  if (tl.catchAt) {
    const far = Math.hypot(tl.catchAt.x - 19, tl.catchAt.y);
    add(tl.catchT, 'gloves', Math.max(0.2, (kind === 'caught' || !hit ? 0.8 : 0.55) - far / 160));
    if (kind === 'stumped') add(tl.catchT + 0.12, 'stumps', 0.7);
  }

  // The fielders and the crowd.
  if (kind) {
    if (kind === 'lbw') { add(tl.impactT + 0.12, 'appeal', 0.9); add(tl.impactT + FINGER, 'roar', 0.95); }
    else {
      const t = Number.isFinite(tl.eventT) ? tl.eventT : tl.endT - 1;
      if (kind === 'stumped') add(t + 0.2, 'appeal', 0.8);
      else if (kind === 'caught' && sh.contact === 'thin edge') add(t + 0.1, 'appeal', 0.7);
      add(t + 0.18, 'roar', 1);
    }
  } else if (o.boundary === 6) add(tl.eventT - 0.6, 'roar', 0.9);
  else if (o.boundary === 4) add(tl.eventT - 0.45, 'cheer', 0.85);
  else if (tl.dropped) add(tl.catchT + 0.12, 'ooh', 1);
  else if (o.lbw && tl.impactT < Infinity) { add(tl.impactT + 0.12, 'appeal', 0.75); add(tl.impactT + 0.85, 'ooh', 0.55); }
  else if (o.beatBat && !hit) add(tl.swingT + 0.2, 'ooh', 0.6);
  else if (big && o.runs >= 2) add(tl.contactT + 1.6, 'clap', 0.4);
  // A Shield crowd claps politely: for any run, for a play and miss, and now and then as the bowler walks back.
  if (!big && !kind && !o.boundary && !tl.dropped) {
    if (o.runs) add(tl.contactT + 1.1, 'polite', 0.45 + 0.1 * o.runs);
    else if (o.beatBat && !hit) add(tl.swingT + 0.7, 'polite', 0.45);
  }
  if (!big && Math.floor(b.delivery.release.speedKph * 10) % 5 < 2) add(tl.startT + 0.05, 'polite', 0.35);
  return cues.sort((a, c) => a.t - c.t);
}

/** Crowd level (1 is the usual murmur): it hushes as the bowler gets to the crease and lifts as a big hit nears the rope. */
export function crowdLevel(b: BallRecord, tl: Timeline, t: number): number {
  const ramp = (a: number, z: number) => Math.max(0, Math.min(1, (t - a) / Math.max(0.01, z - a)));
  let k = 1 - 0.25 * ramp(-1, 0);
  if (tl.contactT < Infinity && t > tl.contactT) {
    if (b.outcome.boundary) k += 1.1 * ramp(tl.contactT + 0.2, tl.eventT);
    else if (tl.catchAt && tl.catchAt.z > 0.25) k += 0.7 * ramp(tl.contactT + 0.2, tl.catchT);
    else k += 0.2 * ramp(tl.contactT, tl.contactT + 0.5);
  }
  return k;
}

// ---------------------------------------------------------------- making the sounds
/** `right` is there when the sound is in stereo; `data` is then the left side. */
export interface Rendered { rate: number; data: Float32Array; right?: Float32Array }
type Rand = () => number;
function random(seed: number): Rand {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const TAU = Math.PI * 2;
const RATE = 44100;

/** A struck object: ringing modes [Hz, level, decay s] from time `at`. */
function ring(d: Float32Array, sr: number, at: number, modes: [number, number, number][], gain = 1) {
  const s0 = Math.floor(at * sr);
  for (const [hz, amp, decay] of modes) {
    const n = Math.min(d.length - s0, Math.floor(decay * 7 * sr));
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      d[s0 + i] += gain * amp * Math.min(1, t / 0.0004) * Math.exp(-t / decay) * Math.sin(TAU * hz * t);
    }
  }
}
/** A burst of noise between two cut-offs, dying away. */
function burst(d: Float32Array, sr: number, r: Rand, at: number, low: number, high: number, decay: number, gain: number, attack = 0.0005) {
  const s0 = Math.floor(at * sr), n = Math.min(d.length - s0, Math.floor((decay * 7 + attack) * sr));
  const a = 1 - Math.exp(-TAU * high / sr), c = 1 - Math.exp(-TAU * low / sr);
  let l1 = 0, l2 = 0, h = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    l1 += a * (r() * 2 - 1 - l1); l2 += a * (l1 - l2); h += c * (l2 - h);
    d[s0 + i] += gain * (l2 - h) * (t < attack ? t / attack : Math.exp(-(t - attack) / decay));
  }
}

/** The two sides of a crowd sound. */
interface Stereo { l: Float32Array; r: Float32Array }
/** Mixes a mono sound in from one side (-1 left, 1 right). The far ear hears it a moment later. */
function place(d: Stereo, x: Float32Array, at: number, pan: number, gain: number) {
  const s0 = Math.floor(at * RATE), a = (pan + 1) * Math.PI / 4, late = Math.round(Math.abs(pan) * 0.0006 * RATE);
  const put = (side: Float32Array, g: number, from: number) => {
    const n = Math.min(x.length, side.length - from);
    for (let i = 0; i < n; i++) side[from + i] += g * x[i];
  };
  put(d.l, gain * Math.cos(a), s0 + (pan > 0 ? late : 0));
  put(d.r, gain * Math.sin(a), s0 + (pan < 0 ? late : 0));
}

/** Mouth shapes: the first four formants (Hz). The upper two carry the clarity. */
const VOWEL = { ah: [760, 1250, 2600, 3600], eh: [600, 1750, 2600, 3700], oo: [420, 850, 2400, 3400], ow: [700, 1050, 2500, 3500], at: [720, 1650, 2550, 3700] } as const;
type Vowel = keyof typeof VOWEL;
/** How loud each formant is, and how wide (Hz). */
const FORMANT = [[1, 90], [1, 130], [0.8, 200], [0.6, 280]] as const;
interface Voice {
  at: number; len: number; gain: number; pan: number;
  /** Pitch at the start, peak and end (Hz). */
  hz: [number, number, number];
  from: Vowel; to: Vowel;
  /** Breath in the voice, 0 to 1. */
  breath: number;
  attack: number; release: number;
}
/** One person's voice: a buzz with some breath through four formants. */
function voice(d: Stereo, r: Rand, v: Voice) {
  const n = Math.min(d.l.length - Math.floor(v.at * RATE), Math.floor(v.len * RATE));
  if (n <= 0) return;
  const x = new Float32Array(n);
  const A = VOWEL[v.from], B = VOWEL[v.to], size = 0.92 + r() * 0.2, K = FORMANT.length;
  const wob = 4.5 + r() * 2, wobPh = r() * TAU;
  const y1 = [0, 0, 0, 0], y2 = [0, 0, 0, 0], c1 = [0, 0, 0, 0], c2 = [0, 0, 0, 0], g = [0, 0, 0, 0];
  let ph = r(), buzz = 0, hz = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE, u = i / n;
    if (i % 128 === 0) {
      for (let k = 0; k < K; k++) {
        const w = TAU * (A[k] + (B[k] - A[k]) * u) * size / RATE;
        const rad = Math.exp(-Math.PI * FORMANT[k][1] / RATE);
        // A resonator is louder the lower it is tuned; the sine evens that out so the top isn't lost.
        c1[k] = 2 * rad * Math.cos(w); c2[k] = -rad * rad; g[k] = (1 - rad) * 2 * Math.sin(w) * FORMANT[k][0];
      }
      const p = u < 0.3 ? v.hz[0] + (v.hz[1] - v.hz[0]) * (u / 0.3) : v.hz[1] + (v.hz[2] - v.hz[1]) * ((u - 0.3) / 0.7);
      hz = p * (1 + 0.012 * Math.sin(TAU * wob * t + wobPh) + 0.012 * (r() - 0.5));
    }
    ph += hz / RATE;
    if (ph >= 1) ph -= 1;
    buzz += 0.5 * (ph * 2 - 1 - buzz);
    const src = buzz * (1 - v.breath) + (r() * 2 - 1) * v.breath;
    let out = 0;
    for (let k = 0; k < K; k++) { const y = g[k] * src + c1[k] * y1[k] + c2[k] * y2[k]; y2[k] = y1[k]; y1[k] = y; out += y; }
    x[i] = out * Math.min(1, t / v.attack) * Math.min(1, (v.len - t) / v.release);
  }
  place(d, x, v.at, v.pan, v.gain);
}
/** People clapping, each at their own steady rate, with their own hands and their own seat. They join in
 *  over `rise` seconds, and drop out after `hold` seconds, half of them every `fade`. */
function applause(d: Stereo, r: Rand, o: { people: number; rise: number; hold: number; fade: number; gain: number }) {
  const end = d.l.length / RATE - 0.1, x = new Float32Array(Math.floor(0.05 * RATE));
  for (let i = 0; i < o.people; i++) {
    const hz = 1150 + 950 * r(), gap = 0.21 + 0.12 * r(), pan = r() * 1.8 - 0.9, loud = o.gain * (0.4 + 0.6 * r() * r());
    const stop = Math.min(end, o.hold - Math.log2(1 - r() * 0.98) * o.fade);
    for (let t = r() * o.rise + r() * gap; t < stop; t += gap * (0.92 + 0.16 * r())) {
      // Cupped palms: a puff of noise with a broad peak, which falls away steeply above it.
      const w = TAU * hz * (0.94 + 0.12 * r()) / RATE, rad = Math.exp(-Math.PI * 420 / RATE);
      const c1 = 2 * rad * Math.cos(w), c2 = -rad * rad;
      let y1 = 0, y2 = 0;
      for (let k = 0; k < x.length; k++) {
        const u = k / RATE, y = (r() * 2 - 1) * Math.exp(-u / 0.006) * 0.08 + c1 * y1 + c2 * y2;
        y2 = y1; y1 = y; x[k] = y;
      }
      place(d, x, t, pan, loud * (0.7 + 0.3 * r()));
    }
  }
}
/** The sound of thousands at once: too many to pick out, so noise shaped by the open mouths making it,
 *  strongest from about 600 to 2,000 Hz, and different on each side. `shape(t)` is its level. */
function throng(d: Stereo, r: Rand, gain: number, shape: (t: number) => number) {
  for (const side of [d.l, d.r]) for (const [hz, wide, amp] of [[720, 260, 1], [1180, 420, 0.75], [1750, 650, 0.7], [2700, 900, 0.32]]) {
    const w = TAU * hz / RATE, rad = Math.exp(-Math.PI * wide / RATE);
    const c1 = 2 * rad * Math.cos(w), c2 = -rad * rad, g = gain * amp * (1 - rad) * 2 * Math.sin(w) * Math.sqrt(1000 / wide);
    // Waves of it swell and sink by themselves.
    const sway = 0.15 + 0.25 * r(), ph = r() * TAU;
    let y1 = 0, y2 = 0;
    for (let i = 0; i < side.length; i++) {
      const t = i / RATE, y = g * (r() * 2 - 1) + c1 * y1 + c2 * y2;
      y2 = y1; y1 = y;
      side[i] += y * shape(t) * (1 + 0.18 * Math.sin(TAU * sway * t + ph));
    }
  }
}
/** A crowd shout: many voices, not quite together, all round the ground. */
function shout(d: Stereo, r: Rand, o: { n: number; len: number; spread: number; from: Vowel[]; to: Vowel; low: number; high: number; bend: [number, number]; gain: number; breath: number }) {
  for (let i = 0; i < o.n; i++) {
    const base = o.low * Math.pow(o.high / o.low, r());
    const at = r() * r() * o.spread, len = Math.min(d.l.length / RATE - at - 0.02, o.len * (0.45 + 0.55 * r()));
    // A few are close by and stand out; the rest fill in behind.
    const near = i % 8 === 0 ? 1.5 : 0.3 + 0.5 * r();
    voice(d, r, {
      at, len, gain: o.gain * near, pan: r() * 1.8 - 0.9, hz: [base, base * o.bend[0], base * o.bend[1]],
      from: o.from[Math.floor(r() * o.from.length)], to: o.to, breath: o.breath * (0.6 + r() * 0.8), attack: 0.04 + r() * 0.08, release: len * 0.6,
    });
  }
}
/** Takes the boom out: low rumble piles up when many voices are added together, and blurs the rest. */
function clear(d: Float32Array) {
  const c = 1 - Math.exp(-TAU * 260 / RATE);
  let a = 0, b = 0;
  for (let i = 0; i < d.length; i++) { a += c * (d[i] - a); const x = d[i] - a; b += c * (x - b); d[i] = x - b; }
}
function normalise(sides: Float32Array[], peak: number) {
  let m = 0;
  for (const d of sides) for (const x of d) m = Math.max(m, Math.abs(x));
  if (m > 0) for (const d of sides) for (let i = 0; i < d.length; i++) d[i] *= peak / m;
}
/** Leather on willow, as a stump microphone hears it. The ball is on the blade for about a thousandth of a
 *  second and the wood is gripped, so it is a knock and not a note: a handful of blade modes that don't
 *  line up into a tune, all but gone in four milliseconds, with next to nothing below 300 Hz. */
function willow(d: Float32Array, r: Rand, o: { modes: [number, number][]; crack: number; top: number; tail: number }) {
  // Higher modes die sooner.
  ring(d, RATE, 0, o.modes.map(([hz, amp]) => [hz * (0.98 + 0.04 * r()), amp, 0.0024 * Math.pow(1000 / hz, 0.35)]));
  burst(d, RATE, r, 0, 900, o.top, 0.0009, o.crack, 0.0002);
  burst(d, RATE, r, 0.003, 350, 2600, 0.022, o.tail, 0.004); // the square around it
}

/** `big`: a full ground, against a few hundred at a Shield match. Only the crowd's sounds differ. */
export function renderSound(name: SoundName, big = true): Rendered {
  const r = random(name.length * 7919 + name.charCodeAt(0) * 104729 + name.charCodeAt(1));
  // No click at the end.
  const fade = (d: Float32Array) => { const tail = Math.min(d.length, Math.floor(RATE * 0.01)); for (let i = 0; i < tail; i++) d[d.length - 1 - i] *= i / tail; };
  const make = (len: number, peak: number, fill: (d: Float32Array) => void): Rendered => {
    const data = new Float32Array(Math.floor(RATE * len));
    fill(data); normalise([data], peak); fade(data);
    return { rate: RATE, data };
  };
  const crowd = (len: number, peak: number, fill: (d: Stereo) => void): Rendered => {
    const n = Math.floor(RATE * len), d = { l: new Float32Array(n), r: new Float32Array(n) };
    fill(d); clear(d.l); clear(d.r); normalise([d.l, d.r], peak); fade(d.l); fade(d.r);
    return { rate: RATE, data: d.l, right: d.r };
  };
  switch (name) {
    // Off the middle: sharp and full.
    case 'bat': return make(0.3, 0.95, (d) => willow(d, r, { modes: [[480, 0.5], [780, 0.9], [930, 0.6], [1330, 0.85], [1490, 0.8], [2300, 0.35], [3250, 0.6]], crack: 0.9, top: 5000, tail: 0.5 }));
    // Soft hands: the lower half of the same knock.
    case 'block': return make(0.25, 0.7, (d) => willow(d, r, { modes: [[430, 0.7], [660, 0.8], [800, 0.9], [930, 0.5], [1400, 0.35]], crack: 0.3, top: 3000, tail: 0.35 }));
    // Off the edge of the blade: drier and higher.
    case 'edge': return make(0.25, 0.8, (d) => willow(d, r, { modes: [[830, 0.4], [1370, 0.8], [1520, 0.8], [2450, 0.5], [3400, 0.4]], crack: 1.1, top: 5500, tail: 0.35 }));
    case 'nick': return make(0.12, 0.6, (d) => {
      burst(d, RATE, r, 0, 1500, 6500, 0.0022, 1.4, 0.0002);
      ring(d, RATE, 0, [[1350, 0.3, 0.003], [2150, 0.25, 0.002]]);
    });
    case 'bounce': return make(0.25, 0.6, (d) => {
      ring(d, RATE, 0, [[115, 1, 0.028], [210, 0.45, 0.014]]);
      burst(d, RATE, r, 0, 150, 1400, 0.007, 0.9);
    });
    case 'pad': return make(0.3, 0.8, (d) => {
      ring(d, RATE, 0, [[150, 1, 0.032], [290, 0.6, 0.018]]);
      burst(d, RATE, r, 0, 200, 2200, 0.013, 1.7);
    });
    case 'body': return make(0.25, 0.7, (d) => {
      ring(d, RATE, 0, [[95, 1, 0.035], [170, 0.5, 0.02]]);
      burst(d, RATE, r, 0, 100, 900, 0.012, 1.1);
    });
    case 'gloves': return make(0.25, 0.75, (d) => {
      burst(d, RATE, r, 0, 350, 3200, 0.009, 1.8);
      ring(d, RATE, 0, [[230, 0.7, 0.018], [480, 0.4, 0.010]]);
    });
    // Ball into timber, then the stumps and bails knocking about.
    case 'stumps': return make(0.9, 0.95, (d) => {
      const wood = (at: number, f: number, g: number) => {
        burst(d, RATE, r, at, 700, 6500, 0.002, g);
        ring(d, RATE, at, [[f, 0.6, 0.034], [f * 2.7, 0.7, 0.018], [f * 5.1, 0.4, 0.008]], g);
      };
      wood(0, 520, 1);
      wood(0.021, 640, 0.6); wood(0.05, 570, 0.4);
      for (const [at, g] of [[0.09, 0.2], [0.16, 0.25], [0.27, 0.16], [0.36, 0.2], [0.41, 0.1], [0.5, 0.08]]) wood(at + r() * 0.02, 1050 + r() * 700, g);
    });
    // The close fielders go up: "owzaaat".
    case 'appeal': return crowd(1.3, 0.7, (d) => {
      for (let i = 0; i < 8; i++) {
        const base = 170 + r() * 130, at = r() * 0.09, g = 0.5 + r() * 0.5, pan = r() * 0.9 - 0.45;
        voice(d, r, { at, len: 0.24, gain: g * 0.7, pan, hz: [base, base * 1.25, base * 1.3], from: 'ah', to: 'ow', breath: 0.1, attack: 0.03, release: 0.06 });
        const z = new Float32Array(Math.floor(0.12 * RATE));
        burst(z, RATE, r, 0, 3500, 8000, 0.02, 0.3, 0.02);
        place(d, z, at + 0.21, pan, g * 0.3);
        voice(d, r, { at: at + 0.25, len: 0.55 + r() * 0.35, gain: g, pan, hz: [base * 1.35, base * 1.65, base * 1.3], from: 'at', to: 'at', breath: 0.12, attack: 0.03, release: 0.25 });
      }
    });
    case 'ooh': return crowd(2, big ? 0.55 : 0.35, (d) => {
      shout(d, r, { n: big ? 40 : 30, len: 1.6, spread: 0.3, from: ['oo', 'ow'], to: 'oo', low: 120, high: 330, bend: [1.18, 0.75], gain: 1, breath: 0.3 });
      throng(d, r, big ? 3 : 2.5, (t) => Math.min(1, t / 0.2) * Math.exp(-Math.max(0, t - 0.5) / 0.4));
    });
    // A ripple of applause from the members.
    case 'polite': return crowd(4, 0.7, (d) => applause(d, r, { people: 34, rise: 0.7, hold: 1.2, fade: 0.6, gain: 1 }));
    case 'clap': return crowd(3.5, 0.45, (d) => applause(d, r, { people: big ? 90 : 40, rise: 0.6, hold: 0.9, fade: 0.6, gain: 1 }));
    case 'cheer': return big ? crowd(4.5, 0.75, (d) => {
      throng(d, r, 5, (t) => Math.min(1, t / 0.35) * Math.exp(-Math.max(0, t - 1.6) / 0.9));
      shout(d, r, { n: 40, len: 3, spread: 0.7, from: ['ah', 'eh'], to: 'ah', low: 150, high: 420, bend: [1.25, 0.95], gain: 0.55, breath: 0.2 });
      applause(d, r, { people: 110, rise: 0.8, hold: 1.8, fade: 0.8, gain: 1.1 });
    }) : crowd(4.5, 0.5, (d) => {
      applause(d, r, { people: 60, rise: 0.6, hold: 1.8, fade: 0.8, gain: 1.6 });
      throng(d, r, 1.2, (t) => Math.min(1, t / 0.4) * Math.exp(-Math.max(0, t - 0.9) / 0.6));
    });
    case 'roar': return crowd(5.5, big ? 0.95 : 0.65, (d) => {
      if (!big) { // the players and a few dozen in the stand
        throng(d, r, 3, (t) => Math.min(1, t / 0.25) * Math.exp(-Math.max(0, t - 0.8) / 0.6));
        shout(d, r, { n: 36, len: 1.6, spread: 0.35, from: ['ah', 'eh', 'at'], to: 'ah', low: 130, high: 420, bend: [1.4, 1], gain: 0.55, breath: 0.25 });
        applause(d, r, { people: 65, rise: 0.8, hold: 2.4, fade: 0.8, gain: 1.6 });
        return;
      }
      throng(d, r, 8, (t) => Math.min(1, t / 0.25) * Math.exp(-Math.max(0, t - 2.4) / 1));
      shout(d, r, { n: 60, len: 4.2, spread: 0.6, from: ['ah', 'eh', 'at'], to: 'ah', low: 150, high: 460, bend: [1.4, 1], gain: 0.7, breath: 0.18 });
      applause(d, r, { people: 120, rise: 1.4, hold: 2.8, fade: 0.9, gain: 1 });
      for (let i = 0; i < 3; i++) { // a few whistles
        const at = 0.5 + r() * 1.8, f = 2100 + r() * 900, x = new Float32Array(Math.floor(0.45 * RATE));
        let ph = 0;
        for (let k = 0; k < x.length; k++) {
          const u = k / x.length;
          ph += TAU * f * (1 + 0.22 * Math.sin(Math.PI * u)) / RATE;
          x[k] = Math.sin(Math.PI * u) * Math.sin(ph);
        }
        place(d, x, at, r() * 1.6 - 0.8, 0.35);
      }
    });
    // People talking, joined up so that it loops: over the hum of a full ground. A quiet one has no separate voices.
    case 'murmur': {
      const len = 12, join = 1, end = len + join - 0.4;
      const raw = crowd(len + join, big ? 0.7 : 0.1, (d) => {
        if (!big) {
          // Too few people to hide behind each other: made-up voices would stand out as stuttering, so there
          // are none, only the soft wash of distant talk and the open air.
          throng(d, r, 0.3, () => 1);
          for (const side of [d.l, d.r]) burst(side, RATE, r, 0, 150, 700, 1e6, 0.6, 0.01);
          return;
        }
        throng(d, r, 1.6, () => 1);
        for (let i = 0; i < 24; i++) {
          // A handful sit near enough to pick out; the others are further round the ground.
          const base = 95 + r() * 150, near = i < 5 ? 0.6 + 0.3 * r() : 0.12 + 0.25 * r(), pan = r() * 1.9 - 0.95;
          let t = r() * 1.5;
          while (t < end) {
            // A phrase of a few syllables, then a listen.
            const words = 3 + Math.floor(r() * 9);
            for (let k = 0; k < words && t < end; k++) {
              const v: Vowel[] = ['ah', 'eh', 'oo', 'ow'];
              const p = base * (0.9 + r() * 0.3), l = 0.08 + r() * 0.13, g = near * (0.5 + r() * 0.5);
              if (r() < 0.45) { // an s, t or k in front: without them talk is only a drone
                const c = new Float32Array(Math.floor(0.07 * RATE)), s = r() < 0.4;
                burst(c, RATE, r, 0, s ? 3500 : 1800, s ? 8500 : 5000, s ? 0.016 : 0.005, 1, s ? 0.015 : 0.001);
                place(d, c, t, pan, g * (s ? 0.14 : 0.25));
                t += s ? 0.045 : 0.015;
              }
              voice(d, r, { at: t, len: l, gain: g, pan, hz: [p, p * 1.05, p * 0.92], from: v[Math.floor(r() * 4)], to: v[Math.floor(r() * 4)], breath: 0.15, attack: 0.015, release: 0.04 });
              t += l + r() * 0.06;
            }
            t += 0.5 + r() * 2.2;
          }
        }
      });
      const n = len * RATE, x = join * RATE;
      const loop = (d: Float32Array) => {
        const data = d.slice(0, n);
        for (let i = 0; i < x; i++) {
          const u = i / x;
          data[i] = d[i] * Math.sqrt(u) + d[n + i] * Math.sqrt(1 - u);
        }
        return data;
      };
      return { rate: RATE, data: loop(raw.data), right: loop(raw.right!) };
    }
  }
}

// ---------------------------------------------------------------- settings
const KEY = 'cricket-manager.sound';
/** On or off, and how loud (0 to 1). Remembered. */
export const soundSettings: { on: boolean; volume: number } = { on: true, volume: 0.7 };
try {
  const s = JSON.parse(localStorage.getItem(KEY) ?? '{}');
  if (typeof s.on === 'boolean') soundSettings.on = s.on;
  if (Number.isFinite(s.volume)) soundSettings.volume = Math.max(0, Math.min(1, s.volume));
} catch { /* storage unavailable */ }
export function setSound(change: Partial<typeof soundSettings>) {
  Object.assign(soundSettings, change);
  try { localStorage.setItem(KEY, JSON.stringify(soundSettings)); } catch { /* storage unavailable */ }
  out?.level();
}

// ---------------------------------------------------------------- playing them
/** The page's one audio output: made the first time a replay plays, and kept. */
class Output {
  ctx = new AudioContext();
  fx = this.ctx.createGain();
  crowd = this.ctx.createGain();
  bed = this.ctx.createGain();
  private master = this.ctx.createGain();
  private buffers = new Map<string, AudioBuffer>();
  /** The murmur playing, and which crowd it is. */
  private murmur: { src: AudioBufferSourceNode; big: boolean } | null = null;
  private big: boolean;
  private todo: SoundName[] = [];
  private working = 0;
  private sleep = 0;

  constructor(big: boolean) {
    this.big = big;
    const limit = this.ctx.createDynamicsCompressor();
    limit.threshold.value = -8; limit.knee.value = 6; limit.ratio.value = 8; limit.attack.value = 0.002; limit.release.value = 0.2;
    this.bed.gain.value = 0;
    for (const g of [this.fx, this.crowd, this.bed]) g.connect(this.master);
    this.master.connect(limit).connect(this.ctx.destination);
    this.master.gain.value = soundSettings.on ? soundSettings.volume ** 1.5 : 0;
    this.prepare();
    document.addEventListener('visibilitychange', () => { if (document.hidden) void this.ctx.suspend(); });
  }
  /** The size of crowd to be heard from now on. */
  setCrowd(big: boolean) {
    if (big === this.big) return;
    this.big = big;
    this.prepare();
  }
  /** Work the sounds out a few at a time, so the first replay doesn't stutter. */
  private prepare() {
    clearTimeout(this.working);
    this.todo = ['bounce', 'bat', 'block', 'gloves', 'pad', 'edge', 'nick', 'body', 'stumps', 'murmur', 'cheer', 'roar', 'ooh', 'appeal', this.big ? 'clap' : 'polite'];
    const next = () => { const n = this.todo.shift(); if (!n) return; this.buffer(n); if (n === 'murmur') this.startBed(); this.working = window.setTimeout(next, 30); };
    this.working = window.setTimeout(next, 0);
  }
  buffer(name: SoundName): AudioBuffer {
    const key = CROWD.has(name) || name === 'murmur' ? `${name}${this.big ? '' : ' small'}` : name;
    let b = this.buffers.get(key);
    if (!b) {
      const s = renderSound(name, this.big);
      b = this.ctx.createBuffer(s.right ? 2 : 1, s.data.length, s.rate);
      b.getChannelData(0).set(s.data);
      if (s.right) b.getChannelData(1).set(s.right);
      this.buffers.set(key, b);
    }
    return b;
  }
  /** The murmur, round and round. */
  private startBed() {
    if (this.murmur?.big === this.big) return;
    this.murmur?.src.stop();
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffer('murmur'); src.loop = true;
    src.connect(this.bed);
    src.start();
    this.murmur = { src, big: this.big };
  }
  level() { this.glide(this.master.gain, soundSettings.on ? soundSettings.volume ** 1.5 : 0, 0.03); }
  glide(p: AudioParam, to: number, tau: number) {
    const now = this.ctx.currentTime;
    p.cancelScheduledValues(now);
    p.setTargetAtTime(to, now, tau);
  }
  wake() { clearTimeout(this.sleep); this.sleep = 0; if (this.ctx.state !== 'running') void this.ctx.resume().catch(() => { /* not allowed yet */ }); }
  /** Nothing more to hear: rest the audio thread once it has died away. */
  rest(ms: number) { clearTimeout(this.sleep); this.sleep = window.setTimeout(() => void this.ctx.suspend(), ms); }
}
let out: Output | null = null;
const BED = 0.3;

/** The sound of one replay view. It is told when the replay plays, moves on and stops. */
export class ReplaySound {
  private ball: BallRecord | null = null;
  private tl: Timeline | null = null;
  private cues: Cue[] = [];
  private big = true;
  private live = new Set<{ src: AudioBufferSourceNode; gain: GainNode }>();

  /** `people`: how many are in (a big crowd if left out). */
  load(b: BallRecord, tl: Timeline, people?: number) {
    this.hush(0.3); // the last ball's cheers make way
    this.ball = b; this.tl = tl;
    this.big = isBigCrowd(people);
    this.cues = soundCues(b, tl, this.big);
  }
  play() {
    if (typeof AudioContext === 'undefined') return;
    try { out ??= new Output(this.big); } catch { return; } // no audio device
    out.setCrowd(this.big);
    out.wake();
  }
  /** The replay has moved from one time to another, at `rate` replay seconds a second. */
  tick(from: number, to: number, rate: number) {
    if (!out || !this.tl || !this.ball) return;
    if (out.ctx.state === 'suspended' && !document.hidden) out.wake(); // back from another tab
    out.glide(out.bed.gain, BED * crowdLevel(this.ball, this.tl, to), 0.15);
    for (const c of this.cues) if (c.t > from && c.t <= to) this.fire(c, rate);
  }
  private fire(c: Cue, rate: number) {
    if (!out || out.ctx.state !== 'running') return;
    const src = out.ctx.createBufferSource(), gain = out.ctx.createGain();
    const crowd = CROWD.has(c.sound);
    src.buffer = out.buffer(c.sound);
    // A touch deeper in slow motion, and never quite the same twice.
    src.playbackRate.value = crowd ? 0.97 + Math.random() * 0.06 : (0.78 + 0.22 * Math.min(1, rate)) * (0.97 + Math.random() * 0.06);
    gain.gain.value = c.gain * (crowd ? 0.55 : 0.9);
    src.connect(gain).connect(crowd ? out.crowd : out.fx);
    const one = { src, gain };
    this.live.add(one);
    src.onended = () => { this.live.delete(one); gain.disconnect(); };
    src.start();
  }
  /** Played to the end: let the crowd die down by itself. */
  finish() {
    if (!out) return;
    out.glide(out.bed.gain, 0, 1.2);
    out.rest(7000);
  }
  /** Paused, scrubbed or closed. */
  stop() {
    this.hush(0.05);
    if (!out) return;
    out.glide(out.bed.gain, 0, 0.06);
    out.rest(600);
  }
  private hush(tau: number) {
    if (!out) return;
    for (const { src, gain } of this.live) { out.glide(gain.gain, 0, tau); src.stop(out.ctx.currentTime + tau * 6); }
    this.live.clear();
  }
}
