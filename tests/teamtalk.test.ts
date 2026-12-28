import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  TALKS, aiXI, dayScore, giveTalk, mediaOf, moraleOf, newSeason, playNextOver, recordResult, resultFrom, squadOf, startFixture, talkDue, talkEffect, talkLift, talkMorale, tossFor,
  type BallLog, type MatchState, type Player, type TalkId,
} from '../src/engine/index.ts';

const season = newSeason(4, 0), f = season.fixtures.find((x) => x.home === 0 || x.away === 0)!, me = f.home === 0 ? 0 : 1;
const start = () => startFixture(season, f, [aiXI(season, f, f.home), aiXI(season, f, f.away)], tossFor(season, f), { managedIndex: me });
/** At stumps on day one, without playing it: `runs` and `wickets` in the day for the side batting. */
function stumps(runs: number, wickets: number, weBat = true): MatchState {
  const s = start();
  const log: BallLog[] = Array.from({ length: 90 }, (_, i) => ({ innings: 0, label: `${i}.6`, text: '', runs: Math.floor(((i + 1) * runs) / 90) - Math.floor((i * runs) / 90), extras: 0, wicket: i < wickets, boundary: 0, endOfOver: 'x' }));
  return { ...s, inningsTeams: [weBat ? me : 1 - me], matchOvers: 90, log };
}
const person = (det: number, amb: number, pr: number) => ({ mental: { determination: det }, dev: { personality: { ambition: amb, pressure: pr, bigMoments: pr } } }) as unknown as Player;
const tough = person(18, 17, 17), soft = person(5, 6, 4);

describe('team talks at stumps', () => {
  it('once a night, and only at stumps', () => {
    assert.equal(talkDue(start()), false);
    const s = stumps(300, 4);
    assert.equal(talkDue(s), true);
    assert.equal(talkDue({ ...s, matchOvers: 60 }), false);
    assert.equal(talkDue({ ...s, managed: -1 }), false);
    assert.equal(talkDue({ ...s, result: 'x' }), false);
    const t = giveTalk(s, 'same');
    assert.equal(talkDue(t), false);
    assert.equal(giveTalk(t, 'praise'), t);
    assert.equal(talkDue({ ...t, matchOvers: 180 }), true);
  });
  it('knows how the day went, whichever side was batting', () => {
    assert.ok(dayScore(stumps(350, 3)) > 0.6 && dayScore(stumps(180, 10)) < -0.6);
    assert.ok(dayScore(stumps(350, 3, false)) < -0.6 && dayScore(stumps(180, 10, false)) > 0.6);
    // Yesterday doesn't count.
    const s = stumps(350, 3), y = stumps(100, 10);
    assert.equal(dayScore({ ...s, matchOvers: 180, log: [...y.log, ...s.log] }), dayScore(s));
  });
  it('the right words depend on the day and the player', () => {
    assert.ok(talkEffect('praise', soft, 0.8) > 0 && talkEffect('praise', soft, -0.8) < 0);
    assert.ok(talkEffect('rocket', tough, -0.8) > 0.05 && talkEffect('rocket', soft, -0.8) < -0.05);
    assert.ok(talkEffect('rocket', tough, 0.8) < talkEffect('rocket', tough, -0.8));
    assert.ok(talkEffect('believe', tough, -0.8) > talkEffect('believe', tough, 0.8));
    assert.ok(talkEffect('rest', soft, -0.5) > talkEffect('rest', tough, -0.5));
    for (const id of Object.keys(TALKS) as TalkId[]) for (const p of [tough, soft]) for (const d of [-1, 0, 1]) assert.ok(Math.abs(talkEffect(id, p, d)) < 0.3);
  });
  it('respect decides how it lands, and repeating yourself halves it', () => {
    const s = stumps(350, 3), sum = (m: MatchState) => Object.values(m.talk!.felt).reduce((a, b) => a + b, 0);
    assert.ok(sum(giveTalk({ ...s, respect: 0.9 }, 'praise')) > sum(giveTalk({ ...s, respect: 0.2 }, 'praise')) * 1.4);
    assert.ok(sum(giveTalk({ ...s, respect: 0.9 }, 'rocket')) > sum(giveTalk({ ...s, respect: 0.2 }, 'rocket')));
    const again = giveTalk({ ...giveTalk(s, 'praise'), matchOvers: 180 }, 'praise');
    assert.ok(sum(again) < sum(giveTalk(s, 'praise')) * 0.6);
  });
  it('lasts the next day: full until lunch, then fading', () => {
    const s = giveTalk(stumps(350, 3), 'praise'), n = Object.keys(s.talk!.felt)[0];
    const at = (o: number) => talkLift({ ...s, matchOvers: 90 + o })?.[n] ?? 0;
    assert.ok(at(0) > 0.02 && at(0) === at(29) && at(60) < at(30) && at(60) > 0 && at(90) === 0);
    const p = s.teams[me].players[0], before = stumps(350, 3).condition[p.id]?.confidence ?? 0.5;
    assert.ok(s.condition[p.id].confidence! > before);
    assert.equal(s.teams[1 - me].players.some((q) => q.name in s.talk!.felt), false);
  });
  it('reaches the middle, and saying nothing changes nothing', () => {
    let m = start();
    for (let i = 0; i < 2; i++) m = playNextOver(m);
    const t: MatchState = { ...m, talk: { id: 'praise', at: 0, felt: Object.fromEntries(m.teams[m.battingFirst].players.map((p) => [p.name, 0.25])) } };
    const conf = (x: MatchState) => playNextOver(x).lastOver!.after;
    assert.deepEqual(conf({ ...t, managed: 1 - m.battingFirst }).talk, undefined);
    assert.ok(Object.values(conf({ ...t, managed: m.battingFirst }).talk!)[0] > 0.1);
    assert.equal(conf({ ...m, managed: m.battingFirst }).talk, undefined);
  });
  it('some of it stays with them after the match, press or no press', () => {
    const s = giveTalk(stumps(350, 3), 'praise');
    const after = recordResult(season, f.id, resultFrom({ ...s, result: 'Match drawn', winner: -1 }));
    const p = s.teams[me].players[0];
    assert.equal(season.media, undefined);
    assert.ok(moraleOf(after, p.id) > 0 && moraleOf(after, p.id) <= talkMorale(1));
    const out = squadOf(after, 0).players.find((q) => !s.teams[me].players.some((x) => x.id === q.id))!;
    assert.equal(moraleOf(after, out.id), 0);
    assert.equal(mediaOf(recordResult(season, f.id, resultFrom({ ...stumps(350, 3), result: 'x', winner: -1 }))).past.length, 0);
  });
});
