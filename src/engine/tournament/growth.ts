import { captaincy } from '../players/tactical.ts';
import { clamp } from '../physics/math.ts';
import type { PlayerFeats } from '../match/match.ts';
import { createRng, deriveSeed } from '../physics/rng.ts';
import { isSpin } from '../bowling/bowler.ts';
import { type Player, battingRating, bowlingRating } from '../players/player.ts';
import {
  BLOCKS_PER_SEASON, IN_SEASON_BLOCKS, type RecentMatch, ageOneYear, developBlock, recordMatch, refitToPosition, retires, withDevelopment,
} from '../players/development.ts';
import { addFeats } from '../players/nicknames.ts';
import { type MatchSpots, recordSpots } from '../players/positions.ts';
import type { Season, FixtureResult, Fixture } from './shield.ts';
import { leagueRounds } from './shield.ts';
import { outOf } from './calendar.ts';
import { carryInjuries } from './injuries.ts';
import { selectorsSquad, squadOf } from './international.ts';
import { AUS_TEAM } from './nations.ts';
import { type FreeAgent, WINDOW_WEEKS, openWindow, settleContracts, shutWindow, windowOpen, windowWeek } from './contracts.ts';
import { rolloverFinance } from './finances.ts';
import { rolloverStaff } from './staff.ts';
import { seasonLine, seasonStats, statKey } from './stats.ts';
import { rolloverScouting, scoutRound } from './scouting.ts';
import { ensureClub } from './club.ts';
import { SECOND_XI_PLAYED, ageSecond, intakeSecond, promoteForSeason, secondForm, secondMatches, trainSecond } from './second.ts';
import { boostFor, candidatesFrom, coachingBoost, emptyStaff } from './coaches.ts';

/** The manager's coaches as a growth multiplier for one of their players (AI clubs have none). */
function coachBoostFor(s: Season, t: number, p: Player): ((key: string, trained: boolean) => number) | undefined {
  if (t !== s.managed) return undefined;
  const b = coachingBoost(s.coaching);
  return b ? (key, trained) => boostFor(b, p, key, trained) : undefined;
}

/** What happened to a squad over a season, for the review screen. */
export interface SquadReview {
  team: number;
  improved: { id: string; name: string; age: number; from: number; to: number }[];
  declined: { id: string; name: string; age: number; from: number; to: number }[];
  retired: { name: string; age: number; ca: number }[];
  /** The new faces in the second XI. */
  arrivals: { id: string; name: string; age: number; ca: number }[];
  /** Who has left the second XI. */
  secondLeft?: { name: string; age: number; ca: number }[];
}
export interface SeasonReview { year: number; champion?: number; squads: SquadReview[] }

/**
 * Second seasons saved before last season's figures were kept: a career less its
 * Tests and this season is the first season. Later ones can't be told apart.
 */
function backfillLast(season: Season): Season {
  const stats = seasonStats(season);
  return {
    ...season, lastKept: true, squads: season.squads.map((sq, t) => ({
      ...sq, players: sq.players.map((p) => {
        if (!p.dev) return p;
        const c = p.dev.career, now = seasonLine(stats.get(statKey(t, p.name))), test = season.intl?.records[p.id];
        const last = {
          matches: c.matches - (now?.matches ?? 0) - (test?.caps ?? 0), runs: c.runs - (now?.runs ?? 0) - (test?.runs ?? 0),
          outs: c.inns - c.notOuts - (now?.outs ?? 0) - (test?.outs ?? 0), balls: c.bowlBalls - (now?.balls ?? 0) - (test?.balls ?? 0),
          conceded: c.conceded - (now?.conceded ?? 0) - (test?.conceded ?? 0), wickets: c.wickets - (now?.wickets ?? 0) - (test?.wickets ?? 0),
        };
        return last.matches > 0 && Object.values(last).every((v) => v >= 0) ? { ...p, dev: { ...p.dev, last } } : p;
      }),
    })),
  };
}

