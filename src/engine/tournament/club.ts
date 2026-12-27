/**
 * Joins contracts, finances and scouting to the season: sets them up in new
 * games and old saves, and moves them on after every result.
 */
import { createRng, deriveSeed } from '../physics/rng.ts';
import { ensureMarket, marketRound } from './contracts.ts';
import { ensureFinance, settleMatch, settleSeason } from './finances.ts';
import { ensureStaff } from './staff.ts';
import { learnFromMatch, newScouting, scoutRound } from './scouting.ts';
import { ensureSecond } from './second.ts';
import { type Fixture, type Season, STATES } from './shield.ts';

/** Contracts and second XIs for the league, and books and scouting for the manager's state. Safe to call on any save. */
export function ensureClub(s0: Season): Season {
  let s = ensureSecond(ensureMarket(s0));
  if (s.managed < STATES.length) {
    s = ensureFinance(s);
    if (!s.scouting) {
      // A save from before scouting: what you've seen this season counts, and last off-season's retirees can still be hired.
      const candidates = (s.coaching?.candidates ?? []).filter((c) => c.status !== 'accepted').map(({ id, name, age, team, roleLabel, position, personality, accept }) => ({
        id, name, age, team, roleLabel, position, personality, accept, status: 'open' as const, judgement: 9 + Math.floor(createRng(deriveSeed(s.seed, `judge-${id}`)).next() * 7),
      })).slice(0, 5);
      s = { ...s, scouting: { ...newScouting(), candidates } };
      for (const f of s.fixtures) s = learnFromMatch(s, f);
    }
    s = ensureStaff(s);
  }
  return settleSeason(s);
}

/** After a Shield result (`before` is the season as the match began): the gate, what the manager learned, then once a whole round is in the market and the scouts move on. The final brings the prize money. */
export function clubAfterResult(before: Season, s0: Season, f: Fixture): Season {
  if (!s0.market) return s0;
  let s = learnFromMatch(settleMatch(before, s0, f, f.result!), f);
  if (s.fixtures.filter((x) => x.round === f.round).every((x) => x.result) && !s.market!.ticked.includes(f.round)) s = scoutRound(marketRound(s, f.round));
  return settleSeason(s);
}
