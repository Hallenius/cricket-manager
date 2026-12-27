import { captaincy } from '../players/tactical.ts';
import { isSpin } from '../bowling/bowler.ts';
import type { Rng } from '../physics/rng.ts';
import type { Team } from '../players/generate.ts';
import type { Player } from '../players/player.ts';

/**
 * Injuries: what can go wrong, how likely it is, and who may come on.
 *
 * The pattern follows Cricket Australia's injury surveillance (Orchard et al.
 * 2016), where about 20% of pace bowlers are out at any time, against 5-7% of
 * batters, keepers and spinners. The rates here are about half that or less,
 * for the sake of the game: raise RATE to toughen it. Hamstrings and side
 * strains are the most common; stress fractures cost the most time. Risk climbs with recent bowling: more than 50 overs in a match goes with about
 * half as many injuries again over the next month.
 */
export type InjuryId = 'side' | 'hamstring' | 'calf' | 'back' | 'stressFracture' | 'ankle' | 'shoulder' | 'knee' | 'spinningFinger' | 'groin'
  | 'brokenFinger' | 'dislocatedFinger' | 'acl' | 'brokenHand' | 'bruisedRibs' | 'concussion';
type Cause = 'pace' | 'spin' | 'field' | 'bat' | 'blow' | 'late';

export interface InjuryType {
  label: string;
  /** Days out after the match, shortest and longest. */
  days: [number, number];
  /** Can still go in to bat (last) this match, if they aren't replaced. */
  bats: boolean;
  /** What the commentary says, after the player's name. */
  text: string;
  /** How often each cause leads to it (relative). */
  from: Partial<Record<Cause, number>>;
}

export const INJURIES: Record<InjuryId, InjuryType> = {
  side: { label: 'side strain', days: [25, 48], bats: true, text: 'pulls up clutching his side', from: { pace: 26, spin: 10 } },
  hamstring: { label: 'hamstring strain', days: [13, 34], bats: false, text: 'pulls up with a hamstring strain', from: { pace: 24, field: 30, bat: 34 } },
  calf: { label: 'calf strain', days: [11, 25], bats: false, text: 'limps off with a calf strain', from: { pace: 9, field: 10, bat: 16 } },
  groin: { label: 'groin strain', days: [10, 26], bats: true, text: 'is feeling his groin and goes off', from: { pace: 10, spin: 14, field: 8, bat: 14 } },
  back: { label: 'back soreness', days: [9, 22], bats: true, text: 'goes off with a sore back', from: { pace: 12, spin: 22, bat: 8, late: 45 } },
  stressFracture: { label: 'stress fracture of the back', days: [120, 230], bats: false, text: 'goes off in pain with his back', from: { pace: 2, late: 14 } },
  ankle: { label: 'ankle injury', days: [10, 30], bats: true, text: 'rolls his ankle and limps off', from: { pace: 9, field: 14, late: 22 } },
  shoulder: { label: 'shoulder injury', days: [12, 42], bats: true, text: 'goes off holding his shoulder', from: { pace: 6, spin: 24, field: 14 } },
  knee: { label: 'knee injury', days: [16, 60], bats: true, text: 'goes off with a knee injury', from: { pace: 5, spin: 8, field: 6, bat: 6, late: 19 } },
  spinningFinger: { label: 'torn spinning finger', days: [9, 18], bats: true, text: 'has torn the skin on his spinning finger', from: { spin: 24 } },
  brokenFinger: { label: 'broken finger', days: [26, 42], bats: false, text: 'breaks a finger in the field', from: { field: 14 } },
  dislocatedFinger: { label: 'dislocated finger', days: [9, 18], bats: true, text: 'dislocates a finger in the field', from: { field: 14 } },
  acl: { label: 'ruptured knee ligament', days: [210, 300], bats: false, text: 'goes down badly in the field with his knee', from: { field: 1.5 } },
  brokenHand: { label: 'broken hand', days: [28, 45], bats: false, text: 'is struck on the glove and can\u2019t go on', from: { blow: 45 } },
  bruisedRibs: { label: 'bruised ribs', days: [8, 14], bats: false, text: 'is struck in the ribs and can\u2019t go on', from: { blow: 55 } },
  concussion: { label: 'concussion', days: [9, 14], bats: false, text: 'fails a concussion test after a blow to the head', from: {} },
};

