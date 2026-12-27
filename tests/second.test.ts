import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  LAST_YOUTH_AGE, MAX_SENT_DOWN, MAX_SQUAD, MIN_INTAKE, PROSPECTS, SECOND_SIZE, SENIOR_CEILING, aiXI, askingSalary, bringBack, capSheet, closeWindow, contractOf, coverShortages, ensureClub, findAnyone, fitFor, isFinalYear, makeOffer, playedShare, sendBlock, sendDown, sentDown, teamOf, unavailableFor, newSeason, nextSeason, promote, promoteBlock,
  recordResult, startOffSeason, type Fixture, type FixtureResult, type Player, type Season, type SeasonMode,
} from '../src/engine/index.ts';

/** A result without a ball bowled: who played, and a home win. */
const quick = (s: Season, f: Fixture): FixtureResult => ({ text: 'Home win', winner: 0, innings: [], bonus: [{ bat: 0, bowl: 0 }, { bat: 0, bowl: 0 }], teams: [f.home, f.away].map((t) => aiXI(s, f, t).players.map((p) => p.name)) as [string[], string[]] });
const playRounds = (s: Season, upTo = 99): Season => { for (;;) { const f = s.fixtures.find((x) => !x.result && x.round <= upTo); if (!f) return s; s = recordResult(s, f.id, quick(s, f)); } };
const seniors = (ps: Player[]) => ps.filter((p) => p.age > LAST_YOUTH_AGE);
const future = (ps: Player[]) => ps.filter((p) => p.dev!.pa > 100);
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

