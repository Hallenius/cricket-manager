/**
 * The media: press conferences before and after the manager's matches, and what
 * the players make of the answers.
 *
 * - Every player in the manager's squad has a morale (-1 to 1, 0 is steady). Only
 *   the manager's answers move it, and it settles back a little after each match.
 *   It carries into the next match as form and, for bowlers, confidence
 *   (`moraleForm`, `moraleConfidence`; used by startFixture).
 * - Players hear the same words differently. Public criticism spurs on the
 *   determined and ambitious and hurts the rest; big talk lifts those who like the
 *   big moment and worries the nervy ones (`reactionOf`).
 * - Answers also move the manager's standing with the players, which decides who
 *   listens to messages from the dressing room (`shoutChance`).
 * - The same kind of answer again and again wears thin (STALE).
 * - Tipping your side to win is a promise: the result settles it (`mediaAfterResult`).
 *
 * Conferences are optional. Skipping one, or sending the assistant, changes nothing.
 */
import { clamp } from '../physics/math.ts';
import { type Rng, createRng, deriveSeed } from '../physics/rng.ts';
import { mentalOf } from '../players/mental.ts';
import type { Player } from '../players/player.ts';
import { AUS_TEAM } from './nations.ts';
import { matchLine } from './growth.ts';
import { isFinalYear, windowOpen } from './contracts.ts';
import { absenceFor } from './calendar.ts';
import { nextStep, squadOf } from './international.ts';
import { type Fixture, type FixtureResult, type Season, STATES, findFixture, involves, setupFor, sideOf, table } from './shield.ts';

// ---------------------------------------------------------------- what is kept
export type PressKind = 'pre' | 'post';
export type Tone = 'praise' | 'back' | 'calm' | 'bold' | 'challenge' | 'criticise' | 'shield' | 'excuse' | 'respect' | 'sorry' | 'deflect';
export type PressTopic = 'result' | 'outlook' | 'hero' | 'struggler' | 'collapse' | 'dropped' | 'youngster' | 'umpires' | 'promise' | 'toothless' | 'injury' | 'streak'
  | 'outOfForm' | 'inForm' | 'theirStar' | 'rivalQuote' | 'prospect' | 'captain' | 'pitch' | 'contract' | 'unhappy' | 'table' | 'dayNight';
export interface Answer { tone: Tone; label: string; text: string }
export interface Reaction {
  /** Those it moved most, the player asked about first. */
  who: { id: string; name: string; delta: number }[];
  /** How many of the squad it lifted and how many it upset. */
  up: number;
  down: number;
  /** Change in the manager's standing with the players. */
  standing: number;
  /** They had heard this kind of thing too often. */
  stale?: boolean;
}
export interface Question {
  topic: PressTopic;
  outlet: string;
  reporter: string;
  text: string;
  /** The player it is about. */
  player?: { id: string; name: string };
  answers: Answer[];
  chosen?: number;
  reaction?: Reaction;
}
export interface Conference {
  /** "post-1-r3m2": kind, season and fixture. */
  id: string;
  kind: PressKind;
  fixture: string;
  title: string;
  questions: Question[];
  /** The headline it made, once it's over. */
  headline?: string;
  outlet?: string;
  /** The assistant went instead. */
  assistant?: boolean;
}
export interface Media {
  /** The side it belongs to: a new job starts with a clean slate. */
  team: number;
  morale: Record<string, number>;
  /** Added to the standing that comes from results. */
  standing: number;
  /** Fixture the manager has publicly tipped the side to win. */
  promise?: string;
  /** How the last promise turned out, for the next conference to bring up. */
  promised?: { fixture: string; kept: boolean };
  /** The conference in progress. */
  open?: Conference;
  /** Earlier ones, newest last. */
  past: Conference[];
}
const PAST_KEPT = 16;
/** Left of a player's morale, and of the standing answers have earned, after each match. */
export const MORALE_KEPT = 0.75, STANDING_KEPT = 0.9;
const STANDING_MAX = 0.15;
/** What good words are worth when the last few answers were of the same kind. */
export const STALE = 0.65;

export const newMedia = (team: number): Media => ({ team, morale: {}, standing: 0, past: [] });
export const mediaOf = (s: Season): Media => (s.media?.team === s.managed ? s.media : newMedia(s.managed));

// ---------------------------------------------------------------- morale
export const moraleOf = (s: Season, id: string): number => mediaOf(s).morale[id] ?? 0;
export type MoraleTone = 'good' | 'even' | 'warn' | 'bad';
export function moraleWord(m: number): { label: string; tone: MoraleTone } {
  return m >= 0.5 ? { label: 'Buzzing', tone: 'good' } : m >= 0.15 ? { label: 'Happy', tone: 'good' } : m > -0.15 ? { label: 'Steady', tone: 'even' } : m > -0.45 ? { label: 'Unsettled', tone: 'warn' } : { label: 'Unhappy', tone: 'bad' };
}
/** Points of form a player gains or loses on the day from morale. */
export const moraleForm = (m: number): number => 2 * m;
/** Added to a bowler's confidence (0-1) at the start of a match. */
export const moraleConfidence = (m: number): number => 0.06 * m;
/** The whole squad's morale, averaged. */
export function squadMorale(s: Season): number {
  const ps = squadOf(s, s.managed).players;
  return ps.length ? ps.reduce((t, p) => t + moraleOf(s, p.id), 0) / ps.length : 0;
}

/** 1..20 to -0.9..1, around the average player. */
const off = (a: number) => (a - 10) / 10;
const personality = (p: Player) => p.dev?.personality ?? { ambition: 10, loyalty: 10, pressure: 10, bigMoments: 10, professionalism: 10 };
/** How well a player takes a public prod: Determination, Ambition and handling pressure. */
export function steel(p: Player): number {
  const d = personality(p);
  return off((mentalOf(p.mental).determination * 2 + d.ambition + d.pressure) / 4);
}
/** How much they enjoy the spotlight. */
const nerve = (p: Player) => off((personality(p).pressure + personality(p).bigMoments) / 2);

