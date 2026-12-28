import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  AUS_TEAM, aiXI, answerPress, nextStep, takeAustraliaJob, closePress, createRng, deriveSeed, leagueHeadlines, managerResults, coachRespect, mediaOf, moraleOf, moraleWord, newSeason, nextSeason, openPress, pressAt, pressDue, reactionOf, recordResult, sendAssistant, squadOf, startFixture, tossFor,
  type Fixture, type FixtureResult, type Player, type Season, type Tone,
} from '../src/engine/index.ts';

/** A made-up result with scorecards; `won` settles the manager's own. */
function quick(s: Season, f: Fixture, won: boolean | 'draw' = true): FixtureResult {
  const rng = createRng(deriveSeed(s.seed, `q-${s.year}-${f.id}`));
  const xi = [aiXI(s, f, f.home), aiXI(s, f, f.away)].map((t) => t.players.map((p) => p.name));
  const mine = f.home === s.managed ? 0 : f.away === s.managed ? 1 : 0;
  const winner = won === 'draw' ? -1 : won ? mine : 1 - mine;
  const innings = [0, 1, 0, 1].map((t) => {
    const card = Object.fromEntries(xi[t].map((n) => [n, { runs: Math.floor(rng.next() ** 3 * 160), balls: 40, fours: 0, sixes: 0, out: 'b' }]));
    const figures = Object.fromEntries(xi[1 - t].slice(6).map((n) => [n, { balls: 120, maidens: 2, runs: 60, wickets: Math.floor(rng.next() * 6) }]));
    return { battingTeam: t, runs: Object.values(card).reduce((n, c) => n + c.runs, 0), wickets: 10, overs: 100, balls: 600, card, order: xi[t], figures, bowlingOrder: Object.keys(figures), fallOfWickets: [] };
  });
  return { text: winner < 0 ? 'Match drawn' : 'Won by 20 runs', winner, innings, bonus: [{ bat: 0, bowl: 0 }, { bat: 0, bowl: 0 }], teams: [xi[0], xi[1]] } as FixtureResult;
}
/** Play the round the manager's next match is in. */
function round(s: Season, won: boolean | 'draw' = true): Season {
  const f = s.fixtures.find((x) => !x.result && (x.home === s.managed || x.away === s.managed))!;
  for (const x of s.fixtures.filter((y) => y.round === f.round && !y.result)) s = recordResult(s, x.id, quick(s, x, won));
  return s;
}
/** Answer everything with the wanted kind of answer where there is one. */
function talk(s: Season, tone: Tone): Season {
  s = openPress(s);
  for (let c = mediaOf(s).open; c && pressAt(c) >= 0; c = mediaOf(s).open) s = answerPress(s, Math.max(0, c.questions[pressAt(c)].answers.findIndex((x) => x.tone === tone)));
  return closePress(s);
}
const person = (id: string, det: number, amb: number, pressure: number) => ({ id, mental: { determination: det }, dev: { personality: { ambition: amb, loyalty: 10, pressure, bigMoments: pressure, professionalism: 10 } } }) as unknown as Player;
const next = (s: Season) => s.fixtures.find((x) => !x.result && (x.home === s.managed || x.away === s.managed))!;
const start = (s: Season, id?: string) => { const f = id ? s.fixtures.find((x) => x.id === id)! : next(s); return startFixture(s, f, [aiXI(s, f, f.home), aiXI(s, f, f.away)], tossFor(s, f), { managedIndex: f.home === s.managed ? 0 : 1 }); };

