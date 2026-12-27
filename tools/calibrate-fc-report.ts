// Summarises tools/calibrate-fc.ts output (JSON lines on stdin).
import { readFileSync } from 'node:fs';
const rows: any[] = readFileSync(0, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
const q = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const inns = rows.flatMap((r) => r.innings);
const completed = inns.filter((i: any) => i.wickets === 10 || i.declared);
const first = rows.flatMap((r) => r.innings.slice(0, 2));
const tot = completed.map((i: any) => i.runs);
console.log(`${rows.length} matches, ${inns.length} innings`);
console.log(`Completed innings: min ${Math.min(...tot)}, 10% ${q(tot, 0.1)}, median ${q(tot, 0.5)}, 90% ${q(tot, 0.9)}, max ${Math.max(...tot)}   (target 80-500, median ~300)`);
console.log(`First innings median ${q(first.map((i: any) => i.runs), 0.5)}   (target ~300-330)`);
const rpo = inns.reduce((a: number, i: any) => a + i.runs, 0) / inns.reduce((a: number, i: any) => a + i.overs, 0);
console.log(`Run rate ${rpo.toFixed(2)} (target ~3.0-3.3)`);
console.log(`Draws ${rows.filter((r) => r.draw).length}/${rows.length}  innings wins ${rows.filter((r) => /innings/.test(r.result)).length}`);
const b = rows.reduce((a, r) => { for (const k of Object.keys(r.balls)) a[k] = (a[k] ?? 0) + r.balls[k]; return a; }, {} as Record<string, number>);
console.log(`Per ball: edges ${(100 * b.edge / b.legal).toFixed(1)}%, plays and misses ${(100 * b.miss / b.legal).toFixed(1)}%   (target edges ~4-6%, misses ~8-12%)`);
const d: Record<string, number> = rows.reduce((a, r) => { for (const k of Object.keys(r.dismissals)) a[k] = (a[k] ?? 0) + r.dismissals[k]; return a; }, {} as Record<string, number>);
const dt = Object.values(d).reduce((a: number, x: number) => a + x, 0);
console.log('Dismissals', Object.entries(d).sort((x, y) => y[1] - x[1]).map(([k, v]) => `${k} ${(100 * v / dt).toFixed(0)}%`).join(', '));
const pos = Array.from({ length: 11 }, () => ({ r: 0, b: 0, o: 0 }));
for (const r of rows) for (const x of r.bat) { pos[x.pos].r += x.runs; pos[x.pos].b += x.balls; if (x.out) pos[x.pos].o++; }
console.log('Average by position (target top 6 ~35-40, tail ~10-15):', pos.map((p, i) => `${i + 1}:${(p.r / Math.max(1, p.o)).toFixed(0)}`).join(' '));
const rk = Array.from({ length: 6 }, () => ({ r: 0, o: 0 }));
for (const r of rows) for (const x of r.bat) if (x.rank >= 0) { rk[x.rank].r += x.runs; if (x.out) rk[x.rank].o++; }
console.log('Top six by batting ability, best first (target best 2-3 in the 40s, rest ~25-35):', rk.map((p, i) => `${i + 1}:${(p.r / Math.max(1, p.o)).toFixed(0)}`).join(' '));
const top6 = pos.slice(0, 6).reduce((a, p) => ({ r: a.r + p.r, o: a.o + p.o, b: a.b + p.b }), { r: 0, o: 0, b: 0 });
console.log(`Top six: average ${(top6.r / top6.o).toFixed(1)}, strike rate ${(100 * top6.r / top6.b).toFixed(0)} (target ~35-40, SR ~50)`);
console.log(`Sixes per match ${(rows.reduce((a, r) => a + r.sixes, 0) / rows.length).toFixed(1)} (target ~2)`);
const mw = rows.map((r) => r.maxW); const mo = rows.map((r) => r.maxO);
console.log(`Best bowler's match: median ${q(mw, 0.5)} wkts, 10+ wkts in ${mw.filter((w) => w >= 10).length}/${rows.length} matches; most overs by one bowler median ${q(mo, 0.5).toFixed(0)}, max ${Math.max(...mo).toFixed(0)}`);