/**
 * What an answer does to a player's morale. `about` is the player it was about,
 * if it was about anyone: teammates only catch the edge of it.
 */
export function reactionOf(tone: Tone, p: Player, about?: string): number {
  const d = personality(p), k = steel(p);
  if (about === p.id) {
    switch (tone) {
      case 'praise': return 0.18 + 0.04 * off(d.ambition);
      case 'back': return 0.18 + 0.06 * off(d.loyalty);
      case 'sorry': return 0.22;
      case 'shield': return 0.12;
      case 'bold': return 0.06 + 0.14 * nerve(p);
      case 'challenge': return 0.22 * k - 0.02;
      case 'criticise': return 0.17 * k - 0.17;
      case 'deflect': return -0.05;
      default: return 0;
    }
  }
  if (about) return tone === 'criticise' ? -0.03 - 0.02 * off(mentalOf(p.mental).teamwork) : tone === 'back' || tone === 'shield' ? 0.015 : 0;
  switch (tone) {
    case 'praise': return 0.06;
    case 'back': return 0.05 + 0.02 * off(d.loyalty);
    case 'sorry': return 0.05;
    case 'shield': return 0.07;
    case 'bold': return 0.03 + 0.12 * nerve(p);
    case 'calm': return 0.025 - 0.04 * nerve(p);
    case 'respect': return -0.02 * nerve(p);
    case 'excuse': return 0.03;
    case 'challenge': return 0.12 * k;
    case 'criticise': return 0.1 * k - 0.1;
    default: return 0;
  }
}
/** What an answer does to the manager's standing with the players. */
const STANDING: Partial<Record<Tone, number>> = { back: 0.01, shield: 0.025, sorry: 0.015, excuse: -0.015, criticise: -0.02, deflect: -0.005 };

/** Morale moves less the further it has already gone that way. */
const push = (m: number, d: number) => clamp(m + d * (m * d > 0 ? 1 - Math.abs(m) : 1), -1, 1);
const round3 = (x: number) => Math.round(x * 1000) / 1000;

/** How often this kind of answer was given in this conference and the two before it. */
const saidLately = (m: Media, tone: Tone): number => [...m.past.slice(-2), ...(m.open ? [m.open] : [])].flatMap((c) => c.questions).filter((q) => q.chosen !== undefined && q.answers[q.chosen].tone === tone).length;

// ---------------------------------------------------------------- the questions
const OUTLETS = ['The Daily Crease', 'Boundary Weekly', 'Seam Up Radio', 'The Sightscreen', 'Silly Point Podcast', 'Long Room News'];
const REPORTERS = ['Tess Hallam', 'Gordon Pike', 'Priya Nair', 'Mick Farrugia', 'Jo Castellan', 'Des Whitlock', 'Hannah Orr', 'Theo Marinos'];

interface Draft { topic: PressTopic; weight: number; player?: Player; text: string[]; answers: Answer[] }
const a = (tone: Tone, label: string, text: string): Answer => ({ tone, label, text });

interface PostCase { s: Season; f: Fixture; r: FixtureResult; my: 0 | 1; opp: string; me: string; squad: Player[]; xi: Player[] }
const played = (s: Season): Fixture[] => (s.managed === AUS_TEAM ? s.intl?.tests ?? [] : s.fixtures).filter((f) => f.result && involves(f, s.managed));
const sideIn = (s: Season, f: Fixture): 0 | 1 => (f.home === s.managed ? 0 : 1);
/** 1 won, 0 drawn or tied, -1 lost. */
const outcome = (s: Season, f: Fixture): number => (f.result!.winner < 0 ? 0 : f.result!.winner === sideIn(s, f) ? 1 : -1);
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
/** The runs or wickets at the end of a result ("won by 34 runs"), and whether that was close or a thrashing. */
function margin(r: FixtureResult): 'close' | 'big' | 'clear' {
  const m = /by (an innings|\d+ (?:run|wicket))/.exec(r.text)?.[1] ?? '';
  const n = parseInt(m, 10);
  if (m === 'an innings') return 'big';
  if (/run/.test(m)) return n <= 40 ? 'close' : n >= 160 ? 'big' : 'clear';
  if (/wicket/.test(m)) return n <= 3 ? 'close' : n >= 8 ? 'big' : 'clear';
  return 'clear';
}
const listScores = (bat: { runs: number; out: boolean }[]) => bat.map((x) => `${x.runs}${x.out ? '' : ' not out'}`).join(' and ');