/** Saves from before CA was weighted to the position: refit every player in the game, once (see refitToPosition). */
function refitSeason(s: Season): Season {
  const fit = <T extends { players: Player[] }>(sq: T): T => ({ ...sq, players: sq.players.map(refitToPosition) });
  return {
    ...s, caPosition: true, squads: s.squads.map(fit),
    ...(s.second ? { second: { ...s.second, sides: s.second.sides.map(fit) } } : {}),
    ...(s.intl ? { intl: { ...s.intl, squads: s.intl.squads.map(fit) } } : {}),
    ...(s.market ? { market: { ...s.market, freeAgents: s.market.freeAgents.map((f) => ({ ...f, player: refitToPosition(f.player) })) } } : {}),
  };
}

/** Give every player development data (new seasons and old saves). */
export function ensureSeasonDev(season0: Season): Season {
  // Saves from before batting and bowling partnerships were kept apart: the old
  // shared understanding carries into both, and each grows on its own from here.
  let season = season0.rapport && !season0.bowlRapport ? { ...season0, bowlRapport: { ...season0.rapport } } : season0;
  if (!season.caPosition) season = refitSeason(season);
  if (season.year === 2 && !season.lastKept) season = backfillLast(season);
  // Saves from before the newest traits: everyone in the game gets their roll as the save is opened.
  if (season.squads.every((s) => s.players.every((p) => p.dev?.tailRolled && p.dev.fieldRolled && p.dev.styleRolled && p.dev.groundRolled && p.dev.creaseRolled))) return season;
  const fill = <T extends { players: Player[] }>(sq: T): T => ({ ...sq, players: sq.players.map((p) => withDevelopment(p, season.seed)) });
  return {
    ...season, year: season.year ?? 1, squads: season.squads.map(fill),
    ...(season.second ? { second: { ...season.second, sides: season.second.sides.map(fill) } } : {}),
    ...(season.intl ? { intl: { ...season.intl, squads: season.intl.squads.map(fill) } } : {}),
  };
}

/** A player's part in one match, from the result. */
export function matchLine(r: FixtureResult, side: 0 | 1, name: string): RecentMatch {
  const bat: RecentMatch['bat'] = [];
  let bowl = null as RecentMatch['bowl'];
  for (const inn of r.innings) {
    if (inn.battingTeam === side) {
      const c = inn.card[name];
      if (c && (c.balls > 0 || c.out)) bat.push({ runs: c.runs, out: !!c.out });
    } else {
      const f = inn.figures[name];
      if (f && f.balls > 0) { const b0 = bowl ?? { balls: 0, runs: 0, wickets: 0 }; bowl = { balls: b0.balls + f.balls, runs: b0.runs + f.runs, wickets: b0.wickets + f.wickets }; }
    }
  }
  return { bat, bowl };
}

/** The places a player batted and bowled at in a match, and how each innings went. */
export function matchSpots(r: FixtureResult, side: 0 | 1, name: string): MatchSpots {
  const out: MatchSpots = { bat: [], bowl: [] };
  for (const inn of r.innings) {
    if (inn.battingTeam === side) {
      const c = inn.card[name], at = inn.order.indexOf(name);
      if (c && at >= 0 && (c.balls > 0 || c.out)) out.bat.push({ place: at + 1, success: c.runs / 100 });
    } else {
      const f = inn.figures[name], at = inn.bowlingOrder.indexOf(name);
      if (f && at >= 0 && f.balls > 0) out.bowl.push({ place: at + 1, success: f.wickets / 5 });
    }
  }
  return out;
}

/** Milestones in a match, as development points: a fifty 0.5, a hundred 1 (and 0.5 for each 50 after), five-for, ten-for and hat-trick 1 each. */
export function milestonePoints(r: FixtureResult, side: 0 | 1, name: string): number {
  return (r.milestones ?? []).filter((m) => m.team === side && m.name === name).reduce((t, m) => t + (m.kind === 'fifty' ? 0.5 : m.kind === 'hundred' ? (m.value === 100 ? 1 : 0.5) : 1), 0);
}

