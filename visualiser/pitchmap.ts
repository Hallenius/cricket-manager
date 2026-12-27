import type { PitchReport } from '../src/engine/index.ts';

export const roughWord = (v: number) => (v < 0.12 ? 'none' : v < 0.3 ? 'a little' : v < 0.5 ? 'some' : v < 0.7 ? 'marked' : 'deep');

/**
 * Top-down drawing of the strip: the end bowled to this over on the right,
 * the other end on the left (turned round, so its off sides swap). Rough is
 * shaded by depth, the scuffed length is hatched, cracks drawn to scale.
 */
export function pitchMap(r: PitchReport): string {
  const L = 22.56, HW = 1.525, K = 1.5; // stretch the width so the marks read
  const X = (x: number) => (x + 1.6).toFixed(2);
  const Y = (y: number) => (HW * K + 0.9 - y * K).toFixed(2);
  const W = L + 3.2, H = 2 * HW * K + 1.8;
  const g = r.now.grass, d = r.now.dust;
  const mix = (a: number[], b: number[], t: number) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
  const base = mix(mix([214, 196, 140], [120, 160, 80], g), [196, 170, 120], d * 0.6);
  const rgb = (c: number[]) => `rgb(${c.join(',')})`;
  // Turn the other end's marks round: x -> L - x, y -> -y.
  const flip = (f: { cx: number; cy: number; rx: number; ry: number; intensity: number }) => ({ ...f, cx: L - f.cx, cy: -f.cy });
  const marks = [...r.map.rough[0].map((f) => ({ f, end: 0 })), ...r.map.rough[1].map((f) => ({ f: flip(f), end: 1 }))];
  const roughSvg = marks.filter((m) => m.f.intensity >= 0.05).map(({ f }) => `<ellipse cx="${X(f.cx)}" cy="${Y(f.cy)}" rx="${f.rx}" ry="${(f.ry * K).toFixed(2)}" fill="#7a4a1f" fill-opacity="${(0.15 + 0.75 * f.intensity).toFixed(2)}"/>`).join('');
  const scuff = (end: 0 | 1, s: number) => {
    if (s < 0.05) return '';
    const x0 = end === 0 ? L - 8 : 4, x1 = end === 0 ? L - 4 : 8;
    return `<rect x="${X(x0)}" y="${Y(0.38)}" width="${x1 - x0}" height="${(0.76 * K).toFixed(2)}" fill="url(#phatch)" opacity="${(0.25 + 0.7 * s).toFixed(2)}"/>`;
  };
  const cracks = r.map.cracks.map((c) => `<line x1="${X(c.x0)}" y1="${Y(c.y0)}" x2="${X(c.x1)}" y2="${Y(c.y1)}" stroke="#3b2a17" stroke-width="${Math.max(0.035, c.width * 4).toFixed(3)}" stroke-linecap="round"/>`).join('');
  const stumps = (x: number) => `<rect x="${(+X(x) - 0.08).toFixed(2)}" y="${Y(0.12)}" width="0.16" height="${(0.24 * K).toFixed(2)}" fill="#f4efe0"/>`;
  const crease = (x: number) => `<line x1="${X(x)}" y1="${Y(HW)}" x2="${X(x)}" y2="${Y(-HW)}" stroke="#fff" stroke-width="0.05"/>`;
  // Labels beside each end's two rough patches (which side is whose off stump flips at the far end).
  const lab = (x: number, y: number, t: string, anchor: string) => `<text x="${X(x)}" y="${Y(y)}" font-size="0.55" text-anchor="${anchor}" dominant-baseline="middle">${t}</text>`;
  const e0 = r.ends[0], e1 = r.ends[1];
  const labels = [
    lab(L - 4.1, 0.65, `RH off: ${roughWord(e0.rhOff)}`, 'end'), lab(L - 4.1, -0.65, `LH off: ${roughWord(e0.lhOff)}`, 'end'),
    lab(4.1, -0.65, `RH off: ${roughWord(e1.rhOff)}`, 'start'), lab(4.1, 0.65, `LH off: ${roughWord(e1.lhOff)}`, 'start'),
  ].join('');
  return `<figure class="pmap"><svg viewBox="0 0 ${W.toFixed(2)} ${H.toFixed(2)}" role="img" aria-label="Top-down view of the pitch showing rough, scuffing and cracks">
    <defs><pattern id="phatch" width="0.35" height="0.35" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="0.35" stroke="#6b4a26" stroke-width="0.12"/></pattern></defs>
    <rect x="${X(-1.2)}" y="${Y(HW)}" width="${L + 2.4}" height="${(2 * HW * K).toFixed(2)}" rx="0.15" fill="${rgb(base)}"/>
    ${scuff(0, e0.scuff)}${scuff(1, e1.scuff)}${roughSvg}${cracks}
    ${crease(1.22)}${crease(L - 1.22)}${stumps(0)}${stumps(L)}${labels}
  </svg><figcaption><span>\u25c0 Other end${e1.scuff >= 0.05 ? `, length ${roughWord(e1.scuff)}` : ''}</span><span>End bowled to this over${e0.scuff >= 0.05 ? `, length ${roughWord(e0.scuff)}` : ''} \u25b6</span></figcaption>
  <div class="plegend"><span><i class="lr"></i>Rough (darker is deeper)</span><span><i class="ls"></i>Scuffed length</span><span><i class="lc"></i>Cracks</span></div></figure>`;
}
