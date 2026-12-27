import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  newSeason, nextSeason, recordResult, table, involves, setupFor, aiXI, leagueRounds, modeOf, addAbsences, addCalendarEvent, unavailableFor, absenceFor,
  fixturesDuring, seasonDate, seasonStart, seasonEvents, finalDates, daysBetween, formatDate, formatRange, seasonLabel, datesOf, startFixture, tossFor, developBlock, createRng,
  type FixtureResult, type Season,
} from '../src/engine/index.ts';

const blank = (winner = -1): FixtureResult => ({ text: 'x', winner, innings: [], bonus: [{ bat: 0, bowl: 0 }, { bat: 0, bowl: 0 }], teams: [[], []] });
const s = newSeason(11, 2, { mode: 'full' });
const playLeague = (s0: Season) => s0.fixtures.reduce((x, f) => recordResult(x, f.id, blank(f.home < f.away ? 0 : 1)), s0);

describe('full-length season', () => {
  it('is ten rounds, everyone home and away once, 5 at home each', () => {
    assert.equal(s.fixtures.length, 30);
    assert.equal(leagueRounds(s), 10);
    for (let r = 1; r <= 10; r++) assert.equal(new Set(s.fixtures.filter((f) => f.round === r).flatMap((f) => [f.home, f.away])).size, 6);
    assert.equal(new Set(s.fixtures.map((f) => `${f.home}-${f.away}`)).size, 30);
    for (let t = 0; t < 6; t++) assert.equal(s.fixtures.filter((f) => f.home === t).length, 5);
  });

  it('has the shape of the real season in every year', () => {
    assert.equal(seasonStart(2026), '2026-10-08');
    assert.deepEqual(finalDates(2026), { from: '2027-03-25', to: '2027-03-29' });
    for (let y = 2026; y < 2046; y++) {
      const x = newSeason(y, 0, { mode: 'full', startYear: y });
      assert.match(formatDate(seasonStart(y)), /^Thu/);
      const [gap] = seasonEvents(y);
      for (const f of x.fixtures) {
        const d = datesOf(f)!;
        assert.equal(daysBetween(d.from, d.to), 3);
        assert.ok(d.from >= `${y}-10-04` && d.to < finalDates(y).from, `${d.from}`);
        assert.ok(d.to < gap.from || d.from > gap.to, 'no Shield cricket in the break');
        assert.equal(f.month, Number(d.from.slice(5, 7)));
      }
      assert.ok(daysBetween(gap.from, gap.to) > 50);
      assert.equal(finalDates(y).from.slice(5, 7), '03');
      // At least five clear days between a side's matches.
      for (let t = 0; t < 6; t++) {
        const mine = x.fixtures.filter((f) => involves(f, t)).sort((a, b) => a.round - b.round);
        // Never more than three in a row at home or away.
        assert.doesNotMatch(mine.map((f) => (f.home === t ? 'H' : 'A')).join(''), /HHHH|AAAA/);
        for (let i = 1; i < mine.length; i++) assert.ok(daysBetween(mine[i - 1].end!, mine[i].start!) > 5);
      }
    }
  });

  it('plays through to a dated final, develops every round, and rolls on a year', () => {
    let x = playLeague(s);
    assert.equal(table(x)[0].played, 10);
    const fin = x.fixtures.find((f) => f.final)!;
    assert.equal(fin.round, 11);
    assert.equal(fin.start, '2027-03-25');
    assert.equal(setupFor(x, fin).weather.length, 15);
    assert.equal(x.developed!.length, 10);
    x = recordResult(x, 'final', blank());
    assert.equal(x.champion, fin.home);
    assert.equal(x.developed!.length, 11, 'round 7 and the final are kept apart');
    const n = nextSeason(x);
    assert.equal(modeOf(n), 'full');
    assert.equal(n.startYear, 2027);
    assert.equal(n.fixtures.length, 30);
    assert.ok(n.fixtures[0].start!.startsWith('2027-10'));
    assert.equal(n.events![0].from.slice(0, 7), '2027-12');
  });

  it('grows players as much in a year as the short season', () => {
    const young = s.squads.flatMap((q) => q.players).slice(0, 40).map((p) => ({ ...p, age: 20, dev: { ...p.dev!, pa: p.ca + 40 } }));
    const grow = (n: number, weight?: number) => young.reduce((t, p) => {
      let q = p as typeof young[number] | ReturnType<typeof developBlock>;
      const r = createRng(1);
      for (let i = 0; i < n; i++) q = developBlock(q, { played: 1, season: 1, weight }, r);
      return t + q.ca - p.ca;
    }, 0) / young.length;
    const short = grow(6), full = grow(11, 6 / 11);
    assert.ok(short > 1 && Math.abs(short - full) < 0.5, `${short} v ${full}`);
  });

  it('keeps today\u2019s date', () => {
    assert.equal(seasonDate(s), '2026-10-01');
    const f = s.fixtures[0];
    assert.equal(daysBetween(f.end!, seasonDate(recordResult(s, f.id, blank()))!), 1);
    assert.equal(formatDate('2026-10-08'), 'Thu 8 Oct 2026');
    assert.equal(formatRange({ from: '2026-10-30', to: '2026-11-02' }), '30 Oct \u2013 2 Nov');
    assert.equal(seasonLabel(2099), '2099-00');
  });

  it('leaves tired bowlers fresher after a longer gap', () => {
    const f = s.fixtures.find((x) => x.round === 1)!;
    const xi = aiXI(s, f, f.home);
    const bowler = xi.players.find((p) => p.role.kind === 'bowler')!;
    const inn = { battingTeam: 1, figures: { [bowler.name]: { balls: 360, runs: 150, wickets: 2, maidens: 5 } }, card: {}, order: [], bowlingOrder: [], runs: 0, wickets: 0 } as unknown as FixtureResult['innings'][number];
    const x: Season = { ...s, fixtures: s.fixtures.map((g) => (g.id === f.id ? { ...g, result: { ...blank(), innings: [inn] } } : g)) };
    const energy = (round: number) => {
      const g = x.fixtures.find((y) => y.round === round && involves(y, f.home))!;
      const me = g.home === f.home ? 0 : 1;
      const teams = [aiXI(x, g, g.home), aiXI(x, g, g.away)] as Parameters<typeof startFixture>[2];
      teams[me] = xi;
      return startFixture(x, g, teams, tossFor(x, g)).condition[bowler.id].energy;
    };
    assert.ok(energy(2) < 1);
    assert.equal(energy(7), 1);
  });
});