/**
 * How well a player did in a match, -1..1, and the attributes they used (0-1):
 * their shots and deliveries from the match itself, and what any long innings,
 * long spell or catch asks of a player.
 */
export function performance(p: Player, m: RecentMatch, skills: Record<string, number> = {}, feats: PlayerFeats = {}): { perf: number; used: Record<string, number> } {
  const used: Record<string, number> = { ...skills };
  const use = (by: number, ...keys: string[]) => { if (by > 0) for (const k of keys) used[k] = Math.max(used[k] ?? 0, by); };
  let perf = 0;
  const best = Math.max(0, ...m.bat.map((b) => b.runs));
  const exp = Math.max(8, (battingRating(p) - 5.5) * 4);
  if (m.bat.length) perf += clamp((m.bat.reduce((s, b) => s + b.runs, 0) / m.bat.length - exp) / (exp * 1.5), -0.6, 1);
  const made = m.bat.reduce((s, b) => s + b.runs, 0);
  use(best >= 50 ? 1 : 1 - Math.exp(-made / 40), 'bat.technique', 'bat.footwork');
  if (best >= 50) use(1, 'mental.concentration');
  if (best >= 100) use(1, 'mental.composure');
  if (m.bowl && m.bowl.balls >= 60) {
    const w = m.bowl.wickets;
    const expW = Math.max(0.5, bowlingRating(p) / 5);
    perf += clamp((w - expW) / 3, -0.5, 1);
    use(w >= 4 ? 1 : 1 - Math.exp(-m.bowl.balls / 150), 'bowl.control', isSpin(p.bowlStyle) ? 'bowl.spin' : 'bowl.seam', 'phys.stamina');
  }
  use(1 - Math.exp(-(feats.catches ?? 0) / 2), p.fielding.keeping >= 13 ? 'field.keeping' : 'field.catching');
  if (feats.runOuts) use(0.6, 'field.throwing');
  return { perf: clamp(perf, -1, 1), used };
}

/**
 * After a result: career totals, last-5 and form for everyone who played, then
 * (once the whole round is in) a block of development for every squad.
 */
