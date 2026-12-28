// The TV-style graphics shown over a replay: the batter's wagon wheel, the
// bowler's pitch map and the innings' partnerships, each as things stood at the
// ball being replayed. Plain functions from the ball track to HTML, tested; the
// match centre decides when to show them. They wear the score bar's colours.
import { BATTER_STUMPS_X, ROUND_ROPE, standsIn, trackedTo, type BallRecord, type BallTrack, type Rope, type TrackedBall, type TrackedStand } from '../src/engine/index.ts';
import { esc } from './charts.ts';

export type Graphic = 'wheel' | 'pitch' | 'stands';
export const GRAPHICS: Record<Graphic, string> = { wheel: 'Wagon wheel', pitch: 'Pitch map', stands: 'Partnerships' };

/** Wagon wheel colours by runs: 1 white, 2 sky blue, 3 green, 4 gold, 6 pink. */
export const RUN_COLOURS: Record<number, string> = { 1: '#f3f1e8', 2: '#7cc4ff', 3: '#7fd69a', 4: '#ffd34d', 5: '#ffd34d', 6: '#ff6b9a' };
const runColour = (runs: number) => RUN_COLOURS[Math.min(runs, 6)] ?? RUN_COLOURS[1];

export interface GraphicContext {
  /** The innings up to the ball being shown (the ball itself last, unless `current` is false). */
  balls: TrackedBall[];
  /** The ball being replayed: it picks the batter and the bowler. */
  ball: TrackedBall;
  /** Whether the ball itself counts yet (not before a highlight has got to the moment). */
  current: boolean;
  rope?: Rope;
  teams: { batting: Side; bowling: Side };
}
export interface Side { short: string; colour: string }

/** What a replay's graphics are drawn from, or null if this ball wasn't tracked. */
export function graphicContext(track: BallTrack | undefined, innings: number, ball: BallRecord, current: boolean, rest: Pick<GraphicContext, 'rope' | 'teams'>): GraphicContext | null {
  const all = trackedTo(track, innings, ball);
  return all && { balls: current ? all : all.slice(0, -1), ball: all[all.length - 1], current, ...rest };
}

/** A stand this big is the story when it's broken. */
const BIG_STAND = 30;