describe('the second XI', () => {
  it('starts as a weaker, mostly young eleven with a handful of prospects', () => {
    for (const mode of ['short', 'full'] as SeasonMode[]) for (const seed of [1, 2, 3, 4]) {
      const s = newSeason(seed, 0, { mode });
      s.second!.sides.forEach((q, t) => {
        assert.equal(q.players.length, SECOND_SIZE);
        const n = future(q.players).length;
        assert.ok(n >= PROSPECTS[0] && n <= PROSPECTS[1], `${n} prospects`);
        const old = seniors(q.players);
        assert.ok(old.length >= 1 && old.length <= 4, `${old.length} older players`);
        for (const p of old) assert.ok(p.ca <= SENIOR_CEILING && p.dev!.pa <= SENIOR_CEILING, `${p.ca} ${p.dev!.pa}`);
        assert.ok(q.players.some((p) => p.fielding.keeping >= 13), 'a keeper');
        assert.ok(mean(q.players.map((p) => p.ca)) < mean(s.squads[t].players.map((p) => p.ca)) - 20);
      });
      const names = [...s.squads, ...s.second!.sides, ...(s.intl?.squads ?? [])].flatMap((q) => q.players.map((p) => p.name));
      assert.equal(new Set(names).size, names.length, 'names are unique');
    }
  });

  it('turns up in saves from before it existed', () => {
    const { second: _, ...old } = newSeason(5, 2);
    assert.equal(ensureClub(old as Season).second!.sides.length, 6);
  });

  it('plays every league round, with figures that add up, away from first-class records', () => {
    const s = playRounds(newSeason(6, 0));
    assert.equal(s.second!.results.length, 15);
    for (const r of s.second!.results) {
      for (const i of r.innings) assert.ok(i.wickets >= 0 && i.wickets <= 10);
      const total = (side: number) => r.innings.filter((i) => i.side === side).reduce((n, i) => n + i.runs, 0);
      if (r.winner >= 0) { assert.ok(total(r.winner) > total(1 - r.winner), r.text); assert.doesNotMatch(r.text, /by 0 /); }
    }
    for (const q of s.second!.sides) for (const p of q.players) {
      assert.equal(q.stats[p.id].matches, 5);
      assert.equal(p.dev!.career.matches, 0);
    }
  });

  it('the better players do better over time', () => {
    const bats: { ca: number; avg: number }[] = [];
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const s = playRounds(newSeason(seed, 0, { mode: 'full' }), 10);
      for (const q of s.second!.sides) for (const p of q.players) if (p.role.kind === 'batter') { const x = q.stats[p.id]; bats.push({ ca: p.ca, avg: x.runs / Math.max(1, x.inns - x.notOuts) }); }
    }
    bats.sort((a, b) => b.ca - a.ca);
    const third = Math.floor(bats.length / 3);
    assert.ok(mean(bats.slice(0, third).map((x) => x.avg)) > mean(bats.slice(-third).map((x) => x.avg)) + 4);
  });

  it('promotion moves a player up on a rookie deal outside the cap, and leaves a hole', () => {
    const s = playRounds(newSeason(7, 3), 2);
    const p = s.second!.sides[3].players[0];
    const room = capSheet(s, 3).room;
    const t = promote(s, 3, p.id);
    assert.ok(t.squads[3].players.some((q) => q.id === p.id));
    assert.equal(t.second!.sides[3].players.length, SECOND_SIZE - 1);
    assert.deepEqual(contractOf(t, p.id), { salary: 45, until: 2, since: 1, rookie: true });
    assert.equal(capSheet(t, 3).room, room);
    // A short side still plays.
    assert.equal(playRounds(t).second!.results.length, 15);
    // The next intake fills the hole.
    assert.equal(startOffSeason(playRounds(t)).second!.sides[3].players.length, SECOND_SIZE);
  });

  it('a full squad can\u2019t take more, unless it can\u2019t raise eleven', () => {
    let s = newSeason(8, 0);
    while (s.squads[0].players.length < MAX_SQUAD) s = promote(s, 0, s.second!.sides[0].players[0].id);
    assert.ok(promoteBlock(s, 0));
    assert.equal(promote(s, 0, s.second!.sides[0].players[0].id), s);
    const hurt = { ...s, absences: s.squads[0].players.slice(0, 16).map((p) => ({ playerId: p.id, reason: 'injury' as const, from: '', to: '', rounds: [1, 6] as [number, number] })) };
    assert.equal(promoteBlock(hurt, 0), undefined);
  });

  it('there is always someone left to call on', () => {
    let s = newSeason(9, 0);
    s = { ...s, squads: s.squads.map((q, i) => (i ? q : { ...q, players: q.players.slice(0, 2) })) };
    for (let i = 0; i < 12; i++) s = promote(s, 0, s.second!.sides[0].players[0].id);
    assert.equal(s.squads[0].players.length, 14);
    assert.ok(s.second!.sides[0].players.length > 0);
  });

  it('the manager\u2019s squad is never topped up; AI clubs look after themselves', () => {
    let s = newSeason(10, 0);
    for (let y = 0; y < 5; y++) {
      const open = startOffSeason(playRounds(s));
      const before = new Set(open.squads[0].players.map((p) => p.id));
      s = closeWindow(open);
      assert.ok(s.squads[0].players.every((p) => before.has(p.id)));
      for (const q of s.squads.slice(1)) { assert.ok(q.players.length >= 17, `${q.players.length}`); assert.ok(q.players.some((p) => p.fielding.keeping >= 13)); }
    }
    assert.ok(s.squads[0].players.length < 15);
  });

  it('a squad with nobody left in it doesn\u2019t break anything', () => {
    const s = newSeason(13, 0);
    const empty = { ...s, squads: s.squads.map((q, i) => (i ? q : { ...q, players: [] })) };
    assert.equal(aiXI(empty, s.fixtures[0], 0).players.length, 0);
    assert.equal(promote(empty, 0, s.second!.sides[0].players[0].id).squads[0].captainId, s.second!.sides[0].players[0].id);
  });

  it('AI clubs call someone up when they run short during a season', () => {
    const s = newSeason(11, 0);
    const f = s.fixtures.find((x) => x.home === 2 || x.away === 2)!;
    const hurt = { ...s, absences: s.squads[2].players.slice(0, 12).map((p) => ({ playerId: p.id, reason: 'injury' as const, from: '', to: '', rounds: [1, 6] as [number, number] })) };
    assert.equal(fitFor(hurt, 2, f), 9);
    assert.equal(fitFor(coverShortages(hurt), 2, f), 12);
  });

  it('each off-season: older by a year, prospects topped up, nobody good left waiting past 23', () => {
    let s = newSeason(12, 0, { mode: 'full' });
    for (let y = 0; y < 4; y++) {
      const o = startOffSeason(playRounds(s));
      for (const q of o.second!.sides) {
        assert.equal(q.players.length, SECOND_SIZE);
        assert.deepEqual(q.stats, {});
        assert.ok(future(q.players).length >= 2, `${future(q.players).length}`);
        for (const p of seniors(q.players)) assert.ok(p.ca <= SENIOR_CEILING, `${p.age} ${p.ca}`);
      }
      assert.ok(o.review!.squads[0].arrivals.length >= MIN_INTAKE);
      s = nextSeason(playRounds(s));
    }
  });
});