export function afterResult(season: Season, f: Fixture, r: FixtureResult): Season {
  const s0 = ensureSeasonDev(season);
  const played = new Map<string, RecentMatch>();
  [f.home, f.away].forEach((t, side) => {
    for (const name of r.teams[side]) played.set(`${t}|${name}`, matchLine(r, side as 0 | 1, name));
  });
  let squads = s0.squads.map((sq, t) => ({
    ...sq,
    players: sq.players.map((p) => {
      const m = played.get(`${t}|${p.name}`);
      if (!m) return p;
      // Feats in the match can earn a nickname (side 0 home, 1 away).
      const feats = r.feats?.[`${t === f.home ? 0 : 1}|${p.name}`];
      return addFeats(recordSpots(recordMatch(p, m), matchSpots(r, t === f.home ? 0 : 1, p.name)), feats, createRng(deriveSeed(s0.seed, `nick-${f.id}-${p.id}`)), { played: true, batted: m.bat.length > 0, bowled: !!m.bowl });
    }),
  }));
  let s: Season = { ...s0, squads, ...buildRapport(s0, f, r) };
  // A development block once every match in the round is in (the final counts as a round).
  const key = (x: Fixture) => (x.final ? leagueRounds(s) + 2 : x.round);
  const round = key(f);
  // A season's growth is the same however many rounds it has: more rounds, smaller blocks.
  const weight = IN_SEASON_BLOCKS / (leagueRounds(s) + 1);
  const inRound = s.fixtures.filter((x) => key(x) === round);
  const done = new Set(s.developed ?? []);
  if (inRound.every((x) => x.result) && !done.has(round)) {
    const perfs = new Map<string, { perf: number; used: Record<string, number>; milestones?: number }>();
    for (const x of inRound) {
      const res = x.result!;
      [x.home, x.away].forEach((t, side) => {
        for (const name of res.teams[side]) {
          const p = s.squads[t].players.find((q) => q.name === name);
          if (p) perfs.set(`${t}|${name}`, { ...performance(p, matchLine(res, side as 0 | 1, name), res.skills?.[`${side}|${name}`], res.feats?.[`${side}|${name}`]), milestones: milestonePoints(res, side as 0 | 1, name) });
        }
      });
    }
    // Playing for Australia is cricket too: nobody falls behind for missing a round on tour.
    const onTour = new Set((s.absences ?? []).filter((a) => a.reason === 'international' && inRound.some((x) => outOf(a, x))).map((a) => a.playerId));
    // The second XIs play too, with anyone sent down from a first squad.
    const seconds = secondMatches(s, round, inRound);
    s = seconds.season;
    squads = s.squads.map((sq, t) => ({
      ...sq,
      players: sq.players.map((p) => {
        const pf = perfs.get(`${t}|${p.name}`);
        const rng = createRng(deriveSeed(s.seed, `dev-${s.year ?? 1}-${round}-${p.id}`));
        const down = pf ? undefined : seconds.perf.get(p.id);
        if (down !== undefined) return secondForm(developBlock(p, { played: SECOND_XI_PLAYED, perf: down, weight, season: s.year ?? 1, coachBoost: coachBoostFor(s, t, p) }, rng), down);
        return developBlock(p, { played: pf || onTour.has(p.id) ? 1 : 0, perf: pf?.perf, used: pf?.used, milestones: pf?.milestones, weight, season: s.year ?? 1, coachBoost: coachBoostFor(s, t, p) }, rng);
      }),
    }));
    done.add(round);
    // The skills used have done their work: no need to carry them in the save.
    const spent = new Set(inRound.map((x) => x.id));
    s = { ...s, fixtures: s.fixtures.map((x) => (spent.has(x.id) && x.result?.skills ? { ...x, result: { ...x.result, skills: undefined } } : x)) };
    s = trainSecond({ ...s, squads, developed: [...done] }, round, seconds.perf, weight, (t, p) => coachBoostFor(s0, t, p));
  }
  return s;
}

/**
 * Partnerships grow with time together, batting and bowling apart: a batting
 * partnership from balls batted side by side (and the runs they put on), a
 * bowling partnership from overs bowled in tandem. Gains slow as a pair gets
 * close, so a regular pair takes a couple of seasons to reach 80%.
 */
export function buildRapport(season: Season, f: Fixture, r: FixtureResult): { rapport: Record<string, number>; bowlRapport: Record<string, number> } {
  const bat = { ...(season.rapport ?? {}) };
  const bowl = { ...(season.bowlRapport ?? {}) };
  if (!r.together) return { rapport: bat, bowlRapport: bowl };
  const grow = (out: Record<string, number>, key: string, points: number) => {
    if (points <= 0) return;
    const cur = out[key] ?? 0;
    out[key] = Math.min(1, cur + (1 - cur) * Math.min(0.3, points * 0.013));
  };
  [f.home, f.away].forEach((t) => {
    const players = squadOf(season, t).players;
    const id = (name: string) => players.find((p) => p.name === name)?.id;
    for (const [k, tg] of Object.entries(r.together!)) {
      const [a, b] = k.split('|');
      const ia = id(a), ib = id(b);
      if (!ia || !ib) continue;
      const key = ia < ib ? `${ia}|${ib}` : `${ib}|${ia}`;
      grow(bat, key, (tg.balls ?? 0) / 12 + Math.min(4, (tg.runs ?? 0) / 40));
      grow(bowl, key, (tg.overs ?? 0) / 2.5);
    }
  });
  return { rapport: bat, bowlRapport: bowl };
}