describe('press conferences', () => {
  it('one before and one after each match, and each only once', () => {
    let s = newSeason(5, 2);
    assert.equal(pressDue(s)!.kind, 'pre');
    s = talk(s, 'calm');
    assert.equal(pressDue(s), undefined);
    s = round(s);
    assert.equal(pressDue(s)!.kind, 'post');
    s = talk(s, 'praise');
    assert.equal(pressDue(s)!.kind, 'pre');
    assert.deepEqual(mediaOf(s).past.map((c) => c.kind), ['pre', 'post']);
    assert.ok(mediaOf(s).past.every((c) => c.headline && !c.headline.includes('undefined')));
  });
  it('asks the same questions however often it is opened, and picks up where it left off', () => {
    let s = openPress(newSeason(5, 2));
    assert.deepEqual(mediaOf(s), mediaOf(openPress(newSeason(5, 2))));
    s = answerPress(s, 0);
    const again = openPress(JSON.parse(JSON.stringify(s)) as Season);
    assert.equal(pressAt(mediaOf(again).open!), 1);
    assert.equal(mediaOf(closePress(s)).past.length, 0, 'not over yet');
    assert.equal(sendAssistant(s), s, 'too late to leave');
  });
  it('sending the assistant, or not turning up, changes nothing', () => {
    const s = newSeason(5, 2), sent = sendAssistant(s);
    assert.equal(pressDue(sent), undefined);
    assert.deepEqual([mediaOf(sent).morale, mediaOf(sent).standing], [{}, 0]);
    assert.deepEqual(start(sent), start(s));
  });
  it('Australia\u2019s coach only faces the press when a Test is next, and starts afresh', () => {
    let s = talk(newSeason(5, 2, { mode: 'full' }), 'back');
    s = takeAustraliaJob({ ...s, intl: { ...s.intl!, unlocked: true } });
    assert.equal(s.managed, AUS_TEAM);
    assert.deepEqual(mediaOf(s).morale, {});
    assert.equal(pressDue(s)?.kind, nextStep(s)?.kind === 'test' ? 'pre' : undefined);
    while (nextStep(s)?.kind === 'shield') { const st = nextStep(s)!; if (st.kind === 'shield') for (const f of st.fixtures) s = recordResult(s, f.id, quick(s, f)); }
    s = talk(s, 'praise');
    const test = s.intl!.tests.find((x) => !x.result)!;
    assert.equal(mediaOf(s).past.at(-1)!.fixture, test.id);
    s = recordResult(s, test.id, quick(s, test));
    assert.equal(pressDue(s)!.kind, 'post');
    assert.match(mediaOf(openPress(s)).open!.title, /^After the Test against /);
  });
  it('every question over several seasons makes sense', () => {
    const topics = new Set<string>();
    for (const [seed, team] of [[1, 0], [2, 3], [3, 5]]) {
      let s = newSeason(seed, team), k = 0;
      const tones: Tone[] = ['criticise', 'praise', 'bold', 'challenge', 'back'];
      for (let i = 0; i < 10; i++) {
        if (!s.fixtures.some((x) => !x.result && !x.final)) break;
        s = talk(s, tones[k++ % 5]); s = round(s, ([true, false, false, false, 'draw'] as const)[i % 5]); s = talk(s, tones[k++ % 5]);
      }
      const names = new Set(squadOf(s, team).players.map((p) => p.name));
      for (const c of mediaOf(s).past) {
        assert.ok(c.questions.length >= 2 && c.questions.length <= 4);
        assert.equal(new Set(c.questions.map((q) => q.topic)).size, c.questions.length);
        for (const q of c.questions) {
          topics.add(q.topic);
          assert.ok(q.answers.length >= 3);
          assert.equal(new Set(q.answers.map((x) => x.tone)).size, q.answers.length, `${q.topic}: every answer is different`);
          assert.ok(!/undefined|NaN|\$\{/.test(JSON.stringify(q)));
          if (q.player) assert.ok(names.has(q.player.name));
        }
      }
    }
    assert.ok(topics.size >= 10, [...topics].join());
  });
});

describe('what the players make of it', () => {
  const tough = person('t', 18, 17, 17), soft = person('s', 5, 6, 4);
  it('a public prod spurs on the determined and hurts the rest', () => {
    assert.ok(reactionOf('challenge', tough, 't') > 0.1 && reactionOf('challenge', soft, 's') < -0.1);
    assert.ok(reactionOf('criticise', soft, 's') < reactionOf('criticise', tough, 't') - 0.15);
    assert.ok(reactionOf('criticise', tough, 't') <= 0.001, 'nobody enjoys being criticised');
    assert.ok(reactionOf('bold', tough) > 0 && reactionOf('bold', soft) < 0);
    assert.ok(reactionOf('back', soft, 's') > 0.1);
  });
  it('morale stays in range and the same line wears thin', () => {
    let s = newSeason(9, 1);
    const gains: number[] = [];
    for (let i = 0; i < 5; i++) { s = talk(s, 'back'); const c = mediaOf(s).past.at(-1)!; gains.push(c.questions[0].reaction!.up); s = talk(round(s, false), 'back'); }
    assert.ok(Object.values(mediaOf(s).morale).every((v) => v >= -1 && v <= 1));
    assert.ok(mediaOf(s).past.at(-1)!.questions.some((q) => q.reaction!.stale));
  });
  it('morale changes form on the day, for the manager\u2019s side only, and standing changes who listens', () => {
    const s = newSeason(5, 2), f = next(s), at = f.home === 2 ? 0 : 1;
    const ids = squadOf(s, 2).players.map((p) => p.id);
    const feel = (v: number): Season => ({ ...s, media: { ...mediaOf(s), morale: Object.fromEntries(ids.map((id) => [id, v])), standing: v / 10 } });
    const form = (x: Season, side: number) => start(x).teams[side].players.reduce((n, p) => n + p.form, 0);
    assert.ok(form(feel(1), at) > form(s, at) + 10 && form(feel(-1), at) < form(s, at) - 10);
    assert.equal(form(feel(1), 1 - at), form(s, 1 - at));
    assert.ok(start(feel(1)).respect! > start(s).respect! && start(feel(-1)).respect! < start(s).respect!);
    assert.equal(start(s).respect, coachRespect(managerResults(s)));
  });
  it('a promise to win is kept or broken by the result', () => {
    const s = talk(newSeason(5, 2), 'bold');
    assert.equal(mediaOf(s).promise, next(s).id);
    const total = (x: Season) => Object.values(mediaOf(x).morale).reduce((a, b) => a + b, 0);
    const won = round(s, true), lost = round(s, false), drawn = round(s, 'draw');
    assert.ok(total(won) > total(drawn) && total(drawn) > total(lost));
    assert.ok(mediaOf(won).standing > mediaOf(lost).standing);
    assert.deepEqual([mediaOf(won).promised!.kept, mediaOf(lost).promised!.kept, mediaOf(drawn).promised], [true, false, undefined]);
    assert.equal(mediaOf(won).promise, undefined);
  });
  it('settles back after each match, and most of it over the winter', () => {
    let s = talk(newSeason(5, 2), 'back');
    const p = squadOf(s, 2).players.find((x) => moraleOf(s, x.id) > 0.04)!, was = moraleOf(s, p.id);
    s = round(s, 'draw');
    assert.ok(moraleOf(s, p.id) < was);
    while (s.fixtures.some((x) => !x.result)) { const x = s.fixtures.find((y) => !y.result)!; s = recordResult(s, x.id, quick(s, x)); }
    s = talk(s, 'praise');
    const n = nextSeason(s);
    assert.equal(pressDue(n)!.kind, 'pre');
    assert.ok(n.media!.past.length > 0);
    assert.ok(Math.abs(n.media!.standing) <= Math.abs(s.media!.standing));
  });
  it('words for morale, and the league\u2019s headlines', () => {
    assert.deepEqual([1, 0.2, 0, -0.2, -1].map((m) => moraleWord(m).label), ['Buzzing', 'Happy', 'Steady', 'Unsettled', 'Unhappy']);
    const s = newSeason(5, 2);
    assert.deepEqual(leagueHeadlines(s), []);
    const h = leagueHeadlines(round(s));
    assert.ok(h.length > 0 && h.length <= 7);
  });
});
