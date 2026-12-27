import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  AVERAGE_FIELDER, FIELDS, TRAITS, aiXI, asFielder, assignFielders, createRng, fieldShot, fieldTraitChances, isQuick, newSeason, placeField, playNextOver,
  startFixture, tossFor, v3, withDevelopment, type Fielder, type FieldingPlayer, type ShotResult,
} from '../src/engine/index.ts';

const man = (name: string, over: Partial<FieldingPlayer['skills']> = {}, more: Partial<FieldingPlayer> = {}): FieldingPlayer => ({ name, skills: { ...AVERAGE_FIELDER, ...over }, ...more });
const quicks = ['Q1', 'Q2', 'Q3'].map((n) => man(n, { catching: 17, anticipation: 17 }, { quick: true }));
const others = ['A', 'B', 'C', 'D', 'E', 'F'].map((n, i) => man(n, { catching: 9 + i, anticipation: 9 + i }));
const side = [man('Bowl', {}, { quick: true }), man('Keep', { keeping: 18 }, { keeper: true }), ...quicks, ...others];
const at = (f: Fielder[], name: string) => f.find((x) => x.name === name)?.player;

/** A ball hit from the bat along y = 0 toward the bowler's end, at a height for each time. */
const hit = (speed: number, z: (t: number) => number, bounceT: number): ShotResult => ({
  contactTime: 0, firstBounceT: bounceT, contact: 'thick edge', family: 'drive',
  samples: Array.from({ length: 300 }, (_, i) => ({ t: i * 0.02, p: v3(18 - speed * i * 0.02, 0, z(i * 0.02)), v: v3(-speed, 0, 0) })),
} as unknown as ShotResult);
const spot = (p: [number, number], traits: string[] = [], skills = AVERAGE_FIELDER, d = 28): Fielder =>
  ({ name: 'cover', az: 60, d, p: v3(p[0], p[1], 0), keeper: false, bowler: false, player: 'X', skills, traits });
const share = (n: number, ok: (seed: number) => boolean) => Array.from({ length: n }, (_, i) => ok(i + 1)).filter(Boolean).length / n;

describe('who fields where', () => {
  it('sends the fast bowlers to the outfield, even good catchers', () => {
    const f = assignFielders(placeField(FIELDS['Pace: balanced'], 'right', 140), side, 'Bowl');
    assert.equal(new Set(f.map((x) => x.player)).size, 11);
    const spots = quicks.map((q) => f.find((x) => x.player === q.name)!.name).sort();
    assert.deepEqual(spots, ['fine leg', 'mid-off', 'mid-on']);
  });
  it('puts the best reflex catchers at first and second slip, then the rest of the close catchers', () => {
    const f = assignFielders(placeField(FIELDS['Pace: balanced'], 'right', 155), side, 'Bowl');
    assert.deepEqual([at(f, 'first slip'), at(f, 'second slip'), at(f, 'gully')], ['F', 'E', 'D']);
    const spin = assignFielders(placeField(FIELDS['Spin: bat-pad'], 'left', 85), side, 'Bowl');
    assert.equal(at(spin, 'first slip'), 'F', 'first slip ahead of leg slip');
    assert.ok(['D', 'E'].includes(at(spin, 'short leg')!));
  });
  it('still fills an all-out attacking field', () => {
    const f = assignFielders(placeField(FIELDS['Everyone around the bat'], 'right', 140), side, 'Bowl');
    assert.equal(new Set(f.map((x) => x.player)).size, 11);
    assert.equal(at(f, 'first slip'), 'F', 'a quick only comes in for the spots left over');
  });
  it('holds in a real match', () => {
    const s = newSeason(5, 0), fx = s.fixtures[0];
    let m = startFixture(s, fx, [aiXI(s, fx, fx.home), aiXI(s, fx, fx.away)], tossFor(s, fx));
    const people = new Map(m.teams.flatMap((t) => t.players).map((p) => [p.name, p]));
    let close = 0, wrong = 0;
    for (let i = 0; i < 20; i++) {
      m = playNextOver(m);
      for (const b of m.lastOver!.balls) for (const f of b.fielders) {
        if (f.keeper || f.bowler || f.d >= 20) continue;
        close++;
        const p = people.get(f.player!);
        const roomOutside = b.fielders.some((x) => !x.keeper && !x.bowler && x.d >= 22 && !isQuick(people.get(x.player!)!));
        if (p && isQuick(p) && roomOutside) wrong++;
      }
    }
    assert.ok(close > 50);
    assert.equal(wrong, 0);
  });
});