function postDrafts({ s, f, r, my, opp, squad, xi }: PostCase, m: Media): Draft[] {
  const out: Draft[] = [];
  const res = outcome(s, f), how = margin(r);
  const comp = f.test ? 'the series' : f.final ? 'the final' : 'the season';
  const won = [
    a('praise', 'Praise the side', 'I couldn\u2019t be prouder. Every one of them put in, and they deserve all the credit.'),
    a('calm', 'Keep a lid on it', 'It\u2019s one match. We\u2019ll enjoy tonight and get back to work.'),
    a('challenge', 'Ask for more', 'A win\u2019s a win, but we left plenty out there. I expect better next time.'),
    a('bold', 'Talk them up', 'Nobody will want to play us now. I wouldn\u2019t swap this group for anyone.'),
  ];
  const lost = [
    a('shield', 'Take the blame', 'That one\u2019s on me. I got the planning wrong, and the players shouldn\u2019t wear it.'),
    a('back', 'Stand by them', 'They\u2019re hurting in there. I still back every one of them.'),
    a('criticise', 'Call them out', 'It wasn\u2019t good enough. Some of them need to have a hard look at themselves.'),
    a('challenge', 'Demand a response', 'I want to see how they answer this. Good sides hit back.'),
  ];
  const drawn = [
    a('praise', 'Praise the effort', 'They worked hard for every session. I\u2019m pleased with them.'),
    a('calm', 'Shrug it off', 'Some matches finish that way. We take what we got and move on.'),
    a('challenge', 'Say it was there to win', 'We should have won that. I want us to be more ruthless.'),
  ];
  if (f.final && res !== 0) out.push({ topic: 'result', weight: 99, answers: res > 0 ? won : lost, text: res > 0 ? ['You\u2019ve won the final. What do you say to that group of players?'] : [`${opp} have beaten you in the final. How do you pick the players up from this?`] });
  else if (r.tie) out.push({ topic: 'result', weight: 99, answers: drawn, text: ['A tie! What on earth do you make of that?'] });
  else if (res > 0) out.push({ topic: 'result', weight: 99, answers: won, text: how === 'close' ? [`You just got over the line against ${opp}. How are the nerves?`, `That was tight. What got you home against ${opp}?`] : how === 'big' ? [`You took ${opp} apart. Is that as good as this side can play?`, `A thumping win over ${opp}. What pleased you most?`] : [`A good win over ${opp}. What was the difference?`, `You\u2019ve beaten ${opp}. What does this win do for ${comp}?`] });
  else if (res < 0) out.push({ topic: 'result', weight: 99, answers: lost, text: how === 'close' ? [`So close against ${opp}. Where did it slip away?`, `You nearly had them. How hard is that one to take?`] : how === 'big' ? [`That was a hammering from ${opp}. How do you explain it?`, `${opp} were better all match. Was the effort there?`] : [`Beaten by ${opp}. What went wrong?`, `${opp} had your measure. Where do you go from here?`] });
  else out.push({ topic: 'result', weight: 99, answers: drawn, text: [`A draw with ${opp}. A chance missed, or a good escape?`, `Neither side could finish it. Are you happy with a draw against ${opp}?`] });

  if (m.promised?.fixture === f.id) out.push({ topic: 'promise', weight: 9, ...(m.promised.kept ? {
    text: ['You told us beforehand that you\u2019d win, and you did. Did you ever doubt it?'],
    answers: [a('praise', 'Give the players the credit', 'I only said what I see from them every day. They did it, not me.'), a('bold', 'Enjoy being right', 'I said it because I meant it. I\u2019ll say it again, too.'), a('calm', 'Play it down', 'I believed in them. Let\u2019s leave it there.')],
  } : {
    text: ['You told us you\u2019d win this one. Do you regret saying it?'],
    answers: [a('sorry', 'Own up to it', 'Yes. I put pressure on the players that they didn\u2019t need. I\u2019ll learn from it.'), a('back', 'Stand by it', 'No. I believed in them then and I believe in them now.'), a('criticise', 'Say they let you down', 'I said it because I expected them to turn up. They didn\u2019t.')],
  }) });

  const line = (p: Player) => matchLine(r, my, p.name);
  const lines = xi.map((p) => { const l = line(p); return { p, l, runs: l.bat.reduce((n, b) => n + b.runs, 0), wkts: l.bowl?.wickets ?? 0 }; });
  const best = [...lines].sort((x, y) => y.runs + 22 * y.wkts - x.runs - 22 * x.wkts)[0];
  if (best && (best.runs >= 90 || best.wkts >= 5)) {
    const feat = best.wkts >= 5 && 22 * best.wkts >= best.runs ? `${best.wkts} wickets in the match` : listScores(best.l.bat);
    out.push({ topic: 'hero', weight: 5, player: best.p, text: [`${best.p.name} was outstanding: ${feat}. How good was that?`, `${feat.replace(/^./, (c) => c.toUpperCase())} from ${best.p.name}. Where does he go from here?`], answers: [
      a('praise', 'Sing his praises', `He was magnificent. ${best.p.name} is as good as anyone going around.`),
      a('calm', 'Share the credit', 'He\u2019d be the first to tell you it takes eleven. The others did their jobs too.'),
      a('challenge', 'Say there\u2019s more in him', 'He can go further. I\u2019ve told him I want that every week.'),
    ] });
  }
  const debut = lines.filter((x) => x.p !== best?.p && x.p.age <= 22 && (x.p.dev?.career.matches ?? 9) <= 5 && (x.runs >= 40 || x.wkts >= 3)).sort((x, y) => y.runs + 22 * y.wkts - x.runs - 22 * x.wkts)[0];
  if (debut) out.push({ topic: 'youngster', weight: 4, player: debut.p, text: [`${debut.p.name} is only ${debut.p.age} and looked at home. How excited are you?`], answers: [
    a('praise', 'Talk him up', 'He\u2019s a serious talent. He belongs at this level.'),
    a('calm', 'Protect him', 'Let\u2019s not get carried away. He\u2019s young, and we\u2019ll give him time.'),
    a('challenge', 'Set him a target', 'It\u2019s a start. Now he has to do it again, because people will be ready for him.'),
  ] });
  const bad = lines.filter((x) => x.p !== best?.p && ((x.p.role.kind === 'batter' && x.l.bat.length >= 2 && x.runs <= 20) || (x.p.role.kind === 'bowler' && (x.l.bowl?.balls ?? 0) >= 150 && x.wkts <= 1))).sort((x, y) => x.p.form - y.p.form)[0];
  if (bad) {
    const feat = bad.p.role.kind === 'batter' ? listScores(bad.l.bat) : bad.wkts ? '1 wicket for a lot of overs' : 'no wickets for a lot of overs';
    out.push({ topic: 'struggler', weight: res < 0 ? 5 : 3, player: bad.p, text: [`${bad.p.name} had a rough one: ${feat}. Is his place safe?`, `What did you make of ${bad.p.name}\u2019s match? ${feat.replace(/^./, (c) => c.toUpperCase())}.`], answers: [
      a('back', 'Back him in', 'He\u2019s in my side. Class like that doesn\u2019t disappear in a week.'),
      a('challenge', 'Tell him to fight for it', 'Nobody\u2019s place is safe. He knows what he has to do.'),
      a('criticise', 'Be blunt', 'He was poor. I can\u2019t dress that up.'),
      a('deflect', 'Won\u2019t discuss it', 'I\u2019m not going to talk about one player in here.'),
    ] });
  }
  const own = r.innings.filter((x) => x.battingTeam === my), theirs = r.innings.filter((x) => x.battingTeam !== my);
  const low = own.filter((x) => x.wickets >= 10 && x.runs < 170).sort((x, y) => x.runs - y.runs)[0];
  if (low) out.push({ topic: 'collapse', weight: 5, text: [`All out for ${low.runs}. What happened with the bat?`, `${low.runs} all out. Is that a worry for you?`], answers: [
    a('shield', 'Blame your plan', 'I asked them to play a certain way and it didn\u2019t work. That\u2019s my job to fix.'),
    a('criticise', 'Blame the batting', 'Those were soft wickets. They know it, and I know it.'),
    a('excuse', 'Blame the conditions', 'It was a tricky surface. Plenty of sides would have struggled.'),
    a('calm', 'Move on', 'It happens in this game. We\u2019ll put it right at training.'),
  ] });
  const big = theirs.filter((x) => x.runs >= 450).sort((x, y) => y.runs - x.runs)[0];
  if (big) out.push({ topic: 'toothless', weight: 4, text: [`${opp} made ${big.runs}. Does your attack have enough in it?`], answers: [
    a('back', 'Back the bowlers', 'I wouldn\u2019t change them. They ran in all day for us.'),
    a('excuse', 'Point at the pitch', 'There was nothing in that pitch. You could have batted on it.'),
    a('criticise', 'Say it was loose', 'We bowled both sides of the wicket. That isn\u2019t first-class bowling.'),
    a('respect', 'Credit the batting', 'Sometimes you have to say well played. They batted beautifully.'),
  ] });
  // A mistake that went against the manager's side and stood.
  const robbed = (r.decisions ?? []).find((d) => d.mistake && d.review?.result !== 'overturned' && (d.team === my) === d.given && res <= 0);
  if (robbed) out.push({ topic: 'umpires', weight: 4, text: [`${robbed.batter} was given ${robbed.given ? 'out' : 'not out'} when the replays said otherwise. Did the umpires cost you?`], answers: [
    a('calm', 'Accept it', 'They have a hard job. We had plenty of other chances.'),
    a('excuse', 'Blame the umpires', 'It changed the match. You can\u2019t get those wrong at this level.'),
    a('shield', 'Look at yourself first', 'I\u2019d rather talk about what I could have done better.'),
  ] });
  // Someone who played last time, could have played this time, and didn't.
  const before = played(s).filter((x) => x.id !== f.id).at(-1);
  const prev = before ? before.result!.teams[sideIn(s, before)] : [];
  const left = squad.filter((p) => prev.includes(p.name) && !r.teams[my].includes(p.name) && !absenceFor(s, f, p.id)).sort((x, y) => y.ca - x.ca)[0];
  if (left) out.push({ topic: 'dropped', weight: 6, player: left, text: [`You left out ${left.name}. Is that a message to him?`, `No ${left.name} this time. What\u2019s the story there?`], answers: [
    a('back', 'Promise he\u2019ll be back', 'He\u2019s a big part of this squad. He\u2019ll be back in soon.'),
    a('challenge', 'Tell him to earn it', 'He has to make runs and take wickets like everyone else. The door\u2019s open.'),
    a('criticise', 'Say he wasn\u2019t good enough', 'He hasn\u2019t been up to it lately. It was an easy call.'),
    a('deflect', 'Keep it private', 'That\u2019s between him and me.'),
  ] });
  const hurt = (r.injuries ?? []).filter((x) => x.team === my).sort((x, y) => y.days - x.days)[0];
  const hp = hurt && squad.find((p) => p.id === hurt.playerId);
  if (hp) out.push({ topic: 'injury', weight: 4, player: hp, text: [`How is ${hp.name}, and how much will you miss him?`], answers: [
    a('back', 'Say how much he matters', 'We\u2019ll look after him. There\u2019s a place waiting when he\u2019s fit.'),
    a('bold', 'Say you\u2019ll cope', 'He\u2019ll be back quicker than you think. He\u2019s that sort of bloke.'),
    a('deflect', 'Leave it to the physio', 'That\u2019s one for the medical staff.'),
  ] });
  const run = played(s).map((x) => outcome(s, x)).slice(-3);
  if (run.length === 3 && run.every((x) => x < 0)) out.push({ topic: 'streak', weight: 7, text: ['Three defeats in a row. Have you lost the dressing room?'], answers: [
    a('shield', 'Put it on yourself', 'Judge me, not them. They\u2019ve given me everything.'),
    a('back', 'Insist they\u2019re together', 'Come and spend a day with us. This is a tight group.'),
    a('criticise', 'Threaten changes', 'If they want to keep playing like that, I\u2019ll find people who don\u2019t.'),
  ] });
  if (run.length === 3 && run.every((x) => x > 0)) out.push({ topic: 'streak', weight: 6, text: ['Three wins in a row. Is anyone going to stop you?'], answers: [
    a('bold', 'Say no', 'Not if we play like this.'),
    a('calm', 'Stay grounded', 'Win three and you can lose three. We start again next week.'),
    a('praise', 'Thank the players', 'It\u2019s all down to how hard they work. I\u2019m lucky to have them.'),
  ] });
  return out;
}

