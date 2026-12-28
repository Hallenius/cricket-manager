import { type AttackType, type BatterPlan, type PreMatchPlans, fitsAttack } from '../match/prematch.ts';
import { type ShotSkills, allSkills, skillFor, softSpot } from '../batting/skills.ts';
import type { ShotType } from '../batting/shots.ts';
import { clamp, lerp } from '../physics/math.ts';
import type { PitchConditions } from '../physics/pitch.ts';
import { createRng, deriveSeed } from '../physics/rng.ts';
import { getAttr } from '../players/development.ts';
import type { Player } from '../players/player.ts';
import { type Out, batRecord, leagueOuts } from './batlog.ts';
import { type Coach, USUAL_COACH } from './coaches.ts';
import { isNation } from './nations.ts';
import { type Scout, START_SCOUT_SLOTS, knowledge } from './scouting.ts';
import type { Season } from './shield.ts';

/**
 * What the staff make of the way batters get out.
 *
 * Players have no listed weaknesses. The manager can work them out from the
 * dismissals (batlog.ts) and the attributes; these are the staff's opinions,
 * and opinions can be wrong.
 *
 * - The batting coach looks for patterns in how your own batters get out and
 *   names something to train. A better coach sees one sooner, is fooled less
 *   often by a run of bad luck, and is likelier to name the right thing.
 * - A scout says how they'd bowl to an opponent. How close they are depends on
 *   their judgement and on how well the player is known.
 * - A full scouting team pools its views into a bowling plan for a match. More
 *   scouts means more of their mistakes cancel out.
 */

// ---------------------------------------------------------------- patterns in the dismissals
type PatternId = 'nickBack' | 'nickGood' | 'nickFull' | 'straight' | 'short' | 'driveAir' | 'spinStraight' | 'spinEdge' | 'spinBig';
const PULLS = ['pull', 'hook', 'fend'], BIG = ['loftedDrive', 'bigHit', 'slog', 'ramp', 'switchHit', 'sweep', 'reverseSweep'];
const bowledOut = (o: Out) => o.kind === 'bowled' || o.kind === 'lbw' || o.kind === 'played on';
const nicked = (o: Out) => o.at === 'keeper' || o.at === 'slips';
const isShort = (o: Out) => o.length === 'back' || o.length === 'short';
interface Pattern {
  is: (o: Out) => boolean;
  /** "3 of their last 12 dismissals were ..." */
  text: string;
  /** What training might put it right, likeliest first. */
  remedies: string[];
}
export const PATTERNS: Record<PatternId, Pattern> = {
  nickBack: { is: (o) => o.bowling === 'pace' && nicked(o) && isShort(o) && !PULLS.includes(o.shot), text: 'nicking off to back-of-a-length balls', remedies: ['bf.defence', 'bat.technique', 'bf.cut', 'bf.drive'] },
  nickGood: { is: (o) => o.bowling === 'pace' && nicked(o) && o.length === 'good', text: 'nicking good-length balls from the quicks', remedies: ['bat.technique', 'ff.defence', 'mental.anticipation'] },
  nickFull: { is: (o) => o.bowling === 'pace' && nicked(o) && (o.length === 'full' || o.length === 'yorker'), text: 'nicking the full ball from the quicks', remedies: ['bat.technique', 'ff.drive', 'ff.defence'] },
  straight: { is: (o) => o.bowling === 'pace' && bowledOut(o), text: 'bowled or LBW to the quicks', remedies: ['ff.defence', 'bat.technique', 'mental.anticipation'] },
  short: { is: (o) => o.bowling === 'pace' && isShort(o) && !bowledOut(o) && (PULLS.includes(o.shot) || o.at === 'close'), text: 'caught taking on or fending off the short ball', remedies: ['bf.pull', 'bf.defence'] },
  driveAir: { is: (o) => o.bowling === 'pace' && o.kind === 'caught' && !nicked(o) && !isShort(o), text: 'caught in front of the wicket off the quicks', remedies: ['ff.drive', 'ff.loftedDrive', 'bat.technique'] },
  spinStraight: { is: (o) => o.bowling === 'spin' && (bowledOut(o) || o.kind === 'stumped'), text: 'bowled, LBW or stumped by the spinners', remedies: ['ff.defence', 'bat.technique', 'mental.anticipation'] },
  spinEdge: { is: (o) => o.bowling === 'spin' && (nicked(o) || o.at === 'close'), text: 'caught close to the bat off the spinners', remedies: ['bat.technique', 'ff.defence', 'ff.drive'] },
  spinBig: { is: (o) => o.bowling === 'spin' && o.kind === 'caught' && !nicked(o) && o.at !== 'close', text: 'caught going after the spinners', remedies: ['ff.loftedDrive', 'ff.drive', 'ff.sweep'] },
};
const PATTERN_IDS = Object.keys(PATTERNS) as PatternId[];

