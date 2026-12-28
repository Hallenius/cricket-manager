/**
 * The news in the Media tab: match recaps, transfer talk and everything else
 * worth a paragraph. None of it depends on holding press conferences.
 *
 * All of it is worked out from the season as it stands (scorecards, offers,
 * contracts, injuries, call-ups, the table), so nothing here is saved and
 * nothing here changes anything. The seed only picks the wording, and who the
 * gossip is about.
 */
import { type Rng, createRng, deriveSeed } from '../physics/rng.ts';
import { INJURIES } from '../match/injury.ts';
import type { InningsSummary } from '../match/match.ts';
import type { Player } from '../players/player.ts';
import { AUS_TEAM } from './nations.ts';
import { contractOf, findAnyone, isFinalYear, leaning, playedShare, teamOf, windowOpen, youthOf } from './contracts.ts';
import { COLLAPSE_WICKETS, fallsOf, standsOf } from './records.ts';
import { pickXI } from './squads.ts';
import { seasonStats } from './stats.ts';
import { type Fixture, type FixtureResult, type Season, STATES, sideOf, table } from './shield.ts';

export interface Recap { fixture: string; title: string; headline: string; text: string; star?: string; /** The manager's own match. */ yours: boolean }
/** offer: there really is one on the table. talk: a fair reading of the facts. gossip: somebody made it up. */
export type RumourKind = 'offer' | 'talk' | 'gossip';
export interface Rumour { kind: RumourKind; playerId: string; text: string; /** One of the manager's players. */ yours: boolean }
export type NewsKind = 'title' | 'preview' | 'table' | 'form' | 'injury' | 'tests' | 'second' | 'signing';
export interface NewsItem { kind: NewsKind; headline: string; text: string }

const pick = <T>(xs: readonly T[], rng: Rng): T => xs[Math.floor(rng.next() * xs.length)];
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const listed = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
/** "Victoria\u2019s", "New South Wales\u2019" */
const of = (side: string) => `${side}\u2019${side.endsWith('s') ? '' : 's'}`;
const yearOf = (s: Season) => s.year ?? 1;
const lastRound = (s: Season) => Math.max(0, ...s.fixtures.filter((f) => f.result).map((f) => f.round));
const newsRng = (s: Season, label: string) => createRng(deriveSeed(s.seed, `news-${yearOf(s)}-${label}`));

// ---------------------------------------------------------------- match recaps
const score = (i: InningsSummary) => (i.wickets >= 10 ? `${i.runs}` : `${i.runs}/${i.wickets}${i.declared ? ' declared' : ''}`);
const topBat = (i: InningsSummary) => Object.entries(i.card).sort((a, b) => b[1].runs - a[1].runs)[0];
const topBowl = (i: InningsSummary) => Object.entries(i.figures).sort((a, b) => b[1].wickets - a[1].wickets || a[1].runs - b[1].runs)[0];

/** The most wickets lost for the fewest runs, if it was a proper collapse. */
function collapse(i: InningsSummary): { wickets: number; runs: number } | undefined {
  const falls = fallsOf(i).map((f) => f.runs);
  let best: { wickets: number; runs: number } | undefined;
  for (let a = 0; a + COLLAPSE_WICKETS - 1 < falls.length; a++) {
    const runs = falls[a + COLLAPSE_WICKETS - 1] - falls[a];
    if (runs <= 45 && (!best || runs < best.runs)) best = { wickets: COLLAPSE_WICKETS, runs };
  }
  return best;
}

