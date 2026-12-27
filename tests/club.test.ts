import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  AUS_TEAM, DEFAULT_PRICE, GROUNDS, MIN_STAFF_WAGE, NEW_SOIL_COST, RECIPE_COST, ROUND_ROPE, STAFF_YEARS, STATES,
  affluenceOf, aiXI, createRng, crowdFor, deriveSeed, designOf, ensureClub, findStaff, fitField, freeAreas, homeSurface, insideRope, interestAfter, luredBy, needsDeal, newSeason, nextSeason, offerStaff,
  offerToAll, outlook, pitchOpen, preparePitchAs, priceDraw, recordResult, releaseStaff, renovate, ropeAt, runCampaign, setPrice, setupFor, staffWages, staffWorth, stadiumLevel, startFixture, startTalks,
  surfaceFrom, takeAustraliaJob, talkOf, tossFor, unfitField, usualDesign, youthLean, BATTER_STUMPS_X, FIELDS,
  type Affluence, type Fixture, type FixtureResult, type Season,
} from '../src/engine/index.ts';

/** A result without playing the match; `won` settles the manager's own. */
function quick(s: Season, f: Fixture, won?: boolean): FixtureResult {
  const r = createRng(deriveSeed(s.seed, `quick-${f.id}`)).next();
  const names = (t: number) => aiXI(s, f, t).players.map((p) => p.name);
  const mine = f.home === s.managed ? 0 : f.away === s.managed ? 1 : -1;
  return { text: 'Played', winner: won !== undefined && mine >= 0 ? (won ? mine : 1 - mine) : r < 0.4 ? 0 : r < 0.6 ? -1 : 1, innings: [], bonus: [{ bat: r, bowl: 0.8 }, { bat: 1 - r, bowl: 0.7 }], teams: [names(f.home), names(f.away)] };
}
function playOut(s: Season, won?: boolean): Season {
  for (;;) { const f = s.fixtures.find((x) => !x.result); if (!f) return s; s = recordResult(s, f.id, quick(s, f, won)); }
}
const rich = (s: Season, cash = 5000): Season => ({ ...s, finance: { ...s.finance!, cash } });
const home = (s: Season) => s.fixtures.find((f) => f.home === s.managed && !f.result)!;
const secondYear = (seed: number, team: number) => rich(nextSeason(offerToAll(playOut(newSeason(seed, team)))));

