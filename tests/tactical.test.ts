import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  BOWLING_STRATEGIES, DEFAULT_MENTAL, SAMPLE_BATTERS, SAMPLE_BOWLERS, type MatchState, type Player, aiXI, batterMoments, captainCalls, captainsBowler, chooseBall, cleverBall, currentAbility, generatePlayer,
  giveTactical, matchUp, newSeason, playNextOver, planAgainst, readAsBatter, startFixture, strategiesFor, tossFor, viewBatter,
} from '../src/engine/index.ts';

const calm = { rattled: 0, confidence: 0.5, energy: 0.9, partTimer: 0, spin: false, ballAge: 30, dust: 0.2 };
const view = { name: 'B', short: 12, full: 12, technique: 12, footwork: 12, aggression: 10, faced: 40, aerial: 0 };

describe('Tactical awareness: the attribute', () => {
  it('every player has it, 1 to 20, and experience helps', () => {
    const young: number[] = [], old: number[] = [];
    for (let i = 0; i < 150; i++) for (const [age, out] of [[19, young], [34, old]] as const) {
      const t = generatePlayer('topOrder', 900 + i, { ca: 120, age }).mental.tactical;
      assert.ok(Number.isInteger(t) && t >= 1 && t <= 20);
      out.push(t);
    }
    const mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length;
    assert.ok(mean(old) > mean(young) + 2);
  });
  it('costs no ability, and an older save gets the same value a new player would', () => {
    const p = generatePlayer('fast', 5, { ca: 130 });
    assert.equal(currentAbility({ ...p, mental: { ...p.mental, tactical: 1 } }), currentAbility({ ...p, mental: { ...p.mental, tactical: 20 } }));
    const save = JSON.parse(JSON.stringify({ season: { squads: [{ players: [p] }] }, live: { match: { teams: [{ players: [p] }] } } }));
    const both = [save.season.squads[0].players[0], save.live.match.teams[0].players[0]] as Player[];
    for (const q of both) delete (q.mental as Partial<Player['mental']>).tactical;
    giveTactical(save);
    for (const q of both) assert.equal(q.mental.tactical, p.mental.tactical);
  });
});

describe('Tactical awareness: batters', () => {
  const tally = (t: number, scene: Parameters<typeof readAsBatter>[1]) => {
    const n = { right: 0, wrong: 0 };
    for (let i = 0; i < 1000; i++) { const r = readAsBatter(t, scene, i); if (r) n[r.id === 'misread' || r.id === 'rush' ? 'wrong' : 'right']++; }
    return n;
  };
  it('defend before a break, attack a struggling bowler', () => {
    assert.ok(batterMoments({ ...calm, toBreak: 2, breakName: 'stumps' })[0].delta < 0);
    assert.ok(batterMoments({ ...calm, rattled: 0.6 })[0].delta > 0);
    assert.equal(batterMoments(calm).length, 0);
  });
  it('the aware read it nearly every time; the unaware mostly miss it and sometimes slog before stumps', () => {
    const scene = { ...calm, toBreak: 2, breakName: 'stumps' };
    const sharp = tally(19, scene), dull = tally(3, scene);
    assert.ok(sharp.right > 850 && sharp.wrong < 20, JSON.stringify(sharp));
    assert.ok(dull.right < 250 && dull.wrong > 150, JSON.stringify(dull));
  });
});

describe('Tactical awareness: bowlers', () => {
  const quick = SAMPLE_BOWLERS[0];
  it('finds the ball for the batter, or nothing', () => {
    assert.equal(cleverBall(quick, { ...view, short: 4 })?.ball.type, 'bouncer');
    assert.equal(cleverBall(quick, view), null);
  });
  it('off the plan, an aware bowler goes for the weakness more often', () => {
    const count = (tactical: number) => {
      let off = 0, short = 0;
      for (let i = 0; i < 3000; i++) {
        const c = chooseBall(BOWLING_STRATEGIES['Fourth-stump channel'], quick, { ballInOver: 1, history: [], batterHand: 'right', ballOvers: 30, mental: { ...DEFAULT_MENTAL, teamwork: 3, leadership: 3, aggression: 3, tactical }, batter: { ...view, short: 4 } }, i);
        if (c.offPlan) { off++; if (c.ball.type === 'bouncer') short++; }
      }
      return short / off;
    };
    assert.ok(count(19) > count(2) + 0.2);
  });
});

describe('Tactical awareness: captains', () => {
  it('spin turning away from the bat is the better match-up', () => {
    const off = { arm: 'right' as const, style: 'offSpin' as const, technical: SAMPLE_BOWLERS[6].technical };
    assert.ok(matchUp(off, { ...view, hand: 'left' }) > matchUp(off, { ...view, hand: 'right' }));
    assert.ok(matchUp({ ...off, arm: 'left' }, { ...view, hand: 'right' }) > matchUp({ ...off, arm: 'left' }, { ...view, hand: 'left' }));
  });
  it('every plan he calls exists and suits the bowler', () => {
    for (const b of SAMPLE_BOWLERS) for (const v of [{ ...view, short: 5 }, { ...view, aerial: 3 }, { ...view, faced: 3 }, { ...view, footwork: 4 }]) for (const tail of [true, false]) for (const runs of [0, 60]) {
      const c = planAgainst(b, v, { runs, tail, ballAge: 40 });
      if (c) assert.ok(strategiesFor(b).some((s) => s.name === c.plan), `${b.name}: ${c.plan}`);
    }
  });
  it('an aware captain makes more calls', () => {
    const s = newSeason(4, 0), f = s.fixtures[0];
    let m = startFixture(s, f, [aiXI(s, f, f.home), aiXI(s, f, f.away)], tossFor(s, f));
    const as = (x: MatchState, tactical: number): MatchState => ({ ...x, teams: x.teams.map((t) => ({ ...t, players: t.players.map((p) => ({ ...p, dev: undefined, mental: { ...p.mental, tactical } })) })) as MatchState['teams'] });
    // (Traits off: a Tactician's own ideas are tested in tactician.test.ts.)
    let sharp = 0, dull = 0;
    // The same moments in the game, put to an aware captain and an unaware one many times over.
    for (let i = 0; i < 60; i++) {
      const b = captainsBowler(m);
      for (let k = 0; k < 20; k++) {
        sharp += captainCalls({ ...as(m, 19), seed: k }, b).length;
        dull += captainCalls({ ...as(m, 2), seed: k }, b).length;
      }
      m = playNextOver(m);
    }
    assert.ok(sharp > 2 * dull, `${sharp} v ${dull}`);
  });
  it('viewing a batter without shot skills falls back on Technique', () => {
    assert.ok(viewBatter({ ...SAMPLE_BATTERS[0], shots: undefined }, 0, 0).short > 0);
  });
});
