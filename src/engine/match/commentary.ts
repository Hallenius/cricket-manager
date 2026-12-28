import { BALL, PITCH } from '../physics/constants.ts';
import { lengthZone } from '../physics/delivery.ts';
import type { BallRecord } from './over.ts';
import { SHOTS } from '../batting/shots.ts';
import { describeUmpiring } from './umpires.ts';

const HW = PITCH.stumpsHalfWidth;

const TYPE_WORDS: Record<string, string> = {
  stock: '', outswinger: 'outswinger', inswinger: 'inswinger', legCutter: 'leg cutter', offCutter: 'off cutter',
  yorker: 'yorker', bouncer: 'bouncer', slowerBall: 'slower ball', wobbleSeam: 'wobble seam', crossSeam: 'cross seam',
};

const LENGTH_WORDS: Record<string, string> = {
  'full toss': 'full toss', yorker: 'yorker length', full: 'full', good: 'good length', 'back of a length': 'back of a length', short: 'short',
};

/** Where the ball was, in the batter's terms. */
/** "Smith at cover", or just the position when nobody is named there. */
const who = (f: { fielder?: string; player?: string } | null | undefined) => (!f?.player ? f?.fielder : f.fielder === 'the keeper' ? `${f.player}, the keeper` : f.fielder === 'the bowler' ? `${f.player}, the bowler` : `${f.player} at ${f.fielder}`);

/** How good the catch was; Velcro Hands pluck the hard ones one-handed. */
const catchWords = (f: BallRecord['outcome']['fielding']) => (!f?.difficulty || f.difficulty === 'regulation' ? '' : f.trait === 'velcroHands' ? `, a stunning one-handed ${f.difficulty} catch` : `, ${f.difficulty} catch`);

export function lineWords(r: BallRecord): string {
  const at = r.delivery.atPoppingCrease;
  if (!at) return '';
  const off = r.strikerHand === 'right' ? 1 : -1;
  const lo = off * at.y - HW; // + = outside off
  if (at.z > 1.5) return 'at the head';
  if (at.z > 1.0 && lo < 0.15 && lo > -0.7) return 'at the body';
  if (lo > 0.6) return 'wide outside off';
  if (lo > 0.12) return 'outside off';
  if (lo > BALL.radius) return 'just outside off';
  if (lo > -0.08) return 'on off stump';
  if (lo > -2 * HW + 0.05) return 'on middle';
  if (lo > -2 * HW - 0.04) return 'on leg stump';
  if (lo > -2 * HW - 0.35) return 'on the pads';
  return 'down leg';
}

function movementWords(r: BallRecord): string {
  const off = r.strikerHand === 'right' ? 1 : -1;
  const words: string[] = [];
  const spin = r.delivery.release.speedKph < 110;
  const swing = off * (spin ? r.delivery.air.driftM : r.delivery.air.swingM);
  if (spin && Math.abs(swing) > 0.08) words.push(`drifting ${swing > 0 ? 'away' : 'in'}`);
  else if (!spin && Math.abs(swing) > 0.12) words.push(`${r.delivery.air.regimeAtRelease < -0.05 ? 'reversing' : 'swinging'} ${swing > 0 ? 'away' : 'in'}`);
  const b = r.delivery.bounces[0];
  if (b && !r.delivery.fullToss) {
    const dev = off * b.deviationDeg;
    if (spin) {
      if (Math.abs(dev) > 1.5) words.push(`${Math.abs(dev) > 5 ? 'ripping' : 'turning'} ${dev > 0 ? 'away' : 'back in'}`);
      else words.push('going straight on');
    } else if (Math.abs(dev) > 1.0) words.push(dev > 0 ? 'nipping away off the seam' : 'jagging back in');
    if (b.inCrack) words.push('off a crack');
  }
  return words.join(', ');
}

function deliveryWords(r: BallRecord): string {
  const d = r.delivery;
  const b = d.bounces[0];
  // Lengths are relative to pace: 4.5 m is a good length for a spinner.
  const slow = Math.min(1, Math.max(0.62, d.release.speedKph / 135));
  const zone = d.fullToss || !b ? 'full toss' : lengthZone(b.lengthFromStumpsM / slow);
  const type = r.choice.ball.type === 'stock' || r.choice.ball.type === 'stockSpin' ? '' : (TYPE_WORDS[r.choice.ball.type] ?? r.deliveryName.toLowerCase());
  const parts = [type ? `${type},` : '', LENGTH_WORDS[zone] ?? zone, lineWords(r)].filter(Boolean).join(' ');
  const move = movementWords(r);
  return `${parts}${move ? `, ${move}` : ''} (${d.release.speedKph.toFixed(0)} km/h)`;
}

function shotWords(r: BallRecord): string {
  const pre = [
    r.shot.ownPlan ? 'ignores the plan' : '',
    r.shot.misread ? `misreads the ${r.deliveryName.toLowerCase()}` : '',
    r.shot.rash ? 'the pressure tells' : '',
    feetWords(r),
    r.shot.lostFocus ? 'loses focus against the part-timer and goes after the bowling' : '',
  ].filter(Boolean).join(', ');
  const w = shotCore(r);
  return pre ? `${pre}: ${w}` : w;
}

/** The feet only get a mention when they mattered: a miss, an edge, a wicket. */
function feetWords(r: BallRecord): string {
  const f = r.shot.feet;
  const trouble = r.shot.contact === 'missed' || r.shot.contact.endsWith('edge') || !!r.outcome.wicket;
  if (!f || !trouble || r.shot.contact === 'left alone') return '';
  if (f.stuck) return SHOTS[r.shot.shot!].frontFoot ? 'no real stride' : 'stuck on the crease';
  if (f.early) return 'sets off down the pitch too early';
  return '';
}

