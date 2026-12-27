import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  AUS_TEAM, FULLY_KNOWN, GRANT, MAX_PRECONTRACTS, MAX_SQUAD, MAX_TOP_UP, PRIZES, SALARY_CAP, STARTING_CASH, STATES, WINDOW_WEEKS,
  aiXI, appealOf, askingSalary, buy, capSheet, closeWindow, contractOf, createRng, deriveSeed, ensureClub, finalPlaces, fuzzy, fuzzyCa, isFinalYear, knowledge, makeOffer, marketRound,
  mentalLevel, newSeason, nextSeason, nextTest, nextWeek, offerScoutJob, offerToAll, preContracts, recordResult, scoutRound, setTopUp, startOffSeason, takeAustraliaJob, teamOf, technicalLevel, toggleShortlist,
  toggleWatch, wagesNow, windowOpen, withdrawOffer,
  type Fixture, type FixtureResult, type Season, type SeasonMode,
} from '../src/engine/index.ts';

/** A result without playing the match. */
function quick(s: Season, f: Fixture): FixtureResult {
  const r = createRng(deriveSeed(s.seed, `quick-${f.id}`)).next();
  const names = (t: number) => aiXI(s, f, t).players.map((p) => p.name);
  return { text: 'Played', winner: r < 0.4 ? 0 : r < 0.6 ? -1 : 1, innings: [], bonus: [{ bat: r, bowl: 0.8 }, { bat: 1 - r, bowl: 0.7 }], teams: [names(f.home), names(f.away)] };
}
function playOut(s: Season): Season {
  for (;;) { const f = s.fixtures.find((x) => !x.result); if (!f) break; s = recordResult(s, f.id, quick(s, f)); }
  while (nextTest(s)) { const f = nextTest(s)!; s = recordResult(s, f.id, quick(s, f)); }
  return s;
}
const expiring = (s: Season, t: number) => s.squads[t].players.filter((p) => isFinalYear(s, p.id));

describe('contracts and the cap', () => {
  it('everyone starts on a deal of one to three seasons, under the same cap', () => {
    for (const mode of ['short', 'full'] as SeasonMode[]) {
      const s = newSeason(11, 2, { mode });
      s.squads.forEach((q, t) => {
        assert.ok(wagesNow(s, t) <= SALARY_CAP, `${q.name} ${wagesNow(s, t)}`);
        for (const p of q.players) { const c = contractOf(s, p.id)!; assert.ok(c.until >= 1 && c.until <= 3); }
        assert.equal(expiring(s, t).length, 7);
      });
    }
  });

  it('only final-season players can be offered a deal, within the cap and the limit on offers out', () => {
    let s = newSeason(12, 0);
    const tied = s.squads[1].players.find((p) => !isFinalYear(s, p.id))!;
    assert.match(makeOffer(s, tied.id, 200, 2).error!, /Under contract/);
    const targets = [...expiring(s, 1), ...expiring(s, 2)];
    assert.match(makeOffer(s, targets[0].id, 60, 2).error ?? 'consider', /consider/);
    assert.match(makeOffer(s, targets[0].id, 9000, 2).error!, /salary cap/);
    for (const p of targets.slice(0, MAX_PRECONTRACTS)) { const r = makeOffer(s, p.id, askingSalary(s, p), 2); assert.equal(r.error, undefined); s = r.season; }
    assert.equal(preContracts(s).length, MAX_PRECONTRACTS);
    assert.match(makeOffer(s, targets[MAX_PRECONTRACTS].id, askingSalary(s, targets[MAX_PRECONTRACTS]), 2).error!, /only have/);
    // Offers hold their money back; withdrawing one gives it back.
    const before = capSheet(s, 0).room;
    s = withdrawOffer(s, targets[0].id);
    assert.ok(capSheet(s, 0).room > before);
    // Your own players don't use up that allowance.
    assert.equal(makeOffer(s, expiring(s, 0)[0].id, askingSalary(s, expiring(s, 0)[0]), 3).error, undefined);
  });

  it('someone left on the bench prefers a club that will play them, even at the same money', () => {
    let s = newSeason(14, 0);
    const p = expiring(s, 0)[0];
    // Four matches, none of them with this player in it.
    for (const f of s.fixtures.filter((x) => x.home === 0 || x.away === 0).slice(0, 4)) {
      f.result = { ...quick(s, f), teams: [f.home, f.away].map((t) => s.squads[t].players.filter((x) => x.id !== p.id).slice(0, 11).map((x) => x.name)) as [string[], string[]] };
    }
    const offer = { playerId: p.id, salary: askingSalary(s, p), years: 2 };
    const stay = appealOf(s, p, { ...offer, team: 0 });
    // A side with room for them: the same squad without its better players.
    s = { ...s, squads: s.squads.map((q, i) => (i === 3 ? { ...q, players: q.players.filter((x) => x.ca < p.ca) } : q)) };
    const go = appealOf(s, p, { ...offer, team: 3 });
    assert.ok(stay.share < 0.35 && go.share > 0.8, `${stay.share} ${go.share}`);
    assert.ok(go.games > stay.games + stay.loyalty * 0.5);
  });

  it('rivals bid for the manager\u2019s players during the season', () => {
    let bids = 0;
    for (let seed = 1; seed <= 6; seed++) { const s = playOut(newSeason(seed, 0)); bids += s.market!.offers.filter((o) => teamOf(s, o.playerId) === 0 && o.team !== 0).length; }
    assert.ok(bids >= 3, `${bids} bids in six seasons`);
  });
});