describe('players away', () => {
  const f = s.fixtures.find((x) => x.round === 5)!;
  const star = aiXI(s, f, f.home).players[0];
  const test = { from: '2026-11-20', to: '2026-11-28' };

  it('a call-up rules a player out of the matches it clashes with, and only those', () => {
    const x = addAbsences(s, [{ playerId: star.id, reason: 'international', note: 'First Test', ...test }]);
    const missed = x.fixtures.filter((g) => involves(g, f.home) && unavailableFor(x, g).includes(star.id));
    assert.deepEqual(missed.map((g) => g.round), [5]);
    assert.equal(absenceFor(x, f, star.id)?.note, 'First Test');
    assert.ok(!aiXI(x, f, f.home).players.some((p) => p.id === star.id));
    assert.equal(aiXI(x, f, f.home).players.length, 11);
    assert.equal(s.absences, undefined, 'the season passed in is left alone');
  });

  it('a side still fields eleven with six away', () => {
    const x = addAbsences(s, aiXI(s, f, f.home).players.slice(0, 6).map((p) => ({ playerId: p.id, reason: 'international' as const, ...test })));
    assert.equal(new Set(aiXI(x, f, f.home).players.map((p) => p.id)).size, 11);
  });

  it('a tour goes on the calendar and shows which Shield matches it clashes with', () => {
    const x = addCalendarEvent(s, { id: 'nz', name: 'New Zealand in Australia', kind: 'international', ...test });
    assert.deepEqual(x.events!.map((e) => e.id), ['nz', 'summer-break']);
    assert.deepEqual([...new Set(fixturesDuring(x, test).map((g) => g.round))], [5]);
  });
});

describe('short season', () => {
  it('is as it was: five rounds, no dates, nobody away', () => {
    const x = newSeason(11, 2);
    assert.equal(modeOf(x), 'short');
    assert.equal(x.fixtures.length, 15);
    assert.ok(x.fixtures.every((f) => !f.start));
    assert.equal(seasonDate(x), undefined);
    const fin = recordResult(playLeague(x), 'final', blank());
    assert.deepEqual(fin.developed, [1, 2, 3, 4, 5, 7]);
    assert.equal(nextSeason(fin).fixtures.length, 15);
  });
});