function shotCore(r: BallRecord): string {
  const s = r.shot;
  const o = r.outcome;
  if (s.shot === 'leave') return o.wicket?.kind === 'bowled' ? 'shoulders arms' : o.hitBody === 'leg' ? 'pads up, no shot' : 'left alone';
  if (s.shot === 'duck') return o.hitBody ? 'ducks, but it doesn\'t get up as much' : 'ducks underneath it';
  if (s.shot === 'sway') return o.hitBody ? 'tries to sway away' : 'sways out of the way';
  const name = s.label.charAt(0).toLowerCase() + s.label.slice(1);
  if (s.contact === 'missed') return o.hitBody ? `goes for the ${name}, misses` : `plays the ${name} and is beaten`;
  if (s.contact === 'thin edge') return `${name}, ${s.edgeSide > 0 && s.family === 'cross' ? 'top edge' : s.edgeSide < 0 && s.family === 'cross' ? 'bottom edge' : s.edgeSide > 0 ? 'thin outside edge' : 'inside edge'}`;
  if (s.contact === 'thick edge') return `${name}, ${s.family === 'cross' ? (s.edgeSide > 0 ? 'top-edged' : 'bottom-edged') : s.edgeSide > 0 ? 'thick outside edge' : 'thick inside edge'}`;
  if (s.family === 'defence') return s.shot === 'fend' ? 'fends it away' : s.shot === 'digOut' ? 'digs it out' : `solid ${name}`;
  const air = s.carryM > 15 ? ' in the air' : '';
  return `${name}${air} toward ${s.region}`;
}

function outcomeWords(r: BallRecord): string {
  const o = r.outcome;
  const f = o.fielding;
  const parts: string[] = [];
  const ump = o.umpiring ? describeUmpiring(o.umpiring) : '';
  if (o.umpiring?.review?.result === 'overturned') return ump;
  if (o.wicket) {
    const w = o.wicket;
    if (w.kind === 'bowled') parts.push('OUT! Bowled!');
    else if (w.kind === 'played on') parts.push('OUT! Dragged on, bowled!');
    else if (w.kind === 'stumped') parts.push(`OUT! Stumped! Way out of the crease and ${w.player ?? 'the keeper'} whips the bails off.`);
    else if (w.kind === 'run out') parts.push(`${o.runs ? `They take ${o.runs}, then go for another. ` : 'They set off for a run that isn\'t there. '}OUT! Run out! ${w.batter ?? 'The batter'} is short of the crease, ${f?.trait === 'deadeye' ? 'a direct hit' : 'a sharp throw'} from ${who(f)}.`);
    else if (w.kind === 'lbw') parts.push(o.umpiring?.mistake ? 'OUT! Given LBW.' : `OUT! LBW, ${o.lbw?.reason ?? 'plumb'}.`);
    else if (w.kind === 'caught behind') parts.push(`OUT! Caught behind${w.player ? ` by ${w.player}` : ''}${catchWords(f)}.`);
    else parts.push(`OUT! Caught by ${who(f) ?? w.fielder}${catchWords(f)}.`);
    if (ump) parts.push(ump);
    return parts.join(' ');
  }
  if (ump) return `${o.umpiring!.review ? '' : `Big appeal for ${o.umpiring!.kind === 'lbw' ? 'LBW' : 'a catch behind'}, not out. `}${ump}${o.byes ? ` ${o.byes} ${o.byeKind}${o.byes > 1 ? 's' : ''}.` : ''}`;
  if (f?.beat?.length) parts.push(`Just out of reach of ${f.beat[0]}.`);
  if (f?.kind === 'dropped') parts.push(`DROPPED by ${who(f)}! (${Math.round((f.catchChance ?? 0) * 100)}% chance)`);
  if (o.lbw) parts.push(`Appeal for LBW, not out: ${o.lbw.reason}.`);
  else if (o.hitBody === 'head') parts.push('Hit on the helmet!');
  else if (o.hitBody === 'body') parts.push('Takes it on the body.');
  if (o.savedByNoBall) parts.push('It would have been out, but it\'s a no-ball!');
  if (o.boundary === 6) parts.push('SIX!');
  else if (o.boundary === 4) parts.push('FOUR!');
  else if (o.runs > 0) parts.push(`${f?.fumbled ? `Fumbled by ${who(f)}! ` : ''}${o.runs} run${o.runs > 1 ? 's' : ''}${f?.fielder && !f.fumbled ? `, ${f.trait === 'acrobat' ? 'a brilliant diving stop' : 'fielded'} by ${who(f)}` : ''}.`);
  else if (!o.wide) parts.push(f?.fielder && r.shot.family !== 'defence' ? `${f.trait === 'acrobat' ? 'Brilliant diving stop' : 'Stopped'} by ${who(f)}, no run.` : 'No run.');
  if (o.byes) parts.push(o.byes === 4 ? `Runs away for four ${o.byeKind === 'leg bye' ? 'leg byes' : 'byes'}.` : `${o.byes} ${o.byeKind}${o.byes > 1 ? 's' : ''}.`);
  if (o.wide) parts.push('Wide.');
  if (o.noBall) parts.push(o.noBallReason === 'above head height' ? 'No-ball: over head height.' : 'No-ball: overstepped.');
  return parts.join(' ');
}

/** One line of ball-by-ball commentary. */
export function describeBall(r: BallRecord): string {
  const shot = shotWords(r);
  const offPlan = r.choice.offPlan ? `(${r.choice.reason}) ` : '';
  return `${r.label} ${r.bowler} to ${r.striker}: ${offPlan}${deliveryWords(r)}, ${shot}. ${outcomeWords(r)}`;
}
