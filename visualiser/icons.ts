// A small inline icon set (24px grid, drawn with strokes in the current text colour).
const P: Record<string, string> = {
  play: '<path d="M7 4.5v15l12-7.5z" fill="currentColor" stroke="none"/>',
  pause: '<path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor" stroke="none"/>',
  replay: '<path d="M4 12a8 8 0 1 0 2.6-5.9"/><path d="M4 4v5h5"/>',
  cube: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5l8 4.5 8-4.5M12 12v9"/>',
  ball: '<circle cx="12" cy="12" r="8"/><path d="M8.2 5a12 12 0 0 1 0 14M11 4.2a14 14 0 0 1 0 15.6" />',
  eye: '<path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="2.8"/>',
  sound: '<path d="M4 9.5v5h3.500l4.500 4v-13l-4.500 4z"/><path d="M15.500 9a4.200 4.200 0 0 1 0 6M18 6.500a8 8 0 0 1 0 11"/>',
  mute: '<path d="M4 9.5v5h3.500l4.500 4v-13l-4.500 4z"/><path d="M16 9.500l5 5M21 9.500l-5 5"/>',
  step: '<path d="M6 5l9 7-9 7z" fill="currentColor" stroke="none"/><path d="M18 5v14"/>',
  fast: '<path d="M3 5l9 7-9 7zM12 5l9 7-9 7z" fill="currentColor" stroke="none"/>',
  wicket: '<path d="M7 21V8M12 21V8M17 21V8"/><path d="M6 5.5h5M13 5.5h5"/>',
  cup: '<path d="M6 4h12v4a6 6 0 0 1-12 0z"/><path d="M6 6H3.5a2.5 2.5 0 0 0 2.9 3.4M18 6h2.5a2.5 2.5 0 0 1-2.9 3.4M12 14v4M8 20h8"/>',
  moon: '<path d="M19.5 14.5A8 8 0 0 1 9.5 4.5 8 8 0 1 0 19.5 14.5z"/>',
  flag: '<path d="M5 21V4M5 5h12l-2.5 3.500L17 12H5"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  unlock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.5-2"/>',
  bat: '<rect x="9" y="2.5" width="5" height="13" rx="1.5" transform="rotate(45 11.5 9)"/><path d="M6.9 13.6L3.5 17" stroke-width="2.4"/>',
  target: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1" fill="currentColor"/>',
  field: '<ellipse cx="12" cy="12" rx="9" ry="8"/><rect x="10.8" y="8.5" width="2.4" height="7" rx=".5"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.500v2.500M12 19v2.500M2.5 12H5M19 12h2.500M5.3 5.300l1.8 1.800M16.9 16.900l1.8 1.800M5.3 18.700l1.8-1.800M16.9 7.100l1.8-1.8"/>',
  cloud: '<path d="M7 18.500a4.5 4.5 0 0 1-.6-8.960A6 6 0 0 1 18 10.500a4 4 0 0 1-.5 8z"/>',
  bolt: '<path d="M13 2.500L5 13.500h6l-1 8 8-11h-6z"/>',
  pulse: '<path d="M3 12h4l2.5-6 4 12 2.5-6h5"/>',
  up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  down: '<path d="M12 5v14M6 13l6 6 6-6"/>',
  back: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  table: '<rect x="3.5" y="5" width="17" height="14" rx="2"/><path d="M3.5 10h17M3.5 14.500h17M9.5 5v14"/>',
  chart: '<path d="M4 20V4M4 20h16"/><path d="M8 16v-5M12 16V7M16 16v-8" stroke-width="2.6"/>',
  users: '<circle cx="9" cy="8.5" r="3.2"/><path d="M3 19.500a6 6 0 0 1 12 0"/><circle cx="17" cy="9.5" r="2.5"/><path d="M16.5 14.600a5 5 0 0 1 4.5 4.9"/>',
  calendar: '<rect x="4" y="5.5" width="16" height="14.5" rx="2"/><path d="M4 10h16M8.5 3.500v4M15.5 3.500v4"/>',
  medal: '<circle cx="12" cy="15" r="5.500"/><path d="M9 10.300L6 3h4.500l1.500 4 1.500-4H18l-3 7.300M12 13v4"/>',
  star: '<path d="M12 3.500l2.6 5.4 5.9.8-4.3 4.1 1 5.900L12 16.900l-5.2 2.8 1-5.9-4.3-4.1 5.9-.8z"/>',
  gloves: '<path d="M7.5 21v-4L5 12.500V7a1.5 1.5 0 0 1 3 0v3.500V4.500a1.5 1.5 0 0 1 3 0v5-6a1.5 1.5 0 0 1 3 0v6-4.500a1.5 1.5 0 0 1 3 0V12l2-1.500a1.5 1.5 0 0 1 2 2.200L17.5 17v4z"/>',
  captain: '<circle cx="12" cy="12" r="8.5"/><path d="M15 9.300a4 4 0 1 0 0 5.4"/>',
  home: '<path d="M4 11l8-7 8 7v9h-5.500v-5.500h-5V20H4z"/>',
  save: '<path d="M12 4v11M7 10.500l5 5 5-5M5 20h14"/>',
  dumbbell: '<path d="M3 9.500v5M6 7v10M18 7v10M21 9.500v5M6 12h12"/>',
  swap: '<path d="M4 8h14l-3.5-3.500M20 16H6l3.5 3.5"/>',
  hand: '<path d="M4 13.500l5 5a3 3 0 0 0 4.2 0l6.3-6.3"/><path d="M4 9.500l5 5a3 3 0 0 0 4.2 0l6.3-6.3" opacity=".5"/>',
  cross: '<path d="M9 4h6v5h5v6h-5v5H9v-5H4V9h5z"/>',
  speech: '<path d="M4 5h16v11H11l-4.500 4V16H4z"/><path d="M8 9h8M8 12h5"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.500M12 7.600v.3"/>',
};
/** An inline icon. Decorative by default (the text beside it carries the meaning); pass a label when it stands alone. */
export function icon(name: keyof typeof P | string, label?: string): string {
  const body = P[name];
  if (!body) return '';
  const a11y = label ? `role="img" aria-label="${label}"` : 'aria-hidden="true"';
  return `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" ${a11y}>${body}</svg>`;
}
