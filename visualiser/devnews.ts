// The post-match development alert: what changed in the manager's squad over a round.
import { allAttrKeys, getAttr, squadOf, type NicknameId, type Season, type TraitId } from '../src/engine/index.ts';

/** What changed in the manager's squad since the last match: attributes that went up, traits learned. */
export interface DevNews { title: string; players: { id: string; name: string; ups: { key: string; from: number; to: number }[]; learned: TraitId[]; missed: TraitId[]; nickname?: NicknameId }[] }
export function devNews(before: Season, after: Season, title: string): DevNews | undefined {
  const old = new Map(squadOf(before, after.managed).players.map((p) => [p.id, p]));
  const players: DevNews['players'] = [];
  for (const p of squadOf(after, after.managed).players) {
    const o = old.get(p.id);
    if (!o) continue;
    const ups = allAttrKeys(p).map((key) => ({ key, from: getAttr(o, key), to: getAttr(p, key) })).filter((x) => x.to > x.from);
    const had = new Set(o.dev?.traits ?? []);
    const learned = (p.dev?.traits ?? []).filter((t) => !had.has(t));
    // A lesson that finished without the trait taking.
    const missed = o.dev?.learning && !p.dev?.learning && p.dev?.lastLesson && !p.dev.lastLesson.learned ? [p.dev.lastLesson.trait] : [];
    // A nickname that stuck since the last match.
    const nickname = p.dev?.nickname && p.dev.nickname !== o.dev?.nickname ? p.dev.nickname : undefined;
    if (ups.length || learned.length || missed.length || nickname) players.push({ id: p.id, name: p.name, ups, learned, missed, ...(nickname ? { nickname } : {}) });
  }
  players.sort((a, b) => Number(!!b.nickname) - Number(!!a.nickname) || b.learned.length - a.learned.length || b.ups.length - a.ups.length);
  return players.length ? { title, players } : undefined;
}