/** A squad's captain: the one they had if still there, otherwise the best leader. */
const captainFor = (players: Player[], was: string): string => (players.some((p) => p.id === was) || !players.length ? was
  : players.reduce((a, b) => (captaincy(b) + b.ca / 20 > captaincy(a) + a.ca / 20 ? b : a), players[0]).id);

/**
 * The season is over: the last blocks of development (shared by how much they
 * played), a year older, retirements, contracts that have run out (contracts.ts)
 * and a new fixture list. Returns the new season with the off-season window
 * open, and a review of what happened. `closeWindow` finishes the job.
 */
export function endSeason(season: Season, fresh: (seed: number) => Season): Season {
  const s0 = ensureClub(ensureSeasonDev(season));
  const year = s0.year ?? 1;
  const leagueGames = leagueRounds(s0);
  const stats = seasonStats(s0);
  const reviews: SquadReview[] = [];
  const retiredPlayers: { player: Player; team: number }[] = [];
  const kept = s0.squads.map((sq, t) => {
    const review: SquadReview = { team: t, improved: [], declined: [], retired: [], arrivals: [] };
    const out: Player[] = [];
    for (const p0 of sq.players) {
      // A fresh tally of attribute changes: the off-season, age's toll, then next season's training.
      // The scorecards go with the old fixture list, so each player takes their season's figures along.
      let p: Player = p0.dev ? { ...p0, dev: { ...p0.dev, changes: {}, last: seasonLine(stats.get(statKey(t, p0.name))) } } : p0;
      const rng = createRng(deriveSeed(s0.seed, `off-${year}-${p.id}`));
      const share = clamp(((p.dev?.apps ?? 0) + SECOND_XI_PLAYED * (s0.second!.sides[t].stats[p.id]?.matches ?? 0)) / leagueGames, 0, 1);
      for (let b = 0; b < BLOCKS_PER_SEASON - IN_SEASON_BLOCKS; b++) p = developBlock(p, { played: share, season: year, coachBoost: coachBoostFor(s0, t, p) }, rng);
      const start = p.dev?.caStart ?? p0.ca;
      if (retires(p, rng)) { review.retired.push({ name: p.name, age: p.age, ca: p.ca }); retiredPlayers.push({ player: p, team: t }); continue; }
      const before = p.ca;
      p = ageOneYear(p, rng);
      const to = p.ca;
      if (to - start >= 3) review.improved.push({ id: p.id, name: p.name, age: p.age, from: start, to });
      else if (to - Math.max(start, before) <= -3) review.declined.push({ id: p.id, name: p.name, age: p.age, from: Math.max(start, before), to });
      out.push(p);
    }
    review.improved.sort((a, b) => (b.to - b.from) - (a.to - a.from));
    reviews.push(review);
    return out;
  });
  // Contracts that are up: everyone decides on the offers they have.
  const deals = settleContracts(s0, new Set(retiredPlayers.map((r) => r.player.id)));
  // The second XIs get a year older too. Those whose youth contracts were up turn professional, or go.
  const aged = ageSecond(s0, deals.to, BLOCKS_PER_SEASON - IN_SEASON_BLOCKS, (t, p) => coachBoostFor(s0, t, p));
  const freeAgents: FreeAgent[] = [...aged.released];
  const joined: Player[][] = kept.map((_, t) => aged.signed.filter((x) => x.to === t).map((x) => x.player));
  const stayed = kept.map((players, t) => players.filter((p) => {
    const to = deals.to.get(p.id) ?? t;
    if (to === t) return true;
    if (to < 0) freeAgents.push({ player: p, from: t }); else joined[to].push(p);
    return false;
  }));
  const squads = s0.squads.map((sq, t) => { const players = [...stayed[t], ...joined[t]]; return { ...sq, players, captainId: captainFor(players, sq.captainId) }; });
  const next = fresh(deriveSeed(s0.seed, `season-${year + 1}`));
  const history = [...(s0.history ?? []), { year, champion: s0.champion }];
  // Partnerships fade a little over the off-season; gone with a player who's gone.
  const ids = new Set([...squads.flatMap((sq) => sq.players.map((p) => p.id)), ...freeAgents.map((f) => f.player.id)]);
  const fade = (from: Record<string, number> | undefined) => {
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(from ?? {})) {
      const [a, b] = k.split('|');
      if (ids.has(a) && ids.has(b) && v * 0.9 >= 0.05) out[k] = v * 0.9;
    }
    return out;
  };
  const rapport = fade(s0.rapport), bowlRapport = fade(s0.bowlRapport);
  // This off-season's retirees can be offered coaching jobs; last year's offers lapse. Coaches and scouts stay on if they have a contract.
  const staff = s0.coaching ?? emptyStaff(), roll = rolloverStaff(s0);
  const coaching = { ...staff, coaches: roll.coaches, candidates: candidatesFrom(retiredPlayers, s0.managed, s0.seed + year) };
  const absences = carryInjuries(s0, new Set([...ids, ...(s0.intl?.squads ?? []).flatMap((q) => q.players.map((p) => p.id))]));
  const s: Season = {
    ...next, ...(absences.length ? { absences } : {}), managed: s0.managed, squads, rapport, bowlRapport, coaching, ...(s0.lineups ? { lineups: s0.lineups } : {}), ...(s0.lastXI ? { lastXI: s0.lastXI } : {}), year: year + 1, lastKept: true, history, review: { year, champion: s0.champion, squads: reviews }, developed: [],
    market: deals.season.market, finance: s0.finance && rolloverFinance(s0.finance), ...(s0.finance ? { rivalStaff: roll.rivals } : {}), scouting: s0.scouting && rolloverScouting({ ...s0.scouting, scouts: roll.scouts }, retiredPlayers, s0.managed, new Set([...ids, ...aged.stay.flat().map((p) => p.id)])),
  };
  // This year's intake into the second XIs.
  const { second, arrivals } = intakeSecond(s0, { ...s, market: { ...s.market!, freeAgents } }, aged);
  const brief = (p: Player) => ({ id: p.id, name: p.name, age: p.age, ca: p.ca });
  const review: SeasonReview = { ...s.review!, squads: reviews.map((q, t) => ({ ...q, arrivals: arrivals[t].map(brief), secondLeft: aged.left[t].map(brief) })) };
  const open = openWindow({ ...s, second, review }, freeAgents, deals.moves);
  return roll.news.length ? { ...open, market: { ...open.market!, news: [...roll.news, ...open.market!.news] } } : open;
}

