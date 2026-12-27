// First-class calibration: whole four-day Shield matches between generated
// state sides. Prints one JSON line per match for calibrate-fc-report.ts.
//   node tools/calibrate-fc.ts <seed> <matches>
import { newSeason, aiXI, startFixture, tossFor, playNextOver, battingRating, type MatchState } from '../src/engine/index.ts';

const seed = Number(process.argv[2] ?? 1);
const n = Number(process.argv[3] ?? 3);
const s0 = newSeason(seed, 0);
const s = process.env.CAL_NOTRAITS ? { ...s0, squads: s0.squads.map((q) => ({ ...q, players: q.players.map((p) => ({ ...p, dev: p.dev && { ...p.dev, traits: [] } })) })) } : s0;
for (const f of s.fixtures.slice(0, n)) {
  let m: MatchState = startFixture(s, f, [aiXI(s, f, f.home), aiXI(s, f, f.away)], tossFor(s, f));
  const balls = { legal: 0, edge: 0, miss: 0, middle: 0, left: 0 };
  const dismissals: Record<string, number> = {};
  for (let i = 0; i < 800 && !m.result; i++) {
    m = playNextOver(m);
    for (const b of m.lastOver!.balls) {
      if (b.outcome.legal) balls.legal++;
      const c = b.shot.contact;
      if (c === 'thin edge' || c === 'thick edge') balls.edge++; else if (c === 'missed') balls.miss++; else if (c === 'middle') balls.middle++; else balls.left++;
      if (b.outcome.wicket) { const k = process.env.DETAIL ? `${b.outcome.wicket.kind}:${b.shot.contact}:${b.shot.shot}` : b.outcome.wicket.kind; dismissals[k] = (dismissals[k] ?? 0) + 1; }
    }
  }
  const innings = m.summaries.map((x) => ({ runs: x.runs, wickets: x.wickets, overs: x.overs, declared: !!x.declared }));
  const bat: { pos: number; runs: number; balls: number; out: boolean; name: string; rank: number }[] = [];
  for (const x of m.summaries) {
    const team = m.teams[x.battingTeam];
    const top = x.order.slice(0, 6).map((n2) => team.players.find((p) => p.name === n2)!).filter(Boolean).sort((a, b2) => battingRating(b2) - battingRating(a)).map((p) => p.name);
    x.order.forEach((name, pos) => { const c = x.card[name]; if (c) bat.push({ pos, runs: c.runs, balls: c.balls, out: !!c.out && c.out !== 'not out', name, rank: top.indexOf(name) }); });
  }
  const bw: Record<string, { o: number; w: number }> = {};
  for (const x of m.summaries) for (const [n2, f2] of Object.entries(x.figures)) { const e = (bw[n2] ??= { o: 0, w: 0 }); e.o += f2.balls / 6; e.w += f2.wickets; }
  const sixes = m.summaries.reduce((a, x) => a + Object.values(x.card).reduce((b2, c) => b2 + c.sixes, 0), 0);
  const maxW = Math.max(...Object.values(bw).map((e) => e.w)); const maxO = Math.max(...Object.values(bw).map((e) => e.o));
  console.log(JSON.stringify({ result: m.result, draw: m.winner === -1, innings, balls, dismissals, bat, sixes, maxW, maxO }));
}