/** Which graphic a TV director would cut to after this ball. */
export function graphicFor(c: GraphicContext): Graphic {
  const { ball } = c;
  if (ball.out !== undefined) {
    const broken = standsIn(c.balls).pop();
    // The pitch map says nothing about a run-out.
    return !ball.bowlersWicket || (broken && broken.runs >= BIG_STAND) ? 'stands' : 'pitch';
  }
  return ball.runs > 0 ? 'wheel' : 'pitch';
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const pct = (n: number, of: number) => `${Math.round((100 * n) / of)}%`;
const surname = (n: string) => n.split(' ').pop()!;
const f1 = (n: number) => n.toFixed(1);
const oversOf = (balls: number) => `${Math.floor(balls / 6)}${balls % 6 ? `.${balls % 6}` : ''}`;

/** Older saves have the innings from part-way through: say so rather than pass it off as the lot. */
const since = (c: GraphicContext) => {
  const [over, ball] = (c.balls[0] ?? c.ball).label.split('.').map(Number);
  return over > 0 || ball > 1 ? `, since over ${over + 1}` : '';
};

function frame(kind: Graphic, side: Side, who: string, body: string, facts: string[]): string {
  const strip = facts.filter(Boolean);
  return `<section class="tv tv-${kind}" style="--team:${esc(side.colour)}" aria-label="${GRAPHICS[kind]}: ${esc(who)}">
    <header><span class="tvcrest" aria-hidden="true">${esc(side.short)}</span><div><h3>${GRAPHICS[kind]}</h3><p>${esc(who)}</p></div></header>
    <div class="tvbody">${body}</div>${strip.length ? `<footer>${strip.map((f) => `<span>${esc(f)}</span>`).join('')}</footer>` : ''}</section>`;
}
const cells = (list: [string, string | number][]) => `<div class="tvcells">${list.map(([k, v]) => `<span><small>${k}</small>${v}</span>`).join('')}</div>`;
const keyRow = (colour: string, label: string, n: number, ring = false) => `<li><i style="${ring ? `box-shadow:inset 0 0 0 2px ${colour}` : `background:${colour}`}"></i>${label}<b>${n}</b></li>`;

/* ------------------------------------------------------------ wagon wheel */

export function wheelHtml(c: GraphicContext): string {
  const name = c.ball.striker, rope = c.rope ?? ROUND_ROPE;
  const faced = c.balls.filter((b) => b.striker === name);
  const shots = faced.filter((b) => b.runs > 0 && b.end);
  const runs = faced.reduce((n, b) => n + b.runs, 0), legal = faced.filter((b) => b.legal).length;
  // From above with the batter's end at the bottom, like The ground: the off side is on the right for a right-hander.
  const mid = BATTER_STUMPS_X / 2, pad = 3;
  const w = rope.square + pad, h = rope.straight + pad;
  const at = (x: number, y: number): [number, number] => {
    const sx = y, sy = x - mid;
    // Fours are picked up a little past the rope: stop the line on it.
    const k = Math.max(1, Math.hypot(sx / rope.square, sy / rope.straight));
    return [sx / k, sy / k];
  };
  const [bx, by] = at(BATTER_STUMPS_X - 1.2, 0);
  const last = c.current ? shots[shots.length - 1] : undefined;
  const newest = last && last === c.ball ? last : undefined;
  const line = (b: TrackedBall) => {
    const [x, y] = at(b.end!.x, b.end!.y), now = b === newest;
    return `<line x1="${f1(bx)}" y1="${f1(by)}" x2="${f1(x)}" y2="${f1(y)}" stroke="${runColour(b.runs)}" stroke-width="${now ? 1.9 : b.runs >= 4 ? 1.1 : 0.75}"${now ? ' class="now" pathLength="1"' : newest ? ' opacity=".62"' : ''}/>${now ? `<circle class="nowdot" cx="${f1(x)}" cy="${f1(y)}" r="2.4" fill="${runColour(b.runs)}"/>` : ''}`;
  };
  // Runs each side of the wicket, by where the ball went.
  const right = c.ball.hand === 'right';
  const off = shots.filter((b) => (right ? b.end!.y : -b.end!.y) > 0).reduce((n, b) => n + b.runs, 0);
  const all = shots.reduce((n, b) => n + b.runs, 0);
  const svg = `<svg viewBox="${f1(-w)} ${f1(-h)} ${f1(2 * w)} ${f1(2 * h)}" role="img" aria-label="${esc(`${plural(shots.length, 'scoring shot')}${all ? `, ${pct(off, all)} of the runs on the off side` : ''}`)}">
    <ellipse rx="${rope.square}" ry="${rope.straight}" fill="#2c6b41" stroke="#f7f2e4" stroke-width=".9"/>
    <circle r="27.4" fill="#34784a" stroke="#f7f2e4" stroke-opacity=".35" stroke-width=".5" stroke-dasharray="2 2"/>
    <rect x="-1.8" y="${-mid - 1.5}" width="3.6" height="${2 * mid + 3}" rx=".6" fill="#cdb67f"/>
    <g stroke-linecap="round">${shots.filter((b) => b !== newest).map(line).join('')}${newest ? line(newest) : ''}</g>
    <g class="tvside"><text x="${f1(1 - w)}" y="${f1(h - 2)}">${right ? 'LEG' : 'OFF'}</text><text x="${f1(w - 1)}" y="${f1(h - 2)}" text-anchor="end">${right ? 'OFF' : 'LEG'}</text></g></svg>`;
  const by4 = [[1, '1s'], [2, '2s'], [3, '3s'], [4, '4s'], [6, '6s']] as const;
  const key = by4.map(([r, l]) => keyRow(runColour(r), l, faced.filter((b) => (r === 4 ? b.runs === 4 || b.runs === 5 : b.runs === r)).length)).join('');
  return frame('wheel', c.teams.batting, name + since(c), `${svg}<div class="tvstats">${cells([['Runs', runs], ['Balls', legal], ['SR', legal ? ((100 * runs) / legal).toFixed(0) : '-']])}<ul class="tvkey">${key}</ul></div>`,
    [all ? `Off side ${pct(off, all)}` : 'Yet to score', all ? `Leg side ${pct(all - off, all)}` : '']);
}

/* ------------------------------------------------------------ pitch map */

const ZONES: [string, number, number][] = [['Yorker', 0, 2], ['Full', 2, 5], ['Good', 5, 8], ['Back', 8, 10], ['Short', 10, 13.5]];
const FAR = 13.5, HALF = 1.525;
/** From behind the bowler's arm: further from the stumps is nearer the camera, so lower and bigger. */
const EYE = 40;
const depth = (length: number) => 1 / (EYE - length);
const [D0, D1] = [depth(-1.2), depth(FAR)];
export function pitchPoint(length: number, y: number): [number, number] {
  const d = depth(Math.min(FAR - 0.2, length));
  return [100 - y * 1.7 * 700 * d, 8 + (206 * (d - D0)) / (D1 - D0)];
}

export function pitchHtml(c: GraphicContext): string {
  const { bowler, hand } = c.ball;
  const mine = c.balls.filter((b) => b.bowler === bowler);
  const to = mine.filter((b) => b.hand === hand);
  const seen = to.filter((b) => b.pitched);
  const kind = (b: TrackedBall) => (b.bowlersWicket ? 3 : b.boundary ? 2 : b.runs ? 1 : 0);
  const COLOUR = ['#f3f1e8', '#7cc4ff', '#ffd34d', '#ff4b55'];
  const quad = (a: number, b: number, half: number) => [pitchPoint(a, half), pitchPoint(a, -half), pitchPoint(b, -half), pitchPoint(b, half)].map((p) => p.map(f1).join()).join(' ');
  const newest = c.current && c.ball.pitched ? c.ball : undefined;
  const dot = (b: TrackedBall) => {
    const [x, y] = pitchPoint(b.pitched!.length, Math.max(-2, Math.min(2, b.pitched!.y))), k = kind(b), now = b === newest;
    return `${now ? `<circle class="ping" cx="${f1(x)}" cy="${f1(y)}" r="8" fill="none" stroke="${COLOUR[k]}" stroke-width="1.6"/>` : ''}<circle cx="${f1(x)}" cy="${f1(y)}" r="${now ? 4.6 : k === 3 ? 4 : 3}" fill="${COLOUR[k]}" stroke="#121c27" stroke-width=".8"/>`;
  };
  // Wickets are drawn last so nothing hides them, then the ball itself.
  const order = seen.filter((b) => b !== newest).sort((a, b) => Number(kind(a) === 3) - Number(kind(b) === 3));
  const stump = (y: number) => { const [x, sy] = pitchPoint(0, y); return `<rect x="${f1(x - 0.9)}" y="${f1(sy - 15)}" width="1.8" height="15" fill="#f7f2e4"/>`; };
  const inZone = (a: number, b: number) => seen.filter((x) => x.pitched!.length >= a && x.pitched!.length < (b === FAR ? 99 : b)).length;
  const crease = pitchPoint(1.22, HALF), crease2 = pitchPoint(1.22, -HALF);
  const right = hand === 'right';
  const svg = `<svg viewBox="0 0 200 216" role="img" aria-label="${esc(`Where ${plural(seen.length, 'ball')} pitched: ${ZONES.map(([n, a, b]) => `${n.toLowerCase()} ${inZone(a, b)}`).join(', ')}`)}">
    <rect width="200" height="216" fill="#2c6b41"/>
    ${ZONES.map(([n, a, b], i) => {
      const [, ya] = pitchPoint(a, 0), [, yb] = pitchPoint(b, 0);
      return `<polygon points="${quad(i ? a : -1.2, b, HALF)}" fill="${n === 'Good' ? '#dcc994' : i % 2 ? '#c4ac74' : '#cdb67f'}"/><text class="tvzone" x="196" y="${f1((Math.max(ya, 12) + yb) / 2 + 3)}" text-anchor="end">${n.toUpperCase()}</text>`;
    }).join('')}
    <line x1="${f1(crease[0])}" y1="${f1(crease[1])}" x2="${f1(crease2[0])}" y2="${f1(crease2[1])}" stroke="#fff" stroke-width="1.2"/>
    ${[-0.1, 0, 0.1].map(stump).join('')}
    ${order.map(dot).join('')}${newest ? dot(newest) : ''}
    <g class="tvside"><text x="5" y="209">${right ? 'OFF' : 'LEG'}</text><text x="195" y="209" text-anchor="end">${right ? 'LEG' : 'OFF'}</text></g></svg>`;
  const runs = to.reduce((n, b) => n + b.conceded, 0), wkts = to.filter((b) => b.bowlersWicket).length;
  const key = ['Dot', 'Runs', 'Boundary', 'Wicket'].map((l, i) => keyRow(COLOUR[i], l, to.filter((b) => kind(b) === i).length)).join('');
  const good = inZone(5, 8);
  return frame('pitch', c.teams.bowling, `${bowler} to ${right ? 'right' : 'left'}-handers${since(c)}`,
    `${svg}<div class="tvstats">${cells([['Balls', to.filter((b) => b.legal).length], ['Runs', runs], ['Wkts', wkts]])}<ul class="tvkey">${key}</ul></div>`,
    [seen.length ? `Good length ${pct(good, seen.length)}` : 'First ball to them']);
}

/* ------------------------------------------------------------ partnerships */

const NTH = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th'];

export function standsHtml(c: GraphicContext): string {
  const stands = standsIn(c.balls), most = Math.max(1, ...stands.map((s) => s.runs));
  // Numbered by wicket only when the innings is there from the start.
  const whole = !since(c);
  let down = 0;
  const row = (s: TrackedStand, i: number) => {
    const [a, b] = s.batters, wide = (n: number) => `${((100 * n) / most).toFixed(1)}%`;
    const now = i === stands.length - 1;
    const label = whole ? NTH[down] ?? '' : '';
    if (s.out !== undefined) down++;
    const who = (x: typeof a | undefined) => (x ? `${esc(surname(x.name))} <b>${x.runs}</b>` : '');
    return `<li${now ? ' class="now"' : ''} title="${esc(`${s.batters.map((x) => `${x.name} ${x.runs}`).join(', ')}, extras ${s.extras}`)}"><span class="tvnth">${label}</span>
      <div class="tvpair"><span class="p1">${who(a)}</span><span class="p2">${who(b)}</span></div><b class="tvruns">${s.runs}${s.out === undefined ? '*' : ''}<small>(${s.balls})</small></b>
      <div class="tvbar"><i style="width:${wide(a.runs)}"></i><i class="x" style="width:${wide(s.extras)}"></i><i class="b" style="width:${wide(b?.runs ?? 0)}"></i></div></li>`;
  };
  const best = stands.reduce<TrackedStand | undefined>((m, s) => (!m || s.runs > m.runs ? s : m), undefined);
  const cur = stands[stands.length - 1];
  const body = stands.length ? `<ol class="tvstands">${stands.map(row).join('')}</ol>` : '<p>No partnership yet.</p>';
  return frame('stands', c.teams.batting, since(c) ? `This innings${since(c)}` : 'This innings', body,
    [cur ? `${cur.out === undefined ? 'Current' : 'Broken'}: ${cur.runs} in ${oversOf(cur.balls)} overs` : '', best && stands.length > 1 ? `Best: ${best.runs}` : '']);
}

export const graphicHtml = (kind: Graphic, c: GraphicContext): string => ({ wheel: wheelHtml, pitch: pitchHtml, stands: standsHtml })[kind](c);
