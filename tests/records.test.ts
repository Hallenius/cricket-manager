import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  AUS_TEAM, aiXI, bunnies, careerList, careers, cups, listOf, newSeason, nextSeason, nextStep, pairs, recordBook, recordResult, standsOf,
  type Fixture, type FixtureResult, type InningsSummary, type Season,
} from '../src/engine/index.ts';
import { recordsHtml, type RecordsView } from '../visualiser/recordsui.ts';

/** An innings from its falls of wicket: [score, who is out], by place in the order. */
function innings(battingTeam: number, order: string[], bowlers: string[], falls: [number, number][], total: number, scores: Record<number, number> = {}, more: Partial<InningsSummary> = {}): InningsSummary {
  const out = new Set(falls.map((f) => f[1]));
  return {
    battingTeam, runs: total, wickets: falls.length, overs: 80, balls: 480, order, bowlingOrder: bowlers,
    card: Object.fromEntries(order.slice(0, falls.length + 2).map((n, i) => [n, { runs: scores[i] ?? 5, balls: 30, fours: 1, sixes: 0, ...(out.has(i) ? { out: 'b', dismissal: { kind: 'bowled', bowler: bowlers[i % bowlers.length] } } : {}) }])),
    figures: Object.fromEntries(bowlers.map((n, i) => [n, { balls: 120, maidens: 2, runs: 40 + i, wickets: falls.filter((f) => f[1] % bowlers.length === i).length }])),
    fallOfWickets: falls.map(([r, i], k) => `${r}-${k + 1} (${order[i]}, ${k + 1}.1)`), ...more,
  } as unknown as InningsSummary;
}
const ALL: [number, number][] = [[10, 0], [30, 1], [60, 2], [100, 3], [110, 4], [120, 5], [130, 6], [140, 7], [150, 8], [180, 9]];

let n = 0;
/** The home side makes 180 all out, the visitors 200 for 1. Every match has a different top score. */
function result(x: Season, f: Fixture): FixtureResult {
  const xi = [aiXI(x, f, f.home), aiXI(x, f, f.away)].map((t) => t.players.map((p) => p.name));
  n++;
  return {
    text: 'Away win by 9 wickets', winner: 1, bonus: [{ bat: 0, bowl: 0 }, { bat: 0, bowl: 0 }], teams: xi,
    innings: [innings(0, xi[0], xi[1].slice(7), ALL, 180, { 1: 100 + n }), innings(1, xi[1], xi[0].slice(7), [[50, 0]], 200, { 1: 90 })],
  } as unknown as FixtureResult;
}
const play = (x: Season, f: Fixture) => recordResult(x, f.id, result(x, f));
function year(x: Season): Season { for (let st = nextStep(x); st; st = nextStep(x)) x = (st.kind === 'test' ? [st.fixture] : st.fixtures).reduce(play, x); return x; }
const json = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

const done = year(newSeason(31, AUS_TEAM, { mode: 'full' }));
const second = nextSeason(done);
const both = year(second);

describe('partnerships', () => {
  const names = [...'ABCDEFGHIJK'];
  it('are worked out from the fall of wickets, the unbroken one included', () => {
    const inn = innings(0, names, ['X'], [[10, 1], [50, 0], [55, 2]], 90);
    assert.deepEqual(standsOf(inn).map((s) => [s.wicket, s.runs, s.names.join(''), s.unbroken]), [[1, 10, 'AB', false], [2, 40, 'AC', false], [3, 5, 'CD', false], [4, 35, 'DE', true]]);
    assert.equal(standsOf(innings(0, names, ['X'], ALL, 180), undefined, true).length, 10);
  });
  it('leave out a stand somebody retired hurt from, and get the next ones right', () => {
    // B retires with A in, C replaces him, then A is out at 60: nobody can say who made what.
    const inn = innings(0, names, ['X'], [[60, 0], [100, 3]], 100);
    inn.card.B.retired = true;
    const met = Object.fromEntries(['A|B', 'A|C', 'C|D', 'C|E'].map((k) => [k, {}]));
    assert.deepEqual(standsOf(inn, met).map((s) => [s.wicket, s.runs, s.names.join('')]), [[2, 40, 'CD']]);
  });
});

