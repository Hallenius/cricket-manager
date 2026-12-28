// A light record of every ball of the match being watched: who, where it
// pitched, where it was hit and what came of it. A ball in full is about
// 100 KB; one of these is about 45 bytes, so the whole match fits in the save.
// The replay graphics (wagon wheel, pitch map, partnerships) are drawn from it.
import type { BallRecord } from './over.ts';

/** Names once, then a row of numbers a ball (see `packBall`), in the order they were bowled. */
export interface BallTrack { names: string[]; balls: number[][] }

export interface TrackedBall {
  innings: number;
  label: string;
  bowler: string;
  striker: string;
  nonStriker?: string;
  hand: 'right' | 'left';
  /** Off the bat. */
  runs: number;
  /** Wides, no-balls, byes and leg byes. */
  extras: number;
  /** What the bowler is charged with. */
  conceded: number;
  legal: boolean;
  boundary: 0 | 4 | 6;
  /** Who was out, and whether the bowler gets it. */
  out?: string;
  bowlersWicket: boolean;
  /** Where it pitched: metres from the stumps, and metres across (+y, the off side of a right-hander). Missing for a full toss. */
  pitched?: { length: number; y: number };
  /** Where a scoring shot finished, on the ground (metres). */
  end?: { x: number; y: number };
}

const NONE = -9999;
/** Whole numbers only, and never -0 (which a save can't hold). */
const whole = (v: number) => Math.round(v) + 0;
const LEGAL = 1, LEFT = 2, BOWLERS = 4;

function packBall(names: string[], innings: number, b: BallRecord): number[] {
  const id = (n: string | undefined) => {
    if (n === undefined) return -1;
    const i = names.indexOf(n);
    return i >= 0 ? i : names.push(n) - 1;
  };
  const o = b.outcome, [over, ball] = b.label.split('.').map(Number);
  const pitched = b.delivery.bounces[0];
  const land = pitched && pitched.lengthFromStumpsM >= 0 ? pitched : undefined;
  const s = b.shot.samples;
  const end = o.runs > 0 && s.length ? o.fielding?.at ?? s[s.length - 1].p : undefined;
  const flags = (o.legal ? LEGAL : 0) | (b.strikerHand === 'left' ? LEFT : 0) | (o.wicket && o.wicket.kind !== 'run out' ? BOWLERS : 0);
  return [
    innings, over, ball, id(b.bowler), id(b.striker), id(b.nonStriker), flags, o.runs, o.extras, o.byes ?? 0, o.boundary,
    o.wicket ? id(o.wicket.batter ?? b.striker) : -1,
    land ? whole(land.lengthFromStumpsM * 100) : NONE, land ? whole(land.position.y * 100) : 0,
    // Centimetres on the pitch, tenths of a metre on the ground.
    ...(end ? [whole(end.x * 10), whole(end.y * 10)] : []),
  ];
}

/** The track with an over's balls added (the old one is left as it was). */
export function addToTrack(t: BallTrack | undefined, innings: number, balls: BallRecord[]): BallTrack {
  const names = [...(t?.names ?? [])];
  return { names, balls: [...(t?.balls ?? []), ...balls.map((b) => packBall(names, innings, b))] };
}

function unpack(names: string[], r: number[]): TrackedBall {
  const [innings, over, ball, bowler, striker, nonStriker, flags, runs, extras, byes, boundary, out, length, y, ex, ey] = r;
  return {
    innings, label: `${over}.${ball}`, bowler: names[bowler], striker: names[striker], ...(nonStriker >= 0 ? { nonStriker: names[nonStriker] } : {}),
    hand: flags & LEFT ? 'left' : 'right', runs, extras, conceded: runs + extras - byes, legal: !!(flags & LEGAL), boundary: boundary as 0 | 4 | 6,
    ...(out >= 0 ? { out: names[out] } : {}), bowlersWicket: !!(flags & BOWLERS),
    ...(length !== NONE ? { pitched: { length: length / 100, y: y / 100 } } : {}),
    ...(ex !== undefined ? { end: { x: ex / 10, y: ey / 10 } } : {}),
  };
}

/**
 * The innings up to and including `ball`, or null if the track doesn't have it
 * (a match saved before balls were tracked). A wide shares its label with the
 * ball after it, so the whole row has to match, not just the label.
 */
export function trackedTo(t: BallTrack | undefined, innings: number, ball: BallRecord): TrackedBall[] | null {
  if (!t) return null;
  const names = [...t.names];
  const key = packBall(names, innings, ball).join();
  const at = t.balls.findIndex((r) => r[0] === innings && r.join() === key);
  return at < 0 ? null : t.balls.slice(0, at + 1).filter((r) => r[0] === innings).map((r) => unpack(t.names, r));
}

export interface TrackedStand {
  /** The two batters in the order they came together, with runs off the bat. */
  batters: { name: string; runs: number }[];
  extras: number;
  runs: number;
  balls: number;
  /** Who got out to end it. Missing while it's unbroken (or if one retired hurt). */
  out?: string;
}

/** Every partnership in a run of balls from one innings. */
export function standsIn(balls: TrackedBall[]): TrackedStand[] {
  const out: TrackedStand[] = [];
  let over = true;
  for (const b of balls) {
    const pair = [b.striker, ...(b.nonStriker !== undefined ? [b.nonStriker] : [])];
    let s = out[out.length - 1];
    if (over || !pair.every((n) => s.batters.some((x) => x.name === n))) {
      // Whoever was already in goes first.
      const stayed = s ? pair.filter((n) => s.batters.some((x) => x.name === n)) : [];
      s = { batters: [...stayed, ...pair.filter((n) => !stayed.includes(n))].map((name) => ({ name, runs: 0 })), extras: 0, runs: 0, balls: 0 };
      out.push(s);
    }
    s.batters.find((x) => x.name === b.striker)!.runs += b.runs;
    s.extras += b.extras;
    s.runs += b.runs + b.extras;
    if (b.legal) s.balls++;
    over = b.out !== undefined;
    if (over) s.out = b.out;
  }
  return out;
}
