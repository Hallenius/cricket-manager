// Sound for the 3D replays. Every sound is worked out here from scratch when it
// is first needed, so the game stays one file with nothing to download:
//   soundCues()   what is heard on a ball, and when (replay time)
//   renderSound() the samples of each sound
//   ReplaySound   plays them in step with the replay, over a crowd murmur
import type { BallRecord } from '../src/engine/index.ts';
import type { Timeline } from './replaytimeline.ts';

export type SoundName =
  | 'bat' | 'block' | 'edge' | 'nick' | 'bounce' | 'pad' | 'body' | 'gloves' | 'stumps'
  | 'appeal' | 'ooh' | 'clap' | 'cheer' | 'roar' | 'murmur';
export interface Cue { t: number; sound: SoundName; gain: number }

const CROWD: ReadonlySet<SoundName> = new Set(['appeal', 'ooh', 'clap', 'cheer', 'roar']);
/** How long after an LBW or a catch behind the umpire's finger goes up. */
const FINGER = 0.75;

// ---------------------------------------------------------------- what is heard when
export function soundCues(b: BallRecord, tl: Timeline): Cue[] {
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
  else if (o.runs >= 2) add(tl.contactT + 1.6, 'clap', 0.4);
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
export interface Rendered { rate: number; data: Float32Array }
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
const HI = 44100, LO = 22050;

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

/** Mouth shapes: the first three formants (Hz). */
const VOWEL = { ah: [760, 1250, 2600], eh: [600, 1750, 2600], oo: [420, 850, 2400], ow: [700, 1050, 2500], at: [720, 1650, 2550] } as const;
type Vowel = keyof typeof VOWEL;
interface Voice {
  at: number; len: number; gain: number;
  /** Pitch at the start, peak and end (Hz). */
  hz: [number, number, number];
  from: Vowel; to: Vowel;
  /** Breath in the voice, 0 to 1. */
  breath: number;
  attack: number; release: number;
}
/** One person's voice: a buzz with some breath through three formants. */
function voice(d: Float32Array, sr: number, r: Rand, v: Voice) {
  const s0 = Math.floor(v.at * sr), n = Math.min(d.length - s0, Math.floor(v.len * sr));
  const A = VOWEL[v.from], B = VOWEL[v.to], size = 0.92 + r() * 0.2;
  const wob = 4.5 + r() * 2, wobPh = r() * TAU, amps = [1, 0.55, 0.22];
  const y1 = [0, 0, 0], y2 = [0, 0, 0], c1 = [0, 0, 0], c2 = [0, 0, 0], g = [0, 0, 0];
  let ph = r(), smoothBuzz = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr, u = i / n;
    if (i % 64 === 0) {
      for (let k = 0; k < 3; k++) {
        const f = (A[k] + (B[k] - A[k]) * u) * size;
        const rad = Math.exp(-Math.PI * (90 + 50 * k) / sr);
        c1[k] = 2 * rad * Math.cos(TAU * f / sr); c2[k] = -rad * rad; g[k] = (1 - rad) * amps[k] * 2;
      }
    }
    const p = u < 0.3 ? v.hz[0] + (v.hz[1] - v.hz[0]) * (u / 0.3) : v.hz[1] + (v.hz[2] - v.hz[1]) * ((u - 0.3) / 0.7);
    ph += p * (1 + 0.012 * Math.sin(TAU * wob * t + wobPh)) / sr;
    if (ph >= 1) ph -= 1;
    smoothBuzz += 0.45 * (ph * 2 - 1 - smoothBuzz);
    const x = smoothBuzz * (1 - v.breath) + (r() * 2 - 1) * v.breath;
    let out = 0;
    for (let k = 0; k < 3; k++) { const y = g[k] * x + c1[k] * y1[k] + c2[k] * y2[k]; y2[k] = y1[k]; y1[k] = y; out += y; }
    d[s0 + i] += v.gain * out * Math.min(1, t / v.attack) * Math.min(1, (v.len - t) / v.release);
  }
}
/** Hands clapping: `rate(t)` claps a second at each moment. */
function applause(d: Float32Array, sr: number, r: Rand, len: number, rate: (t: number) => number, gain: number) {
  let t = 0;
  while (t < len - 0.1) {
    t += -Math.log(1 - r() * 0.999) / Math.max(1, rate(t));
    if (t >= len - 0.1) break;
    const mid = 900 + r() * 1600;
    burst(d, sr, r, t, mid * 0.6, mid * 1.6, 0.006 + r() * 0.008, gain * (0.25 + r() * r()));
  }
}
/** A crowd shout: many voices, not quite together. */
function shout(d: Float32Array, sr: number, r: Rand, o: { n: number; len: number; spread: number; from: Vowel[]; to: Vowel; low: number; high: number; bend: [number, number]; gain: number; breath: number }) {
  for (let i = 0; i < o.n; i++) {
    const base = o.low * Math.pow(o.high / o.low, r());
    const at = r() * r() * o.spread, len = Math.min(d.length / sr - at - 0.02, o.len * (0.45 + 0.55 * r()));
    voice(d, sr, r, {
      at, len, gain: o.gain * (0.35 + 0.65 * r()), hz: [base, base * o.bend[0], base * o.bend[1]],
      from: o.from[Math.floor(r() * o.from.length)], to: o.to, breath: o.breath * (0.6 + r() * 0.8), attack: 0.05 + r() * 0.1, release: len * 0.6,
    });
  }
}
function normalise(d: Float32Array, peak: number) {
  let m = 0;
  for (const x of d) m = Math.max(m, Math.abs(x));
  if (m > 0) for (let i = 0; i < d.length; i++) d[i] *= peak / m;
}

