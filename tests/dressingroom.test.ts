import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  newAngle, captainsBowler, FOUR_DAY, SHOUT_OVERS, type BallRecord, type MatchState, type OverResult, type StandGoal, aiXI, batterMood, battingIndex, coachRespect, declareOutlook, goalOptions, liveShout, managerResults,
  newSeason, playNextOver, recordResult, resultFrom, sendShout, setGoal, settleStand, shoutChance, shoutEffect, shoutsHeard, standNow, startFixture, tossFor, viewAfter,
} from '../src/engine/index.ts';

const season = newSeason(4, 0), f = season.fixtures[0];
const teams = [aiXI(season, f, f.home), aiXI(season, f, f.away)] as MatchState['teams'];
const start = (managedBats = true) => {
  const toss = tossFor(season, f);
  const first = toss.choice === 'bat' ? toss.winner : 1 - toss.winner;
  return startFixture(season, f, teams, toss, { managedIndex: managedBats ? first : 1 - first });
};
const play = (m: MatchState, n: number) => { for (let i = 0; i < n && !m.result; i++) m = playNextOver(m, { batting: { shouts: shoutsHeard(m) } }); return m; };
const score = (m: MatchState) => m.log.map((l) => `${l.label}${l.runs}${l.wicket}`).join();

describe('messages from the dressing room', () => {
  it('respect comes from results, and decides who listens', () => {
    assert.equal(coachRespect([]), 0.5);
    assert.ok(coachRespect([1, 1, 1]) > 0.65 && coachRespect([-1, -1, -1]) < 0.42);
    assert.ok(coachRespect([-1, 1]) > coachRespect([1, -1]));
    const m = start(), b = { mental: { teamwork: 10 } };
    assert.ok(shoutChance({ ...m, respect: 0.8 }, b) > shoutChance({ ...m, respect: 0.3 }, b) + 0.25);
    assert.ok(shoutChance(m, { mental: { teamwork: 18 } }) > shoutChance(m, { mental: { teamwork: 3 } }));
    assert.ok(shoutChance({ ...m, shoutsAt: [0, 0, 0] }, b) < shoutChance(m, b), 'too many messages are tuned out');
  });
  it('a season\u2019s results count towards respect', () => {
    let m = start();
    assert.equal(m.respect, 0.5);
    m = { ...m, result: 'x', winner: 0 };
    const after = recordResult(season, f.id, resultFrom(m));
    assert.deepEqual(managerResults(after), [f.home === 0 ? 1 : -1]);
  });
  it('one at a time, for a few overs, to the two at the crease', () => {
    let m = sendShout({ ...start(), respect: 0.95 }, 'digIn');
    assert.deepEqual(Object.keys(m.shout!.heard).sort(), m.innings.atCrease.map((b) => b.name).sort());
    assert.equal(sendShout(m, 'positive').shout!.id, 'digIn');
    m = play(m, SHOUT_OVERS - 1);
    assert.ok(liveShout(m));
    m = play(m, 1);
    assert.equal(liveShout(m), undefined);
    assert.deepEqual(shoutsHeard(m), {});
  });
  it('only helps when it suits the moment', () => {
    assert.ok(shoutEffect('partTimer', { age: 50, partTimer: 0.8, quick: false }).level! > 0);
    assert.deepEqual(shoutEffect('partTimer', { age: 50, partTimer: 0.1, quick: true }), {});
    assert.ok(shoutEffect('seeOff', { age: 3, partTimer: 0, quick: true }).mental!.concentration! > 0);
    assert.deepEqual(shoutEffect('seeOff', { age: 60, partTimer: 0, quick: true }), {});
    assert.deepEqual(shoutEffect('shortBall', { age: 60, partTimer: 0, quick: false }), {});
  });
  it('sent mid-over, the balls already bowled stay the same', () => {
    const m = play(start(), 3), shouts = Object.fromEntries(m.innings.atCrease.map((b) => [b.name, 'positive' as const]));
    const a = playNextOver(m, { batting: { shouts: {} } }), b = playNextOver(m, { batting: { shouts: {} } }, [{ fromBall: 3, opts: { batting: { shouts } } }]);
    const line = (x: MatchState) => x.lastOver!.balls.slice(0, 3).map((q) => q.commentary);
    assert.deepEqual(line(a), line(b));
  });
});

