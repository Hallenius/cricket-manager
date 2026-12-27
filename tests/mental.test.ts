import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  BOWLING_STRATEGIES, DEFAULT_MENTAL, FINGER_ATTRS, WRIST_ATTRS, deliverySkill, spinRevs, strategiesFor, tech, DEFAULT_WEATHER, FIELDS, FRESH, PITCH_PRESETS, SAMPLE_BOWLERS, ballAfterOvers, bowl, captainField,
  chooseBall, createPitch, effectiveMental, fieldWarnings, mentalOf, offPlanChance, planDelivery, positionName, resolveField, updateRattled,
  type Bowler, type MatchConditions,
} from '../src/engine/index.ts';

const cond = (pitch = 'Turning (day 4)'): MatchConditions => ({ pitch: createPitch(PITCH_PRESETS[pitch] ?? Object.values(PITCH_PRESETS)[0]), weather: DEFAULT_WEATHER, ball: ballAfterOvers(30) });
const byName = (n: string) => SAMPLE_BOWLERS.find((b) => b.name === n)!;
const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;

describe('mental attributes', () => {
  it('Teamwork and Leadership keep a bowler on the plan', () => {
    const loyal = offPlanChance(mentalOf({ teamwork: 19, leadership: 16 }));
    const maverick = offPlanChance(mentalOf({ teamwork: 3, leadership: 4 }));
    assert.ok(loyal < 0.05 && maverick > 0.15, `${loyal} ${maverick}`);
    assert.ok(offPlanChance(mentalOf({ teamwork: 3, composure: 3 }), 1) > maverick);
  });

  it('a maverick goes off plan in real overs, a team player almost never', () => {
    const s = BOWLING_STRATEGIES['Test: standard'] ?? Object.values(BOWLING_STRATEGIES)[0];
    const count = (b: Bowler) => {
      let n = 0;
      for (let i = 0; i < 400; i++) if (chooseBall(s, b, { ballInOver: i % 6, history: [], batterHand: 'right', ballOvers: 20, mental: mentalOf(b.mental) }, i).offPlan) n++;
      return n / 400;
    };
    assert.ok(count(byName('Maverick tearaway')) > 0.1);
    assert.ok(count(byName('Metronome')) < 0.06);
  });

  it('Aggression adds pace; being rattled without Composure costs accuracy', () => {
    const base = byName('Swing bowler');
    const calm = { ...base, mental: { ...base.mental, aggression: 2 } };
    const fiery = { ...base, mental: { ...base.mental, aggression: 20 } };
    const req = { type: 'stock' as const, batter: 'right' as const, wicket: 'over' as const, lengthM: 6, lineOffM: 0.15 };
    const sp = (b: Bowler) => mean(Array.from({ length: 60 }, (_, i) => planDelivery(b, req, i).executed.speedKph));
    assert.ok(sp(fiery) - sp(calm) > 1.2, `${sp(fiery)} vs ${sp(calm)}`);
    const brittle = { ...base, mental: { ...base.mental, composure: 2 } };
    const err = (rattled: number) => mean(Array.from({ length: 200 }, (_, i) => {
      const p = planDelivery(brittle, req, i, { ...FRESH, rattled });
      return Math.hypot(p.executed.lengthM - p.intended.lengthM, 3 * (p.executed.lineOffM - p.intended.lineOffM));
    }));
    assert.ok(err(1) > err(0) * 1.2, `${err(1)} vs ${err(0)}`);
  });

  it('boundaries rattle a bowler, less so with Composure; a strong captain lifts the team', () => {
    const four = { runs: 4, boundary: true, wicket: false };
    assert.ok(updateRattled(0, mentalOf({ composure: 3 }), four) > updateRattled(0, mentalOf({ composure: 18 }), four));
    const lifted = effectiveMental(DEFAULT_MENTAL, { captainLeadership: 20 });
    assert.ok(lifted.composure >= DEFAULT_MENTAL.composure);
  });

  it('Determination keeps morale up in a losing position', () => {
    const low = effectiveMental(mentalOf({ determination: 3 }), { situation: -1 });
    const high = effectiveMental(mentalOf({ determination: 20 }), { situation: -1 });
    assert.ok(high.composure > low.composure);
  });
});

describe('bowler types and spin', () => {
  const c = cond();
  const dev = (b: Bowler, type: any, batter: 'right' | 'left' = 'right') =>
    mean(Array.from({ length: 12 }, (_, i) => bowl(b, { type, batter, wicket: 'over', lengthM: 4.5, lineOffM: 0.1 }, c, 100 + i).result.bounces[0].deviationDeg));
  it('off breaks turn into a right-hander, leg breaks away, googlies the other way', () => {
    // + deviation = toward a right-hander's off side
    assert.ok(dev(byName('Off spinner'), 'stockSpin') < -1);
    assert.ok(dev(byName('Leg spinner'), 'stockSpin') > 1);
    assert.ok(dev(byName('Leg spinner'), 'wrongUn') < -0.5);
    assert.ok(dev(byName('Left-arm orthodox'), 'stockSpin') > 1);
  });
  it('spinners bowl at spinners\u2019 speeds', () => {
    const s = bowl(byName('Off spinner'), { type: 'stockSpin', batter: 'right', wicket: 'over', lengthM: 4.5, lineOffM: 0.1 }, c, 1).plan.executed.speedKph;
    assert.ok(s > 70 && s < 105, String(s));
  });
});