/** On to the next week of the off-season window: signings, then a week's scouting. */
export const nextWeek = (s: Season): Season => (windowOpen(s) && s.market!.window!.week <= WINDOW_WEEKS ? scoutRound(windowWeek(s)) : s);

/**
 * Shut the window: any weeks left are played out and players without a club
 * leave the game. AI clubs bring up what they need from their second XIs;
 * the manager's squad is left as they made it, however thin.
 */
export function closeWindow(season: Season): Season {
  if (!windowOpen(season)) return season;
  let s = season;
  while (s.market!.window!.week <= WINDOW_WEEKS) s = nextWeek(s);
  s = promoteForSeason(shutWindow(s));
  const squads = s.squads.map((sq) => ({ ...sq, captainId: captainFor(sq.players, sq.captainId) }));
  s = { ...s, squads };
  if (!s.intl) return s;
  // Australia's selectors look again at who is still around; a manager keeps their own squad.
  const here = new Set(squads.flatMap((q) => q.players.map((p) => p.id)));
  const callUps = s.managed === AUS_TEAM ? s.intl.callUps.filter((id) => here.has(id)) : selectorsSquad(s);
  return { ...s, intl: { ...s.intl, callUps, ...(s.intl.captainId && !here.has(s.intl.captainId) ? { captainId: undefined } : {}) } };
}
