// How a team score is written: wickets first as in Australia (3/245), or runs first as in England (245/3).
// The engine and the saves always hold runs first; this only changes what's shown.
export type ScoreOrder = 'wickets' | 'runs';
const KEY = 'cricket-manager-score-order';
let order: ScoreOrder = 'wickets';
try { if (localStorage.getItem(KEY) === 'runs') order = 'runs'; } catch { /* storage unavailable */ }

export const scoreOrder = (): ScoreOrder => order;
/** Remembered on this device. */
export function setScoreOrder(o: ScoreOrder) {
  order = o;
  try { localStorage.setItem(KEY, o); } catch { /* storage unavailable */ }
}

const pair = (runs: number | string, wickets: number | string, by: string) => (order === 'wickets' ? `${wickets}${by}${runs}` : `${runs}${by}${wickets}`);
/** A team score: 3/245, or 245/3. */
export const teamScore = (runs: number | string, wickets: number | string): string => pair(runs, wickets, '/');
/** A passage of play: 3 for 245, or 245 for 3. */
export const teamScoreFor = (runs: number, wickets: number): string => pair(runs, wickets, ' for ');
/** Team scores inside a line the engine wrote ("Victoria 245/3."). Not for bowling figures, which are always wickets first. */
export const scoresIn = (text: string): string => text.replace(/(\d+)\/(\d+)/g, (_, r, w) => teamScore(r, w));
/** One fall of wicket, "123-4 (A Batter, 45.2)". */
export const fallText = (text: string): string => text.replace(/^(\d+)-(\d+)/, (_, r, w) => pair(r, w, '-'));