describe('the off-season window', () => {
  for (const mode of ['short', 'full'] as SeasonMode[]) {
    it(`${mode}: contracts are settled, free agents sign week by week, and squads are ready for the new season`, () => {
      let s = offerToAll(playOut(newSeason(21, 1, { mode })));
      const everyone = new Set(s.squads.flatMap((q) => q.players.map((p) => p.id)));
      s = startOffSeason(s);
      assert.ok(windowOpen(s));
      assert.equal(s.year, 2);
      assert.equal(s.market!.offers.filter((o) => o.team === 1).length, 0);
      for (const q of s.squads) for (const p of q.players) assert.ok(contractOf(s, p.id)!.until >= 2, p.name);
      const target = [...s.market!.freeAgents].sort((a, b) => a.player.ca - b.player.ca)[0]?.player;
      if (target) { const r = makeOffer(s, target.id, askingSalary(s, target), 1); if (!r.error) s = r.season; }
      for (let i = 0; i < WINDOW_WEEKS; i++) s = nextWeek(s);
      s = closeWindow(s);
      assert.ok(!windowOpen(s));
      const ids = s.squads.flatMap((q) => q.players.map((p) => p.id));
      assert.equal(new Set(ids).size, ids.length, 'nobody at two clubs');
      s.squads.forEach((q, t) => {
        // Nobody tops up the manager's squad (state 1 here); AI clubs promote from their second XIs.
        assert.ok(q.players.length >= (t === 1 ? 11 : 19) && q.players.length <= MAX_SQUAD, `${q.players.length}`);
        assert.ok(q.players.some((p) => p.id === q.captainId));
        assert.ok(q.players.some((p) => p.fielding.keeping >= 13), 'a keeper');
        assert.ok(q.players.every((p) => contractOf(s, p.id)));
        assert.ok(wagesNow(s, t) <= SALARY_CAP + MAX_TOP_UP, `${q.name} ${wagesNow(s, t)}`);
      });
      const gone = s.market!.moves.filter((m) => m.kind === 'gone').map((m) => m.playerId);
      for (const id of gone) assert.ok(everyone.has(id) && !ids.includes(id));
      if (s.intl) for (const id of s.intl.callUps) assert.ok(ids.includes(id));
      // And it can be played.
      assert.equal(aiXI(s, s.fixtures[0], s.fixtures[0].home).players.length, 11);
    });
  }

  it('players with no offer leave, and nobody fills the gaps for the manager', () => {
    const s0 = playOut(newSeason(23, 0));
    const mine = expiring(s0, 0).filter((p) => !s0.market!.offers.some((o) => o.playerId === p.id));
    const s = startOffSeason(s0);
    for (const p of mine) assert.ok(!s.squads[0].players.some((x) => x.id === p.id));
    const t = closeWindow(s);
    assert.equal(t.squads[0].players.length, s.squads[0].players.length);
    assert.ok(t.squads[0].players.length < 21);
    // The new faces are in the second XI, without a contract until they're promoted.
    assert.ok(t.review!.squads[0].arrivals.length >= 1);
    for (const a of t.review!.squads[0].arrivals) { assert.ok(t.second!.sides[0].players.some((p) => p.id === a.id)); assert.equal(contractOf(t, a.id), undefined); }
  });

  it('no side runs away with the league over ten seasons', () => {
    let s = newSeason(31, 0);
    for (let y = 0; y < 10; y++) s = nextSeason(offerToAll(playOut(s)));
    const top = s.squads.map((_, t) => aiXI(s, { ...s.fixtures[0], home: t }, t).players.reduce((n, p) => n + p.ca, 0) / 11);
    // The manager here never signs or promotes anyone, so their side can fade (its size is down to luck); the run states stay close, and it never gets away from them.
    const others = top.slice(1);
    assert.ok(Math.max(...others) - Math.min(...others) < 30 && top[0] < Math.max(...others) + 15, top.map(Math.round).join(' '));
    const average = top.reduce((a, b) => a + b) / 6;
    assert.ok(average > 118 && average < 152, `league strength ${average.toFixed(0)}`);
  });
});

