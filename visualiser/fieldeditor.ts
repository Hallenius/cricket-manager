// A field editor: drag fielders around the ground, then save the field.
import { labelFielder } from './fieldlabel.ts';
import { paintOval } from './grass.ts';
import { BATTER_STUMPS_X, fieldWarnings, fitField, positionName, ropeAt, unfitField, ROUND_ROPE, type FielderSpot, type Rope } from '../src/engine/index.ts';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
let dlg: HTMLDialogElement | null = null;

/**
 * Open the editor on a field (spots as for a right-hander: off side on the right).
 * The ground is drawn to its real shape, with the field set to suit it. Fields
 * are kept as they'd be on a standard ground, so they fit any other.
 * onSave gets the new spots; the keeper and the bowler stay where they are.
 */
export function openFieldEditor(title: string, start: FielderSpot[], onSave: (spots: FielderSpot[]) => void, rope: Rope = ROUND_ROPE) {
  if (!dlg) {
    dlg = document.createElement('dialog');
    dlg.className = 'pinfo fed';
    dlg.setAttribute('aria-labelledby', 'fedTitle');
    document.body.appendChild(dlg);
  }
  const fresh = () => fitField(start, rope).map((s) => ({ ...s }));
  let spots = fresh();
  dlg.innerHTML = `<div class="rphead"><h2 id="fedTitle">${esc(title)}</h2><button id="fedClose">Cancel</button></div>
    <p class="muted small">Drag any fielder. The view is from behind the bowler to a right-hander (off side on the right); it mirrors for left-handers.</p>
    <canvas id="fedCanvas" aria-label="Field editor: drag fielders"></canvas>
    <p class="warnline" id="fedWarn"></p>
    <ul class="fedlist" id="fedList"></ul>
    <div class="bar"><button class="go" id="fedSave">Use this field</button><button id="fedReset">Start again</button></div>`;
  const c = dlg.querySelector('#fedCanvas') as HTMLCanvasElement;
  const mid = BATTER_STUMPS_X / 2;
  let k = 1, cx = 0, cy = 0;
  const toP = (s: FielderSpot) => ({ x: BATTER_STUMPS_X - s.d * Math.cos((s.az * Math.PI) / 180), y: s.d * Math.sin((s.az * Math.PI) / 180) });
  const toScreen = (s: FielderSpot) => { const p = toP(s); return [cx + p.y * k, cy + (p.x - mid) * k]; };
  const draw = () => {
    const w = c.clientWidth, h = c.clientHeight, dpr = window.devicePixelRatio || 1;
    c.width = w * dpr; c.height = h * dpr;
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    cx = w / 2; cy = h / 2; k = Math.min((w / 2 - 10) / (rope.square + 3), (h / 2 - 10) / (rope.straight + 3));
    g.clearRect(0, 0, w, h);
    paintOval(g, cx, cy, rope.square * k, rope.straight * k);
    g.strokeStyle = 'rgba(255,255,255,0.8)'; g.lineWidth = 1.5; g.stroke();
    g.strokeStyle = 'rgba(255,255,255,0.3)'; g.setLineDash([4, 4]); g.beginPath(); g.arc(cx, cy, 27.4 * k, 0, Math.PI * 2); g.stroke(); g.setLineDash([]);
    g.fillStyle = '#c9b27a'; g.fillRect(cx - 1.5 * k, cy - mid * k, 3 * k, BATTER_STUMPS_X * k);
    g.font = '12px Barlow, sans-serif'; g.textAlign = 'center';
    g.fillStyle = 'rgba(255,255,255,0.6)'; g.fillText('off side', cx + 50 * k, cy); g.fillText('leg side', cx - 50 * k, cy);
    for (const s of spots) {
      const [x, y] = toScreen(s);
      const fixed = s.name === 'the keeper' || s.name === 'the bowler';
      g.fillStyle = fixed ? 'rgba(243,241,232,0.6)' : '#f3f1e8';
      g.beginPath(); g.arc(x, y, 7, 0, Math.PI * 2); g.fill();
      const cordon = s.name.includes('slip') || s.name === 'gully';
      if (!cordon) { g.fillStyle = 'rgba(255,255,255,0.85)'; labelFielder(g, s, x, y, cx, 11, 20); }
    }
    const warn = fieldWarnings(spots);
    dlg!.querySelector('#fedWarn')!.textContent = warn.join(' ');
    dlg!.querySelector('#fedList')!.innerHTML = spots.filter((s) => s.name !== 'the bowler').map((s) => `<li>${esc(s.name)}</li>`).join('');
  };
  let drag = -1;
  const local = (e: PointerEvent) => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const hit = (px: number, py: number) => {
    let best = -1, bd = 18;
    spots.forEach((s, i) => {
      if (s.name === 'the keeper' || s.name === 'the bowler') return;
      const [x, y] = toScreen(s);
      const d = Math.hypot(x - px, y - py);
      if (d < bd) { bd = d; best = i; }
    });
    return best;
  };
  c.addEventListener('pointerdown', (e) => { const [px, py] = local(e); drag = hit(px, py); if (drag >= 0) { c.setPointerCapture(e.pointerId); e.preventDefault(); } });
  c.addEventListener('pointermove', (e) => {
    const [px, py] = local(e);
    if (drag < 0) { c.style.cursor = hit(px, py) >= 0 ? 'grab' : ''; return; }
    c.style.cursor = 'grabbing';
    let y = (px - cx) / k, x = (py - cy) / k + mid;
    const r = Math.hypot(x - mid, y);
    const deepest = ropeAt(rope, x - mid, y) - 2;
    if (r > deepest) { x = mid + ((x - mid) * deepest) / r; y = (y * deepest) / r; }
    const az = (Math.atan2(y, BATTER_STUMPS_X - x) * 180) / Math.PI;
    const d = Math.max(2, Math.hypot(BATTER_STUMPS_X - x, y));
    spots[drag] = { name: positionName(az, d), az, d };
    draw();
  });
  const drop = () => { drag = -1; c.style.cursor = ''; };
  c.addEventListener('pointerup', drop);
  c.addEventListener('pointercancel', drop);
  dlg.querySelector('#fedClose')!.addEventListener('click', () => dlg!.close());
  dlg.querySelector('#fedReset')!.addEventListener('click', () => { spots = fresh(); draw(); });
  dlg.querySelector('#fedSave')!.addEventListener('click', () => { onSave(unfitField(spots, rope).map((s) => ({ ...s }))); dlg!.close(); });
  if (!dlg.open) dlg.showModal();
  requestAnimationFrame(draw);
}