describe('crowds and ticket prices', () => {
  it('dearer tickets keep people away, most of all where money is tight', () => {
    for (const a of [1, 2, 3] as Affluence[]) for (let p = 1; p <= 40; p++) assert.ok(priceDraw(p, a) < priceDraw(p - 1, a));
    assert.ok(priceDraw(20, 1) < priceDraw(20, 2) && priceDraw(20, 2) < priceDraw(20, 3));
    assert.equal(priceDraw(DEFAULT_PRICE, 2), 1);
    // The price that takes the most money rises with affluence, and neither free nor the dearest is it.
    const best = ([1, 2, 3] as Affluence[]).map((a) => [...Array(41).keys()].sort((x, y) => y * priceDraw(y, a) - x * priceDraw(x, a))[0]);
    assert.ok(best[0] > 10 && best[0] < best[1] && best[1] < best[2] && best[2] < 30, best.join(' '));
    assert.deepEqual(STATES.map((_, t) => affluenceOf(t)), STATES.map((x) => ({ nsw: 3, vic: 3, qld: 2, wa: 2, sa: 1, tas: 1 })[x.id]));
  });

  it('are small, and grow with interest, stars, marketing and the ground', () => {
    const s = rich(newSeason(5, 0, { mode: 'full' })), f = home(s), base = crowdFor(s, f).day;
    assert.ok(base > 400 && base < 2500, `${base}`);
    const but = (x: Partial<NonNullable<Season['finance']>>) => crowdFor({ ...s, finance: { ...s.finance!, ...x } }, f).day;
    assert.ok(but({ interest: 80 }) > base && but({ interest: 20 }) < base);
    assert.ok(but({ stadium: 5 }) > base && but({ stadium: 1.5 }) < base);
    assert.ok(but({ campaigns: ['ads'] }) > base && but({ push: f.id }) > base);
    const xi = aiXI(s, f, 0).players.map((p) => p.id);
    assert.ok(crowdFor({ ...s, intl: { ...s.intl!, callUps: xi.slice(0, 5) } }, f).day > crowdFor({ ...s, intl: { ...s.intl!, callUps: [], records: {} } }, f).day);
  });

  it('interest rises with wins and falls with defeats, and the gate is banked at home', () => {
    const up = playOut(newSeason(6, 1), true), down = playOut(newSeason(6, 1), false);
    assert.ok(up.finance!.interest > 55 && down.finance!.interest < 45);
    const homes = up.fixtures.filter((f) => f.home === 1 && f.result);
    assert.equal(up.finance!.gates.length, homes.length);
    assert.equal(up.finance!.ledger.filter((l) => l.kind === 'gate').reduce((n, l) => n + l.amount, 0), up.finance!.gates.reduce((n, g) => n + g.revenue, 0));
    const r = quick(up, homes[0], true);
    assert.ok(interestAfter(50, { ...r, text: 'X won by 1 wicket' }, 0) > interestAfter(50, { ...r, text: 'X won by 9 wickets' }, 0));
  });

  it('a full house lifts the home side a little, and nobody else', () => {
    const s = newSeason(7, 0, { mode: 'full' }), f = home(s), xi: [ReturnType<typeof aiXI>, ReturnType<typeof aiXI>] = [aiXI(s, f, f.home), aiXI(s, f, f.away)];
    const form = (x: Season, i: number) => startFixture(x, f, xi, tossFor(s, f)).teams[i].players.reduce((n, p) => n + p.form, 0);
    const busy: Season = { ...s, finance: { ...s.finance!, interest: 100, stadium: 5, campaigns: ['ads', 'families'], push: f.id } };
    assert.ok(form(busy, 0) > form(s, 0) && form(busy, 0) - form(s, 0) <= 11);
    assert.equal(form(busy, 1), form(s, 1));
  });
});

describe('spending', () => {
  it('campaigns, renovation and the outlook add up', () => {
    let s = newSeason(8, 2);
    assert.match(renovate({ ...s, finance: { ...s.finance!, cash: 5 } }).error!, /afford/);
    s = rich(s);
    s = runCampaign(s, 'ads').season;
    assert.ok(runCampaign(s, 'ads').error);
    s = renovate(s).season;
    assert.equal(stadiumLevel(s.finance!.stadium), 5);
    assert.ok(renovate(s).error);
    const o = outlook(s);
    assert.equal(o.end, o.cash + o.grant + o.prize + o.gates - o.staff);
    assert.equal(o.cash, 5000 - o.out);
    // A season on: the campaigns are over and the ground has begun to wear, a level every five years.
    s = nextSeason(offerToAll(playOut(s)));
    assert.deepEqual(s.finance!.campaigns, []);
    let years = 1;
    while (stadiumLevel(s.finance!.stadium) === 5) { s = { ...s, finance: { ...s.finance!, stadium: s.finance!.stadium - 0.2 } }; years++; }
    assert.equal(years, 5);
    assert.equal(setPrice(s, 99).finance!.price, 40);
  });

  it('old saves get their facilities\u2019 money back and carry on', () => {
    const s = newSeason(9, 3);
    const old = { ...s, rivalStaff: undefined, finance: { cash: 60, facilities: { training: 2, academy: 1 }, ledger: [{ year: 1, text: 'Prize money, 1st place', amount: 350 }] } } as unknown as Season;
    const now = ensureClub(old);
    assert.equal(now.finance!.cash, 60 + 250 + 400 + 200);
    assert.equal(now.finance!.price, DEFAULT_PRICE);
    assert.ok(!('facilities' in now.finance!));
    assert.equal(ensureClub(now).finance!.cash, now.finance!.cash);
    assert.ok(now.rivalStaff!.length > 0);
    assert.ok(playOut(now).finance!.gates.length > 0);
  });
});

