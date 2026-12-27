// A quiet grass texture: one small seamless tile of blades, used behind the page
// (the top-down grounds are painted smooth, below). Mostly transparent, so the colour underneath
// still comes from the page or the canvas.

const SIZE = 256; // CSS pixels per repeat; drawn at twice that for sharp screens.
let tile: HTMLCanvasElement | null = null;

function grassTile(): HTMLCanvasElement {
  if (tile) return tile;
  const c = document.createElement('canvas');
  c.width = c.height = SIZE * 2;
  const g = c.getContext('2d')!;
  g.scale(2, 2);
  let s = 41;
  const r = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  g.lineCap = 'round';
  for (let i = 0; i < 2600; i++) {
    const x = r() * SIZE, y = r() * SIZE, len = 3 + r() * 5, lean = (r() - 0.5) * 4;
    const a = 0.04 + r() * 0.07;
    g.strokeStyle = r() < 0.5 ? `rgba(226,232,190,${a})` : `rgba(0,14,6,${a * 1.7})`;
    g.lineWidth = 0.6 + r() * 0.7;
    // Blades that cross an edge are drawn again on the far side, so tiles join up.
    for (const ox of [-SIZE, 0, SIZE]) for (const oy of [-SIZE, 0, SIZE]) {
      const X = x + ox, Y = y + oy;
      if (X < -8 || X > SIZE + 8 || Y < -8 || Y > SIZE + 8) continue;
      g.beginPath(); g.moveTo(X, Y); g.quadraticCurveTo(X, Y - len * 0.6, X + lean, Y - len); g.stroke();
    }
  }
  return (tile = c);
}

/** Hands the tile to the stylesheet as --grass (see body and the banners in app.html). */
export function installGrass(): void {
  document.documentElement.style.setProperty('--grass', `url(${grassTile().toDataURL()})`);
}

/** The top-down oval: smooth mown bands, a touch darker toward the rope, in the canvas's CSS pixels. */
export function paintOval(g: CanvasRenderingContext2D, cx: number, cy: number, rx: number, ry = rx): void {
  g.save();
  g.beginPath(); g.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
  g.fillStyle = '#34684a'; g.fill();
  g.clip();
  // An odd number of bands, so the middle one sits squarely across the pitch.
  const bands = 13, band = (ry * 2) / bands;
  g.fillStyle = 'rgba(255,255,230,0.045)';
  for (let i = 0; i < bands; i += 2) g.fillRect(cx - rx, cy - ry + i * band, rx * 2, band);
  g.translate(cx, cy); g.scale(rx, ry);
  const shade = g.createRadialGradient(0, 0, 0.35, 0, 0, 1);
  shade.addColorStop(0, 'rgba(0,20,8,0)'); shade.addColorStop(1, 'rgba(0,20,8,0.2)');
  g.fillStyle = shade; g.fillRect(-1, -1, 2, 2);
  g.restore();
  // Leave the oval as the current path, for the rope.
  g.beginPath(); g.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
}