function preDrafts(s: Season, f: Fixture, m: Media): Draft[] {
  const out: Draft[] = [];
  const oppIdx = f.home === s.managed ? f.away : f.home;
  const opp = sideOf(oppIdx).name, me = sideOf(s.managed).name;
  const squad = squadOf(s, s.managed).players.filter((p) => !absenceFor(s, f, p.id));
  const before = played(s);
  const last = before.at(-1);
  const met = before.filter((x) => involves(x, oppIdx)).at(-1);
  const outlook = [
    a('bold', 'Promise a win', `We\u2019ll beat ${opp}. You can print that.`),
    a('back', 'Trust your players', 'I\u2019ve got every faith in this group. They\u2019re ready.'),
    a('calm', 'Take the pressure off', 'It\u2019s a game of cricket. I\u2019ve told them to go out and enjoy it.'),
    a('challenge', 'Lay down a challenge', 'I want to see who really wants to be here this week.'),
  ];
  out.push({ topic: 'outlook', weight: 99, answers: outlook, text: f.final ? [`It\u2019s the final against ${opp}. Can you win it?`]
    : !before.length ? [f.test ? `Your first Test of the season, against ${opp}. What should we expect from Australia?` : `A new season starts with ${opp}. What can ${me} supporters look forward to?`]
      : met && outcome(s, met) < 0 ? [`${opp} beat you last time. What will be different?`, `You owe ${opp} one. Is this about payback?`]
        : met && outcome(s, met) > 0 ? [`You beat ${opp} last time. Can you do it again?`]
          : last && outcome(s, last) < 0 ? [`You lost your last match. How do you turn it around against ${opp}?`, `After that defeat, how confident are you about ${opp}?`]
            : [`${opp} next. How do you see this one going?`, `What sort of match are you expecting against ${opp}?`] });

  const bats = squad.filter((p) => p.role.kind !== 'bowler' && (p.dev?.career.matches ?? 0) > 0), bowls = squad.filter((p) => p.role.kind === 'bowler' && (p.dev?.career.matches ?? 0) > 0);
  const formOf = (p: Player) => (p.role.kind === 'bowler' ? p.dev?.bowlForm ?? 10 : p.form);
  // The regulars: a poor run only makes the news for someone who plays.
  const regular = new Set(before.slice(-2).flatMap((x) => x.result!.teams[sideIn(s, x)]));
  const byForm = [...bats, ...bowls].filter((p) => regular.has(p.name)).sort((x, y) => formOf(x) - formOf(y));
  const cold = byForm[0], hot = byForm.at(-1);
  if (cold && formOf(cold) <= 7) out.push({ topic: 'outOfForm', weight: 6, player: cold, text: [`${cold.name} is struggling for form. Does he play?`, `How long can you keep picking ${cold.name}?`], answers: [
    a('back', 'Back him', 'He plays. Form comes and goes, and I know what he can do.'),
    a('challenge', 'Put him on notice', 'He has this week to show me. He knows that.'),
    a('criticise', 'Say you\u2019re running out of patience', 'He\u2019s been well short of the mark. There are others knocking.'),
    a('deflect', 'Give nothing away', 'You\u2019ll see the team at the toss.'),
  ] });
  if (hot && formOf(hot) >= 14) out.push({ topic: 'inForm', weight: 4, player: hot, text: s.managed === AUS_TEAM ? [`${hot.name} is in the form of his life. Is he the best in the world right now?`] : [`${hot.name} is in great touch. Should Australia be looking at him?`], answers: [
    a('praise', 'Push his case', s.managed === AUS_TEAM ? 'I wouldn\u2019t swap him for anybody.' : 'If the selectors aren\u2019t watching him, they should be.'),
    a('calm', 'Keep him level', 'He\u2019s playing well. Let him get on with it.'),
    a('challenge', 'Raise the bar', 'Good players do it for a month. Great ones do it for years. That\u2019s his test.'),
  ] });
  const star = [...squadOf(s, oppIdx).players].filter((p) => !absenceFor(s, f, p.id)).sort((x, y) => y.ca - x.ca)[0];
  if (star) out.push({ topic: 'theirStar', weight: 3, text: [`${star.name} is the danger for ${opp}. How do you stop him?`, `Are your players worried about ${star.name}?`], answers: [
    a('respect', 'Show respect', 'He\u2019s a fine player. We\u2019ll have to be at our best.'),
    a('bold', 'Say he doesn\u2019t scare you', 'He should be worried about us. We have plans for him.'),
    a('back', 'Talk about your own', 'I\u2019d rather talk about mine. I like our match-ups.'),
  ] });
  out.push({ topic: 'rivalQuote', weight: 3, text: [`The ${opp} camp reckon you\u2019re soft under pressure. Any reply?`, `Someone from ${opp} said they\u2019d \u201Cwrap it up inside three days\u201D. Your thoughts?`], answers: [
    a('bold', 'Bite back', 'They can talk. We\u2019ll do ours out in the middle, and we\u2019ll win.'),
    a('calm', 'Laugh it off', 'Is that the best they\u2019ve got? We won\u2019t lose sleep over it.'),
    a('back', 'Defend your players', 'Nobody who knows this group would say that.'),
    a('challenge', 'Use it', 'I\u2019ve pinned it on the wall. I want my players to prove them wrong.'),
  ] });
  const kid = squad.filter((p) => p.age <= 21 && !regular.has(p.name)).sort((x, y) => y.ca - x.ca)[0];
  if (kid && before.length) out.push({ topic: 'prospect', weight: 3, player: kid, text: [`People keep asking about ${kid.name}. Is he close to a game?`], answers: [
    a('praise', 'Say he\u2019s nearly there', 'Very close. He\u2019s been terrific in the nets.'),
    a('calm', 'Ask for patience', 'He\u2019s ' + kid.age + '. He has plenty of time.'),
    a('challenge', 'Say he has work to do', 'He has to knock the door down. He isn\u2019t there yet.'),
  ] });
  const cap = squad.find((p) => p.id === (s.roles?.captainId ?? squadOf(s, s.managed).captainId));
  if (cap) out.push({ topic: 'captain', weight: 2, player: cap, text: [`How is ${cap.name} doing as captain?`, `Is the captaincy weighing on ${cap.name}?`], answers: [
    a('praise', 'Praise his leadership', 'The players would run through a wall for him. So would I.'),
    a('back', 'Give him your support', 'It\u2019s a hard job, and he has my full support.'),
    a('challenge', 'Want more from him', 'I\u2019d like to see him take the game on a bit more.'),
  ] });
  const pitch = setupFor(s, f).pitch;
  if (pitch.grassCover > 0.7 || pitch.dustiness > 0.4) {
    const green = pitch.grassCover > 0.7;
    out.push({ topic: 'pitch', weight: 3, text: [green ? 'There\u2019s a lot of grass on that pitch. Are your batters up to it?' : 'That pitch looks dry. Can your batters handle the spin?'], answers: [
      a('back', 'Trust the batters', 'They\u2019ve done the work. I\u2019m comfortable.'),
      a('bold', 'Say it suits you', 'I hope it does plenty. Our bowlers can\u2019t wait.'),
      a('excuse', 'Complain about it', 'I don\u2019t think it\u2019s a good first-class pitch, to be honest.'),
      a('challenge', 'Say it\u2019s a test of character', 'We\u2019ll find out who has the technique and who doesn\u2019t.'),
    ] });
  }
  if (f.dayNight) out.push({ topic: 'dayNight', weight: 4, text: ['It\u2019s the pink ball under lights. How ready are you?'], answers: [
    a('bold', 'Can\u2019t wait', 'We love it. The other side should be nervous.'),
    a('calm', 'Treat it as normal', 'It\u2019s still bat and ball. We\u2019ll adjust.'),
    a('excuse', 'Grumble about it', 'I\u2019m not sure it\u2019s a fair contest after dark.'),
  ] });
  if (s.managed < STATES.length && s.market) {
    const due = squad.filter((p) => regular.has(p.name) && isFinalYear(s, p.id)).sort((x, y) => y.ca - x.ca)[0];
    if (due) out.push({ topic: 'contract', weight: 3, player: due, text: [`${due.name} is in the last year of his contract. Do you want him to stay?`], answers: [
      a('back', 'Say you want him', 'Of course I do. He\u2019s one of ours.'),
      a('challenge', 'Say it\u2019s up to him', 'He can make the decision easy for me by the way he plays.'),
      a('criticise', 'Say nobody is bigger than the side', 'People come and go. We\u2019d get by without him.'),
      a('deflect', 'No comment', 'We don\u2019t do contracts in the press.'),
    ] });
    if (before.length >= 3) {
      const t = table(s), at = t.findIndex((x) => x.team === s.managed) + 1;
      if (at <= 2 && !f.final) out.push({ topic: 'table', weight: 4, text: ['You\u2019re in the top two. Are you already thinking about the final?'], answers: [
        a('calm', 'One match at a time', 'No. Look too far ahead and you trip over.'),
        a('bold', 'Say you\u2019ll be there', 'Yes, and I expect us to be in it.'),
        a('challenge', 'Warn against slacking', 'Not if anyone in that room thinks the job is done.'),
      ] });
      if (at === STATES.length) out.push({ topic: 'table', weight: 5, text: ['You\u2019re bottom of the table. Is your job on the line?'], answers: [
        a('shield', 'Take responsibility', 'I pick the side. If you want to blame someone, I\u2019m right here.'),
        a('back', 'Say they\u2019re better than that', 'The table doesn\u2019t show how good these players are.'),
        a('criticise', 'Say they\u2019ve earned it', 'We\u2019re bottom because we\u2019ve played like it.'),
      ] });
    }
  }
  const low = squad.filter((p) => (m.morale[p.id] ?? 0) <= -0.2).sort((x, y) => m.morale[x.id] - m.morale[y.id])[0];
  if (low) out.push({ topic: 'unhappy', weight: 8, player: low, text: [`We hear ${low.name} isn\u2019t happy with things you\u2019ve said. Is there a problem?`, `There\u2019s talk that you and ${low.name} have fallen out. Have you?`], answers: [
    a('sorry', 'Apologise', 'I said something I shouldn\u2019t have. I\u2019ve told him that, and I\u2019m telling you.'),
    a('back', 'Say he\u2019s valued', 'Not from my side. I think the world of him.'),
    a('challenge', 'Tell him to use it', 'If he\u2019s angry, good. I want to see it out on the field.'),
    a('deflect', 'Deny everything', 'You shouldn\u2019t believe everything you hear.'),
  ] });
  return out;
}