/** How far back the staff look, and the fewest dismissals that can make a pattern. */
export const LOOK_BACK = 3;
const RECENT = 30, FEWEST_OUTS = 6, FEWEST_ALIKE = 3;

/** A pattern in how a batter gets out: how many, out of how many, and how unusual that is (standard deviations above other batters). */
export interface Seen { id: PatternId; n: number; of: number; z: number; outs: Out[] }

const usualIn = new WeakMap<Season, Record<PatternId, number>>();
/** How often each pattern turns up across the league. */
function usual(s: Season): Record<PatternId, number> {
  let x = usualIn.get(s);
  if (!x) {
    const outs = leagueOuts(s);
    x = Object.fromEntries(PATTERN_IDS.map((k) => [k, (outs.filter(PATTERNS[k].is).length + 4) / (outs.length + 40)])) as Record<PatternId, number>;
    usualIn.set(s, x);
  }
  return x;
}
export function patternsIn(s: Season, id: string): Seen[] {
  const outs = batRecord(s, id, LOOK_BACK).outs.filter((o) => o.kind !== 'run out').slice(-RECENT);
  if (outs.length < FEWEST_OUTS) return [];
  const q = usual(s);
  return PATTERN_IDS.map((k) => {
    const mine = outs.filter(PATTERNS[k].is), exp = outs.length * q[k];
    return { id: k, n: mine.length, of: outs.length, z: (mine.length - exp) / Math.sqrt(exp * (1 - q[k])), outs: mine };
  }).filter((x) => x.n >= FEWEST_ALIKE && x.z > 0).sort((a, b) => b.z - a.z);
}

// ---------------------------------------------------------------- the batting coach
export interface CoachView {
  pattern: PatternId;
  /** "5 of the last 14 dismissals: nicking off to back-of-a-length balls." */
  text: string;
  /** The attribute they'd work on. */
  focus: string;
}
/** 0-1 from a 1-20 skill. */
const skillOf = (v: number) => clamp((v - 1) / 19, 0, 1);
/** How far an attribute is below the batter's usual standard with the bat, in points. */
function behind(p: Player, key: string): number {
  const all = [...allSkills(p.batting.shots), p.batting.technique];
  return all.reduce((a, b) => a + b, 0) / all.length - getAttr(p, key);
}
const SHOT_KEY = { frontFoot: 'ff', backFoot: 'bf' } as const;

/** What a batting coach has noticed about one of the club's own batters: two things at most, and often nothing. */
export function coachViews(s: Season, p: Player, coach: Pick<Coach, 'id' | 'skill'>): CoachView[] {
  const k = skillOf(coach.skill ?? USUAL_COACH);
  const out: CoachView[] = [];
  for (const x of patternsIn(s, p.id)) {
    const pat = PATTERNS[x.id];
    // The shots they were out to point at what to work on, along with what is lagging behind the rest of their batting.
    const played = (key: string) => x.outs.filter((o) => { const r = skillFor(o.shot as ShotType); return r && `${SHOT_KEY[r[0]]}.${r[1]}` === key; }).length / x.n;
    // No use training what is already one of their strengths.
    const ranked = pat.remedies.filter((key) => getAttr(p, key) < 18 && behind(p, key) > -2).map((key, i) => ({ key, by: 0.5 * played(key) + 0.18 * behind(p, key) - 0.12 * i })).sort((a, b) => b.by - a.by);
    if (!ranked.length) continue;
    // A good coach can tell a real problem from a bad run: there's something in the technique to explain it.
    const real = clamp(behind(p, ranked[0].key) / 3, -1, 1);
    if (x.z + lerp(-0.4, 0.4, k) + lerp(0, 0.8, k) * real < 1.1) continue;
    const sure = createRng(deriveSeed(s.seed, `coach-view-${s.year ?? 1}-${coach.id}-${p.id}-${x.id}`)).next() < lerp(0.35, 1, k);
    const pick = sure ? ranked[0] : ranked[1] ?? ranked[0];
    if (out.some((v) => v.focus === pick.key)) continue;
    out.push({ pattern: x.id, focus: pick.key, text: `${x.n} of the last ${x.of} dismissals: ${pat.text}.` });
    if (out.length === 2) break;
  }
  return out;
}
/** The club's batting coach, if there is one. */
export const battingCoach = (s: Season): Coach | undefined => s.coaching?.coaches.find((c) => c.area === 'batting');

