import type { BallLength, BallLine, Dismissal, DismissalKind } from '../match/over.ts';
import type { Player } from '../players/player.ts';
import type { LastSeason } from '../players/development.ts';
import type { Season } from './shield.ts';

/**
 * Season statistics, rebuilt from the stored fixture results (so they never
 * drift from the scorecards). Players are keyed "<team index>:<name>".
 */

export interface BattingInnings {
  fixture: string;
  round: number;
  /** "v NSW" */
  opponent: string;
  runs: number;
  balls: number;
  notOut: boolean;
  dismissal?: Dismissal;
}

export interface BowlingInnings {
  fixture: string;
  round: number;
  opponent: string;
  balls: number;
  runs: number;
  wickets: number;
}

export type ZoneKey = `${'pace' | 'spin'}:${BallLength}:${BallLine}`;
/** [balls, runs, outs] */
export type ZoneCell = [number, number, number];

export interface PlayerSeasonStats {
  key: string;
  name: string;
  team: number;
  matches: number;
  bat: {
    innings: BattingInnings[];
    inns: number;
    notOuts: number;
    runs: number;
    balls: number;
    fours: number;
    sixes: number;
    hundreds: number;
    fifties: number;
    ducks: number;
    high: number;
    highNotOut: boolean;
    /** Average, or null with no dismissals. */
    average: number | null;
    strikeRate: number | null;
    dismissals: Partial<Record<DismissalKind, number>>;
    zones: Partial<Record<ZoneKey, ZoneCell>>;
    /** [balls, runs, outs, beaten] by kind of bowling. */
    vs: { pace: [number, number, number, number]; spin: [number, number, number, number] };
  };
  bowl: {
    innings: BowlingInnings[];
    balls: number;
    maidens: number;
    runs: number;
    wickets: number;
    average: number | null;
    economy: number | null;
    strikeRate: number | null;
    best: { wickets: number; runs: number } | null;
    fiveFors: number;
    /** How their wickets fell. */
    kinds: Partial<Record<DismissalKind, number>>;
  };
}

const blank = (key: string, name: string, team: number): PlayerSeasonStats => ({
  key, name, team, matches: 0,
  bat: {
    innings: [], inns: 0, notOuts: 0, runs: 0, balls: 0, fours: 0, sixes: 0, hundreds: 0, fifties: 0, ducks: 0,
    high: 0, highNotOut: false, average: null, strikeRate: null, dismissals: {}, zones: {},
    vs: { pace: [0, 0, 0, 0], spin: [0, 0, 0, 0] },
  },
  bowl: { innings: [], balls: 0, maidens: 0, runs: 0, wickets: 0, average: null, economy: null, strikeRate: null, best: null, fiveFors: 0, kinds: {} },
});

export const statKey = (team: number, name: string) => `${team}:${name}`;

