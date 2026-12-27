import type { FielderSpot } from '../src/engine/index.ts';

/**
 * Write a fielder's name by their dot at (x, y). Close fielders get it out to
 * the side, away from the pitch (centred at cx), so names round the bat don't
 * run into each other; everyone else gets it above, or below when behind square.
 */
export function labelFielder(g: CanvasRenderingContext2D, f: FielderSpot, x: number, y: number, cx: number, above = 8, below = 16) {
  const name = f.name.replace('the ', '');
  if (f.d < 18.5 && f.name !== 'the bowler' && f.name !== 'the keeper') {
    const side = x >= cx ? 1 : -1;
    g.textAlign = side > 0 ? 'left' : 'right';
    g.fillText(name, x + side * 10, y + (Math.abs(f.az) > 90 ? 12 : 4));
    g.textAlign = 'center';
  } else g.fillText(name, x, y + (Math.abs(f.az) > 90 ? below : -above));
}
