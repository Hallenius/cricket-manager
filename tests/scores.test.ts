import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fallText, scoreOrder, scoresIn, setScoreOrder, teamScore, teamScoreFor } from '../visualiser/scores.ts';

describe('score order', () => {
  afterEach(() => setScoreOrder('wickets'));

  it('is wickets first unless changed', () => {
    assert.equal(scoreOrder(), 'wickets');
    assert.equal(teamScore(245, 3), '3/245');
    assert.equal(teamScoreFor(80, 2), '2 for 80');
  });

  it('turns round the engine\u2019s own lines, leaving bowling figures in them alone', () => {
    assert.equal(scoresIn('End of over 12: 4 runs. Victoria 45/2. J Smith 6-1-20-1.'), 'End of over 12: 4 runs. Victoria 2/45. J Smith 6-1-20-1.');
    assert.equal(scoresIn('20/4 to 300/5d'), '4/20 to 5/300d');
    assert.equal(fallText('123-4 (A Batter-Jones, 45.2)'), '4-123 (A Batter-Jones, 45.2)');
  });

  it('can be runs first', () => {
    setScoreOrder('runs');
    assert.equal(teamScore(245, 3), '245/3');
    assert.equal(scoresIn('Victoria 45/2.'), 'Victoria 45/2.');
    assert.equal(fallText('123-4 (A Batter, 45.2)'), '123-4 (A Batter, 45.2)');
  });
});