/** Who had the best match, and what they did. */
function starOf(r: FixtureResult): string | undefined {
  const all = new Map<string, { name: string; team: number; runs: number[]; hauls: string[]; size: number }>();
  const at = (team: number, name: string) => {
    const key = `${team}|${name}`;
    if (!all.has(key)) all.set(key, { name, team, runs: [], hauls: [], size: team === r.winner ? 15 : 0 });
    return all.get(key)!;
  };
  for (const i of r.innings) {
    for (const [n, c] of Object.entries(i.card)) { const x = at(i.battingTeam, n); x.size += c.runs; if (c.runs >= 30) x.runs.push(c.runs); }
    for (const [n, b] of Object.entries(i.figures)) { const x = at(1 - i.battingTeam, n); x.size += 22 * b.wickets; if (b.wickets >= 2) x.hauls.push(`${b.wickets}/${b.runs}`); }
  }
  const best = [...all.values()].filter((x) => x.runs.length || x.hauls.length).sort((a, b) => b.size - a.size)[0];
  return best && `${best.name} (${[listed(best.runs.map(String)), listed(best.hauls)].filter(Boolean).join(', ')})`;
}

function headline(r: FixtureResult, home: string, away: string, rng: Rng): string {
  if (r.tie) return `${home} and ${away} tie`;
  if (r.winner < 0) return pick([`${home} and ${away} share the honours`, `Stalemate between ${home} and ${away}`, `No splitting ${home} and ${away}`], rng);
  const [w, l] = r.winner === 0 ? [home, away] : [away, home];
  const n = Number(/by (\d+)/.exec(r.text)?.[1] ?? NaN), runs = /run/.test(r.text);
  if (/innings/.test(r.text)) return pick([`${w} crush ${l} by an innings`, `${l} humbled by ${w}`, `${w} need only one innings to beat ${l}`], rng);
  if (runs ? n <= 40 : n <= 3) return pick([`${w} hold their nerve against ${l}`, `${w} edge out ${l} in a thriller`, `Heartbreak for ${l} as ${w} sneak home`], rng);
  if (runs ? n >= 160 : n >= 9) return pick([`${w} thrash ${l}`, `${w} far too strong for ${l}`], rng);
  return pick([`${w} too good for ${l}`, `${w} see off ${l}`, `${w} get the job done against ${l}`], rng);
}

/** One innings in a sentence. */
function firstDig(i: InningsSummary, team: string, opener: boolean, rng: Rng): string {
  const [bat, c] = topBat(i), [bowl, b] = topBowl(i) ?? ['', undefined];
  const start = opener ? `${team} batted first and made ${score(i)}` : `${team} replied with ${score(i)}`;
  const slump = collapse(i);
  const haul = b && b.wickets >= 5 ? `${bowl} took ${b.wickets}/${b.runs}` : '';
  const knock = c.runs >= 100 ? `${bat} ${pick(['made', 'hit', 'scored'], rng)} ${c.runs}` : c.runs >= 50 ? `${bat} top-scored with ${c.runs}` : '';
  const lost = slump ? `${team} lost ${slump.wickets} wickets for ${plural(slump.runs, 'run')}` : '';
  const parts = [knock, haul, lost].filter(Boolean).slice(0, 2);
  return parts.length ? `${start}. ${parts.join(knock ? ', but ' : ' as ')}.` : `${start}.`;
}

/** How it ended. */
function finish(r: FixtureResult, names: [string, string]): string {
  const n = r.innings.length, last = r.innings[n - 1], team = names[last.battingTeam];
  const sum = (t: number) => r.innings.slice(0, -1).filter((i) => i.battingTeam === t).reduce((x, i) => x + i.runs, 0);
  const target = sum(1 - last.battingTeam) - sum(last.battingTeam) + 1;
  const [bat, c] = topBat(last), [bowl, b] = topBowl(last) ?? ['', undefined];
  const won = r.text.replace(' win ', ' won ');
  const chase = n === 4 && target > 0;
  const helped = b && b.wickets >= 4 ? `, ${bowl} taking ${b.wickets}/${b.runs}` : '';
  if (r.tie) return `Set ${target} to win, ${team} were all out with the scores level.`;
  if (r.winner < 0) return chase ? `Set ${target} to win, ${team} were ${score(last)} when time ran out.` : n > 2 ? `${team} were ${score(last)} in their second innings when time ran out.` : 'There was never enough time for a result.';
  if (chase && last.battingTeam === r.winner) return `Chasing ${target}, ${team} got there with ${plural(10 - last.wickets, 'wicket')} in hand${c.runs >= 50 ? `, ${bat} making ${c.runs}${c.out ? '' : ' not out'}` : ''}.`;
  if (chase) return `Set ${target} to win, ${team} were bowled out for ${last.runs}${helped}. ${won}.`;
  return `${last.followingOn ? 'Following on' : 'Batting again'}, ${team} made ${score(last)}${helped}. ${won}.`;
}

