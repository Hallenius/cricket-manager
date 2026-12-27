import { newSeason, aiXI, startFixture, tossFor, playNextOver, type MatchState } from '../../src/engine/index.ts';
const seed = Number(process.argv[2] ?? 1), n = Number(process.argv[3] ?? 3), season = Number(process.argv[4] ?? 0);
const s = newSeason(seed, season);
for (const f of s.fixtures.slice(0, n)) {
  let m: MatchState = startFixture(s, f, [aiXI(s, f, f.home), aiXI(s, f, f.away)], tossFor(s, f));
  const style: Record<string, string> = {};
  for (const t of m.teams) for (const p of t.players) style[p.name] = p.bowlStyle;
  const c = { legal: 0, dots: 0, r1: 0, r2: 0, r3: 0, r4: 0, r6: 0, wides: 0, nb: 0, extras: 0, batRuns: 0, wk: 0 };
  const bowl: Record<string, { b: number; r: number; w: number }> = {};
  for (let i = 0; i < 900 && !m.result; i++) {
    m = playNextOver(m);
    for (const b of m.lastOver!.balls) {
      const o = b.outcome; const st = style[b.bowler] ?? 'x';
      const k = /Spin/.test(st) ? 'spin' : 'pace'; const e = (bowl[k] ??= { b: 0, r: 0, w: 0 });
      if (o.legal) { c.legal++; e.b++; }
      if (o.wide) c.wides++; if (o.noBall) c.nb++;
      c.extras += o.extras; c.batRuns += o.runs; e.r += o.runs + o.extras;
      if (o.wicket && o.wicket.kind !== 'run out') e.w++;
      if (o.wicket) c.wk++;
      if (o.legal && o.runs === 0 && o.extras === 0) c.dots++;
      if (o.boundary === 4) c.r4++; else if (o.boundary === 6) c.r6++; else if (o.runs === 1) c.r1++; else if (o.runs === 2) c.r2++; else if (o.runs === 3) c.r3++;
    }
  }
  const inns = m.summaries.map((x) => {
    const order = x.order; const cards = order.map((nm, pos) => ({ pos, ...(x.card[nm] ?? { runs: 0, balls: 0, fours: 0, sixes: 0 }), batted: !!x.card[nm] && (x.card[nm].balls > 0 || !!x.card[nm].out), out: !!x.card[nm]?.out && x.card[nm].out !== 'not out' }));
    return { runs: x.runs, wickets: x.wickets, overs: x.overs, balls: x.balls, declared: !!x.declared, cards: cards.map(({ pos, runs, balls, fours, sixes, batted, out }) => ({ pos, runs, balls, fours, sixes, batted, out })) };
  });
  console.log(JSON.stringify({ result: m.result, draw: m.winner === -1, inns, c, bowl, days: (m as any).day ?? null }));
}