/** Every player's stats for the season so far (finished fixtures only). */
export function seasonStats(season: Season): Map<string, PlayerSeasonStats> {
  const out = new Map<string, PlayerSeasonStats>();
  const get = (team: number, name: string) => {
    const k = statKey(team, name);
    let s = out.get(k);
    if (!s) { s = blank(k, name, team); out.set(k, s); }
    return s;
  };
  // Everyone in a squad appears, even before playing.
  season.squads.forEach((sq, t) => sq.players.forEach((p) => get(t, p.name)));

  for (const f of season.fixtures) {
    const r = f.result;
    if (!r) continue;
    const sides = [f.home, f.away];
    r.teams.forEach((names, i) => names.forEach((n) => get(sides[i], n).matches++));
    for (const inn of r.innings) {
      const batT = sides[inn.battingTeam];
      const bowlT = sides[1 - inn.battingTeam];
      const vs = `v ${season.squads[bowlT].short}`;
      const vsBat = `v ${season.squads[batT].short}`;
      for (const name of inn.order) {
        const c = inn.card[name];
        if (!c) continue;
        const notOut = !c.out;
        // Did not bat: never faced and not out.
        if (c.balls === 0 && notOut) continue;
        const s = get(batT, name).bat;
        s.innings.push({ fixture: f.id, round: f.round, opponent: vs, runs: c.runs, balls: c.balls, notOut, dismissal: c.dismissal });
        s.inns++;
        if (notOut) s.notOuts++;
        s.runs += c.runs; s.balls += c.balls; s.fours += c.fours; s.sixes += c.sixes;
        if (c.runs >= 100) s.hundreds++; else if (c.runs >= 50) s.fifties++;
        if (c.runs === 0 && !notOut) s.ducks++;
        if (c.runs > s.high || (c.runs === s.high && notOut)) { s.high = c.runs; s.highNotOut = notOut; }
        if (c.dismissal) {
          s.dismissals[c.dismissal.kind] = (s.dismissals[c.dismissal.kind] ?? 0) + 1;
          if (c.dismissal.bowler) {
            const b = get(bowlT, c.dismissal.bowler).bowl;
            b.kinds[c.dismissal.kind] = (b.kinds[c.dismissal.kind] ?? 0) + 1;
          }
        }
        for (const [k, cell] of Object.entries(c.zones ?? {})) {
          const z = (s.zones[k as ZoneKey] ??= [0, 0, 0]);
          z[0] += cell[0]; z[1] += cell[1]; z[2] += cell[2];
        }
        if (c.vs) for (const kind of ['pace', 'spin'] as const) c.vs[kind].forEach((v, i) => { s.vs[kind][i] += v; });
      }
      for (const name of inn.bowlingOrder) {
        const fig = inn.figures[name];
        if (!fig) continue;
        const b = get(bowlT, name).bowl;
        b.innings.push({ fixture: f.id, round: f.round, opponent: vsBat, balls: fig.balls, runs: fig.runs, wickets: fig.wickets });
        b.balls += fig.balls; b.maidens += fig.maidens; b.runs += fig.runs; b.wickets += fig.wickets;
        if (fig.wickets >= 5) b.fiveFors++;
        if (!b.best || fig.wickets > b.best.wickets || (fig.wickets === b.best.wickets && fig.runs < b.best.runs)) b.best = { wickets: fig.wickets, runs: fig.runs };
      }
    }
  }
  for (const s of out.values()) {
    const outs = s.bat.inns - s.bat.notOuts;
    s.bat.average = outs > 0 ? s.bat.runs / outs : null;
    s.bat.strikeRate = s.bat.balls > 0 ? (100 * s.bat.runs) / s.bat.balls : null;
    s.bowl.average = s.bowl.wickets > 0 ? s.bowl.runs / s.bowl.wickets : null;
    s.bowl.economy = s.bowl.balls > 0 ? (6 * s.bowl.runs) / s.bowl.balls : null;
    s.bowl.strikeRate = s.bowl.wickets > 0 ? s.bowl.balls / s.bowl.wickets : null;
  }
  return out;
}

/** What is kept of a season once its scorecards are gone. */
export const seasonLine = (x: PlayerSeasonStats | undefined): LastSeason | undefined => (x?.matches
  ? { matches: x.matches, runs: x.bat.runs, outs: x.bat.inns - x.bat.notOuts, balls: x.bowl.balls, conceded: x.bowl.runs, wickets: x.bowl.wickets } : undefined);

export const oversText = (balls: number) => `${Math.floor(balls / 6)}${balls % 6 ? `.${balls % 6}` : ''}`;

/* ------------------------------------------------------------------ */
/* Scouting                                                             */
/* ------------------------------------------------------------------ */

export interface ScoutNote {
  /** 'weak' = something to attack; 'strong' = something to avoid feeding. */
  tone: 'weak' | 'strong' | 'info';
  text: string;
}

const KIND_WORDS: Record<DismissalKind, string> = {
  bowled: 'bowled', lbw: 'LBW', caught: 'caught in the field', 'caught behind': 'caught behind', 'played on': 'played on',
  stumped: 'stumped', 'run out': 'run out',
};
const WEAPON_NAMES: Partial<Record<keyof Player['bowling'], string>> = {
  outswing: 'outswinger', inswing: 'inswinger', seam: 'seam movement', yorker: 'yorker', bouncer: 'bouncer', legCutter: 'leg cutter',
  offCutter: 'off cutter', slowerBall: 'slower ball', offBreak: 'off break', armBall: 'arm ball', doosra: 'doosra', topSpinner: 'top spinner',
  legBreak: 'leg break', wrongUn: "wrong'un", slider: 'slider', flight: 'flight', spin: 'turn',
};
const WEAPON_HINTS: Partial<Record<keyof Player['bowling'], string>> = {
  outswing: 'leave well outside off', inswing: 'keep the pad out of the way and play straight', seam: 'soft hands and play late',
  yorker: 'watch for it late in a spell', bouncer: 'only the best hookers should take it on', legCutter: 'play late and under the eyes',
  offCutter: 'beware the one that nips back', slowerBall: 'don\u2019t commit early', offBreak: 'use the feet or sweep',
  doosra: 'watch the hand closely', armBall: 'the one that doesn\u2019t turn traps the pad', legBreak: 'play with the spin',
  wrongUn: 'watch the hand closely', slider: 'it skids on: get forward or right back', flight: 'use the feet', spin: 'play with the spin',
};