export function renderSound(name: SoundName): Rendered {
  const r = random(name.length * 7919 + name.charCodeAt(0) * 104729 + name.charCodeAt(1));
  const make = (sr: number, len: number, peak: number, fill: (d: Float32Array) => void): Rendered => {
    const data = new Float32Array(Math.floor(sr * len));
    fill(data);
    normalise(data, peak);
    // No click at the end.
    const tail = Math.min(data.length, Math.floor(sr * 0.01));
    if (name !== 'murmur') for (let i = 0; i < tail; i++) data[data.length - 1 - i] *= i / tail;
    return { rate: sr, data };
  };
  switch (name) {
    // Off the middle: a sharp crack with the hollow knock of the blade behind it.
    case 'bat': return make(HI, 0.4, 0.95, (d) => {
      burst(d, HI, r, 0, 900, 9000, 0.0025, 1.6);
      ring(d, HI, 0, [[410, 0.55, 0.030], [830, 0.8, 0.020], [1390, 0.7, 0.012], [2250, 0.45, 0.007], [3400, 0.25, 0.004]]);
      burst(d, HI, r, 0.03, 300, 2200, 0.05, 0.1, 0.01); // back off the stands
    });
    case 'block': return make(HI, 0.25, 0.7, (d) => {
      burst(d, HI, r, 0, 400, 3500, 0.003, 0.7);
      ring(d, HI, 0, [[340, 0.8, 0.022], [690, 0.6, 0.014], [1150, 0.3, 0.008]]);
    });
    case 'edge': return make(HI, 0.25, 0.8, (d) => {
      burst(d, HI, r, 0, 1200, 7000, 0.003, 1.1);
      ring(d, HI, 0, [[620, 0.4, 0.014], [1500, 0.6, 0.009], [2700, 0.4, 0.005]]);
    });
    case 'nick': return make(HI, 0.12, 0.6, (d) => {
      burst(d, HI, r, 0, 2200, 9000, 0.002, 1);
      ring(d, HI, 0, [[2400, 0.5, 0.005], [3900, 0.35, 0.003]]);
    });
    case 'bounce': return make(HI, 0.25, 0.6, (d) => {
      ring(d, HI, 0, [[115, 1, 0.028], [210, 0.45, 0.014]]);
      burst(d, HI, r, 0, 150, 1400, 0.007, 0.9);
    });
    case 'pad': return make(HI, 0.3, 0.8, (d) => {
      ring(d, HI, 0, [[150, 1, 0.032], [290, 0.6, 0.018]]);
      burst(d, HI, r, 0, 200, 2200, 0.013, 1.7);
    });
    case 'body': return make(HI, 0.25, 0.7, (d) => {
      ring(d, HI, 0, [[95, 1, 0.035], [170, 0.5, 0.02]]);
      burst(d, HI, r, 0, 100, 900, 0.012, 1.1);
    });
    case 'gloves': return make(HI, 0.25, 0.75, (d) => {
      burst(d, HI, r, 0, 350, 3200, 0.009, 1.8);
      ring(d, HI, 0, [[230, 0.7, 0.018], [480, 0.4, 0.010]]);
    });
    // Ball into timber, then the stumps and bails knocking about.
    case 'stumps': return make(HI, 0.9, 0.95, (d) => {
      const wood = (at: number, f: number, g: number) => {
        burst(d, HI, r, at, 700, 6500, 0.002, g);
        ring(d, HI, at, [[f, 0.6, 0.034], [f * 2.7, 0.7, 0.018], [f * 5.1, 0.4, 0.008]], g);
      };
      wood(0, 520, 1);
      wood(0.021, 640, 0.6); wood(0.05, 570, 0.4);
      for (const [at, g] of [[0.09, 0.2], [0.16, 0.25], [0.27, 0.16], [0.36, 0.2], [0.41, 0.1], [0.5, 0.08]]) wood(at + r() * 0.02, 1050 + r() * 700, g);
    });
    // The close fielders go up: "owzaaat".
    case 'appeal': return make(LO, 1.3, 0.7, (d) => {
      for (let i = 0; i < 8; i++) {
        const base = 170 + r() * 130, at = r() * 0.09, g = 0.5 + r() * 0.5;
        voice(d, LO, r, { at, len: 0.24, gain: g * 0.7, hz: [base, base * 1.25, base * 1.3], from: 'ah', to: 'ow', breath: 0.1, attack: 0.03, release: 0.06 });
        burst(d, LO, r, at + 0.21, 3500, 8000, 0.02, g * 0.12, 0.02);
        voice(d, LO, r, { at: at + 0.25, len: 0.55 + r() * 0.35, gain: g, hz: [base * 1.35, base * 1.65, base * 1.3], from: 'at', to: 'at', breath: 0.12, attack: 0.03, release: 0.25 });
      }
    });
    case 'ooh': return make(LO, 2, 0.55, (d) => shout(d, LO, r, { n: 46, len: 1.6, spread: 0.35, from: ['oo', 'ow'], to: 'oo', low: 120, high: 330, bend: [1.18, 0.75], gain: 1, breath: 0.3 }));
    case 'clap': return make(LO, 3, 0.45, (d) => applause(d, LO, r, 3, (t) => 170 * Math.min(1, t / 0.5) * Math.exp(-Math.max(0, t - 0.8) / 0.8), 1));
    case 'cheer': return make(LO, 4.5, 0.75, (d) => {
      shout(d, LO, r, { n: 50, len: 3, spread: 0.8, from: ['ah', 'eh'], to: 'ah', low: 130, high: 400, bend: [1.25, 0.95], gain: 0.8, breath: 0.25 });
      applause(d, LO, r, 4.5, (t) => 380 * Math.min(1, t / 0.5) * Math.exp(-Math.max(0, t - 1.6) / 1.1), 1.1);
    });
    case 'roar': return make(LO, 5.5, 0.95, (d) => {
      shout(d, LO, r, { n: 85, len: 4.2, spread: 0.7, from: ['ah', 'eh', 'at'], to: 'ah', low: 130, high: 460, bend: [1.4, 1], gain: 1, breath: 0.22 });
      applause(d, LO, r, 5.5, (t) => 420 * Math.min(1, t / 0.9) * Math.exp(-Math.max(0, t - 2.4) / 1.2), 1);
      for (let i = 0; i < 3; i++) { // a few whistles
        const at = 0.5 + r() * 1.8, f = 2100 + r() * 900;
        let ph = 0;
        for (let k = 0, s0 = Math.floor(at * LO), n = Math.floor(0.45 * LO); k < n; k++) {
          const u = k / n;
          ph += TAU * f * (1 + 0.22 * Math.sin(Math.PI * u)) / LO;
          d[s0 + k] += 0.35 * Math.sin(Math.PI * u) * Math.sin(ph);
        }
      }
    });
    // A ground full of people talking, joined up so that it loops.
    case 'murmur': {
      const len = 9, join = 1;
      const raw = make(LO, len + join, 0.5, (d) => {
        for (let i = 0; i < 34; i++) {
          const base = 95 + r() * 130, near = 0.2 + 0.8 * r() * r();
          let t = r() * 0.6;
          while (t < len + join - 0.4) {
            // A phrase of a few syllables, then a listen.
            const words = 3 + Math.floor(r() * 9);
            for (let k = 0; k < words && t < len + join - 0.4; k++) {
              const v: Vowel[] = ['ah', 'eh', 'oo', 'ow'];
              const p = base * (0.9 + r() * 0.3), l = 0.09 + r() * 0.16;
              voice(d, LO, r, { at: t, len: l, gain: near * (0.5 + r() * 0.5), hz: [p, p * 1.05, p * 0.92], from: v[Math.floor(r() * 4)], to: v[Math.floor(r() * 4)], breath: 0.25, attack: 0.025, release: 0.05 });
              t += l + r() * 0.06;
            }
            t += 0.3 + r() * 1.6;
          }
        }
        burst(d, LO, r, 0, 150, 700, 1e6, 0.5, 0.01); // the wash behind them
      }).data;
      const n = len * LO, x = join * LO, data = raw.slice(0, n);
      for (let i = 0; i < x; i++) {
        const u = i / x;
        data[i] = raw[i] * Math.sqrt(u) + raw[n + i] * Math.sqrt(1 - u);
      }
      return { rate: LO, data };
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
  private buffers = new Map<SoundName, AudioBuffer>();
  private bedOn = false;
  private sleep = 0;

  constructor() {
    const limit = this.ctx.createDynamicsCompressor();
    limit.threshold.value = -8; limit.knee.value = 6; limit.ratio.value = 8; limit.attack.value = 0.002; limit.release.value = 0.2;
    this.bed.gain.value = 0;
    for (const g of [this.fx, this.crowd, this.bed]) g.connect(this.master);
    this.master.connect(limit).connect(this.ctx.destination);
    this.master.gain.value = soundSettings.on ? soundSettings.volume ** 1.5 : 0;
    // Work the sounds out a few at a time, so the first replay doesn't stutter.
    const todo: SoundName[] = ['bounce', 'bat', 'block', 'gloves', 'pad', 'edge', 'nick', 'body', 'stumps', 'murmur', 'cheer', 'roar', 'ooh', 'appeal', 'clap'];
    const next = () => { const n = todo.shift(); if (!n) return; this.buffer(n); if (n === 'murmur') this.startBed(); setTimeout(next, 30); };
    setTimeout(next, 0);
    document.addEventListener('visibilitychange', () => { if (document.hidden) void this.ctx.suspend(); });
  }
  buffer(name: SoundName): AudioBuffer {
    let b = this.buffers.get(name);
    if (!b) {
      const s = renderSound(name);
      b = this.ctx.createBuffer(1, s.data.length, s.rate);
      b.getChannelData(0).set(s.data);
      this.buffers.set(name, b);
    }
    return b;
  }
  /** The murmur, twice over and out of step, one on each side. */
  private startBed() {
    if (this.bedOn) return;
    this.bedOn = true;
    const buf = this.buffer('murmur');
    for (const side of [-0.7, 0.7]) {
      const src = this.ctx.createBufferSource(), pan = this.ctx.createStereoPanner();
      src.buffer = buf; src.loop = true; pan.pan.value = side;
      src.connect(pan).connect(this.bed);
      src.start(0, side < 0 ? 0 : buf.duration * 0.47);
    }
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
  private live = new Set<{ src: AudioBufferSourceNode; gain: GainNode }>();

  load(b: BallRecord, tl: Timeline) {
    this.hush(0.3); // the last ball's cheers make way
    this.ball = b; this.tl = tl;
    this.cues = soundCues(b, tl);
  }
  play() {
    if (typeof AudioContext === 'undefined') return;
    try { out ??= new Output(); } catch { return; } // no audio device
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
