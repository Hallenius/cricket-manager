import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  AUS_TEAM, GROUNDS, NATIONS, addDays, aiXI, ashesIn, ausTests, datesOf, ensureInternational, findFixture, formatOf, nationOf, newSeason, nextSeason, nextStep, overlaps, recordResult, seasonDate, seasonEvents,
  seriesNames, toursIn, worldTests, type Fixture, type FixtureResult, type Season,
} from '../src/engine/index.ts';

const result = (x: Season, f: Fixture): FixtureResult => ({
  text: 'x', winner: 0, innings: [], bonus: [{ bat: 0, bowl: 0 }, { bat: 0, bowl: 0 }],
  teams: [aiXI(x, f, f.home).players.map((p) => p.name), aiXI(x, f, f.away).players.map((p) => p.name)],
});
const step = (x: Season) => { const st = nextStep(x)!; return (st.kind === 'test' ? [st.fixture] : st.fixtures).reduce((y, f) => recordResult(y, f.id, result(y, f)), x); };
const id = (team: number) => nationOf(team).id;
const brief = (y: number) => toursIn(y).map((t) => `${t.home ? 'v' : '@'}${id(t.opponent)}${t.tests}`).join(' ');
const YEARS = Array.from({ length: 60 }, (_, i) => 2026 + i);

describe('Australia\u2019s tours', () => {
  it('follow the real list to 2030-31', () => {
    assert.deepEqual([2026, 2027, 2028, 2029, 2030].map(brief), ['vnz4 @ind5 veng1 @eng5', 'vpak3 vwi2 @nz2', 'vind5 @sl2', 'veng5', 'vsl2 vsa3 @ind5 @eng5']);
    const t = ausTests(2026);
    assert.deepEqual([t[0].ground, t[4].start, t[4].ground, t[10].start, t[14].end], ['perth', '2027-01-21', 'nagpur', '2027-06-18', '2027-08-02']);
  });

  it('have an Ashes every two years, home and away in turn', () => {
    for (const y of YEARS) {
      const eng = toursIn(y).filter((t) => id(t.opponent) === 'eng' && t.tests > 1);
      assert.deepEqual(eng.map((t) => [t.home ? 'home' : 'away', t.tests]), ashesIn(y) ? [[ashesIn(y), 5]] : []);
    }
    assert.deepEqual([2026, 2029, 2030, 2033, 2034].map(ashesIn), ['away', 'home', 'away', 'home', 'away']);
  });

  it('give five Tests to India and England, and four or a two and a three to the rest', () => {
    for (const y of YEARS.filter((x) => x > 2030)) {
      for (const home of [true, false]) {
        const ts = toursIn(y).filter((t) => t.home === home && id(t.opponent) !== 'eng');
        const shape = ts.map((t) => (id(t.opponent) === 'ind' ? 'I' : '') + t.tests).join();
        assert.ok(['I5', '4', '2,3'].includes(shape) || (home && ashesIn(y) === 'home' && shape === ''), `${y} ${home} ${shape}`);
      }
      const opps = toursIn(y).map((t) => t.opponent);
      assert.equal(new Set(opps).size, opps.length, 'nobody comes and goes in one season');
    }
  });

  it('go round everybody, with single and shared summers both turning up', () => {
    for (const home of [true, false]) for (const n of NATIONS.slice(1)) {
      const ys = YEARS.filter((y) => toursIn(y).some((t) => t.home === home && id(t.opponent) === n.id && t.tests > 1));
      const gaps = ys.slice(1).map((y, i) => y - ys[i]);
      assert.ok(Math.max(...gaps) <= 9, `${n.id} ${home} ${ys}`);
      assert.ok(n.id === 'eng' || Math.min(...gaps) >= 2, `${n.id} ${home} ${ys}`);
    }
    const summers = YEARS.filter((y) => y > 2030 && !ashesIn(y)?.startsWith('home')).map((y) => toursIn(y).filter((t) => t.home).length);
    assert.ok(summers.includes(1) && summers.includes(2));
  });

  it('never overlap, are on real grounds, and leave nobody in two places at once', () => {
    for (const y of YEARS) {
      const ts = ausTests(y);
      assert.equal(new Set(ts.map((f) => f.id)).size, ts.length);
      for (const f of ts) { assert.ok(GROUNDS[f.ground], f.ground); assert.equal(formatOf(f).days, 5); }
      for (let i = 1; i < ts.length; i++) assert.ok(ts[i].start! > addDays(ts[i - 1].end!, 1), ts[i].id);
      const [gap] = seasonEvents(y);
      if (y > 2027) for (const f of ts.filter((g) => g.home === AUS_TEAM)) assert.ok(f.start! >= gap.from && f.end! <= gap.to, 'home summers leave the Shield alone');
      for (const w of worldTests(y)) for (const f of ts) if ([w.home, w.away].some((t) => t === f.home || t === f.away)) assert.ok(!overlaps(datesOf(f)!, { from: addDays(w.end, -4), to: w.end }), `${f.id} ${w.id}`);
    }
  });
});