export function recapOf(s: Season, f: Fixture): Recap | undefined {
  const r = f.result;
  if (!r) return undefined;
  const names: [string, string] = [sideOf(f.home).name, sideOf(f.away).name];
  const rng = newsRng(s, `recap-${f.id}`);
  const [one, two] = r.innings;
  const text: string[] = [];
  if (one) text.push(firstDig(one, names[one.battingTeam], true, rng));
  if (two && r.innings.length > 2) text.push(firstDig(two, names[two.battingTeam], false, rng));
  const third = r.innings.length === 4 ? r.innings[2] : undefined;
  // The biggest stand, and a big score in the third innings.
  const big = r.innings.slice(0, -1).flatMap((i) => standsOf(i, r.together).map((x) => ({ ...x, team: names[i.battingTeam] }))).filter((x) => x.runs >= 150).sort((a, b) => b.runs - a.runs)[0];
  if (big) text.push(`${big.names[0]} and ${big.names[1]} put on ${big.runs} for ${of(big.team)} ${ordinal(big.wicket)} wicket.`);
  if (third) { const [n, c] = topBat(third); if (c.runs >= 80) text.push(`${n} made ${c.runs} in ${of(names[third.battingTeam])} second innings.`); }
  if (r.innings.length > 1) text.push(finish(r, names));
  return {
    fixture: f.id, title: `${names[0]} v ${names[1]}, ${f.test ? 'Test' : f.final ? 'the final' : `round ${f.round}`}`,
    headline: headline(r, names[0], names[1], rng), text: text.join(' '), star: starOf(r), yours: f.home === s.managed || f.away === s.managed,
  };
}
const ordinal = (n: number) => `${n}${n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`;

/** Every match so far, a round at a time, latest first. Australia's Tests are in a group of their own when the manager has that job. */
export function matchRecaps(s: Season): { title: string; recaps: Recap[] }[] {
  const recaps = (fs: Fixture[]) => fs.map((f) => recapOf(s, f)).filter((x): x is Recap => !!x).sort((a, b) => Number(b.yours) - Number(a.yours));
  const rounds = [...new Set(s.fixtures.filter((f) => f.result).map((f) => f.round))].sort((a, b) => b - a);
  const shield = rounds.map((r) => { const fs = s.fixtures.filter((f) => f.round === r); return { title: fs.some((f) => f.final) ? 'The final' : `Round ${r}`, recaps: recaps(fs) }; });
  const tests = s.managed === AUS_TEAM ? recaps((s.intl?.tests ?? []).filter((f) => f.result).reverse()) : [];
  return tests.length ? [{ title: 'Your Tests', recaps: tests }, ...shield] : shield;
}