const PER = { pre: 2, post: 3 };
/** Draw the questions: the big one first, then by weight, leaving out what was asked lately. */
function build(s: Season, kind: PressKind, f: Fixture, id: string): Conference {
  const m = mediaOf(s), rng = createRng(deriveSeed(s.seed, `press-${id}`));
  let drafts: Draft[];
  if (kind === 'post') {
    const my = sideIn(s, f), r = f.result!, squad = squadOf(s, s.managed).players;
    drafts = postDrafts({ s, f, r, my, opp: sideOf([f.home, f.away][1 - my]).name, me: sideOf(s.managed).name, squad, xi: squad.filter((p) => r.teams[my].includes(p.name)) }, m);
  } else drafts = preDrafts(s, f, m);
  const same = m.past.filter((c) => c.kind === kind && !c.assistant).slice(-2).flatMap((c) => c.questions);
  const lately = new Set(same.map((q) => q.topic));
  const asked = new Set(m.past.slice(-3).flatMap((c) => c.questions.map((q) => q.player?.id)).filter(Boolean));
  const picked = drafts.filter((d) => d.weight >= 99);
  const pool = drafts.filter((d) => d.weight < 99).map((d) => ({ d, w: d.weight * (lately.has(d.topic) ? 0.15 : 1) * (d.player && asked.has(d.player.id) ? 0.4 : 1) }));
  const want = PER[kind] + (f.final ? 1 : 0);
  while (picked.length < want && pool.length) {
    let x = rng.next() * pool.reduce((n, p) => n + p.w, 0), i = 0;
    while (i < pool.length - 1 && (x -= pool[i].w) > 0) i++;
    const [{ d }] = pool.splice(i, 1);
    // One question a player.
    if (!d.player || !picked.some((q) => q.player?.id === d.player!.id)) picked.push(d);
  }
  const used = new Set<string>();
  const from = (list: string[], r: Rng) => { const left = list.filter((x) => !used.has(x)), x = left[Math.floor(r.next() * left.length)]; used.add(x); return x; };
  return {
    id, kind, fixture: f.id, title: `${kind === 'pre' ? 'Before' : 'After'} the ${f.final ? 'final' : f.test ? `Test against ${opponent(s, f)}` : `round ${f.round} match against ${opponent(s, f)}`}`,
    questions: picked.map((d) => ({ topic: d.topic, outlet: from(OUTLETS, rng), reporter: from(REPORTERS, rng), text: d.text[Math.floor(rng.next() * d.text.length)], ...(d.player ? { player: { id: d.player.id, name: d.player.name } } : {}), answers: d.answers })),
  };
}
const opponent = (s: Season, f: Fixture) => sideOf(f.home === s.managed ? f.away : f.home).name;
const pressId = (s: Season, kind: PressKind, f: Fixture) => `${kind}-${s.year ?? 1}-${f.id}`;

