import type { ShotType } from './shots.ts';

/**
 * Shot skills (1-20), grouped the way a coach would: what a batter can do on
 * the front foot and on the back foot. Drives and defence appear under both,
 * because a fine front-foot driver can still be stiff driving off the back foot.
 */
export interface FrontFootSkills { defence: number; drive: number; flick: number; sweep: number; loftedDrive: number }
export interface BackFootSkills { defence: number; drive: number; cut: number; pull: number; glance: number }
export interface ShotSkills { frontFoot: FrontFootSkills; backFoot: BackFootSkills }

export const FRONT_FOOT_KEYS: (keyof FrontFootSkills)[] = ['defence', 'drive', 'flick', 'sweep', 'loftedDrive'];
export const BACK_FOOT_KEYS: (keyof BackFootSkills)[] = ['defence', 'drive', 'cut', 'pull', 'glance'];
export const FRONT_FOOT_LABELS: Record<keyof FrontFootSkills, string> = { defence: 'Defence', drive: 'Drive', flick: 'Flick', sweep: 'Sweep', loftedDrive: 'Lofted drive' };
export const BACK_FOOT_LABELS: Record<keyof BackFootSkills, string> = { defence: 'Defence', drive: 'Drive', cut: 'Cut', pull: 'Pull and hook', glance: 'Glance' };

export type ShotSkillRef = ['frontFoot', keyof FrontFootSkills] | ['backFoot', keyof BackFootSkills];

/** Which skill a shot draws on (leaves and ducks need none). */
export function skillFor(shot: ShotType): ShotSkillRef | null {
  switch (shot) {
    case 'leave': case 'duck': case 'sway': return null;
    case 'forwardDefence': case 'digOut': return ['frontFoot', 'defence'];
    case 'backDefence': case 'fend': return ['backFoot', 'defence'];
    case 'push': case 'straight': case 'off': case 'cover': case 'square': case 'on': return ['frontFoot', 'drive'];
    case 'backPush': case 'backFootStraight': case 'backFootOff': case 'backFootCover': return ['backFoot', 'drive'];
    case 'flick': return ['frontFoot', 'flick'];
    case 'glance': return ['backFoot', 'glance'];
    case 'cut': case 'lateCut': return ['backFoot', 'cut'];
    case 'pull': case 'hook': return ['backFoot', 'pull'];
    case 'sweep': case 'reverseSweep': case 'switchHit': return ['frontFoot', 'sweep'];
    case 'loftedDrive': case 'bigHit': case 'slog': case 'ramp': return ['frontFoot', 'loftedDrive'];
    default: return null;
  }
}

export function skillValue(s: ShotSkills | undefined, shot: ShotType): number | undefined {
  const ref = skillFor(shot);
  if (!s || !ref) return undefined;
  return ref[0] === 'frontFoot' ? s.frontFoot[ref[1]] : s.backFoot[ref[1] as keyof BackFootSkills];
}

/** All ten as a flat list, for ratings and CA. */
export const allSkills = (s: ShotSkills): number[] => [...FRONT_FOOT_KEYS.map((k) => s.frontFoot[k]), ...BACK_FOOT_KEYS.map((k) => s.backFoot[k])];

/**
 * Soft spots. A shot well below the batter's own standard is one bowlers can
 * go after: it goes wrong more often than its rating alone says, because the
 * rest of their game doesn't cover for it. A batter who is equally good (or bad)
 * at everything has none. Returns a multiplier on the error, 1 for no soft spot.
 *
 * Against quick short bowling a poor pull shows whatever they play: they are
 * caught between hooking, fending and getting out of the way.
 */
export const SOFT_SPOT = { from: 1.5, perPoint: 0.13, most: 2, strong: 0.015 };
export function softSpot(s: ShotSkills | undefined, shot: ShotType, quickShort = false): number {
  const v = skillValue(s, shot);
  if (!s || v === undefined) return 1;
  const all = allSkills(s), own = all.reduce((a, b) => a + b, 0) / all.length;
  const err = (gap: number) => (gap < 0 ? Math.min(SOFT_SPOT.most, 1 + SOFT_SPOT.perPoint * Math.max(0, -gap - SOFT_SPOT.from)) : 1 - SOFT_SPOT.strong * Math.min(6, gap));
  return quickShort ? Math.max(err(v - own), err(s.backFoot.pull - own)) : err(v - own);
}