describe('spin attributes and plans', () => {
  it('wrist and finger spinners use their own delivery attributes', () => {
    const leggie = byName('Leg spinner');
    const offie = byName('Off spinner');
    assert.equal(deliverySkill(leggie, 'wrongUn'), leggie.technical.wrongUn);
    assert.equal(deliverySkill(offie, 'wrongUn'), offie.technical.doosra);
    assert.equal(deliverySkill(leggie, 'armBall'), leggie.technical.slider);
    assert.equal(deliverySkill(offie, 'stockSpin'), offie.technical.offBreak);
    assert.ok(!WRIST_ATTRS.includes('seam') && !FINGER_ATTRS.includes('seam'));
  });
  it('wrist spinners get more revs; finger spinners land it more accurately', () => {
    assert.ok(spinRevs(15, true) > spinRevs(15, false));
    const same = { control: 14, pace: 3, bounce: 12, spin: 14, flight: 14, legBreak: 14, offBreak: 14 };
    const wrist: Bowler = { name: 'w', style: 'legSpin', arm: 'right', heightM: 1.8, physical: { runningSpeed: 10, strength: 10, stamina: 15 }, technical: tech(same) };
    const finger: Bowler = { ...wrist, name: 'f', style: 'offSpin' };
    const req = { type: 'stockSpin' as const, batter: 'right' as const, wicket: 'over' as const, lengthM: 4.6, lineOffM: 0.15 };
    const err = (b: Bowler) => mean(Array.from({ length: 300 }, (_, i) => {
      const p = planDelivery(b, req, i);
      return Math.abs(p.executed.lengthM - p.intended.lengthM);
    }));
    assert.ok(err(finger) < err(wrist) * 0.85, `${err(finger)} vs ${err(wrist)}`);
  });
  it('more Spin means more drift; more Flight means slower through the air', () => {
    const base = byName('Off spinner');
    const req = { type: 'stockSpin' as const, batter: 'right' as const, wicket: 'over' as const, lengthM: 4.6, lineOffM: 0.15 };
    const side = (b: Bowler) => Math.abs(planDelivery(b, req, 3).input.spin.sideRps);
    assert.ok(side({ ...base, technical: { ...base.technical, spin: 20 } }) > side({ ...base, technical: { ...base.technical, spin: 3 } }));
    const kph = (b: Bowler) => mean(Array.from({ length: 30 }, (_, i) => planDelivery(b, req, i).executed.speedKph));
    assert.ok(kph({ ...base, technical: { ...base.technical, flight: 20 } }) < kph({ ...base, technical: { ...base.technical, flight: 2 } }) - 3);
  });
  it('has 5-10 spin plans, each with a legal full field', () => {
    const spinPlans = Object.values(BOWLING_STRATEGIES).filter((s) => s.styles.includes('offSpin') || s.styles.includes('legSpin'));
    assert.ok(spinPlans.length >= 5 && spinPlans.length <= 10, String(spinPlans.length));
    for (const s of spinPlans) assert.deepEqual(fieldWarnings(FIELDS[s.field]), [], s.name);
    assert.ok(strategiesFor(byName('Leg spinner')).some((s) => /wrong'un/.test(s.name)));
    assert.ok(!strategiesFor(byName('Off spinner')).some((s) => /wrong'un/.test(s.name)));
  });
});

describe('field editor and captain', () => {
  const s = Object.values(BOWLING_STRATEGIES)[0];
  it('names positions from where a fielder stands', () => {
    for (const p of FIELDS['Pace: attacking']) if (p.name !== 'the keeper' && p.name !== 'the bowler') assert.ok(positionName(p.az, p.d).length > 0);
    assert.match(positionName(90, 9), /point/i);
    assert.match(positionName(-90, 60), /square leg/i);
  });
  it('warns about too many fielders behind square on the leg side', () => {
    const bad = [...FIELDS['Pace: balanced']];
    bad.splice(2, 3, { name: 'leg slip', az: -150, d: 12 }, { name: 'fine leg', az: -160, d: 65 }, { name: 'leg gully', az: -120, d: 10 });
    assert.ok(bad.filter((x) => x.az < -90).length > 2);
    assert.ok(fieldWarnings(bad).some((w) => /behind square/.test(w)));
    assert.deepEqual(fieldWarnings(FIELDS['Pace: balanced']), []);
  });
  it('a strong captain sets the plan\u2019s own field, a weak one a loose generic one', () => {
    assert.equal(captainField(s, { leadership: 19, decisions: 17 }, 'fastMedium').name, s.field);
    assert.match(captainField(s, { leadership: 3, decisions: 4 }, 'fastMedium').name, /loosely/);
    const preset = resolveField({ mode: 'preset', name: 'Pace: defensive' }, s, { leadership: 3, decisions: 3 }, 'fast');
    assert.equal(preset.name, 'Pace: defensive');
  });
});