// ---------------------------------------------------------------- holding one
/** The conference waiting for the manager, if there is one: about the last match first, then the next. */
export function pressDue(s: Season): { kind: PressKind; fixture: Fixture; id: string } | undefined {
  if (windowOpen(s)) return undefined;
  const m = mediaOf(s);
  const next = (s.managed === AUS_TEAM ? s.intl?.tests ?? [] : s.fixtures).find((f) => !f.result && involves(f, s.managed));
  const step = s.managed === AUS_TEAM ? nextStep(s) : undefined;
  const done = (id: string) => m.past.some((c) => c.id === id);
  const last = played(s).at(-1);
  const pre = next && (s.managed !== AUS_TEAM || step?.kind === 'test') ? { kind: 'pre' as const, fixture: next, id: pressId(s, 'pre', next) } : undefined;
  // Once they've spoken about the next match, the last one is old news.
  if (last && !done(pressId(s, 'post', last)) && !(pre && (done(pre.id) || m.open?.id === pre.id))) return { kind: 'post', fixture: last, id: pressId(s, 'post', last) };
  return pre && !done(pre.id) ? pre : undefined;
}

/** Sit down with the press. Picks up where it left off if this one has already started. */
export function openPress(s: Season): Season {
  const due = pressDue(s), m = mediaOf(s);
  if (!due || m.open?.id === due.id) return s;
  return { ...s, media: { ...m, open: build(s, due.kind, due.fixture, due.id) } };
}

