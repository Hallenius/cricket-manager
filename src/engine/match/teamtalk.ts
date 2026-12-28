/**
 * The team talk at stumps: once a night, the manager says something to the
 * whole side. How it lands depends on the day they've had, on each player's
 * nature, and on what they think of the manager (`MatchState.respect`).
 *
 * It lasts for the next day's play: batters go in with a little more or less
 * confidence (`talkLift`, all of it until lunch and fading through the day) and
 * bowlers start with it straight away. In a season, some of it also stays with
 * them afterwards as morale (`talkMorale`, used by media.ts).
 */
import { clamp } from '../physics/math.ts';
import { OVERS_PER_DAY } from '../physics/pitch.ts';
import { mentalOf } from '../players/mental.ts';
import type { Player } from '../players/player.ts';
import { type MatchState, SESSION_OVERS } from './match.ts';

export type TalkId = 'praise' | 'same' | 'believe' | 'more' | 'rocket' | 'rest';
export const TALKS: Record<TalkId, { label: string; text: string; effect: string }> = {
  praise: { label: 'Tell them they were brilliant', text: 'That was a terrific day. Be proud of it.', effect: 'Lifts everyone after a good day. Rings hollow after a bad one' },
  same: { label: 'More of the same', text: 'Good. We turn up tomorrow and do it all again.', effect: 'A small, safe lift unless the day went badly' },
  believe: { label: 'Tell them they can win this', text: 'I\u2019ve seen sides win from here. Why not us?', effect: 'Best when you\u2019re behind. Big-match players love it' },
  more: { label: 'Ask for more', text: 'There\u2019s another level in this group. I want to see it tomorrow.', effect: 'Drives on the determined and ambitious. Others feel the pressure' },
  rocket: { label: 'Read the riot act', text: 'That was rubbish. If you don\u2019t want to be here, tell me now.', effect: 'Can shock a determined side awake after a bad day. Unfair after a good one' },
  rest: { label: 'Tell them to switch off', text: 'Forget the cricket. Go and have dinner, and get some sleep.', effect: 'Settles nervy players, most of all after a bad day' },
};

export interface TeamTalk {
  id: TalkId;
  /** Over of the match it was given at. */
  at: number;
  /** What each player made of it, by name (about -0.25 to 0.25). */
  felt: Record<string, number>;
}

/** 1..20 to -0.9..1, around the average player. */
const off = (a: number) => (a - 10) / 10;
const personality = (p: Player) => p.dev?.personality ?? { ambition: 10, pressure: 10, bigMoments: 10 };
/** How well a player takes a prod: Determination, Ambition and handling pressure. */
export function steel(p: Player): number {
  const d = personality(p);
  return off((mentalOf(p.mental).determination * 2 + d.ambition + d.pressure) / 4);
}
/** How much they enjoy the big moment. */
export const nerve = (p: Player): number => off((personality(p).pressure + personality(p).bigMoments) / 2);

/** Can the manager talk to the side now? Once each night of the match. */
export const talkDue = (s: MatchState): boolean =>
  s.managed >= 0 && !!s.format.days && s.format.inningsPerSide === 2 && !s.result && s.matchOvers > 0 && s.matchOvers % OVERS_PER_DAY === 0 && s.talk?.at !== s.matchOvers;

/** How the day just gone went for the manager's side, from -1 (awful) to 1 (superb): runs against wickets, theirs and ours. */
export function dayScore(s: MatchState): number {
  let overs = 0, score = 0;
  for (let i = s.log.length - 1; i >= 0; i--) {
    const b = s.log[i];
    if (b.endOfOver && ++overs > OVERS_PER_DAY) break;
    const v = b.runs + b.extras - (b.wicket ? 33 : 0);
    score += s.inningsTeams[b.innings] === s.managed ? v : -v;
  }
  return clamp(score / 150, -1, 1);
}
export const dayWord = (x: number): string => (x > 0.6 ? 'A superb day for your side' : x > 0.25 ? 'A good day for your side' : x >= -0.25 ? 'An even day' : x >= -0.6 ? 'A tough day for your side' : 'A terrible day for your side');

/** What a talk does for one player after a day like that. */
export function talkEffect(id: TalkId, p: Player, day: number): number {
  const k = steel(p), n = nerve(p), good = Math.max(0, day), bad = Math.max(0, -day);
  switch (id) {
    case 'praise': return 0.05 + 0.08 * good - 0.13 * bad;
    case 'same': return 0.05 + 0.02 * good - 0.06 * bad;
    case 'believe': return 0.03 + 0.04 * bad + (0.07 + 0.05 * bad) * n;
    case 'more': return 0.02 - 0.05 * good + 0.02 * bad + 0.13 * k;
    case 'rocket': return -0.06 - 0.09 * good + 0.05 * bad + (0.13 + 0.07 * bad) * k;
    case 'rest': return 0.03 + 0.02 * bad - 0.06 * n;
  }
}

/** Fades by this much of its strength when it's the same talk as the night before. */
const HEARD_IT = 0.5;
/** Give the talk. The players who are fit hear it, and the bowlers take it straight to heart. */
export function giveTalk(s: MatchState, id: TalkId): MatchState {
  if (!talkDue(s)) return s;
  const day = dayScore(s), respect = s.respect ?? 0.5, again = s.talk?.id === id;
  const felt: Record<string, number> = {}, condition = { ...s.condition }, talked = { ...(s.talked ?? {}) };
  for (const p of s.teams[s.managed].players) {
    const raw = talkEffect(id, p, day);
    // Kind words from someone they rate mean more; hard words from someone they don't cut deeper.
    const x = raw > 0 ? raw * (0.6 + 0.8 * respect) * (again ? HEARD_IT : 1) : raw * (1.4 - 0.8 * respect);
    felt[p.name] = Math.round(x * 1000) / 1000;
    talked[p.id] = Math.round(1000 * ((talked[p.id] ?? 0) + x)) / 1000;
    const c = condition[p.id] ?? { energy: 1 };
    condition[p.id] = { ...c, confidence: clamp((c.confidence ?? 0.5) + 0.5 * x, 0, 1) };
  }
  return { ...s, condition, talk: { id, at: s.matchOvers, felt }, talked };
}

/** Confidence each batter carries from last night's talk (by name), in the over about to be bowled. */
export function talkLift(s: Pick<MatchState, 'talk' | 'matchOvers'>): Record<string, number> | undefined {
  const since = s.talk ? s.matchOvers - s.talk.at : Infinity;
  if (since >= OVERS_PER_DAY) return undefined;
  const left = since < SESSION_OVERS ? 1 : 1 - (since - SESSION_OVERS) / (OVERS_PER_DAY - SESSION_OVERS);
  return Object.fromEntries(Object.entries(s.talk!.felt).map(([n, x]) => [n, 0.5 * x * left]));
}
/** The share of the match's talks that stays with a player as morale. */
export const talkMorale = (total: number): number => clamp(0.4 * total, -0.2, 0.2);