describe('sent down', () => {
  it('plays for the second XI instead of the first until brought back', () => {
    for (const mode of ['short', 'full'] as SeasonMode[]) {
      const s = newSeason(31, 0, { mode });
      const p = s.squads[0].players.find((x) => x.role.kind === 'batter')!;
      let t = sendDown(s, 0, p.id);
      assert.deepEqual(sentDown(t, 0).map((x) => x.id), [p.id]);
      assert.ok(unavailableFor(t, t.fixtures[0]).includes(p.id));
      t = playRounds(t, 2);
      assert.equal(t.second!.sides[0].stats[p.id].matches, 2);
      const now = t.squads[0].players.find((x) => x.id === p.id)!;
      assert.equal(now.dev!.career.matches, 0, 'no first-class matches');
      assert.equal(playedShare(t, 0, now), 0, 'the club still isn\u2019t playing them');
      t = playRounds(bringBack(t, p.id), 3);
      assert.equal(t.second!.sides[0].stats[p.id].matches, 2);
      assert.equal(sentDown(startOffSeason(playRounds(sendDown(t, 0, p.id))), 0).length, 0, 'everyone comes back');
    }
  });
  it('develops more than on the bench', () => {
    let down = 0, bench = 0;
    for (let seed = 40; seed < 52; seed++) {
      const s = newSeason(seed, 0);
      const xi = new Set(aiXI(s, s.fixtures[0], 0).players.map((p) => p.id));
      const p = s.squads[0].players.filter((x) => !xi.has(x.id) && x.dev!.pa > x.ca + 8).sort((a, b) => a.age - b.age)[0];
      if (!p) continue;
      const progress = (x: Season) => { const q = x.squads[0].players.find((y) => y.id === p.id)!; return Object.values(q.dev!.progress).reduce((a, b) => a + b, 0) + Object.values(q.dev!.changes ?? {}).reduce((a, b) => a + b, 0); };
      const block = { ...s, absences: [{ playerId: p.id, reason: 'rested' as const, from: '', to: '', rounds: [1, 9] as [number, number] }] };
      down += progress(playRounds(sendDown(s, 0, p.id), 5)); bench += progress(playRounds(block, 5));
    }
    assert.ok(down > bench * 1.1, `${down} ${bench}`);
  });
  it('has a limit, and never leaves you short of eleven', () => {
    let s = newSeason(32, 0);
    for (const p of s.squads[0].players) s = sendDown(s, 0, p.id);
    assert.equal(sentDown(s, 0).length, MAX_SENT_DOWN);
    const thin = { ...newSeason(32, 0) };
    thin.squads = thin.squads.map((q, i) => (i ? q : { ...q, players: q.players.slice(0, 11) }));
    assert.ok(sendBlock(thin, 0, thin.squads[0].players[0].id));
  });
});