/**
 * A scout's report on a bowler, for match-ups: their record this season and
 * their weapons and flaws from watching them.
 */
export function scoutBowler(p: Player, s: PlayerSeasonStats | undefined): ScoutNote[] {
  const notes: ScoutNote[] = [];
  const w = s?.bowl;
  if (w && w.balls >= 60) {
    if (w.wickets >= 3) {
      const kinds = Object.entries(w.kinds).sort((x, y) => (y[1] ?? 0) - (x[1] ?? 0));
      const [k, n] = (kinds[0] ?? ['caught', 0]) as [DismissalKind, number];
      if (n >= 3 && n / w.wickets >= 0.35 && k !== 'caught') notes.push({ tone: 'strong', text: `${n} of ${w.wickets} wickets ${KIND_WORDS[k]}${k === 'bowled' || k === 'lbw' ? ': play straight and keep the pad covered' : k === 'caught behind' ? ': leave outside off' : ''}.` });
    }
    if (w.economy !== null && w.economy >= 3.6) notes.push({ tone: 'weak', text: `Leaks runs (economy ${w.economy.toFixed(2)}): be positive against them.` });
    else if (w.economy !== null && w.economy <= 2.4) notes.push({ tone: 'strong', text: `Hard to score off (economy ${w.economy.toFixed(2)}): rotate the strike rather than force it.` });
  }
  const t = p.bowling;
  const spin = p.bowlStyle === 'offSpin' || p.bowlStyle === 'legSpin';
  const keys: (keyof Player['bowling'])[] = spin
    ? (p.bowlStyle === 'legSpin' ? ['legBreak', 'wrongUn', 'slider', 'topSpinner', 'flight', 'spin'] : ['offBreak', 'armBall', 'doosra', 'topSpinner', 'flight', 'spin'])
    : ['outswing', 'inswing', 'seam', 'yorker', 'bouncer', 'legCutter', 'offCutter', 'slowerBall'];
  const ranked = keys.map((k) => [k, t[k]] as const).sort((a, b) => b[1] - a[1]);
  for (const [k, v] of ranked.slice(0, 2)) if (v >= 14) notes.push({ tone: 'strong', text: `Dangerous ${WEAPON_NAMES[k]} (${v}/20)${WEAPON_HINTS[k] ? `: ${WEAPON_HINTS[k]}` : ''}.` });
  if (!spin && t.pace >= 17) notes.push({ tone: 'strong', text: `Genuinely quick (Pace ${t.pace}): needs batters with time against pace.` });
  if (!spin && t.pace <= 9) notes.push({ tone: 'weak', text: `Not much pace (${t.pace}/20): batters can use the feet or stand outside the crease.` });
  if (t.control <= 9) notes.push({ tone: 'weak', text: `Erratic (Control ${t.control}): wait for the bad ball, it will come.` });
  else if (t.control >= 15) notes.push({ tone: 'strong', text: `Metronomic (Control ${t.control}): few loose balls, patience needed.` });
  const weakest = ranked[ranked.length - 1];
  if (weakest[1] <= 6 && WEAPON_NAMES[weakest[0]]) notes.push({ tone: 'info', text: `Little in the way of a ${WEAPON_NAMES[weakest[0]]} (${weakest[1]}/20).` });
  if (p.physical.stamina <= 9) notes.push({ tone: 'weak', text: `Tires quickly (Stamina ${p.physical.stamina}): see off the opening spell and cash in later.` });
  if (p.mental.composure <= 8) notes.push({ tone: 'weak', text: 'Rattled when attacked: go after them early.' });
  if (p.mental.aggression >= 15 && !spin) notes.push({ tone: 'info', text: 'Aggressive: expects to bounce the batters, and can lose their line chasing wickets.' });
  if (!w || w.balls === 0) notes.unshift({ tone: 'info', text: 'Not bowled this season: notes are from our scouts.' });
  return notes.slice(0, 6);
}