// ---------------------------------------------------------------- transfer rumours
/** The talk about who is going where. Offers are real; the rest is labelled for what it is. */
export function transferRumours(s: Season, most = 7): Rumour[] {
  const m = s.market;
  if (!m) return [];
  const open = windowOpen(s), rng = newsRng(s, `rumours-${lastRound(s)}-${m.window?.week ?? 0}`);
  const yours = (id: string) => teamOf(s, id) === s.managed;
  const name = (t: number) => STATES[t].name;
  const out: Rumour[] = [], used = new Set<string>();
  const say = (kind: RumourKind, p: Player, text: string) => { used.add(p.id); out.push({ kind, playerId: p.id, text, yours: yours(p.id) }); };

  // Clubs that have made an offer. The money stays private.
  const rivals = new Map<string, number[]>();
  for (const o of m.offers) if (o.team !== s.managed && o.team !== teamOf(s, o.playerId)) rivals.set(o.playerId, [...(rivals.get(o.playerId) ?? []), o.team]);
  const chased = [...rivals].flatMap(([id, teams]) => { const p = findAnyone(s, id); return p ? [{ p, teams }] : []; })
    .sort((a, b) => Number(yours(b.p.id)) - Number(yours(a.p.id)) || b.p.ca - a.p.ca);
  for (const { p, teams } of chased.slice(0, 4)) {
    const at = teamOf(s, p.id), clubs = listed(teams.map(name)), have = teams.length === 1 ? 'have' : 'have both';
    const who = at < 0 ? `free agent ${p.name}` : `${of(name(at))} ${youthOf(s, p.id) ? 'second XI prospect ' : ''}${p.name}`;
    const l = leaning(s, p);
    const word = l.close ? 'It\u2019s said to be a close call.' : l.team === undefined ? 'Nothing so far has turned their head.' : l.team === at ? 'The word is they\u2019d rather stay.' : `They\u2019re said to be leaning towards ${name(l.team)}.`;
    say('offer', p, `${pick([`${clubs} ${teams.length > 2 ? 'have all' : have} made an offer to ${who}.`, `${clubs} want ${who}, and ${teams.length === 1 ? 'an offer is' : 'offers are'} on the table.`], rng)} ${word}`);
  }
  if (open || s.champion !== undefined) return out;

  // Final-year players nobody has moved for: the unhappy ones first, then the best.
  const free = s.squads.flatMap((q, t) => q.players.filter((p) => isFinalYear(s, p.id) && !rivals.has(p.id) && !m.offers.some((o) => o.playerId === p.id)).map((p) => ({ p, t, share: playedShare(s, t, p) })));
  const benched = lastRound(s) < 3 ? undefined : free.filter((x) => x.share !== null && x.share < 0.35).sort((a, b) => b.p.ca - a.p.ca)[0];
  if (benched) say('talk', benched.p, `${benched.p.name} has hardly played for ${name(benched.t)} this season, and with a contract running out, a move looks likely.`);
  const prize = free.filter((x) => !used.has(x.p.id) && (x.share ?? 1) >= 0.5).sort((a, b) => b.p.ca - a.p.ca).slice(0, 3);
  if (prize.length) { const x = pick(prize, rng); say('talk', x.p, `${x.p.name} is in the last season of a contract with ${name(x.t)}, and hasn\u2019t been offered a new one. Rivals are watching.`); }

  // Gossip: a good player, tied up for longer, linked with somebody. It can't happen this season, and says so.
  const tied = s.squads.flatMap((q, t) => [...q.players].filter((p) => !isFinalYear(s, p.id) && contractOf(s, p.id)).sort((a, b) => b.ca - a.ca).slice(0, 5).map((p) => ({ p, t })));
  if (tied.length) {
    const x = pick(tied, rng), to = pick(STATES.map((_, t) => t).filter((t) => t !== x.t && t !== s.managed), rng), left = contractOf(s, x.p.id)!.until - yearOf(s);
    say('gossip', x.p, `${pick([`${x.p.name} was spotted having coffee in ${CITY[to]}. ${name(to)} say it\u2019s nothing.`, `A podcast claims ${name(to)} dream of signing ${x.p.name}.`, `${x.p.name} has been looking at houses in ${CITY[to]}, or so says a friend of a friend.`], rng)} ${x.p.name.split(' ')[0]} has ${left === 1 ? 'one more season' : `${left} more seasons`} to run at ${name(x.t)} after this one.`);
  }
  return out.slice(0, most);
}
const CITY = ['Sydney', 'Melbourne', 'Brisbane', 'Adelaide', 'Perth', 'Hobart'];