/** What a player carries into a match: how fragile they are, and the bowling already in their legs. */
export interface InjuryRisk {
  /** Multiplier from age, stamina, injury proneness and a recent return (1 = typical). */
  frailty: number;
  /** Recent overs, fading by half every fortnight. */
  load: number;
  /** Overs bowled so far this season. */
  seasonOvers: number;
}
export const NO_RISK: InjuryRisk = { frailty: 1, load: 0, seasonOvers: 0 };

export interface MatchInjury {
  team: 0 | 1;
  playerId: string;
  name: string;
  injury: InjuryId;
  /** Days out, counted from the end of the match. */
  days: number;
  /** Innings and over it happened ("34 overs"); unset = found after the match. */
  innings?: number;
  over?: number;
  /** The player who took their place for the rest of the match (batting and bowling). */
  replacedBy?: string;
  /** The substitute who only fields. */
  fielder?: string;
}
/** An injury during the match keeps the player, who may yet have to bat. */
export interface HurtPlayer extends MatchInjury { player: Player }

/** Chances per over (or per blow), before the player's own risk. */
const RATE = { pace: 0.0026, spin: 0.0006, field: 0.00007, keeper: 0.0001, bat: 0.0004, bodyBlow: 0.03, headBlow: 0.3, late: 0.05 };

/** Overs in the legs: recent matches and this one. About 60 is a normal week's work for a front-line quick. */
export const loadFactor = (overs: number) => 0.5 + 0.5 * (overs / 60) ** 1.6;

/** Chance that an over's bowling injures the bowler. */
export function bowlingHazard(p: Pick<Player, 'bowlStyle'>, r: InjuryRisk, oversToday: number, energy = 1): number {
  const tired = energy < 0.5 ? 1 + (0.5 - energy) : 1;
  return (isSpin(p.bowlStyle) ? RATE.spin : RATE.pace) * r.frailty * loadFactor(r.load + oversToday) * tired;
}
/** Chance that a quick finishes a match with an overuse injury. */
export const lateHazard = (p: Pick<Player, 'bowlStyle'>, r: InjuryRisk, overs: number) =>
  (isSpin(p.bowlStyle) || overs < 5 ? 0 : RATE.late * Math.min(1, overs / 25) * r.frailty * loadFactor(r.load + overs));

/** Chance of any injury in a match of about this many overs with the ball, for the squad pages. */
export function matchInjuryChance(p: Player, r: InjuryRisk, overs: number): number {
  let safe = 1 - lateHazard(p, r, overs);
  for (let i = 1; i <= overs; i++) safe *= 1 - bowlingHazard(p, r, i);
  safe *= 1 - (RATE.field * 170 + (p.role.kind === 'bowler' ? 10 : 30) * RATE.bat) * r.frailty;
  return 1 - safe;
}

function draw(rng: Rng, cause: Cause, r: InjuryRisk, age: number): InjuryId {
  // Stress fractures come from a long season's bowling, and find the young.
  const w = (Object.entries(INJURIES) as [InjuryId, InjuryType][]).map(([id, t]) => [id, (t.from[cause] ?? 0) * (id === 'stressFracture' ? Math.min(2.2, r.seasonOvers / 160) * (age <= 23 ? 1.7 : 1) : 1)] as const);
  let x = rng.next() * w.reduce((a, [, v]) => a + v, 0);
  for (const [id, v] of w) { x -= v; if (v && x <= 0) return id; }
  return 'back';
}
const daysFor = (rng: Rng, id: InjuryId) => { const [a, b] = INJURIES[id].days; return Math.round(a + (b - a) * rng.next() ** 1.3); };

