import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bowlingPosition, newSeason, positionOf, POSITION_CODES, battingRating, bowlingRating } from '../src/engine/index.ts';
import { sortOrder, sortValue } from '../visualiser/sorttable.ts';

test('cells sort by the number they show, ranges by their middle, and blanks have no value', () => {
  assert.equal(sortValue('18.5'), 18.5);
  assert.equal(sortValue('185-200'), 192.5);
  assert.equal(sortValue('118\u2013144'), 131);
  assert.equal(sortValue('103*'), 103);
  assert.equal(sortValue('45%'), 45);
  assert.equal(sortValue('-'), null);
  assert.equal(sortValue(' '), null);
  assert.equal(sortValue('NSW'), 'NSW');
});

test('ties keep the list order and blanks go last in both directions', () => {
  assert.deepEqual(sortOrder([2, null, 1, 2], 'asc'), [2, 0, 3, 1]);
  assert.deepEqual(sortOrder([2, null, 1, 2], 'desc'), [0, 3, 2, 1]);
  assert.deepEqual(sortOrder(['b', 'a', 'B'], 'asc'), [1, 0, 2]);
});

test('every player has the position their role suggests', () => {
  assert.deepEqual((['fast', 'fastMedium', 'medium', 'offSpin', 'legSpin'] as const).map(bowlingPosition), ['PCE', 'PCE', 'PCE', 'OS', 'LS']);
  const players = newSeason(0, 5).squads.flatMap((q) => q.players);
  const seen = new Set(players.map(positionOf));
  for (const k of POSITION_CODES) assert.ok(seen.has(k), `someone is ${k}`);
  for (const p of players) {
    const k = positionOf(p);
    if (p.role.label.startsWith('Wicket-keeper')) assert.equal(k, 'WK');
    else if (p.role.kind === 'batter') assert.equal(k, 'BAT');
    else if (p.role.kind === 'bowler') assert.equal(k, bowlingPosition(p.bowlStyle));
    else if (p.role.fielding !== 'Wicket-keeper') assert.equal(k === 'BAT', battingRating(p) >= bowlingRating(p));
  }
});