// ---------------------------------------------------------------- openings for the bowlers
/** A way to go after a batter. */
export type Opening = 'short' | 'straight' | 'moving' | 'turn' | 'bigShot';
export const OPENINGS: Opening[] = ['short', 'straight', 'moving', 'turn', 'bigShot'];
const FROM_PATTERN: Partial<Record<PatternId, Opening>> = { nickBack: 'moving', nickGood: 'moving', nickFull: 'moving', straight: 'straight', short: 'short', spinStraight: 'turn', spinEdge: 'turn', spinBig: 'bigShot' };
const SAYS: Record<Opening, string> = {
  short: 'doesn\u2019t look happy against the quick short ball. Go at the body.',
  straight: 'can be beaten full and straight. Make them play at the stumps.',
  moving: 'gets into trouble when the ball moves. Keep it in the channel and swing it.',
  turn: 'isn\u2019t convincing against spin. Get a spinner on early.',
  bigShot: 'can\u2019t resist a big shot off the spinners. Toss it up with men out deep.',
};
/**
 * How much there really is in going after a batter each way: roughly the log of
 * how much cheaper their wicket comes. Read off trials of the match engine with one attribute
 * or trait changed at a time, so what's here is what bowlers can really use.
 * Never shown: the staff only ever see it through their own mistakes.
 */
export function openings(p: Player): Record<Opening, number> {
  const shots: ShotSkills = p.batting.shots, t = (k: string) => !!p.dev?.traits.includes(k as never);
  const soft = (shot: ShotType) => Math.max(0, softSpot(shots, shot) - 1);
  const loose = clamp((11 - (p.batting.technique + p.mental.anticipation) / 2) / 7, -0.4, 1.2);
  return {
    short: 0.9 * soft('pull') + (t('forwardCrease') ? 0.13 : 0) + (t('offStump') ? 0.3 : 0) - (t('deepCrease') ? 0.25 : 0),
    straight: 0.55 * soft('forwardDefence') + (t('deepCrease') ? 0.6 : 0) + (t('offStump') ? 0.4 : 0) - (t('forwardCrease') ? 0.5 : 0) + 0.5 * loose,
    moving: 0.63 * soft('forwardDefence') + 0.3 * soft('off') + loose,
    turn: 1.1 * soft('off') + 0.9 * loose,
    bigShot: 0.06 * Math.max(0, p.mental.aggression - 13) + (t('slogger') ? 0.3 : 0),
  };
}

/** Who is judging: a scout, or Australia's own analysts. */
export type Judge = Pick<Scout, 'id' | 'name' | 'judgement'>;
const ANALYSTS: Judge[] = [1, 2, 3].map((n) => ({ id: `analyst${n}`, name: 'The team\u2019s analysts', judgement: 13 }));
export const scoutsFor = (s: Season): Judge[] => (isNation(s.managed) ? ANALYSTS : s.scouting?.scouts ?? []);
/** Enough scouts for a bowling plan before a match: the places a club starts with, filled. */
export const PLAN_SCOUTS = START_SCOUT_SLOTS;
export const fullTeam = (s: Season): boolean => scoutsFor(s).length >= PLAN_SCOUTS;

/** One scout's reading of a batter: the truth and the record, blurred by how good a judge they are and how well the player is known. It holds for a season. */
function reading(s: Season, team: number, p: Player, j: Judge): Record<Opening, number> {
  const true_ = openings(p), k = skillOf(j.judgement);
  const blur = lerp(0.55, 0.12, k) * lerp(1.25, 0.75, knowledge(s, team, p));
  const seen = patternsIn(s, p.id);
  return Object.fromEntries(OPENINGS.map((o) => {
    const rng = createRng(deriveSeed(s.seed, `reading-${s.year ?? 1}-${j.id}-${p.id}-${o}`));
    const record = Math.max(0, ...seen.filter((x) => FROM_PATTERN[x.id] === o).map((x) => x.z));
    return [o, true_[o] + blur * rng.gauss() + 0.12 * Math.min(2.5, record)];
  })) as Record<Opening, number>;
}
/** What it takes for a scout to speak up, and to sound sure of it. */
const WORTH_SAYING = 0.25, SURE = 0.65;