describe('the home pitch', () => {
  it('is the ground\u2019s usual one until it\u2019s changed, then plays at home only', () => {
    let s = rich(newSeason(10, 4)); // Western Australia
    STATES.forEach((x, t) => assert.deepEqual(surfaceFrom(t, usualDesign(t)), GROUNDS[x.ground].pitch));
    const f = home(s), before = setupFor(s, f).pitch, away = s.fixtures.find((x) => x.away === 4)!, awayPitch = setupFor(s, away).pitch;
    assert.ok(preparePitchAs(s, designOf(s)).error);
    const r = preparePitchAs(s, { soil: 'loam', grass: 0.1, moisture: 0.1, rolling: 0.3 });
    assert.equal(r.error, undefined);
    assert.equal(r.season.finance!.cash, 5000 - NEW_SOIL_COST - RECIPE_COST);
    s = r.season;
    assert.ok(setupFor(s, f).pitch.dustiness > before.dustiness + 0.2 && setupFor(s, f).pitch.hardness < before.hardness - 0.2);
    assert.deepEqual(setupFor(s, away).pitch, awayPitch);
    assert.equal(pitchOpen(s), true);
    s = playOut(s);
    assert.match(preparePitchAs(s, usualDesign(4)).error!, /before your first match/);
    s = nextSeason(offerToAll(s));
    assert.equal(pitchOpen(s), true);
    assert.equal(designOf(s).soil, 'loam');
  });

  it('shapes the youngsters: Sydney brings through the best spinners, and nobody gets more talent overall', () => {
    const s = rich(newSeason(11, 4)), lean = STATES.map((_, t) => youthLean(homeSurface(s, t)).boost);
    const nsw = STATES.findIndex((x) => x.id === 'nsw');
    assert.equal(lean.reduce((b, x, t) => (x.spin > lean[b].spin ? t : b), 0), nsw);
    for (const b of lean) { for (const v of Object.values(b)) assert.ok(Math.abs(v) <= 4); assert.ok(Math.abs(0.5 * b.batter + 0.35 * b.pace + 0.15 * b.spin) < 1); }
    const dusty = preparePitchAs(s, { soil: 'loam', grass: 0.1, moisture: 0.1, rolling: 0.3 }).season;
    assert.ok(youthLean(homeSurface(dusty, 4)).boost.spin > lean[4].spin + 3);
  });
});