describe('fielding traits', () => {
  it('Velcro Hands hold more of the diving catches, and no more of the easy ones', () => {
    const full = hit(20, () => 1, 3), away = 3.3;
    const take = (traits: string[], y: number) => share(600, (s) => fieldShot(full, [spot([0, y], traits)], createRng(s)).kind === 'caught');
    const r = fieldShot(full, [spot([0, away], ['velcroHands'])], createRng(1));
    assert.equal(r.difficulty, 'diving');
    assert.ok(take(['velcroHands'], away) > take([], away) + 0.1, `${take(['velcroHands'], away)} vs ${take([], away)}`);
    assert.equal(take(['velcroHands'], 0), take([], 0));
  });
  it('an Acrobat stops balls that beat anyone else, and fumbles less', () => {
    const along = hit(30, () => 0.05, 0);
    const reach = (traits: string[]) => { let y = 0; while (y < 20 && fieldShot(along, [spot([0, y], traits)], createRng(1)).kind === 'stopped') y += 0.1; return y; };
    assert.ok(reach(['acrobat']) > reach([]) + 0.5);
    assert.equal(fieldShot(along, [spot([0, reach([]) + 0.3], ['acrobat'])], createRng(1)).trait, 'acrobat');
    assert.equal(fieldShot(along, [spot([0, 0], ['acrobat'])], createRng(1)).trait, undefined);
    const fumbles = (traits: string[]) => share(3000, (s) => !!fieldShot(along, [spot([0, 0], traits)], createRng(s)).fumbled);
    assert.ok(fumbles(['acrobat']) < fumbles([]) * 0.7);
  });
  it('Bullet Arm throws like Strength 20', () => {
    const weak = { ...AVERAGE_FIELDER, strength: 3 };
    const runs = (skills: typeof weak, traits: string[]) => Array.from({ length: 200 }, (_, i) => fieldShot(hit(10 + (i % 20), () => 0.05, 0), [spot([-35, 2 * Math.floor(i / 20)], traits, skills, 60)], createRng(3), { boundaryM: 90 }).runs).reduce((a, b) => a + b, 0);
    assert.equal(runs(weak, ['bulletArm']), runs({ ...weak, strength: 20 }, []));
    assert.ok(runs(weak, ['bulletArm']) < runs(weak, []));
  });
  it('a Deadeye wins more run-outs', () => {
    const outs = (traits: string[]) => {
      let n = 0;
      for (let i = 0; i < 40; i++) for (let s = 1; s <= 600; s++) if (fieldShot(hit(12 + i * 0.4, () => 0.05, 0), [spot([-5, 10], traits)], createRng(s), { runJudgement: 0 }).kind === 'run out') n++;
      return n;
    };
    const plain = outs([]), dead = outs(['deadeye']);
    assert.ok(plain > 0 && dead > plain * 1.2, `${dead} vs ${plain}`);
  });
  it('come from the attributes, a handful a squad, and reach the engine', () => {
    const all = [21, 22].flatMap((s) => newSeason(s, 0).squads.flatMap((q) => q.players));
    for (const t of ['velcroHands', 'acrobat', 'bulletArm', 'deadeye'] as const) {
      const n = all.filter((p) => p.dev!.traits.includes(t)).length / all.length;
      assert.ok(n > 0.01 && n < 0.15, `${t} ${n}`);
      assert.equal(TRAITS[t].kind, 'field');
    }
    const p = all.find((q) => q.dev!.traits.includes('acrobat'))!;
    assert.ok(asFielder(p).traits!.includes('acrobat'));
    assert.ok(fieldTraitChances({ ...p, fielding: { ...p.fielding, agility: 19 } }).acrobat > fieldTraitChances({ ...p, fielding: { ...p.fielding, agility: 8 } }).acrobat);
    const old = { ...p, dev: { ...p.dev!, fieldRolled: undefined, traits: p.dev!.traits.filter((t) => TRAITS[t].kind !== 'field') } };
    const loaded = withDevelopment(old);
    assert.ok(loaded.dev!.traits.includes('acrobat'), 'older saves roll them once on load');
    assert.equal(withDevelopment(loaded), loaded);
  });
});
