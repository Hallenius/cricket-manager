import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';
import {
  STATES, contractOf, ensureClub, ensureInternational, ensureMarket, ensureSeasonDev, isFinalYear, matchRecaps, newSeason, newsItems, recapOf, recordResult, simulateFixture, teamOf, transferRumours,
  type Fixture, type FixtureResult, type InningsSummary, type Season,
} from '../src/engine/index.ts';

const fresh = () => ensureClub(ensureInternational(ensureSeasonDev(newSeason(77, 2, { mode: 'full', startYear: 2026 }))));

/** An innings where the first batter makes `top` and the first bowler takes `took`. */
const innings = (battingTeam: number, runs: number, wickets: number, more: Partial<InningsSummary> = {}, top = 40, took = 3): InningsSummary => ({
  battingTeam, runs, wickets, overs: 90, balls: 540, order: [`Bat ${battingTeam}`], bowlingOrder: [`Bowl ${1 - battingTeam}`], fallOfWickets: [],
  card: { [`Bat ${battingTeam}`]: { runs: top, balls: 80, fours: 4, sixes: 0, out: 'b' } }, figures: { [`Bowl ${1 - battingTeam}`]: { balls: 120, maidens: 2, runs: 60, wickets: took } }, ...more,
} as InningsSummary);
const recap = (text: string, winner: number, inns: InningsSummary[], more: Partial<FixtureResult> = {}) => {
  const s = newSeason(3, 0);
  const f: Fixture = { ...s.fixtures[0], home: 0, away: 1, result: { text, winner, innings: inns, bonus: [{ bat: 0, bowl: 0 }, { bat: 0, bowl: 0 }], teams: [[], []], ...more } };
  return recapOf(s, f)!;
};

describe('match recaps', () => {
  it('tells a chase, a failed chase, an innings win, a draw and a tie', () => {
    const chase = recap('Victoria win by 3 wickets', 1, [innings(0, 300, 10), innings(1, 250, 10), innings(0, 150, 10), innings(1, 201, 7)]);
    assert.match(chase.text, /Chasing 201, Victoria got there with 3 wickets in hand/);
    const short = recap('New South Wales win by 50 runs', 0, [innings(0, 300, 10), innings(1, 250, 10), innings(0, 150, 10), innings(1, 150, 10, {}, 40, 5)]);
    assert.match(short.text, /Set 201 to win, Victoria were bowled out for 150, Bowl 0 taking 5\/60\. New South Wales won by 50 runs\./);
    const big = recap('New South Wales win by an innings and 50 runs', 0, [innings(0, 500, 6, { declared: true }), innings(1, 200, 10), innings(1, 250, 10, { followingOn: true })]);
    assert.match(big.text, /made 500\/6 declared.*Following on, Victoria made 250/);
    const draw = recap('Match drawn', -1, [innings(0, 300, 10), innings(1, 250, 10), innings(0, 150, 10), innings(1, 120, 4)]);
    assert.match(draw.text, /Set 201 to win, Victoria were 120\/4 when time ran out/);
    const tie = recap('Match tied', -1, [innings(0, 300, 10), innings(1, 250, 10), innings(0, 150, 10), innings(1, 200, 10)], { tie: true });
    assert.match(tie.text, /all out with the scores level/);
    assert.match(tie.headline, /tie/);
  });
  it('copes with a match that hardly started', () => {
    assert.match(recap('Match drawn', -1, [innings(0, 80, 2)]).text, /made 80\/2/);
    assert.equal(recap('Match drawn', -1, []).text, '');
  });
});

describe('the news', () => {
  let start: Season, s: Season;
  before(() => {
    start = s = fresh();
    for (const f of s.fixtures.filter((x) => x.round === 1)) s = recordResult(s, f.id, simulateFixture(s, f));
  });
  it('has something to say before a ball is bowled', () => {
    assert.deepEqual(matchRecaps(start), []);
    assert.ok(newsItems(start).some((n) => n.kind === 'preview'));
  });
  it('recaps every match of the round, the manager\u2019s first', () => {
    const [g] = matchRecaps(s);
    assert.equal(g.recaps.length, 3);
    assert.deepEqual(g.recaps.map((r) => r.yours), [true, false, false]);
    for (const r of g.recaps) { assert.ok(r.headline && r.star); assert.doesNotMatch(r.text, /undefined|NaN|\.\./); }
  });
  it('is the same each time and changes nothing', () => {
    const was = JSON.stringify(s);
    assert.deepEqual([matchRecaps(s), transferRumours(s), newsItems(s)], [matchRecaps(s), transferRumours(s), newsItems(s)]);
    assert.equal(JSON.stringify(s), was);
  });
  it('labels rumours honestly', () => {
    const rs = transferRumours(s);
    assert.ok(rs.some((r) => r.kind === 'gossip'));
    for (const r of rs) {
      const real = s.market!.offers.some((o) => o.playerId === r.playerId && o.team !== s.managed && o.team !== teamOf(s, o.playerId));
      assert.equal(r.kind === 'offer', real, r.text);
      if (r.kind === 'gossip') assert.ok(!isFinalYear(s, r.playerId) && contractOf(s, r.playerId));
      assert.equal(r.yours, teamOf(s, r.playerId) === s.managed);
      assert.doesNotMatch(r.text, /\$/);
    }
  });
  it('hears about an offer for one of the manager\u2019s players first', () => {
    const m = ensureMarket(s), p = m.squads[m.managed].players.at(-1)!;
    const r = transferRumours({ ...m, market: { ...m.market!, offers: [...m.market!.offers.filter((o) => teamOf(m, o.playerId) !== m.managed), { playerId: p.id, team: 0, salary: 100, years: 2 }] } })[0];
    assert.ok(r.yours && r.playerId === p.id && r.text.includes(STATES[0].name));
  });
});