describe('goals for a stand', () => {
  const ball = (runs: number, out?: string): BallRecord => ({ striker: 'A', nonStriker: 'B', outcome: { runs, extras: 0, legal: true, wicket: out ? { kind: 'bowled', batter: out } : null } }) as unknown as BallRecord;
  const settle = (goal: Partial<StandGoal>, balls: BallRecord[], at = 11, allOut = false) => {
    const was = { runs: 40, overs: 10, atCrease: [{ name: 'A' }, { name: 'B' }] };
    const s = { inningsNo: 0, matchOvers: at, innings: { ...was, lift: {} }, goal: { innings: 0, pair: ['A', 'B'], at: 5, from: 0, label: 'g', ...goal } } as unknown as MatchState;
    settleStand(s, was as unknown as MatchState['innings'], { balls, allOut } as unknown as OverResult);
    return s;
  };
  it('reached: both are lifted, even if one is out straight after', () => {
    const s = settle({ kind: 'stand', runs: 50 }, [ball(6), ball(4), ball(0, 'A')]);
    assert.equal(s.goals![0].met, true);
    assert.ok(s.innings.lift!.A > 0 && s.innings.lift!.B > 0);
    assert.equal(s.goal, undefined);
    assert.equal(s.stand!.runs, 50);
  });
  it('missed: the one left behind feels it', () => {
    const s = settle({ kind: 'bat', until: 20 }, [ball(0, 'A')]);
    assert.equal(s.goals![0].met, false);
    assert.ok(s.innings.lift!.B < 0 && s.innings.lift!.A === undefined);
  });
  it('batting to the break is reached at the break; a side\u2019s total outlives a wicket', () => {
    assert.equal(settle({ kind: 'bat', until: 11 }, [ball(0)]).goals![0].met, true);
    assert.ok(settle({ kind: 'total', runs: 90, until: 30 }, [ball(0, 'A')]).goal);
    assert.equal(settle({ kind: 'total', runs: 90, until: 11 }, [ball(1)]).goals![0].met, false);
    assert.equal(settle({ kind: 'total', runs: 90, until: 30 }, [ball(0, 'A')], 11, true).goals![0].met, false);
  });
  it('set part-way through an over, the balls before it don\u2019t count', () => {
    assert.ok(settle({ kind: 'bat', until: 20, at: 10, fromBall: 2 }, [ball(0), ball(0, 'C'), ball(1)]).goal);
  });
  it('offers sensible goals, and plays through a match', () => {
    let m = play(start(), 8);
    const list = goalOptions(m, { toBreak: 22, breakName: 'lunch' });
    assert.ok(list.length >= 3 && list.length <= 4);
    assert.ok(!goalOptions(m, { needed: 12 }).some((g) => g.kind !== 'bat'), 'nothing past the winning runs');
    m = play(setGoal(m, list[0]), 60);
    assert.ok(m.goals!.length === 1 && !m.goal);
    const last = m.summaries[m.inningsNo]?.fallOfWickets.at(-1); // whichever innings the 68 overs reached
    assert.equal(standNow(m).runs, m.innings.runs - (last ? Number(last.split('-')[0]) : 0));
  });
});