// ---------------------------------------------------------------- everything else
/** The other stories, biggest first. */
export function newsItems(s: Season): NewsItem[] {
  const out: NewsItem[] = [], round = lastRound(s), rows = table(s), name = (t: number) => sideOf(t).name;
  const add = (kind: NewsKind, headline: string, text: string) => out.push({ kind, headline, text });
  const latest = s.fixtures.filter((f) => f.result && f.round === round);

  if (s.champion !== undefined) add('title', `${name(s.champion)} win the Sheffield Shield`, 'The season is over, and players whose contracts have run out are deciding where to go next.');
  // Off-season: last season's winners and the signings.
  if (windowOpen(s)) {
    const past = s.history?.at(-1);
    if (past?.champion !== undefined) add('title', `${name(past.champion)} start as champions`, 'The other five states have the off-season to catch up.');
    const moved = s.market!.moves.filter((x) => (x.kind === 'moved' || x.kind === 'signed') && x.to !== undefined).sort((a, b) => b.ca - a.ca).slice(0, 5);
    for (const x of moved) add('signing', `${x.name} joins ${name(x.to!)}`, `The ${x.age}-year-old leaves ${name(x.from)} and has signed for ${plural(x.years ?? 1, 'season')}. The reason: ${x.why}.`);
  }
  if (!round) {
    // Nothing played: who the papers fancy.
    const strength = s.squads.map((q, t) => ({ t, ca: pickXI(q).players.reduce((n, p) => n + p.ca, 0) })).sort((a, b) => b.ca - a.ca);
    add('preview', `${name(strength[0].t)} tipped for the Shield`, `On paper they have the strongest side in the country, with ${name(strength[1].t)} next. Hardly anyone is tipping ${name(strength[5].t)}.`);
  } else if (s.champion === undefined) {
    const [a, b] = rows, gap = a.points - b.points, low = rows.at(-1)!;
    add('table', gap < 0.005 ? `${name(a.team)} and ${name(b.team)} level at the top` : `${name(a.team)} lead the way`,
      `${gap < 0.005 ? `Only run quotient separates them after round ${round}.` : `They are ${gap.toFixed(2)} points clear of ${name(b.team)} after round ${round}.`}${low.won === 0 && low.played >= 2 ? ` ${name(low.team)} are bottom and still looking for a win.` : ''}`);
    const runs = rows.map((r) => ({ t: r.team, ...streak(s, r.team) })).filter((x) => x.n >= 3).sort((x, y) => y.n - x.n)[0];
    if (runs) add('table', runs.won ? `${name(runs.t)} make it ${runs.n} wins in a row` : `${name(runs.t)} lose ${runs.n} in a row`, runs.won ? 'Nobody has found a way to stop them yet.' : 'Questions are being asked about where the next win comes from.');
  }

  // Who has the runs and the wickets.
  if (round >= 2) {
    const all = [...seasonStats(s).values()].filter((x) => x.team < STATES.length);
    const [b1, b2] = [...all].sort((a, b) => b.bat.runs - a.bat.runs), [w1, w2] = [...all].sort((a, b) => b.bowl.wickets - a.bowl.wickets || a.bowl.runs - b.bowl.runs);
    if (b1?.bat.runs) add('form', `${b1.name} leads the run scorers`, `The ${name(b1.team)} batter has ${b1.bat.runs} runs${b1.bat.hundreds ? `, with ${plural(b1.bat.hundreds, 'hundred')}` : ''}. ${b2.name} (${name(b2.team)}) is next on ${b2.bat.runs}.`);
    if (w1?.bowl.wickets) add('form', `${w1.name} is the leading wicket-taker`, `The ${name(w1.team)} bowler has ${w1.bowl.wickets} at ${w1.bowl.average!.toFixed(1)}. ${w2.name} (${name(w2.team)}) has ${w2.bowl.wickets}.`);
  }

  // Australia: the last Test, and the squad for the next.
  const tests = s.intl?.tests ?? [], test = tests.filter((f) => f.result).at(-1), next = tests.find((f) => !f.result);
  if (s.intl && test) add('tests', `${test.test!.series}: ${test.result!.text}`, `The ${ordinal(test.test!.no)} Test of ${test.test!.of}.`);
  const away = s.intl?.results.filter((x) => x.home !== AUS_TEAM && x.away !== AUS_TEAM).at(-1);
  if (away) add('tests', `${name(away.home)} v ${name(away.away)}: ${away.text}`, 'The latest Test from overseas.');
  if (s.intl && next && s.champion === undefined && s.intl.callUps.length) {
    const from = STATES.map((_, t) => ({ t, names: s.squads[t].players.filter((p) => s.intl!.callUps.includes(p.id)).map((p) => p.name) })).filter((x) => x.names.length).sort((a, b) => b.names.length - a.names.length);
    const mine = from.find((x) => x.t === s.managed);
    if (from[0]) add('tests', 'Who is in the frame for Australia', `${name(from[0].t)} have the most players in the selectors\u2019 plans, with ${from[0].names.length}.${mine ? ` From ${name(mine.t)}: ${listed(mine.names)}.` : s.managed < STATES.length ? ` There is nobody from ${name(s.managed)}.` : ''}`);
  }

  // Who got hurt in the latest round, worst first.
  const hurt = latest.flatMap((f) => (f.result!.injuries ?? []).map((x) => ({ ...x, side: x.team === 0 ? f.home : f.away }))).filter((x) => x.days >= 14).sort((a, b) => Number(b.side === s.managed) - Number(a.side === s.managed) || b.days - a.days);
  for (const x of hurt.slice(0, 3)) add('injury', `${x.name} ${x.days >= 100 ? 'out for months' : 'sidelined'}`, `The ${name(x.side)} player has ${ailment(INJURIES[x.injury].label)} and is expected to miss about ${plural(Math.round(x.days / 7), 'week')}.`);

  // A youngster making a case in the second XIs.
  const kids = (s.second?.sides ?? []).flatMap((q, t) => q.players.map((p) => ({ p, t, st: q.stats[p.id] }))).filter((x) => x.st && x.st.matches >= 2);
  const kid = kids.map((x) => ({ ...x, size: x.st.runs + 20 * x.st.wickets })).sort((a, b) => b.size - a.size)[0];
  if (kid) {
    const did = [kid.st.runs >= 80 ? `${kid.st.runs} runs` : '', kid.st.wickets >= 5 ? plural(kid.st.wickets, 'wicket') : ''].filter(Boolean);
    if (did.length) add('second', `${kid.p.name} knocking on the door`, `The ${kid.p.age}-year-old has ${listed(did)} in ${plural(kid.st.matches, 'match').replace('matchs', 'matches')} for ${of(name(kid.t))} second XI.`);
  }
  return out;
}

/** "a side strain", "an ankle injury", "bruised ribs" */
const ailment = (label: string) => (/soreness|ribs|concussion/.test(label) ? label : `${/^[aeiou]/.test(label) ? 'an' : 'a'} ${label}`);

/** A side's run of wins or defeats up to now. */
function streak(s: Season, team: number): { n: number; won: boolean } {
  const res = s.fixtures.filter((f) => f.result && !f.final && (f.home === team || f.away === team)).sort((a, b) => b.round - a.round).map((f) => (f.result!.winner < 0 ? 0 : f.result!.winner === (f.home === team ? 0 : 1) ? 1 : -1));
  const n = res.findIndex((x) => x !== res[0]);
  return res[0] ? { n: n < 0 ? res.length : n, won: res[0] === 1 } : { n: 0, won: false };
}
