import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FIELDS, fieldWarnings, fieldsForAttack, placeField, positionName } from '../src/engine/index.ts';

const spots = FIELDS['Everyone around the bat'];

describe('everyone around the bat', () => {
  it('is a legal field with nobody but the bowler away from the bat', () => {
    assert.deepEqual(fieldWarnings(spots), []);
    for (const s of spots.slice(2)) {
      assert.ok(s.d < 21, `${s.name} is in close`);
      assert.equal(positionName(s.az, s.d), s.name, 'keeps its name in the field editor');
    }
    assert.equal(spots.filter((s) => s.name.endsWith('slip')).length, 4);
    assert.equal(spots.filter((s) => s.name.startsWith('silly')).length, 3);
  });

  it('is offered against every attack type', () => {
    for (const a of ['pace', 'swing', 'offSpin', 'legSpin'] as const) assert.ok(fieldsForAttack(a).includes('Everyone around the bat'), a);
  });

  it('nobody stands on top of anyone else or on the pitch, for pace and spin, to either hand', () => {
    for (const hand of ['right', 'left'] as const) for (const kph of [85, 125, 145]) {
      const f = placeField(spots, hand, kph);
      for (let i = 0; i < f.length; i++) {
        for (let j = 0; j < i; j++) assert.ok(Math.hypot(f[i].p.x - f[j].p.x, f[i].p.y - f[j].p.y) > 1.1, `${f[i].name} and ${f[j].name} at ${kph}`);
        if (!f[i].keeper && !f[i].bowler) assert.ok(Math.abs(f[i].p.y) > 1.525, `${f[i].name} is off the pitch`);
      }
    }
  });

  it('the slips come up for a spinner', () => {
    for (const s of placeField(spots, 'right', 85)) if (s.name.endsWith('slip') || s.name === 'gully') assert.ok(s.d < 8, s.name);
  });
});
