// Sums calibrate.ts output lines (stdin) and prints the metrics against targets.
import { readFileSync } from 'node:fs';
const lines = readFileSync(0, 'utf8').trim().split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));
const c: Record<string, number> = {}; const kinds: Record<string, number> = {}; const sessions: number[] = [];
for (const l of lines) { for (const [k, v] of Object.entries(l.c)) c[k] = (c[k] ?? 0) + (v as number); for (const [k, v] of Object.entries(l.kinds)) kinds[k] = (kinds[k] ?? 0) + (v as number); sessions.push(...l.sessions); }
const g = (k: string) => c[k] ?? 0;
const pct = (a: number, b: number) => `${((100 * a) / Math.max(1, b)).toFixed(1)}%`;
const rows: [string, string, string][] = [
  ['Runs per over', (6 * g('runs') / g('balls')).toFixed(2), '3.0-3.5'],
  ['Dot balls', pct(g('dots'), g('balls')), '~72-78%'],
  ['Singles / 2s / 3s per ball', `${pct(g('r1'), g('balls'))} / ${pct(g('r2'), g('balls'))} / ${pct(g('r3'), g('balls'))}`, '~15% / ~3% / ~0.5%'],
  ['Fours / sixes per ball', `${pct(g('fours'), g('balls'))} / ${pct(g('sixes'), g('balls'))}`, '~5% / ~0.3%'],
  ['Balls per wicket (top order)', (g('balls') / Math.max(1, g('wkts'))).toFixed(0), '55-70'],
  ['Balls per wicket: pace / spin', `${(g('balls.pace') / Math.max(1, g('wkts.pace'))).toFixed(0)} / ${(g('balls.spin') / Math.max(1, g('wkts.spin'))).toFixed(0)}`, ''],
  ['Leaves: pace / spin', `${pct(g('leaves.pace'), g('balls.pace'))} / ${pct(g('leaves.spin'), g('balls.spin'))}`, '20-25% / under 10%'],
  ['Plays and misses / edges per ball', `${pct(g('missed'), g('balls'))} / ${pct(g('edges'), g('balls'))}`, '~8-12% / ~4-6%'],
  ['Loose balls', pct(g('loose'), g('balls')), '~8-12%'],
  ['Runs per loose ball / boundaries off them', `${(g('looseRuns') / Math.max(1, g('loose'))).toFixed(2)} / ${pct(g('looseBoundaries'), g('loose'))}`, '~1.5+ / ~25%+'],
];
console.log(`${g('balls')} balls, ${sessions.length} sessions`);
for (const [k, v, t] of rows) console.log(`${k.padEnd(40)} ${v.padEnd(22)} ${t}`);
sessions.sort((a, b) => a - b);
const q = (p: number) => sessions[Math.floor(p * (sessions.length - 1))];
console.log(`Session runs (30 overs): min ${q(0)}, 10% ${q(0.1)}, median ${q(0.5)}, 90% ${q(0.9)}, max ${q(1)}   target median ~95-105, 10% under 60, 90% over 130`);
console.log('Dismissals', kinds, 'drops', g('drops'), 'loose by kind', { hv: g('loose.halfVolley'), ft: g('loose.fullToss'), lh: g('loose.longHop'), w: g('loose.wide') });