describe('a save from before the new tours', () => {
  /** The first season as it used to be: four in India in February and no Ashes. */
  const old = (() => {
    const s = newSeason(5, AUS_TEAM, { mode: 'full' });
    const india = ausTests(2026).filter((f) => f.id.startsWith('t2026a')).slice(0, 4).map((f, i): Fixture => {
      const start = ['2027-02-09', '2027-02-18', '2027-02-27', '2027-03-08'][i];
      return { ...f, start, end: addDays(start, 4), test: { ...f.test!, of: 4 } };
    });
    const { tours: _t, ...intl } = s.intl!;
    return { ...s, intl: { ...intl, tests: [...intl.tests.slice(0, 4), ...india] } } as Season;
  })();
  const until = (done: (x: Season) => boolean) => { let x = old; while (!done(x)) x = step(x); return x; };

  it('swaps what hasn\u2019t begun, once', () => {
    const x = ensureInternational(old);
    assert.deepEqual(x.intl!.tests, ausTests(2026));
    assert.equal(ensureInternational(x), x);
    const summer = until((y) => !!y.intl!.tests[1].result);
    const z = ensureInternational(summer);
    assert.deepEqual(z.intl!.tests.slice(0, 4), summer.intl!.tests.slice(0, 4), 'the summer under way, results and all');
    assert.equal(z.intl!.tests.length, 15);
  });

  it('keeps a tour that has started, or whose new dates have gone, and still gets the Ashes', () => {
    for (const done of [(y: Season) => !!y.intl!.tests[4].result, (y: Season) => seasonDate(y)! > '2027-01-21']) {
      const x = until(done);
      const z = ensureInternational(x);
      assert.deepEqual(z.intl!.tests.slice(0, 8), x.intl!.tests);
      assert.deepEqual(seriesNames(z.intl!).at(-1), 'The Ashes in England');
      assert.equal(new Set(z.intl!.tests.map((f) => f.id)).size, z.intl!.tests.length);
    }
  });

  it('leaves a Test being played alone', () => {
    const x = until((y) => !!y.intl!.tests[3].result);
    const z = ensureInternational(x, 't2026a1');
    assert.equal(findFixture(z, 't2026a1')!.start, '2027-02-09');
  });

  it('plays on through the real list and into the years after it', () => {
    let x = ensureInternational(old);
    for (let y = 2026; y < 2033; y++) {
      while (nextStep(x)) x = step(x);
      assert.ok(x.intl!.tests.every((f) => f.result), `${y}`);
      assert.equal(x.intl!.series.filter((q) => q.year === x.year).length, toursIn(y).length);
      x = nextSeason(x);
      assert.deepEqual(x.intl!.tests, ausTests(y + 1));
    }
  });
});