describe('youth contracts', () => {
  /** A season with a youngster of a given quality in the last year of a youth contract. */
  const withKid = (seed: number, team: number, pa: number) => {
    const s = newSeason(seed, 0);
    const id = s.second!.sides[team].players.find((p) => p.dev!.pa > 100 && p.age <= LAST_YOUTH_AGE)!.id;
    const second = { ...s.second!, sides: s.second!.sides.map((q) => ({ ...q, players: q.players.map((p) => (p.id === id ? { ...p, age: LAST_YOUTH_AGE, dev: { ...p.dev!, pa } } : p)) })) };
    return { s: { ...s, second }, id };
  };
  it('sign as a professional inside the cap, or go', () => {
    for (let seed = 60; seed < 66; seed++) {
      const { s: s0, id } = withKid(seed, 0, 140);
      assert.ok(isFinalYear(s0, id));
      const p = findAnyone(s0, id)!;
      const s = playRounds(s0);
      // No offer: they leave, for another club or the free agents.
      const gone = startOffSeason(s);
      assert.notEqual(teamOf(gone, id), 0);
      assert.ok(gone.market!.moves.some((m) => m.playerId === id && m.youth));
      // A good offer keeps them.
      const paid = { ...s, market: { ...s.market!, topUp: [3000, 0, 0, 0, 0, 0], nextTopUp: [3000, 0, 0, 0, 0, 0] } };
      const r = makeOffer(paid, id, Math.round(askingSalary(paid, p) * 1.4), 3);
      assert.equal(r.error, undefined);
      const kept = startOffSeason(r.season);
      assert.ok(kept.squads[0].players.some((x) => x.id === id));
      assert.ok(!kept.second!.sides[0].players.some((x) => x.id === id));
      assert.equal(contractOf(kept, id)!.rookie, undefined);
      assert.equal(contractOf(kept, id)!.until, 4);
    }
  });
  it('a youngster can only be offered a deal in the last season', () => {
    const s = newSeason(61, 0);
    const p = s.second!.sides[1].players.find((x) => x.age < LAST_YOUTH_AGE)!;
    assert.match(makeOffer(s, p.id, 100, 2).error!, /youth contract/);
  });
  it('promotion never outlasts the youth contract', () => {
    const { s, id } = withKid(62, 0, 130);
    assert.equal(contractOf(promote(s, 0, id), id)!.until, 1);
  });
  it('another state\u2019s talent is hard to prise away at the asking price, and not impossible for a lot more', () => {
    let fair = 0, big = 0, n = 0;
    for (let seed = 100; seed < 140; seed++) {
      const { s: s0, id } = withKid(seed, 1 + (seed % 5), 135);
      const s = { ...s0, market: { ...s0.market!, nextTopUp: s0.market!.nextTopUp.map((_, t) => (t ? 150 : 3000)) } };
      const ask = askingSalary(s, findAnyone(s, id)!);
      const try1 = (k: number) => { const r = makeOffer(s, id, ask * k, 3); assert.equal(r.error, undefined); return teamOf(startOffSeason(playRounds(r.season)), id) === 0; };
      n++; fair += Number(try1(1)); big += Number(try1(1.45));
    }
    assert.ok(fair / n < 0.3, `${fair}/${n} at the asking price`);
    assert.ok(big > fair && big / n < 0.75, `${big}/${n} for far more`);
  });
  it('bidding wars are rare', () => {
    let wars = 0, n = 0;
    for (let seed = 200; seed < 260; seed++) {
      const { s, id } = withKid(seed, 0, 140);
      n++; wars += Number(playRounds(s).market!.offers.some((o) => o.playerId === id));
    }
    assert.ok(wars / n > 0.05 && wars / n < 0.35, `${wars}/${n}`);
  });
});