export interface OverForInjury {
  bowler: Player;
  /** Overs the bowler has sent down this match, and his energy. */
  bowlerOvers: number;
  energy: number;
  fielders: Player[];
  keeperId?: string;
  /** The two at the crease, and where the ball hit them this over. */
  batters: { player: Player; hits: string[] }[];
  risk: (id: string) => InjuryRisk;
}
/** Does anybody get hurt in this over? One at most. */
export function injuryInOver(o: OverForInjury, rng: Rng): { player: Player; injury: InjuryId; days: number } | null {
  const hurt = (player: Player, injury: InjuryId) => ({ player, injury, days: daysFor(rng, injury) });
  const rb = o.risk(o.bowler.id);
  if (rng.next() < bowlingHazard(o.bowler, rb, o.bowlerOvers, o.energy)) return hurt(o.bowler, draw(rng, isSpin(o.bowler.bowlStyle) ? 'spin' : 'pace', rb, o.bowler.age));
  for (const { player, hits } of o.batters) {
    const r = o.risk(player.id);
    for (const h of hits) {
      if (h === 'head' ? rng.next() < RATE.headBlow : h !== 'leg' && rng.next() < RATE.bodyBlow) return hurt(player, h === 'head' ? 'concussion' : draw(rng, 'blow', r, player.age));
    }
    if (rng.next() < RATE.bat * r.frailty) return hurt(player, draw(rng, 'bat', r, player.age));
  }
  for (const p of o.fielders) {
    const r = o.risk(p.id);
    if (rng.next() < (p.id === o.keeperId ? RATE.keeper : RATE.field) * r.frailty) return hurt(p, draw(rng, 'field', r, p.age));
  }
  return null;
}
/** An overuse injury that shows up once the match is over. */
export function injuryAfterMatch(p: Player, r: InjuryRisk, overs: number, rng: Rng): { injury: InjuryId; days: number } | null {
  if (rng.next() >= lateHazard(p, r, overs)) return null;
  const injury = draw(rng, 'late', r, p.age);
  return { injury, days: daysFor(rng, injury) };
}

// ---------------------------------------------------------------- substitutes
/**
 * Who may replace an injured player for good. Under Cricket Australia's trial
 * (2025-26, carried on in 2026-27) each Shield side can replace one injured
 * player like for like until stumps on day two, or day three of the final.
 * Tests allow it for concussion only, which has no limit or deadline in either.
 */
export interface SubstituteRule {
  /** Match overs until which an injured player can be replaced (0 = concussion only). */
  untilOver: number;
}

/** Would the referee call this like for like? Returns null if not; `noBowl` when a batter's replacement may only bat. */
export function likeForLike(out: Player, sub: Player): { noBowl: boolean } | null {
  const bowls = sub.role.kind !== 'batter', bats = sub.role.kind !== 'bowler';
  const sameBowling = bowls && isSpin(out.bowlStyle) === isSpin(sub.bowlStyle);
  if (out.role.kind === 'bowler') return sameBowling ? { noBowl: false } : null;
  if (out.role.kind === 'batter') return bats ? { noBowl: bowls } : null;
  return sameBowling ? { noBowl: false } : bats ? { noBowl: bowls } : null;
}

/** The side without an injured player, and with the replacement in his place if there is one. */
export function withoutPlayer(t: Team, out: Player, sub?: { player: Player; noBowl: boolean }): Team {
  const players = [...t.players.filter((p) => p.id !== out.id), ...(sub ? [sub.player] : [])];
  const order = t.order?.flatMap((id) => (id !== out.id ? [id] : sub ? [sub.player.id] : []));
  const captainId = t.captainId !== out.id ? t.captainId : [...players].sort((a, b) => captaincy(b) - captaincy(a))[0]?.id ?? '';
  // The best gloveman left takes over from an injured keeper.
  const keeperId = t.keeperId !== out.id ? t.keeperId : undefined;
  return {
    ...t, players, captainId, keeperId, ...(order ? { order } : {}),
    reserves: t.reserves?.filter((p) => p.id !== sub?.player.id),
    ...(sub?.noBowl ? { bowlRoles: { ...t.bowlRoles, [sub.player.id]: 'none' as const } } : {}),
  };
}