/** The question being asked now, or -1 once they have all been answered. */
export const pressAt = (c: Conference): number => c.questions.findIndex((q) => q.chosen === undefined);

/** Answer the current question: the players hear it straight away. */
export function answerPress(s: Season, choice: number): Season {
  const m = mediaOf(s), c = m.open;
  const at = c ? pressAt(c) : -1;
  const q = c?.questions[at], ans = q?.answers[choice];
  if (!c || !q || !ans) return s;
  const said = saidLately(m, ans.tone), wear = Math.pow(STALE, said);
  const morale = { ...m.morale };
  const moved: Reaction['who'] = [];
  for (const p of squadOf(s, s.managed).players) {
    const raw = reactionOf(ans.tone, p, q.player?.id);
    const was = morale[p.id] ?? 0, now = round3(push(was, raw > 0 ? raw * wear : raw));
    if (now === was) continue;
    morale[p.id] = now;
    moved.push({ id: p.id, name: p.name, delta: round3(now - was) });
  }
  const shift = STANDING[ans.tone] ?? 0;
  const standing = round3(clamp(m.standing + (shift > 0 ? shift * wear : shift), -STANDING_MAX, STANDING_MAX));
  const about = (x: { id: string }) => Number(x.id === q.player?.id);
  const reaction: Reaction = {
    who: [...moved].sort((x, y) => about(y) - about(x) || Math.abs(y.delta) - Math.abs(x.delta)).slice(0, 4),
    up: moved.filter((x) => x.delta >= 0.01).length, down: moved.filter((x) => x.delta <= -0.01).length,
    standing: round3(standing - m.standing), ...(said >= 2 ? { stale: true } : {}),
  };
  const questions = c.questions.map((x, i) => (i === at ? { ...x, chosen: choice, reaction } : x));
  // Only the straight question about the match counts as a promise.
  const promise = c.kind === 'pre' && q.topic === 'outlook' && ans.tone === 'bold' ? c.fixture : m.promise;
  return { ...s, media: { ...m, morale, standing, ...(promise ? { promise } : {}), open: { ...c, questions } } };
}

/** What the papers care about most. */
const NEWSY: Record<Tone, number> = { criticise: 9, sorry: 8, bold: 7, excuse: 6, shield: 5, challenge: 4, praise: 3, back: 2, respect: 1, calm: 1, deflect: 1 };
function headlineFor(s: Season, c: Conference, rng: Rng): { text: string; outlet: string } {
  const side = sideOf(s.managed).name, opp = opponent(s, findFixture(s, c.fixture)!);
  const q = [...c.questions].filter((x) => x.chosen !== undefined).sort((x, y) => NEWSY[y.answers[y.chosen!].tone] - NEWSY[x.answers[x.chosen!].tone])[0];
  const who = q.player?.name, tone = q.answers[q.chosen!].tone;
  const one: Record<Tone, string[]> = {
    praise: [`\u201CAs good as anyone\u201D: ${side} coach hails ${who}`, `${who} earns glowing praise from the coach`],
    back: [`${side} coach stands by ${who}`, `${who} has my support, says ${side} coach`],
    calm: [`${side} coach plays down the ${who} talk`],
    bold: [`${side} coach talks up ${who}`],
    challenge: [`${who} told to lift by ${side} coach`, `Over to you, ${who}: coach sets a challenge`],
    criticise: [`${side} coach takes aim at ${who}`, `${who} blasted in public by his own coach`],
    shield: [`${side} coach takes the heat off ${who}`],
    excuse: [`${side} coach makes excuses for ${who}`],
    respect: [`${side} coach tips his hat to ${who}`],
    sorry: [`\u201CI got it wrong\u201D: coach says sorry to ${who}`],
    deflect: [`${side} coach won\u2019t be drawn on ${who}`],
  };
  const all: Record<Tone, string[]> = {
    praise: [`${side} coach salutes the players`, `\u201CThey deserve the credit\u201D: ${side} coach beams`],
    back: [`${side} coach keeps the faith`, `${side} coach right behind the players`],
    calm: [`${side} coach keeps cool`, `No fuss from the ${side} camp`],
    bold: q.topic === 'outlook' ? [`\u201CWe\u2019ll beat ${opp}\u201D: ${side} coach makes a promise`] : [`${side} coach comes out swinging`, `Big talk from the ${side} coach`],
    challenge: [`${side} coach wants more from the players`, `Lift, says ${side} coach`],
    criticise: [`\u201CNot good enough\u201D: ${side} coach unloads on the players`, `${side} coach turns on the dressing room`],
    shield: [`\u201CBlame me\u201D: ${side} coach protects the players`],
    excuse: [`${side} coach has a grumble`, `Excuses from the ${side} coach`],
    respect: [`${side} coach wary of ${opp}`],
    sorry: [`${side} coach admits a mistake`],
    deflect: [`${side} coach gives nothing away`],
  };
  const list = (who ? one : all)[tone];
  return { text: list[Math.floor(rng.next() * list.length)], outlet: q.outlet };
}