describe('the record book', () => {
  it('has the best and the worst of the season so far', () => {
    const book = recordBook(done);
    assert.equal(listOf(book, 'stand10', 'shield')[0].text, '30');
    assert.equal(listOf(book, 'lowTotal', 'shield')[0].text, '180');
    assert.equal(listOf(book, 'chase', 'shield')[0].text, '200/1');
    assert.equal(listOf(book, 'collapse', 'shield')[0].text, '6 for 80');
    const high = Math.max(...done.fixtures.flatMap((f) => f.result!.innings.flatMap((i) => Object.values(i.card).map((c) => c.runs))));
    assert.equal(listOf(book, 'highScore', 'shield')[0].v, high);
    assert.equal(cups(book, 6)[0].team, done.champion);
    assert.ok(bunnies(book, 'shield')[0].times > 1);
    assert.ok(pairs(book, 'shield')[0].runs > 0);
  });
  it('keeps the Shield, each state and the Tests apart', () => {
    const book = recordBook(done);
    assert.ok(listOf(book, 'highScore', 2).every((e) => e.team === 2));
    assert.ok(listOf(book, 'highScore', 'shield').every((e) => e.team < AUS_TEAM));
    assert.ok(listOf(book, 'highScore', AUS_TEAM).length > 0);
    assert.ok(careers(book, 'test').every((x) => x.teams.every((t) => t >= AUS_TEAM)));
  });
  it('carries over to the next season, through a save', () => {
    const a = recordBook(done), b = recordBook(json(second));
    for (const scope of ['shield', 'test', 0, AUS_TEAM] as const) {
      assert.deepEqual(careers(b, scope), careers(a, scope));
      for (const id of ['highScore', 'stand', 'stand10', 'bestInnings', 'lowTotal', 'seasonRuns'] as const) assert.deepEqual(listOf(b, id, scope).map((e) => [e.text, e.names, e.team, e.opp, e.y]), listOf(a, id, scope).map((e) => [e.text, e.names, e.team, e.opp, e.y]));
    }
    assert.equal(b.honours.length, 1);
  });
  it('adds up over seasons, whoever they play for', () => {
    const line = careerList(careers(recordBook(both), 'shield'), 'runs', 5);
    for (const { who, value } of line) {
      const sum = [done, both].flatMap((s) => s.fixtures).reduce((t, f) => t + f.result!.innings.reduce((m, i) => m + (i.card[who.name]?.runs ?? 0), 0), 0);
      assert.equal(value, sum, who.name);
    }
    assert.equal(recordBook(both).honours.length, 2);
  });
  it('starts an older save from its careers and champions', () => {
    const { book: _, ...old } = both;
    const real = careers(recordBook(both), 'shield'), here = new Set(both.squads.flatMap((q) => q.players.map((p) => p.id)));
    const got = new Map(careers(recordBook(old), 'shield').map((x) => [x.id, x]));
    for (const x of real) if (here.has(x.id)) for (const k of ['matches', 'inns', 'runs', 'hundreds', 'wickets', 'balls'] as const) assert.equal(got.get(x.id)?.[k], x[k], `${x.name} ${k}`);
    assert.deepEqual(recordBook(old).honours.map((h) => h.champion), recordBook(both).honours.map((h) => h.champion));
    assert.equal(recordBook(old).since, 2);
  });
});

describe('the Records tab', () => {
  const views: RecordsView[] = ['headlines', 'batting', 'bowling', 'stands', 'teams', 'oddities'];
  it('shows every page for every side, from the first day on', () => {
    for (const s of [newSeason(5, 1), newSeason(5, 1, { mode: 'full' }), done, second, both]) for (const view of views) for (const scope of [undefined, 'shield', 'test', 3, AUS_TEAM] as const) {
      const html = recordsHtml(s, { view, scope });
      assert.ok(!/undefined|NaN|Infinity|\[object/.test(html), `${view} ${scope}`);
    }
  });
});