describe('staff contracts', () => {
  /** Offer what they ask for until it's settled. */
  const agree = (s: Season, id: string, cut = 1): Season => {
    s = startTalks(s, 'coach', id).season;
    for (let i = 0; i < 4 && talkOf(s, id)?.state === 'open'; i++) s = offerStaff(s, 'coach', id, Math.round(talkOf(s, id)!.ask * cut), freeAreas(s.coaching!)[0]).season;
    return s;
  };

  it('your own retirees take the minimum wage; coaches elsewhere cost more and have to be talked round', () => {
    let own = 0, tried = 0;
    for (let seed = 20; seed < 32 && own < 2; seed++) {
      const s = secondYear(seed, 0);
      for (const c of s.coaching!.candidates.filter((x) => x.team === 0)) {
        const r = offerStaff(s, 'coach', c.id, MIN_STAFF_WAGE, 'batting');
        tried++;
        if (r.outcome !== 'agreed') continue;
        own++;
        assert.deepEqual(r.season.coaching!.coaches[0].deal, { salary: MIN_STAFF_WAGE, since: 2, until: 1 + STAFF_YEARS });
      }
    }
    assert.ok(own > 0, `${tried} asked`);
    const s = secondYear(20, 0), r = [...s.rivalStaff!].sort((a, b) => b.skill! - a.skill!)[0];
    assert.equal(s.rivalStaff!.length, 10);
    const talks = startTalks(s, 'coach', r.id).season;
    assert.ok(talkOf(talks, r.id)!.ask > staffWorth(r.skill!));
    // An insult or two and they walk; a fair offer is taken.
    const low = agree(s, r.id, 0.6);
    assert.equal(talkOf(low, r.id)!.state, 'walked');
    assert.ok(offerStaff(low, 'coach', r.id, 900, 'batting').error);
    const got = agree(s, r.id);
    assert.equal(findStaff(got, 'coach', r.id)!.status, 'mine');
    assert.ok(!got.rivalStaff!.some((x) => x.id === r.id));
    assert.equal(staffWages(got), findStaff(got, 'coach', r.id)!.deal!.salary);
    // They're paid at the end of the season.
    assert.equal(playOut(got).finance!.ledger.filter((l) => l.kind === 'staff').reduce((n, l) => n + l.amount, 0), -staffWages(got));
    // Letting them go costs the rest of this season's wage.
    assert.equal(releaseStaff(got, 'coach', r.id).finance!.cash, got.finance!.cash - staffWages(got));
  });

  it('they improve slowly, want a rise after three seasons, and leave without one', () => {
    let s = secondYear(20, 0);
    const id = [...s.rivalStaff!].sort((a, b) => b.skill! - a.skill!)[2].id;
    s = agree(s, id);
    const start = findStaff(s, 'coach', id)!;
    assert.ok(startTalks(s, 'coach', id).error);
    for (let i = 1; i < STAFF_YEARS; i++) s = nextSeason(offerToAll(playOut(rich(s))));
    const p = findStaff(s, 'coach', id)!;
    assert.ok(p.skill > start.skill && p.skill < start.skill + 1.5, `${start.skill} to ${p.skill}`);
    assert.ok(needsDeal(s, p.deal));
    const renewed = agree(rich(s), id), next = findStaff(renewed, 'coach', id)!.deal!.next!;
    assert.ok(next >= p.deal!.salary);
    assert.ok(talkOf(startTalks(rich(s), 'coach', id).season, id)!.ask > p.deal!.salary);
    const on = nextSeason(offerToAll(playOut(renewed)));
    assert.deepEqual(findStaff(on, 'coach', id)!.deal, { salary: next, since: 5, until: 7 });
    const lure = luredBy(s, p), gone = nextSeason(offerToAll(playOut(s))), them = findStaff(gone, 'coach', id)!;
    assert.equal(them.status, 'rival');
    if (lure !== undefined) assert.equal(them.team, lure);
  });

  it('stays behind when the manager takes the Australian job', () => {
    const s = playOut(newSeason(33, 0, { mode: 'full' }), true);
    const aus = takeAustraliaJob({ ...s, champion: 0 });
    if (aus.managed === AUS_TEAM) { assert.equal(aus.rivalStaff, undefined); assert.equal(aus.finance, undefined); }
  });
});

describe('real boundaries', () => {
  it('every ground has its own, and deep fielders stand just inside it', () => {
    const shapes = STATES.map((x) => GROUNDS[x.ground].rope);
    assert.equal(new Set(shapes.map((r) => `${r.straight}x${r.square}`)).size, 6);
    for (const g of Object.values(GROUNDS)) {
      assert.ok(g.rope.straight >= 55 && g.rope.straight <= 90 && g.rope.square >= 55 && g.rope.square <= 90, g.id);
      for (const field of Object.values(FIELDS)) {
        const set = fitField(field, g.rope);
        for (const s of set) { const a = (s.az * Math.PI) / 180; assert.ok(insideRope(g.rope, BATTER_STUMPS_X - s.d * Math.cos(a), s.d * Math.sin(a)) > 1, `${g.id} ${s.name}`); }
        unfitField(set, g.rope).forEach((s, i) => { const a = (field[i].az * Math.PI) / 180; if (Math.hypot(BATTER_STUMPS_X / 2 - field[i].d * Math.cos(a), field[i].d * Math.sin(a)) < 62.9) assert.ok(Math.abs(s.d - field[i].d) < 0.5 && Math.abs(s.az - field[i].az) < 0.5); });
      }
    }
    assert.equal(ropeAt({ straight: 80, square: 60 }, 1, 0), 80);
    assert.equal(ropeAt({ straight: 80, square: 60 }, 0, -1), 60);
    assert.equal(ropeAt(ROUND_ROPE, 1, 1), 65);
  });
});