const file = (m: Media, c: Conference): Media => { const { open: _o, ...rest } = m; return { ...rest, past: [...m.past, c].slice(-PAST_KEPT) }; };
/** Leave the room once every question has been answered: tomorrow's headline is written. */
export function closePress(s: Season): Season {
  const m = mediaOf(s), c = m.open;
  if (!c || pressAt(c) >= 0) return s;
  const h = headlineFor(s, c, createRng(deriveSeed(s.seed, `headline-${c.id}`)));
  return { ...s, media: file(m, { ...c, headline: h.text, outlet: h.outlet }) };
}
/** The assistant goes instead: nothing said, nothing changed. Too late once an answer has been given. */
export function sendAssistant(s: Season): Season {
  const due = pressDue(s), m = mediaOf(s);
  if (!due || (m.open?.id === due.id && pressAt(m.open) !== 0)) return s;
  return { ...s, media: file(m, { id: due.id, kind: due.kind, fixture: due.fixture.id, title: '', questions: [], assistant: true }) };
}

// ---------------------------------------------------------------- moving on
export const PROMISE_KEPT = 0.05, PROMISE_BROKEN = 0.07;
/** After one of the manager's matches: morale settles, and a promise to win is kept or broken (a draw lets it drop). */
export function mediaAfterResult(s: Season, f: Fixture): Season {
  if (!s.media || !f.result || !involves(f, s.managed)) return s;
  const { promise, promised: _p, open: _o, ...m } = mediaOf(s);
  const res = promise === f.id ? outcome(s, f) : 0;
  const morale: Record<string, number> = {};
  for (const p of squadOf(s, s.managed).players) {
    const v = round3(push((m.morale[p.id] ?? 0) * MORALE_KEPT, res > 0 ? PROMISE_KEPT : res < 0 ? -PROMISE_BROKEN : 0));
    if (Math.abs(v) >= 0.01) morale[p.id] = v;
  }
  const standing = round3(clamp(m.standing * STANDING_KEPT + (res > 0 ? 0.03 : res < 0 ? -0.04 : 0), -STANDING_MAX, STANDING_MAX));
  return { ...s, media: { ...m, morale, standing, ...(res ? { promised: { fixture: f.id, kept: res > 0 } } : {}) } };
}
/** Into a new season: most of it is forgotten over the winter. */
export function rolloverMedia(s: Season): Media {
  const m = mediaOf(s);
  return { team: m.team, morale: Object.fromEntries(Object.entries(m.morale).map(([k, v]) => [k, round3(v * 0.3)]).filter(([, v]) => Math.abs(v as number) >= 0.01)), standing: round3(m.standing * 0.5), past: m.past };
}

/** The stories from the latest matches in the league (or the manager's last Test): hundreds, hauls and results, biggest first. */
export function leagueHeadlines(s: Season): { text: string; fixture: string }[] {
  const done = s.fixtures.filter((f) => f.result);
  const round = Math.max(0, ...done.map((f) => f.round));
  const test = s.managed === AUS_TEAM ? played(s).slice(-1) : [];
  const out: { text: string; fixture: string; size: number }[] = [];
  for (const f of [...done.filter((x) => x.round === round), ...test]) {
    const r = f.result!, team = (i: number) => sideOf([f.home, f.away][i]).name;
    // Best innings and best bowling of the match.
    for (const inn of r.innings) {
      for (const [n, c] of Object.entries(inn.card)) if (c.runs >= 100) out.push({ fixture: f.id, size: c.runs, text: c.runs >= 200 ? `${n} piles up ${c.runs} for ${team(inn.battingTeam)}` : `${n} makes ${c.runs}${c.out ? '' : ' not out'} for ${team(inn.battingTeam)}` });
      for (const [n, b] of Object.entries(inn.figures)) if (b.wickets >= 5) out.push({ fixture: f.id, size: 60 + 18 * b.wickets, text: `${n} takes ${b.wickets}/${b.runs} against ${team(inn.battingTeam)}` });
    }
    if (r.winner >= 0) out.push({ fixture: f.id, size: { big: 150, close: 160, clear: 90 }[margin(r)], text: { big: `${team(r.winner)} thrash ${team(1 - r.winner)}`, close: `${team(r.winner)} edge out ${team(1 - r.winner)} in a thriller`, clear: `${team(r.winner)} too good for ${team(1 - r.winner)}` }[margin(r)] });
    else out.push({ fixture: f.id, size: r.tie ? 400 : 60, text: r.tie ? `${team(0)} and ${team(1)} tie!` : `${team(0)} and ${team(1)} share the honours` });
  }
  return out.sort((x, y) => y.size - x.size).slice(0, 7).map(({ text, fixture }) => ({ text, fixture }));
}