describe('how a batter is feeling', () => {
  const b = { ...start().innings.atCrease[0], name: 'A', form: 12, spot: undefined, bigMoments: 12, mental: { composure: 12, determination: 10, concentration: 12, aggression: 10 } } as MatchState['innings']['atCrease'][0];
  const mood = (v: Partial<Parameters<typeof batterMood>[1]>, who = b, o = {}) => batterMood(who, { card: { A: { runs: 30, balls: 60 } }, ...v }, o);
  it('names what matters most', () => {
    assert.equal(mood({ hostility: { A: 0.5 } }).label, 'Rattled by the short ball');
    assert.equal(mood({ dots: { A: 14 } }).label, 'Bogged down');
    assert.equal(mood({ dots: { A: 14 } }, { ...b, mental: { ...b.mental, composure: 5 } }).label, 'Frustrated');
    assert.equal(mood({ dots: { A: 14 } }, { ...b, mental: { ...b.mental, determination: 17 } }).label, 'Digging in');
    assert.equal(mood({ lately: { A: Array(24).fill(1) } }).label, 'Seeing it like a beach ball');
    assert.equal(mood({ card: { A: { runs: 0, balls: 1 } } }, { ...b, form: 5, mental: { ...b.mental, composure: 8 } }).label, 'Nervous');
    assert.equal(mood({}).label, 'Settled');
  });
  it('orders and messages shift how quickly they want to score', () => {
    assert.equal(mood({}, b, { tempo: { approach: 'attacking' } }).mindset, 'Positive');
    assert.equal(mood({}, b, { tempo: { approach: 'survive' } }).mindset, 'Cautious');
    assert.equal(mood({}, b).mindset, 'Balanced');
    assert.equal(mood({}, b, { nudge: 0.2 }).mindset, 'Positive');
  });
  it('part-way through an over it shows only the balls seen, and matches at the end', () => {
    const m = play(start(), 12), next = playNextOver(m), balls = next.lastOver!.balls;
    assert.deepEqual(viewAfter(m.innings, []).dots, m.innings.dots ?? {});
    const v = viewAfter(m.innings, balls);
    for (const x of balls) { assert.equal(v.card![x.striker].runs, next.innings.card![x.striker].runs); assert.equal(v.card![x.striker].balls, next.innings.card![x.striker].balls); assert.deepEqual(v.lately![x.striker], next.innings.lately![x.striker]); }
  });
});

describe('the assistant coach', () => {
  it('speaks only while the manager\u2019s side bats, now and then, and changes nothing on the field', () => {
    const ours = play(start(true), 80), theirs = play(start(false), 80);
    const inn = (m: MatchState) => m.log.filter((l) => l.innings === 0).slice(0, 200).map((l) => l.runs).join();
    assert.equal(battingIndex(start(true)), start(true).managed);
    const notes = (ours.coachNotes ?? []).filter((n) => n.innings === 0);
    assert.ok(notes.length >= 1 && notes.length <= 25, `${notes.length} notes`);
    for (let i = 1; i < notes.length; i++) assert.ok(notes[i].at - notes[i - 1].at >= 2);
    assert.equal((theirs.coachNotes ?? []).filter((n) => n.innings === 0).length, 0);
    assert.ok(inn(ours).length > 0 && score(ours).length > 0);
  });
});

describe('a new angle', () => {
  it('only the manager\u2019s opponents go round the wicket to a set batter, and it is what gets bowled', () => {
    let tried = 0;
    // It's a now-and-then thing, so look at a few innings of the same fixture.
    for (let k = 0; k < 6 && !tried; k++) {
      let m: MatchState = { ...start(true), seed: start(true).seed + k };
      for (let i = 0; i < 80 && m.inningsNo === 0; i++) {
        const to = newAngle(m, captainsBowler(m)), card = m.innings.card ?? {};
        for (const n of to) assert.ok(card[n].balls >= 36);
        assert.deepEqual(newAngle({ ...m, managed: 1 - m.managed }, captainsBowler(m)), []);
        m = playNextOver(m);
        for (const b of m.lastOver!.balls) if (to.includes(b.striker)) { tried++; assert.equal(b.choice.wicket, 'around'); }
      }
    }
    assert.ok(tried > 0);
  });
});

describe('declaring', () => {
  const at = (inningsNo: number, lead: number, overs: number, runs = 300) => declareOutlook({ format: FOUR_DAY, inningsNo }, lead, overs, runs);
  it('gives the target, the rate and the overs for each wicket', () => {
    const o = at(2, 299, 80);
    assert.deepEqual([o.kind, o.target, o.rate, o.oversPerWicket], ['chase', 300, 3.75, 8]);
  });
  it('says so when there is no chase, or the match would be given away', () => {
    assert.deepEqual([at(0, 300, 300).kind, at(0, 300, 300).followOn], ['moreToCome', 151]);
    assert.equal(at(1, 50, 200).followOn, undefined);
    assert.equal(at(2, -20, 80).kind, 'gifting');
    assert.equal(at(3, -90, 30).kind, 'conceding');
  });
});
