/**
 * Nicknames: a bit of flavour earned by feats. A player who has been at the club
 * for more than a season gets a small chance (NICKNAME_CHANCE) at a nickname each
 * time they pull off a feat, and keeps the first one that sticks. The nickname sits
 * between their first and last name: Jack "The Enforcer" Doyle.
 *
 * To add a nickname, add an entry to NICKNAMES: either what feat it counts (a
 * field of FeatTotals, added up from each match's PlayerFeats) and how many of
 * them a player needs before each new one gives a chance, or who is eligible
 * (each match they bat in while eligible is one chance).
 */
import type { Rng } from '../physics/rng.ts';
import type { PlayerFeats } from '../match/match.ts';
import type { Player } from './player.ts';

/** Chance of a nickname for each qualifying feat. */
export const NICKNAME_CHANCE = 0.01;

/** Career feats toward nicknames (counted from when nicknames came in). */
export interface FeatTotals { finishes: number; offPlanWkts: number; bouncerWkts: number; wrongUnWkts: number; catches: number; runOuts: number }
export const NEW_FEATS = (): FeatTotals => ({ finishes: 0, offPlanWkts: 0, bouncerWkts: 0, wrongUnWkts: 0, catches: 0, runOuts: 0 });

export type NicknameId = 'finisher' | 'maverick' | 'enforcer' | 'magician' | 'littleMaster' | 'hotHands' | 'deadeye' | 'miser' | 'nugget';
export interface NicknameDef {
  label: string;
  /** How it was earned, for the player screen. */
  detail: string;
  /** The feat it counts. */
  feat?: keyof FeatTotals;
  /** Feats needed in the career before each new one gives a chance (1 = every one). */
  after?: number;
  /** Or: who can earn it. Each match they play (`on`) while eligible is one chance. */
  eligible?: (p: Player) => boolean;
  /** Which matches give an eligible player a chance: ones they batted in, bowled in, or any they played. */
  on?: 'batted' | 'bowled' | 'played';
  /** Chance a roll (default NICKNAME_CHANCE). */
  chance?: number;
}

/** The Little Master: career runs and height (under 175 cm). */
export const LITTLE_MASTER = { runs: 5000, maxHeightM: 1.75 };
/** The Miser: matches played, career economy, and enough bowling for it to mean something (balls). */
export const MISER = { matches: 30, economy: 3, minBalls: 600 };
/** Nugget needs nothing: a small chance every match. */
export const NUGGET_CHANCE = 0.002;
export const NICKNAMES: Record<NicknameId, NicknameDef> = {
  finisher: { label: 'The Finisher', detail: 'Saw the side home with the bat in a chase that looked lost.', feat: 'finishes', after: 1 },
  maverick: { label: 'The Maverick', detail: 'Took a wicket with a ball that wasn\u2019t in the plan.', feat: 'offPlanWkts', after: 1 },
  enforcer: { label: 'The Enforcer', detail: 'Ten wickets and counting with the bouncer.', feat: 'bouncerWkts', after: 10 },
  magician: { label: 'The Magician', detail: 'Ten wickets and counting with the one that spins the other way.', feat: 'wrongUnWkts', after: 10 },
  littleMaster: {
    label: 'The Little Master', detail: 'Over 5,000 first-class runs, and not much taller than the stumps are wide.',
    eligible: (p) => (p.dev?.career.runs ?? 0) > LITTLE_MASTER.runs && p.heightM < LITTLE_MASTER.maxHeightM, on: 'batted',
  },
  hotHands: { label: 'Hot Hands', detail: 'Twenty catches and counting: if it\u2019s in the air near them, it\u2019s out.', feat: 'catches', after: 20 },
  deadeye: { label: 'Deadeye', detail: 'Ten run-outs and counting: don\u2019t run when the ball goes to them.', feat: 'runOuts', after: 10 },
  miser: {
    label: 'The Miser', detail: 'Thirty matches in and still going at under three an over.', on: 'bowled',
    eligible: (p) => { const c = p.dev?.career; return !!c && c.matches >= MISER.matches && c.bowlBalls >= MISER.minBalls && (c.conceded / c.bowlBalls) * 6 < MISER.economy; },
  },
  nugget: { label: 'Nugget', detail: 'No reason. It just stuck.', eligible: () => true, on: 'played', chance: NUGGET_CHANCE },
};

const FEAT_OF: Record<keyof FeatTotals, keyof PlayerFeats> = { finishes: 'finish', offPlanWkts: 'offPlanWkts', bouncerWkts: 'bouncerWkts', wrongUnWkts: 'wrongUnWkts', catches: 'catches', runOuts: 'runOuts' };
const countOf = (f: PlayerFeats, k: keyof FeatTotals): number => { const v = f[FEAT_OF[k]]; return v === true ? 1 : typeof v === 'number' ? v : 0; };

/**
 * Add a match's feats to a player's totals and roll for a nickname: once they have
 * been at the club more than a season and have none yet, each qualifying feat (and
 * each match batted in while eligible for one) is a NICKNAME_CHANCE roll. Call it
 * after recordMatch, so career totals include the match. Returns the same player
 * if nothing changed.
 */
export function addFeats(p0: Player, feats: PlayerFeats | undefined, rng: Rng, opts: { batted?: boolean; bowled?: boolean; played?: boolean } = {}): Player {
  if (!p0.dev || (!feats && !opts.batted && !opts.bowled && !opts.played)) return p0;
  const before = { ...NEW_FEATS(), ...p0.dev.feats };
  const after = { ...before };
  if (feats) for (const k of Object.keys(after) as (keyof FeatTotals)[]) after[k] += countOf(feats, k);
  const changed = Object.keys(after).some((k) => after[k as keyof FeatTotals] !== before[k as keyof FeatTotals]);
  let nickname = p0.dev.nickname;
  if (!nickname && p0.dev.seasons >= 1) {
    for (const [id, def] of Object.entries(NICKNAMES) as [NicknameId, NicknameDef][]) {
      // Each feat that takes them to (or past) the threshold is one roll; or one a match batted while eligible.
      const rolls = def.feat ? Math.max(0, after[def.feat] - Math.max(before[def.feat], (def.after ?? 1) - 1))
        : def.eligible && opts[def.on ?? 'played'] && def.eligible(p0) ? 1 : 0;
      for (let i = 0; i < rolls && !nickname; i++) if (rng.next() < (def.chance ?? NICKNAME_CHANCE)) nickname = id;
      if (nickname) break;
    }
  }
  if (!changed && nickname === p0.dev.nickname) return p0;
  return { ...p0, dev: { ...p0.dev, feats: after, ...(nickname ? { nickname } : {}) } };
}

/** The player's nickname, e.g. "The Enforcer", or undefined. */
export const nicknameOf = (p: Pick<Player, 'dev'>): string | undefined => (p.dev?.nickname ? NICKNAMES[p.dev.nickname]?.label : undefined);

/** Their name with the nickname between first and last: Jack "The Enforcer" Doyle. */
export function displayName(p: Pick<Player, 'name' | 'dev'>): string {
  const nick = nicknameOf(p);
  if (!nick) return p.name;
  const i = p.name.indexOf(' ');
  return i < 0 ? `${p.name} \u201C${nick}\u201D` : `${p.name.slice(0, i)} \u201C${nick}\u201D ${p.name.slice(i + 1)}`;
}