export interface ScoutView { opening: Opening; text: string; by: string; sure: boolean }
/** The best placed scout to ask about a side: the one who watches them, or the best judge. */
export function scoutOn(s: Season, team: number): Judge | undefined {
  const all = scoutsFor(s);
  return s.scouting?.scouts.find((x) => x.beat === team) ?? [...all].sort((a, b) => b.judgement - a.judgement)[0];
}
/** A scout's opinions on an opposing batter: two at most. */
export function scoutViews(s: Season, team: number, p: Player, j: Judge | undefined = scoutOn(s, team)): ScoutView[] {
  if (!j) return [];
  const r = reading(s, team, p, j);
  return OPENINGS.filter((o) => r[o] > WORTH_SAYING).sort((a, b) => r[b] - r[a]).slice(0, 2).map((o) => ({ opening: o, text: SAYS[o], by: j.name, sure: r[o] > SURE }));
}

// ---------------------------------------------------------------- the scouting team's bowling plan
export interface Suggestion { plan: BatterPlan; opening: Opening; why: string }
const HOW: Record<Opening, (p: Player, xi: Player[]) => BatterPlan | undefined> = {
  short: () => ({ attack: 'pace', strategy: 'Short-ball barrage', field: 'Leg-side trap' }),
  straight: () => ({ attack: 'pace', strategy: 'Attack the stumps', field: 'Two slips, stumps attack' }),
  moving: (_, xi) => (xi.some((x) => fitsAttack(x, 'swing')) ? { attack: 'swing', strategy: 'Swing set-up (away, away, in)', field: 'Three slips and a gully' } : { attack: 'pace', strategy: 'Fourth-stump channel', field: 'Three slips and a gully' }),
  turn: (p, xi) => { const a = spinnerFor(p, xi); return a && { attack: a, strategy: 'Spin: flight it, attack the stumps', field: 'Spin: attacking' }; },
  bigShot: (p, xi) => { const a = spinnerFor(p, xi); return a && { attack: a, strategy: 'Spin: buy a wicket', field: 'Spin: buy a wicket' }; },
};
/** The spinner in the side who turns it away from this batter, or whichever there is. */
function spinnerFor(p: Player, xi: Player[]): AttackType | undefined {
  const away = (x: Player) => (x.bowlStyle === 'offSpin') === ((x.bowlArm === 'right') !== (p.batHand === 'right'));
  const spinners = xi.filter((x) => fitsAttack(x, 'offSpin') || fitsAttack(x, 'legSpin'));
  const pick = spinners.find(away) ?? spinners[0];
  return pick && (pick.bowlStyle === 'offSpin' ? 'offSpin' : 'legSpin');
}
/**
 * How the scouting team would bowl to each batter with the side the manager has
 * picked: their readings averaged, tipped a little by the pitch. Nobody they
 * have no strong view on is in it. Undefined without a full team.
 */
export function scoutingPlan(s: Season, team: number, batters: Player[], xi: Player[], pitch?: Pick<PitchConditions, 'dustiness' | 'grassCover'>): Record<string, Suggestion> | undefined {
  if (!fullTeam(s)) return undefined;
  const judges = scoutsFor(s), out: Record<string, Suggestion> = {};
  const seam = xi.some((x) => fitsAttack(x, 'pace'));
  for (const p of batters) {
    const reads = judges.map((j) => reading(s, team, p, j));
    const by = (o: Opening) => reads.reduce((a, r) => a + r[o], 0) / reads.length
      + (o === 'turn' || o === 'bigShot' ? 0.3 * ((pitch?.dustiness ?? 0.3) - 0.3) : 0.2 * ((pitch?.grassCover ?? 0.5) - 0.5));
    for (const o of OPENINGS.map((x) => ({ x, v: by(x) })).filter((y) => y.v > WORTH_SAYING).sort((a, b) => b.v - a.v)) {
      const plan = HOW[o.x](p, xi);
      if (!plan || (!seam && (plan.attack === 'pace' || plan.attack === 'swing'))) continue;
      out[p.name] = { plan, opening: o.x, why: SAYS[o.x] };
      break;
    }
  }
  return out;
}
/** Put suggestions into the manager's plans, leaving the rest as they were. */
export const withSuggestions = (plans: PreMatchPlans, from: Record<string, Suggestion>, names = Object.keys(from)): PreMatchPlans =>
  ({ ...plans, batters: { ...plans.batters, ...Object.fromEntries(names.filter((n) => from[n]).map((n) => [n, { ...from[n].plan }])) } });
