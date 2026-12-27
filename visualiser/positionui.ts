import {
  BAT_SPOTS, BAT_SPOT_KEYS, BOWL_SPOTS, BOWL_SPOT_KEYS, type BatSpot, type BowlSpot, type Player,
  batLift, batSpotAt, bowlLift, familiarityWord, liftAt, naturalBatSpot, naturalBowlSpot, positionsOf, preferredBat, preferredBowl,
} from '../src/engine/index.ts';

const pct = (x: number) => Math.round(x * 100);

/** The Preferred position section of a player's profile. */
export function positionsHtml(p: Player): string {
  const known = positionsOf(p);
  const section = <K extends string>(title: string, spots: Record<K, { label: string }>, keys: K[], pref: K, natural: K, fam: Partial<Record<K, number>>, lift: number) => {
    const shown = keys.filter((k) => k === pref || k === natural || (fam[k] ?? 0) >= 0.05);
    return `<div class="partners spots"><h3>${title}: <span class="trait">${spots[pref].label}</span></h3>
      ${shown.map((k) => { const f = fam[k] ?? 0; return `<div><span>${k === pref ? `<b>${spots[k].label}</b>` : spots[k].label}</span><span class="energy" title="Familiarity ${pct(f)}%"><i style="width:${pct(f)}%"></i></span><span class="muted">${familiarityWord(f)}${k === natural ? ', suits their game best' : ''}</span></div>`; }).join('')}
      <p class="muted small">Starts with +${pct(lift)}% confidence there.</p></div>`;
  };
  const bowl = preferredBowl(p);
  return `<div class="spotgrid">${section<BatSpot>('Prefers to bat', BAT_SPOTS, BAT_SPOT_KEYS, preferredBat(p), naturalBatSpot(p), known.bat, batLift(p).by)}${bowl ? section<BowlSpot>('Prefers to bowl', BOWL_SPOTS, BOWL_SPOT_KEYS, bowl, naturalBowlSpot(p), known.bowl, bowlLift(p)!.by) : ''}</div>`;
}

/** One line for a team sheet: where they like to bat and bowl, ticked when `place` (1-11) is their batting spot. */
export function prefersLine(p: Player, place?: number): string {
  const bat = preferredBat(p), bowl = preferredBowl(p);
  const home = place !== undefined && batSpotAt(place) === bat;
  const tip = home ? ` title="In their preferred position: +${pct(liftAt(batLift(p), place!))}% starting confidence"` : '';
  return `<span class="prefers"${tip}>Prefers <span class="${home ? 'inspot' : ''}">${BAT_SPOTS[bat].short}${home ? ' \u2713' : ''}</span>${bowl && p.role.kind !== 'batter' ? ` &middot; ${BOWL_SPOTS[bowl].short}` : ''}</span>`;
}