describe('finances', () => {
  it('pays the grant and prize money once, by finishing place', () => {
    const s = playOut(newSeason(41, 3));
    const place = finalPlaces(s)[3];
    const gates = s.finance!.gates.reduce((n, g) => n + g.revenue, 0);
    assert.ok(gates > 0);
    assert.equal(s.finance!.cash, STARTING_CASH + GRANT + PRIZES[place - 1] + gates);
    assert.equal(finalPlaces(s)[s.champion!], 1);
    assert.deepEqual([...finalPlaces(s)].sort(), [1, 2, 3, 4, 5, 6]);
    assert.equal(ensureClub(s).finance!.cash, s.finance!.cash);
  });

  it('the wage top-up is capped, costs money and is there for one season', () => {
    let s = playOut(newSeason(42, 3));
    const cash = s.finance!.cash;
    s = setTopUp(s, 9999).season;
    assert.equal(capSheet(s, 3).topUp, MAX_TOP_UP);
    assert.equal(s.finance!.cash, cash - MAX_TOP_UP);
    s = nextSeason(offerToAll(s));
    assert.equal(s.market!.topUp[3], MAX_TOP_UP);
    assert.equal(capSheet(s, 3).topUp, 0);
    assert.ok(s.market!.topUp.every((x) => x <= MAX_TOP_UP));
  });

  it('buys extra places, if there\u2019s money', () => {
    let s = newSeason(43, 3);
    assert.ok(buy(s, 'coachSlot').error);
    s = { ...s, finance: { ...s.finance!, cash: 2000 } };
    for (const x of ['coachSlot', 'scoutSlot'] as const) { const r = buy(s, x); assert.equal(r.error, undefined); s = r.season; }
    assert.equal(s.coaching!.slots, 4);
    assert.equal(s.scouting!.slots, 3);
    s = nextSeason(playOut(s));
    assert.equal(s.coaching!.slots, 4);
  });
});

describe('scouting', () => {
  it('ranges always hold the true value and narrow with knowledge', () => {
    for (let id = 1; id < 60; id++) for (const v of [3, 10, 18]) {
      let last = 99;
      for (const k of [0.1, 0.4, 0.7, 0.9]) { const [lo, hi] = fuzzy(`p${id}`, 'bat.technique', v, k, 9); assert.ok(lo <= v && v <= hi); assert.ok(hi - lo <= last + 1); last = hi - lo; }
      assert.deepEqual(fuzzy(`p${id}`, 'x', v, 1, 9), [v, v]);
    }
  });

  it('own players are known; facing someone teaches you about them', () => {
    let s = newSeason(51, 0);
    assert.equal(knowledge(s, 0, s.squads[0].players[0]), 1);
    const f = s.fixtures.find((x) => x.home === 0 || x.away === 0)!;
    const opp = f.home === 0 ? f.away : f.home;
    const r = quick(s, f);
    const p = s.squads[opp].players.find((x) => r.teams[f.home === opp ? 0 : 1].includes(x.name))!;
    const [lo, hi] = fuzzyCa(p, knowledge(s, opp, p));
    assert.ok(hi - lo > 15);
    const before = knowledge(s, opp, p);
    s = recordResult(s, f.id, r);
    assert.ok(knowledge(s, opp, s.squads[opp].players.find((x) => x.id === p.id)!) > before);
  });

  it('scouts come from retired players from season 2, and finish reports on players they watch', () => {
    let s = newSeason(52, 0);
    assert.equal(offerScoutJob(s, 'x').accepted, false);
    s = nextSeason(offerToAll(playOut(s)));
    assert.ok(s.scouting!.candidates.length >= 1);
    s = { ...s, scouting: { ...s.scouting!, candidates: s.scouting!.candidates.map((c) => ({ ...c, accept: 1 })) } };
    const r = offerScoutJob(s, s.scouting!.candidates[0].id);
    assert.ok(r.accepted);
    s = r.season;
    const p = s.squads[4].players[0];
    s = toggleWatch(s, p.id);
    assert.ok(s.scouting!.shortlist.includes(p.id));
    for (let i = 0; i < 6; i++) s = scoutRound(s);
    assert.ok(knowledge(s, 4, p) >= FULLY_KNOWN);
    assert.ok(!s.scouting!.watch.includes(p.id));
    assert.ok(s.market!.news.some((n) => n.text.includes(p.name)));
    s = toggleShortlist(s, p.id);
    assert.ok(!s.scouting!.shortlist.includes(p.id));
    void mentalLevel; void technicalLevel;
  });
});

describe('saves and jobs', () => {
  it('an old save gets contracts, money and scouting', () => {
    const { market: _m, finance: _f, scouting: _s, ...old } = newSeason(61, 2);
    const s = ensureClub(old as Season);
    assert.ok(s.market && s.finance && s.scouting);
    assert.equal(ensureClub(s), s);
  });

  it('Australia\u2019s manager has no club, but the states still do business', () => {
    let s = newSeason(62, AUS_TEAM, { mode: 'full' });
    assert.equal(s.finance, undefined);
    assert.ok(s.market);
    s = nextSeason(playOut(s));
    assert.ok(s.squads.every((q) => q.players.length >= 19));
    assert.ok(marketRound(s, 1).market);
    const t = { ...newSeason(63, 0, { mode: 'full' }) };
    const u = takeAustraliaJob({ ...t, intl: { ...t.intl!, unlocked: true } });
    assert.equal(u.finance, undefined);
    assert.equal(u.scouting, undefined);
    assert.equal(STATES.length, 6);
  });
});
