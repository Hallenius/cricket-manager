import { labelFielder } from './fieldlabel.ts';
import { teamScore } from './scores.ts';
import {
  BATTER_POPPING_X, BATTER_STUMPS_X, BOWLER_POPPING_X, DELIVERY_PRESETS, PACE_DELIVERY_LABELS, PITCH, PITCH_PRESETS,
  LENGTH_PLANS, SAMPLE_BATTERS, SAMPLE_BOWLERS, playDrive, playShot, type ShotResult, type MockBatter,
  BOWLING_STRATEGIES, renameOldPlans, FIELDS, FRESH, placeField, simulateOver, BOWLER_STYLE_LABELS, MENTAL_KEYS, MENTAL_LABELS, DEFAULT_MENTAL, deliveryLabel,
  deliveryTypesFor, newWear, suggestStrategy, APPROACH_LABELS, type BattingApproach, type Tempo, type Stance, positionName, fieldWarnings, resolveField, strategiesFor, styleLabel, isSpin, PACE_ATTRS, WRIST_ATTRS, FINGER_ATTRS,
  type BowlerStyle, type DeliveryType, type FieldChoice, type FieldName, type FielderSpot, type MentalAttributes, type BallRecord, type Fielder, type Intent, type InningsState, type OverResult, ballAfterOvers, bowlerTopSpeedKph, chooseTarget, drainForDelivery, recover, createPitch, defaultTarget, planDelivery, simulateDelivery, v3,
  type BallBrand, type Bowler, type DeliveryInput, type DeliveryResult, type PaceDeliveryType, type PlannedDelivery,
  type Pitch, type PhysicalAttributes, type TechnicalAttributes, type Vec3, type Weather,
} from '../src/engine/index.ts';

// ---------------------------------------------------------------- state
// Lateral values in the UI are relative to the batter: + = toward their OFF side.
interface State {
  mode: 'bowler' | 'manual' | 'over';
  batter: 'right' | 'left';
  arm: 'right' | 'left';
  wicket: 'over' | 'around';
  // bowler mode
  bowlerPreset: string;
  heightM: number;
  attr: TechnicalAttributes;
  phys: PhysicalAttributes;
  energy: number;
  // mock batter
  batOn: 'on' | 'drives' | 'off';
  intent: Intent;
  approach: BattingApproach | 'target';
  targetRR: number;
  tempoThis: BattingApproach | 'same';
  tempoOther: BattingApproach | 'same';
  otherBowler: string;
  simOvers: number;
  batTechnique: number;
  strategy: string;
  nonStriker: string;
  batterPreset: string;
  batSkill: number; batPower: number; batHeight: number;
  dtype: DeliveryType;
  style: BowlerStyle;
  ment: MentalAttributes;
  batMent: MentalAttributes;
  batFootwork: number;
  batStance: Stance;
  managerStance: Stance | 'own';
  wear: 'on' | 'off';
  fieldMode: string;
  customField: FielderSpot[] | null;
  capLeadership: number;
  capTactical: number;
  capDecisions: number;
  plan: string;
  // shared target
  lengthM: number; lineOff: number;
  // manual mode
  preset: string;
  speedKph: number; relHeight: number; relDist: number;
  backRps: number; turnRps: number; sideRps: number;
  seamAngle: number; seamTilt: number; stability: number; shiny: 'off' | 'leg';
  // ball, pitch, weather
  brand: BallBrand; overs: number; polishing: number;
  pitchPreset: string;
  hardness: number; moisture: number; grassCover: number; dustiness: number; cracking: number;
  unevenness: number; day: number; rightArmFootmarks: number; leftArmFootmarks: number; pitchSeed: number;
  temperatureC: number; humidity: number; pressureHpa: number; cloudCover: number; windSpeedMs: number; windToDeg: number;
  seed: number;
}

/** Presets are written for a right-arm bowler to a right-hander, where +y is the off side. */
function fromPreset(name: string, s: State): State {
  const d = DELIVERY_PRESETS[name];
  return {
    ...s, preset: name, speedKph: d.speedKph, relHeight: d.release.z, relDist: Math.abs(d.release.y),
    arm: 'right', wicket: d.release.y >= 0 ? 'over' : 'around',
    lengthM: d.target!.lengthM, lineOff: d.target!.lineM,
    backRps: d.spin.backRps, turnRps: d.spin.turnRps, sideRps: d.spin.sideRps,
    seamAngle: d.seam.angleDeg, seamTilt: d.seam.tiltDeg, stability: d.seam.stability,
    shiny: d.seam.shinySide === 'left' ? 'off' : 'leg',
    overs: name.includes('old ball') ? 55 : name.includes('new ball') ? 0 : s.overs,
  };
}
function fromPitch(name: string, s: State): State {
  const { seed, ...p } = PITCH_PRESETS[name];
  return { ...s, pitchPreset: name, ...p, pitchSeed: seed };
}
function fromBowler(name: string, s: State): State {
  const b = SAMPLE_BOWLERS.find((x) => x.name === name)!;
  const style = b.style ?? 'fastMedium';
  const types = deliveryTypesFor(style);
  const strategy = BOWLING_STRATEGIES[s.strategy]?.styles.includes(style) ? s.strategy : strategiesFor(b)[0].name;
  const next = { ...s, bowlerPreset: name, arm: b.arm, style, heightM: b.heightM, attr: { ...b.technical }, phys: { ...b.physical }, ment: { ...DEFAULT_MENTAL, ...b.mental }, strategy };
  return types.includes(s.dtype) ? next : fromType(types[0], next);
}
function fromType(t: DeliveryType, s: State): State {
  const d = defaultTarget(t);
  return { ...s, dtype: t, lengthM: d.lengthM, lineOff: d.lineOffM };
}

let S: State = fromType('outswinger', fromBowler('Swing bowler', fromPitch('Balanced (day 1)', fromPreset('Outswinger (new ball)', {
  mode: 'over', energy: 1, batOn: 'on', intent: 'survive', approach: 'natural', targetRR: 3, tempoThis: 'same', tempoOther: 'same', otherBowler: 'Off spinner', simOvers: 10, batTechnique: 18, strategy: 'Swing set-up (away, away, in)', nonStriker: 'Gritty opener',
  style: 'fastMedium', ment: { ...DEFAULT_MENTAL }, batMent: { ...DEFAULT_MENTAL, ...SAMPLE_BATTERS[0].mental }, batFootwork: 18, batStance: 'balanced', managerStance: 'own', wear: 'on',
  fieldMode: 'captain', customField: null, capLeadership: 14, capTactical: 14, capDecisions: 13, batterPreset: 'Elite stroke-maker', batSkill: 18, batPower: 15, batHeight: 1.8, batter: 'right', plan: 'Test match: good length', brand: 'Dukes', overs: 0, polishing: 0.7, temperatureC: 18, humidity: 0.7, pressureHpa: 1013,
  cloudCover: 0.6, windSpeedMs: 2, windToDeg: 60, seed: 1,
} as State))));

// ---------------------------------------------------------------- controls
type Num = { [K in keyof State]: State[K] extends number ? K : never }[keyof State];
type Spec = [string, string, number, number, number, (v: number) => string];
const f1 = (v: number) => v.toFixed(1);
const f2 = (v: number) => v.toFixed(2);
const f0 = (v: number) => v.toFixed(0);
const pct = (v: number) => `${Math.round(v * 100)}%`;
const opts = (list: [string, string][]) => list.map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
const sel = (id: string, label: string, list: [string, string][]) =>
  `<div class="sel"><label for="${id}">${label}</label><select id="${id}">${opts(list)}</select></div>`;

const ATTRS: [keyof TechnicalAttributes, string][] = [
  ['control', 'Control'], ['pace', 'Pace'], ['bounce', 'Bounce'], ['seam', 'Seam'],
  ['yorker', 'Yorker'], ['bouncer', 'Bouncer'], ['outswing', 'Outswing'], ['inswing', 'Inswing'],
  ['legCutter', 'Leg cutter'], ['offCutter', 'Off cutter'], ['slowerBall', 'Slower ball'],
  ['spin', 'Spin'], ['flight', 'Flight'],
  ['legBreak', 'Leg break'], ['wrongUn', "Wrong'un"], ['slider', 'Slider'],
  ['offBreak', 'Off break'], ['doosra', 'Doosra'], ['armBall', 'Arm ball'], ['topSpinner', 'Top spinner'],
];

const GROUPS: Record<string, { selects: string; sliders: Spec[] }> = {
  over: {
    selects: sel('strategy', 'Bowling strategy (for this bowler type)', Object.keys(BOWLING_STRATEGIES).map((k) => [k, k] as [string, string]))
      + '<p class="note" id="stratNote"></p>'
      + sel('otherBowler', 'Bowler at the other end (bowls alternate overs, own plan)', [['none', 'Nobody: one bowler bowls every over'], ...SAMPLE_BOWLERS.map((b) => [b.name, b.name] as [string, string])]),
    sliders: [],
  },
  field: {
    selects: sel('fieldMode', 'Field set by', [['captain', 'The captain (from Tactical awareness)'], ...Object.keys(FIELDS).map((k) => [k, `Preset: ${k}`] as [string, string]), ['custom', 'Custom (drag fielders on the ground view)']])
      + '<p class="note" id="fieldNote"></p><p class="note">Drag any fielder on the ground view to move them; they take the name of the nearest position. The keeper and bowler stay put.</p>',
    sliders: [
      ['capTactical', 'Captain\'s Tactical awareness', 1, 20, 1, f0],
      ['capLeadership', 'Captain\'s Leadership', 1, 20, 1, f0],
      ['capDecisions', 'Captain\'s Decisions', 1, 20, 1, f0],
    ],
  },
  setup: {
    selects: sel('mode', 'Mode', [['over', 'Watch an over'], ['bowler', 'Bowler attributes (one ball)'], ['manual', 'Manual physics (one ball)']])
      + sel('batter', 'Batter', [['right', 'Right-handed'], ['left', 'Left-handed']])
      + sel('arm', 'Bowling arm', [['right', 'Right-arm'], ['left', 'Left-arm']])
      + sel('wicket', 'Wicket', [['over', 'Over the wicket'], ['around', 'Around the wicket']]),
    sliders: [
      ['lengthM', 'Target length from stumps (m)', -1, 15, 0.1, f1],
      ['lineOff', 'Target line (m, + = toward off)', -1, 1, 0.01, f2],
    ],
  },
  bowler: {
    selects: sel('bowlerPreset', 'Bowler (made-up examples)', SAMPLE_BOWLERS.map((b) => [b.name, b.name]))
      + sel('style', 'Bowler type', Object.entries(BOWLER_STYLE_LABELS) as [string, string][])
      + sel('dtype', 'Delivery', [])
      + sel('plan', 'Length plan (stock balls, swing, seam and cutters)', [['fixed', 'Fixed target (set-up sliders)'], ...Object.keys(LENGTH_PLANS).map((k) => [k, k] as [string, string])])
      + '<p class="note" id="paceNote"></p>',
    sliders: [
      ['heightM', 'Height (m)', 1.6, 2.1, 0.01, f2],
      ...ATTRS.map(([k, l]) => [`attr.${k}`, l, 1, 20, 1, f0] as Spec),
      ['phys.runningSpeed', 'Running speed (physical)', 1, 20, 1, f0],
      ['phys.strength', 'Strength (physical)', 1, 20, 1, f0],
      ['phys.stamina', 'Stamina (physical)', 1, 20, 1, f0],
      ...MENTAL_KEYS.map((k) => [`ment.${k}`, `${MENTAL_LABELS[k]} (mental)`, 1, 20, 1, f0] as Spec),
      ['energy', 'Current energy (1 = fresh)', 0, 1, 0.01, pct],
    ],
  },
  batting: {
    selects: sel('batOn', 'Batter', [['on', 'Picks from the full shot set'], ['drives', 'Drives at every ball'], ['off', 'No batter']])
      + sel('approach', 'Batting approach (manager)', [...(Object.keys(APPROACH_LABELS) as BattingApproach[]).map((k) => [k, APPROACH_LABELS[k]] as [string, string]), ['target', 'Target run rate (set below)']])
      + '<div id="tempoWrap">' + sel('tempoThis', 'Approach to the bowler set up above', [['same', 'Same as the general approach'], ...(Object.keys(APPROACH_LABELS) as BattingApproach[]).map((k) => [k, APPROACH_LABELS[k]] as [string, string])])
      + sel('tempoOther', 'Approach to the bowler at the other end', [['same', 'Same as the general approach'], ...(Object.keys(APPROACH_LABELS) as BattingApproach[]).map((k) => [k, APPROACH_LABELS[k]] as [string, string])]) + '</div>'
      + sel('batterPreset', 'Mock batter (on strike)', SAMPLE_BATTERS.map((b) => [b.name, b.name]))
      + '<div id="nsWrap">' + sel('nonStriker', 'Non-striker', SAMPLE_BATTERS.map((b) => [b.name, b.name])) + '</div>'
      + sel('batStance', 'Stance (batter\'s preference)', [['deep', 'Deep in the crease'], ['balanced', 'Balanced'], ['forward', 'In front of the crease']])
      + sel('managerStance', 'Manager\'s stance instruction', [['own', 'Let each batter choose'], ['deep', 'Everyone deep in the crease'], ['balanced', 'Everyone balanced'], ['forward', 'Everyone in front of the crease']])
      + '<p class="note">Skill and Power are stand-ins until the batting technical attributes exist. The batter reads the ball shortly before contact (earlier with less Anticipation) and picks a shot from what they expect.</p>',
    sliders: [
      ['batSkill', 'Skill (stand-in: timing and contact)', 1, 20, 1, f0],
      ['batPower', 'Power (stand-in: bat speed)', 1, 20, 1, f0],
      ['targetRR', 'Target run rate (runs per over, with "Target run rate")', 1, 8, 0.1, f1],
      ['batTechnique', 'Technique', 1, 20, 1, f0],
      ['batFootwork', 'Footwork', 1, 20, 1, f0],
      ['batHeight', 'Height (m)', 1.6, 2.0, 0.01, f2],
      ...MENTAL_KEYS.map((k) => [`bment.${k}`, `${MENTAL_LABELS[k]} (mental)`, 1, 20, 1, f0] as Spec),
    ],
  },
  manual: {
    selects: sel('preset', 'Delivery', Object.keys(DELIVERY_PRESETS).map((k) => [k, k]))
      + sel('shiny', 'Shiny side faces', [['leg', 'Leg side'], ['off', 'Off side']]),
    sliders: [
      ['speedKph', 'Release speed (km/h)', 60, 160, 1, f0],
      ['relHeight', 'Release height (m)', 1.6, 2.5, 0.01, f2],
      ['relDist', 'Release distance from middle stump (m)', 0, 1.2, 0.01, f2],
      ['backRps', 'Backspin (rev/s, − = topspin)', -30, 25, 0.5, f1],
      ['turnRps', 'Turn spin (rev/s, + = turns toward off)', -30, 30, 0.5, f1],
      ['sideRps', 'Sidespin (rev/s, + = drifts toward off)', -15, 15, 0.5, f1],
      ['seamAngle', 'Seam angle (°, + = toward off: outswing)', -40, 40, 1, f0],
      ['seamTilt', 'Seam tilt (°, 0 = upright)', -80, 80, 1, f0],
      ['stability', 'Seam stability', 0, 1, 0.01, pct],
    ],
  },
  ball: {
    selects: sel('brand', 'Ball', [['Dukes', 'Dukes'], ['Kookaburra', 'Kookaburra'], ['SG', 'SG']]),
    sliders: [
      ['overs', 'Overs old', 0, 90, 1, f0],
      ['polishing', 'Shine maintenance', 0, 1, 0.01, pct],
    ],
  },
  pitch: {
    selects: sel('pitchPreset', 'Pitch', Object.keys(PITCH_PRESETS).map((k) => [k, k]))
      + sel('wear', 'Pitch wear during the innings (watch an over)', [['on', 'On: footmarks build up, the pitch ages'], ['off', 'Off: the pitch stays as set']]),
    sliders: [
      ['day', 'Match day', 1, 5, 0.1, f1],
      ['hardness', 'Hardness', 0, 1, 0.01, pct],
      ['moisture', 'Moisture', 0, 1, 0.01, pct],
      ['grassCover', 'Grass cover', 0, 1, 0.01, pct],
      ['dustiness', 'Dust', 0, 1, 0.01, pct],
      ['cracking', 'Cracking', 0, 1, 0.01, pct],
      ['unevenness', 'Unevenness', 0, 1, 0.01, pct],
      ['rightArmFootmarks', 'Footmarks from right-armers (outside a left-hander\'s off stump)', 0, 1, 0.01, pct],
      ['leftArmFootmarks', 'Footmarks from left-armers (outside a right-hander\'s off stump)', 0, 1, 0.01, pct],
      ['pitchSeed', 'Pitch layout seed', 1, 99, 1, f0],
    ],
  },
  weather: {
    selects: '<p class="note">Humidity has no measured effect on swing; it and cloud add a small "game feel" bonus. Hot sun adds turbulence that cuts swing.</p>',
    sliders: [
      ['temperatureC', 'Temperature (°C)', 0, 42, 1, f0],
      ['humidity', 'Humidity', 0.1, 1, 0.01, pct],
      ['pressureHpa', 'Pressure (hPa, 850 ≈ 1500 m up)', 800, 1040, 1, f0],
      ['cloudCover', 'Cloud cover', 0, 1, 0.01, pct],
      ['windSpeedMs', 'Wind (m/s)', 0, 12, 0.5, f1],
      ['windToDeg', 'Wind blowing toward (°, 0 = down the pitch, 90 = bowler\'s left)', -180, 180, 5, f0],
    ],
  },
};

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
for (const [g, spec] of Object.entries(GROUPS)) {
  $(`g-${g}`).innerHTML = spec.selects + spec.sliders.map(([k, label, min, max, step]) =>
    `<div class="ctl"><label for="${k}">${label}</label><input type="range" id="${k}" min="${min}" max="${max}" step="${step}"><output id="${k}-o"></output></div>`).join('');
}
const ALL = Object.values(GROUPS).flatMap((g) => g.sliders);
const getV = (k: string): number => (k.startsWith('attr.') ? S.attr[k.slice(5) as keyof TechnicalAttributes]
  : k.startsWith('phys.') ? S.phys[k.slice(5) as keyof PhysicalAttributes]
  : k.startsWith('ment.') ? S.ment[k.slice(5) as keyof MentalAttributes]
  : k.startsWith('bment.') ? S.batMent[k.slice(6) as keyof State['batMent']] : (S[k as Num] as number));
const setV = (k: string, v: number) => {
  if (k.startsWith('ment.')) S.ment[k.slice(5) as keyof MentalAttributes] = v;
  else if (k.startsWith('bment.')) S.batMent[k.slice(6) as keyof State['batMent']] = v;
  else if (k.startsWith('attr.')) S.attr[k.slice(5) as keyof TechnicalAttributes] = v;
  else if (k.startsWith('phys.')) S.phys[k.slice(5) as keyof PhysicalAttributes] = v;
  else (S as any)[k] = v;
};
const paceNote = () => `Top speed about ${bowlerTopSpeedKph(bowler()).toFixed(0)} km/h fresh.`;
const SELECTS = ['approach', 'tempoThis', 'tempoOther', 'otherBowler', 'batStance', 'managerStance', 'wear', 'fieldMode', 'style', 'batOn', 'strategy', 'nonStriker', 'batterPreset', 'mode', 'batter', 'arm', 'wicket', 'bowlerPreset', 'dtype', 'plan', 'preset', 'shiny', 'brand', 'pitchPreset'] as const;

function syncControls() {
  // Options that depend on the bowler type.
  const b = bowler();
  ($('dtype') as HTMLSelectElement).innerHTML = opts(deliveryTypesFor(S.style).map((t) => [t, deliveryLabel(t, b)]));
  ($('strategy') as HTMLSelectElement).innerHTML = opts(strategiesFor(b).map((s) => [s.name, s.name]));
  if (!BOWLING_STRATEGIES[S.strategy]?.styles.includes(S.style)) S.strategy = strategiesFor(b)[0].name;
  if (!deliveryTypesFor(S.style).includes(S.dtype)) S = fromType(deliveryTypesFor(S.style)[0], S);
  for (const [k, , , , , fmt] of ALL) {
    ($(k) as HTMLInputElement).value = String(getV(k));
    $(`${k}-o`).textContent = fmt(getV(k));
  }
  for (const id of SELECTS) ($(id) as HTMLSelectElement).value = String(S[id]);
  // Only the attributes this kind of bowler uses.
  const used = S.style === 'legSpin' ? WRIST_ATTRS : S.style === 'offSpin' ? FINGER_ATTRS : PACE_ATTRS;
  for (const [k] of ATTRS) ($(`attr.${k}`).closest('.ctl') as HTMLElement).hidden = !used.includes(k);
  const ts = $('attr.topSpinner').closest('.ctl')?.querySelector('label');
  if (ts) ts.firstChild!.textContent = S.style === 'offSpin' ? 'Top spin' : 'Top spinner';
  const over = S.mode === 'over';
  $('d-bowler').hidden = S.mode === 'manual';
  $('d-manual').hidden = S.mode !== 'manual';
  $('d-over').hidden = !over;
  $('spell').hidden = S.mode !== 'bowler';
  $('spread').hidden = over;
  $('bowl').textContent = over ? 'Bowl a new over' : 'Bowl again';
  $('nextOver').hidden = !over;
  $('timeBar').hidden = !over;
  $('tempoWrap').hidden = !over;
  $('newInnings').hidden = !over;
  $('overCard').hidden = !over;
  $('nsWrap').hidden = !over;
  for (const id of ['batter', 'arm', 'wicket', 'dtype', 'plan']) ($(id).closest('.sel') as HTMLElement).hidden = over;
  for (const id of ['lengthM', 'lineOff']) ($(id).closest('.ctl') as HTMLElement).hidden = over;
  ($('batOn').closest('.sel') as HTMLElement).hidden = over;
  $('stratNote').textContent = BOWLING_STRATEGIES[S.strategy]?.summary ?? '';
  $('d-field').hidden = !over;
  if (S.mode !== 'bowler') $('spellCard').hidden = true;
  $('paceNote').textContent = paceNote();
  const hand = S.batter === 'right' ? 'right-handed' : 'left-handed';
  if (over) { $('subtitle').textContent = `${S.bowlerPreset} (${styleLabel(bowler())}) bowling "${S.strategy}". Off and leg are the batter's.`; return; }
  $('subtitle').textContent = `${S.arm === 'right' ? 'Right' : 'Left'}-arm ${S.wicket} the wicket to a ${hand} batter. Off and leg are the batter's.`;
}

// ---------------------------------------------------------------- simulation
let pitch: Pitch;
let result: DeliveryResult;
let plan: PlannedDelivery | null = null;
let spread: DeliveryResult[] = [];
let shot: ShotResult | null = null;
let spreadShots: ShotResult[] = [];
function mockBatter(): MockBatter {
  return { name: S.batterPreset, hand: S.batter, heightM: S.batHeight, skill: S.batSkill, power: S.batPower, technique: S.batTechnique, footwork: S.batFootwork, stance: S.batStance, mental: { ...S.batMent } };
}
const drive = (r: DeliveryResult, seed: number) => (S.batOn === 'drives' ? playDrive(r, mockBatter(), conditions(), seed)
  : S.batOn === 'on' ? playShot(r, mockBatter(), conditions(), seed, { tempo: tempo() }) : null);
const offSign = () => (S.batter === 'right' ? 1 : -1);

function bowler(): Bowler {
  return { name: S.bowlerPreset, arm: S.arm, style: S.style, heightM: S.heightM, technical: { ...S.attr }, physical: { ...S.phys }, mental: { ...S.ment } };
}
function manualInput(): DeliveryInput {
  const o = offSign();
  const armSide = S.arm === 'right' ? 1 : -1;
  const relY = (S.wicket === 'over' ? armSide : -armSide) * S.relDist;
  return {
    speedKph: S.speedKph,
    release: v3(BOWLER_POPPING_X + 0.25, relY, S.relHeight),
    target: { lengthM: S.lengthM, lineM: o * S.lineOff },
    spin: { backRps: S.backRps, turnRps: o * S.turnRps, sideRps: o * S.sideRps },
    seam: { angleDeg: o * S.seamAngle, tiltDeg: S.seamTilt, stability: S.stability, shinySide: (S.shiny === 'off' ? o : -o) > 0 ? 'left' : 'right' },
  };
}
const usesPlan = () => S.plan !== 'fixed' && !['yorker', 'bouncer'].includes(S.dtype);
let chosenLabel = '';
function request(seed: number) {
  let lengthM = S.lengthM;
  let lineOffM = S.lineOff;
  chosenLabel = '';
  if (usesPlan()) {
    const c = chooseTarget(LENGTH_PLANS[S.plan], seed);
    ({ lengthM, lineOffM } = c);
    chosenLabel = c.option.label;
  }
  return { type: S.dtype, batter: S.batter, wicket: S.wicket, lengthM, lineOffM };
}
function weather(): Weather {
  return { temperatureC: S.temperatureC, humidity: S.humidity, pressureHpa: S.pressureHpa, cloudCover: S.cloudCover, windSpeedMs: S.windSpeedMs, windToDeg: S.windToDeg };
}
function conditions() {
  pitch = createPitch({
    hardness: S.hardness, moisture: S.moisture, grassCover: S.grassCover, dustiness: S.dustiness, cracking: S.cracking,
    unevenness: S.unevenness, day: S.day, rightArmFootmarks: S.rightArmFootmarks, leftArmFootmarks: S.leftArmFootmarks, seed: S.pitchSeed,
  });
  const ball = ballAfterOvers(S.overs, { brand: S.brand, pitchAbrasion: Math.min(1, S.dustiness + 0.3 * S.cracking + 0.2), outfieldAbrasion: 0.4, polishing: S.polishing });
  return { pitch, weather: weather(), ball };
}

// ---------------------------------------------------------------- over mode
let innings: InningsState | null = null; // state before the over on show
let overRes: OverResult | null = null;
let ballIdx = 0;
let fielders: Fielder[] = [];
let autoplay = false;
let overNo = 0;
const SESSION_OVERS = 30;
function tempo(): Tempo {
  return S.approach === 'target' ? { targetRunRate: S.targetRR } : { approach: S.approach };
}
function otherEndBowler(): Bowler | null {
  const b = SAMPLE_BOWLERS.find((x) => x.name === S.otherBowler);
  return b && b.name !== S.bowlerPreset ? b : null;
}
function tempoByBowler(): Record<string, Tempo> {
  const t: Record<string, Tempo> = {};
  if (S.tempoThis !== 'same') t[S.bowlerPreset] = { approach: S.tempoThis };
  const o = otherEndBowler();
  if (o && S.tempoOther !== 'same') t[o.name] = { approach: S.tempoOther };
  return t;
}
function newInnings(): InningsState {
  const striker = mockBatter();
  const ns = SAMPLE_BATTERS.find((b) => b.name === S.nonStriker) ?? SAMPLE_BATTERS[2];
  const toCome = SAMPLE_BATTERS.filter((b) => b.name !== striker.name && b.name !== ns.name);
  return {
    bowler: bowler(), bowlerCondition: { energy: S.energy }, strategy: S.strategy, atCrease: [striker, ns], toCome,
    intent: S.intent, runs: 0, wickets: 0, overs: S.overs, brand: S.brand,
    wear: S.wear === 'on' ? newWear() : undefined,
    otherEnd: otherEndBowler() ? { bowler: otherEndBowler()!, bowlerCondition: { energy: 1 }, strategy: suggestStrategy(S.overs, otherEndBowler()!) } : undefined,
  };
}
function fieldChoice(): FieldChoice {
  if (S.fieldMode === 'custom' && S.customField) return { mode: 'custom', spots: S.customField };
  if (S.fieldMode in FIELDS) return { mode: 'preset', name: S.fieldMode as FieldName };
  return { mode: 'captain' };
}
/** The spots of the field as it would be set now (for starting a custom field). */
function currentSpots(): FielderSpot[] {
  const strat = BOWLING_STRATEGIES[S.strategy];
  return resolveField(S.fieldMode === 'custom' ? undefined : fieldChoice(), strat, { leadership: S.capLeadership, decisions: S.capDecisions, tactical: S.capTactical }, S.style, S.seed).spots.map((s) => ({ ...s }));
}
function overOptions() {
  const c = conditions();
  return { conditions: { pitch: c.pitch, weather: c.weather }, ballWear: { pitchAbrasion: Math.min(1, S.dustiness + 0.3 * S.cracking + 0.2), outfieldAbrasion: 0.4, polishing: S.polishing } };
}
function bowlOver(play = true, at = 0, quiet = false) {
  if (!innings) innings = newInnings();
  // Settings changes apply to the over being bowled.
  // The bowler set up in the controls takes their settings; the other end keeps theirs.
  const mine = innings.bowler.name === S.bowlerPreset;
  innings = {
    ...innings, ...(mine ? { bowler: bowler(), strategy: S.strategy } : {}), tempo: tempo(), tempoByBowler: tempoByBowler(), brand: S.brand,
    captain: { leadership: S.capLeadership, decisions: S.capDecisions, tactical: S.capTactical }, field: fieldChoice(), stance: S.managerStance,
    atCrease: innings.atCrease.map((b) => (b.name === S.batterPreset ? mockBatter() : b)) as [MockBatter, MockBatter],
  };
  overRes = simulateOver(innings, S.seed, overOptions());
  pitch = overRes.pitch; // draw this over's (worn) pitch
  overNo = innings.overs;
  overLog.unshift(`<b>${overNo + 1}</b> ${overRes.balls[0]?.bowler ?? ''}: ${overRes.summary} <span>(${overRes.runs}${overRes.wickets ? `, ${overRes.wickets}w` : ''})</span>`);
  overLog.length = Math.min(overLog.length, 30);
  if (quiet) return;
  overCard();
  const warn = fieldWarnings(S.fieldMode === 'custom' && S.customField ? S.customField : currentSpots());
  $('fieldNote').innerHTML = `${overRes.field.note} <b>${overRes.field.name}</b>.${warn.length ? ` <span class="flag">${warn.join(' ')}</span>` : ''}`;
  showBall(Math.min(at, overRes.balls.length - 1), play);
}
function nextOver(play = true, quiet = false) {
  if (!overRes) return bowlOver(play, 0, quiet);
  if (overRes.allOut) { innings = null; overLog = []; S.seed += 1; save(); return bowlOver(play, 0, quiet); }
  innings = overRes.after;
  S.seed += 1;
  save();
  bowlOver(play, 0, quiet);
}
/** Step one ball at a time: through this over, then into the next. */
function nextBall() {
  if (overRes && ballIdx + 1 < overRes.balls.length) { showBall(ballIdx + 1, true); autoplay = false; return; }
  nextOver(true);
  autoplay = false;
}
/** Simulate several overs, always stopping at the end of a session (30 overs). */
let simming = false;
async function simOvers(n: number) {
  if (simming) return;
  simming = true;
  $('simNote').textContent = '';
  try {
    for (let i = 0; i < n; i++) {
      nextOver(false, true);
      overCard();
      $('simNote').textContent = `Simulating: over ${i + 1} of ${n}...`;
      await new Promise((r) => setTimeout(r, 0));
      if (!overRes || overRes.allOut) break;
      if (overRes.after.overs % SESSION_OVERS === 0) { $('simNote').textContent = 'Stopped at the end of the session.'; break; }
      if (i === n - 1) $('simNote').textContent = '';
    }
  } finally {
    simming = false;
  }
  if (overRes) {
    overCard();
    const warn = fieldWarnings(S.fieldMode === 'custom' && S.customField ? S.customField : currentSpots());
    $('fieldNote').innerHTML = `${overRes.field.note} <b>${overRes.field.name}</b>.${warn.length ? ` <span class="flag">${warn.join(' ')}</span>` : ''}`;
    showBall(overRes.balls.length - 1, false);
  }
}
let overLog: string[] = [];
function showBall(i: number, play: boolean) {
  if (!overRes) return;
  ballIdx = i;
  const b = overRes.balls[i];
  result = b.delivery;
  // Stop drawing the ball where it was caught or fielded.
  const f = b.outcome.fielding;
  const tEnd = f && f.kind !== 'four' && f.kind !== 'six' ? b.shot.contactTime + f.t : Infinity;
  shot = { ...b.shot, samples: b.shot.samples.filter((s) => s.t <= tEnd) };
  plan = b.plan;
  fielders = b.fielders;
  chosenLabel = `${b.choice.ball.label} (${b.choice.reason})`;
  spread = []; spreadShots = [];
  autoplay = play;
  $('seedNote').textContent = `Over ${overNo + 1}, ball ${i + 1} of ${overRes.balls.length}`;
  document.querySelectorAll('#balls button').forEach((el, j) => el.classList.toggle('on', j === i));
  readouts();
  startAnim();
}
function animDone() {
  if (!autoplay || !overRes) return;
  if (ballIdx + 1 < overRes.balls.length) setTimeout(() => { if (autoplay) showBall(ballIdx + 1, true); }, 1400);
  else autoplay = false;
}
function overCard() {
  if (!overRes) return;
  const a = overRes.after;
  const [s0, s1] = overRes.allOut ? [null, null] : a.atCrease;
  $('overTitle').textContent = `Over ${overNo + 1}: ${overRes.runs} run${overRes.runs === 1 ? '' : 's'}${overRes.wickets ? `, ${overRes.wickets} wicket${overRes.wickets > 1 ? 's' : ''}` : ''}${overRes.maiden ? ', maiden' : ''}`;
  $('score').innerHTML = `<b>${teamScore(a.runs, a.wickets)}</b><span>${overRes.allOut ? 'all out' : `after ${a.overs} over${a.overs === 1 ? '' : 's'} (ball ${a.overs} over${a.overs === 1 ? '' : 's'} old)`}</span>`
    + (s0 && s1 ? `<span>Next over: ${s0.name} on strike, ${s1.name} at the other end. Bowler's energy ${Math.round(a.bowlerCondition.energy * 100)}%.</span>` : '')
    + (a.wear ? `<span>Pitch: ${a.wear.overs} overs of wear (about day ${(pitch.conditions.day).toFixed(1)}). Rough at this end: ${pitch.footmarks.filter((f) => f.cx > 10).map((f) => `${f.cy > 0 ? 'right-hander\'s off side' : 'right-hander\'s leg side'} ${Math.round(f.intensity * 100)}%`).join(', ') || 'none yet'}.</span>` : '');
  const done = a.overs;
  const day = Math.floor(done / 90) + 1;
  const session = Math.floor((done % 90) / SESSION_OVERS) + 1;
  const left = SESSION_OVERS - (done % SESSION_OVERS);
  const ballAge = done - (a.newBallAt ?? 0);
  $('session').innerHTML = `Day ${day}, session ${session}: ${left} over${left === 1 ? '' : 's'} to the break. Ball ${ballAge} over${ballAge === 1 ? '' : 's'} old${a.newBallAt ? ' (new ball taken)' : ''}${ballAge >= 80 ? ', new ball due' : ''}.`
    + (a.otherEnd ? ` Next over: ${a.bowler.name}.` : '');
  const card = a.card ?? {};
  $('card').innerHTML = Object.entries(card).map(([n, c]) => `<tr><td>${n}</td><td>${c.out ?? (a.atCrease.some((b) => b.name === n) && !overRes!.allOut ? 'not out' : '')}</td><td class="r">${c.runs}</td><td class="r">${c.balls}</td><td class="r">${c.fours}</td><td class="r">${c.sixes}</td></tr>`).join('')
    + `<tr class="tot"><td>Run rate</td><td>${done ? (a.runs / done).toFixed(2) : '-'} per over</td><td class="r">${a.runs}</td><td colspan="3"></td></tr>`;
  $('overLog').innerHTML = overLog.map((l) => `<li>${l}</li>`).join('');
  $('dots').innerHTML = overRes.balls.map((b) => {
    const o = b.outcome;
    const cls = o.wicket ? 'w' : o.boundary ? 'b' : o.wide || o.noBall ? 'x' : '';
    const t = o.wicket ? 'W' : o.wide ? 'wd' : o.noBall ? 'nb' : o.runs === 0 ? '•' : String(o.runs);
    return `<span class="${cls}">${t}</span>`;
  }).join('');
  $('balls').innerHTML = overRes.balls.map((b, i) => `<li><button data-i="${i}" class="${b.outcome.wicket ? 'w' : ''}">${b.commentary.replace(/^(\S+) /, '<b>$1</b> ')}</button></li>`).join('');
  document.querySelectorAll<HTMLButtonElement>('#balls button').forEach((el) => el.addEventListener('click', () => showBall(Number(el.dataset.i), false)));
}

function run(keepSpread = false) {
  if (S.mode === 'over') { bowlOver(); return; }
  fielders = [];
  const c = conditions();
  if (S.mode === 'bowler') {
    plan = planDelivery(bowler(), request(S.seed), S.seed, { energy: S.energy });
    result = simulateDelivery(plan.input, c, S.seed);
  } else {
    plan = null;
    result = simulateDelivery(manualInput(), c, S.seed);
  }
  shot = drive(result, S.seed);
  if (!keepSpread) { spread = []; spreadShots = []; }
  $('seedNote').textContent = `Ball ${S.seed}`;
  readouts();
  startAnim();
}

function runSpread() {
  const c = conditions();
  if (S.mode === 'bowler') {
    // Thirty balls from the bowler: execution error and the pitch both vary.
    spread = Array.from({ length: 30 }, (_, i) => {
      const p = planDelivery(bowler(), request(S.seed * 100 + i), S.seed * 100 + i, { energy: S.energy });
      return simulateDelivery(p.input, c, S.seed * 100 + i, { sampleEvery: 0.01 });
    });
  } else {
    // Same release every time: only the pitch and seam wobble vary.
    const input = manualInput();
    const r0 = simulateDelivery(input, c, 0, { deterministic: true, sampleEvery: 0 });
    const fixed = { ...input, target: undefined, elevationDeg: r0.release.elevationDeg, azimuthDeg: r0.release.azimuthDeg };
    spread = Array.from({ length: 30 }, (_, i) => simulateDelivery(fixed, c, S.seed * 100 + i, { sampleEvery: 0.01 }));
  }
  spreadShots = S.batOn === 'off' ? [] : spread.map((r, i) => (S.batOn === 'drives' ? playDrive(r, mockBatter(), c, S.seed * 100 + i) : playShot(r, mockBatter(), c, S.seed * 100 + i, { tempo: tempo() })));
  run(true);
}

/** Bowl an 8-over spell from the current energy, resting at fine leg between overs. */
function runSpell() {
  const b = bowler();
  let cond = { energy: S.energy };
  const overs: { energy: number; speed: number; lengthSd: number; onTarget: number }[] = [];
  for (let o = 0; o < 8; o++) {
    const balls = Array.from({ length: 6 }, (_, i) => {
      const seed = S.seed * 1000 + o * 6 + i;
      const p = planDelivery(b, request(seed), seed, cond);
      cond = drainForDelivery(cond, b.physical, p.executed.speedKph, S.dtype);
      return p;
    });
    const avg = (xs: number[]) => xs.reduce((a, x) => a + x, 0) / xs.length;
    const errs = balls.map((p) => Math.hypot(p.executed.lengthM - p.intended.lengthM, 3 * (p.executed.lineOffM - p.intended.lineOffM)));
    overs.push({
      energy: cond.energy,
      speed: avg(balls.map((p) => p.executed.speedKph)),
      lengthSd: Math.sqrt(avg(balls.map((p) => (p.executed.lengthM - p.intended.lengthM) ** 2))),
      onTarget: balls.filter((_, i) => errs[i] < 0.6).length,
    });
    cond = recover(cond, b.physical, 'betweenOvers');
  }
  $('spellCard').hidden = false;
  $('spellOut').innerHTML = `<div class="spell"><span>Over</span><span>Energy after</span><span>Avg km/h</span><span>Length miss</span><span>On target</span>${overs.map((o, i) =>
    `<span>${i + 1}</span><span><i style="width:${Math.round(o.energy * 100)}%"></i>${Math.round(o.energy * 100)}%</span><span>${o.speed.toFixed(1)}</span><span>${o.lengthSd.toFixed(2)} m</span><span>${o.onTarget} of 6</span>`).join('')}</div>`;
}

// ---------------------------------------------------------------- readouts
// Convert world y (+ = bowler's left) to the batter's frame (+ = off side).
const toOff = (y: number) => y * offSign();
const side = (offV: number) => (Math.abs(offV) < 0.005 ? 'straight' : offV > 0 ? 'toward off' : 'toward leg');
const m = (y: number) => `${Math.abs(y).toFixed(2)} m ${side(toOff(y))}`;
const deg = (d: number) => `${Math.abs(d).toFixed(2)}° ${side(toOff(d))}`;
const lineName = (y: number) => {
  const o = toOff(y);
  if (Math.abs(o) <= PITCH.stumpsHalfWidth) return 'on the stumps';
  return o > 0 ? `${(o - PITCH.stumpsHalfWidth).toFixed(2)} m outside off` : `${(-o - PITCH.stumpsHalfWidth).toFixed(2)} m down leg`;
};
const rows = (el: string, list: [string, string][]) => {
  $(el).innerHTML = list.map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join('');
};

function readouts() {
  const r = result;
  const b = r.bounces[0];
  const at = r.atPoppingCrease;
  $('big').innerHTML = [
    [`${r.release.speedKph.toFixed(0)}`, 'km/h release'],
    [b && !r.fullToss ? `${b.lengthFromStumpsM.toFixed(1)} m` : 'Full toss', b && !r.fullToss ? b.zone : 'no bounce'],
    [at ? `${(at.z).toFixed(2)} m` : '—', 'height at crease'],
  ].map(([v, l]) => `<div><b>${v}</b><span>${l}</span></div>`).join('');
  $('planCard').hidden = !plan;
  if (plan) {
    const p = plan;
    rows('planOut', [
      ['Delivery', S.mode === 'over' && overRes ? overRes.balls[ballIdx].deliveryName : deliveryLabel(S.dtype, bowler())],
      ...(S.mode === 'over' && overRes ? [['Bowler\'s mood', overRes.balls[ballIdx].rattled > 0.25 ? `<span class="flag">rattled (${Math.round(overRes.balls[ballIdx].rattled * 100)}%)</span>` : 'settled'] as [string, string]] : []),
      ...(chosenLabel ? [['Plan chose', chosenLabel] as [string, string]] : []),
      ['Meant to pitch', `${p.intended.lengthM.toFixed(1)} m, ${lineName(offSign() * p.intended.lineOffM)}`],
      ['Missed by', `${Math.abs(p.executed.lengthM - p.intended.lengthM).toFixed(2)} m ${p.executed.lengthM > p.intended.lengthM ? 'short' : 'full'}, ${Math.abs(p.executed.lineOffM - p.intended.lineOffM).toFixed(2)} m ${p.executed.lineOffM > p.intended.lineOffM ? 'wide' : 'straighter'}`],
      ['Speed meant / bowled', `${p.intended.speedKph.toFixed(0)} / ${p.executed.speedKph.toFixed(0)} km/h`],
      ['Seam angle meant / bowled', `${p.intended.seamAngleDeg.toFixed(0)}° / ${p.executed.seamAngleDeg.toFixed(0)}°`],
      ['Energy', `${Math.round(p.energy * 100)}%`],
      ['Seam', p.seamMisfired ? '<span class="flag">came out wobbling</span>' : `steady ${Math.round(p.executed.seamStability * 100)}%`],
    ]);
  }
  rows('flight', [
    ['Launch angle', `${r.release.elevationDeg.toFixed(1)}° ${r.release.elevationDeg < 0 ? 'down' : 'up'}`],
    ['Spin', `${r.release.spinRps.toFixed(1)} rev/s`],
    ['Swing', m(r.air.swingM)],
    ['Spin drift', m(r.air.driftM)],
    ['Wind', m(r.air.windM)],
    ['Swing regime', r.air.regimeAtRelease < -0.05 ? `<span class="flag">reverse</span>` : r.air.regimeAtRelease > 0.05 ? 'conventional' : 'none'],
    ['Speed lost in air', `${r.air.speedLossPct.toFixed(1)}%`],
    ['Time to pitch', `${r.air.flightTime.toFixed(3)} s`],
  ]);
  rows('bounceOut', b ? [
    ['Pitched', `${b.lengthFromStumpsM.toFixed(2)} m, ${lineName(b.position.y)}`],
    ['Speed in → out', `${b.speedInKph.toFixed(0)} → ${b.speedOutKph.toFixed(0)} km/h`],
    ['Pace ratio', b.paceRatio.toFixed(2)],
    ['Angle in → out', `${b.incidentAngleDeg.toFixed(1)}° → ${b.reboundAngleDeg.toFixed(1)}°`],
    ['Bounce ratio', b.bounceAngleRatio.toFixed(2)],
    ['Restitution e / friction μ', `${b.cor.toFixed(2)} / ${b.friction.toFixed(2)}`],
    ['Contact', b.gripped ? '<span class="flag">gripped</span>' : 'skidded'],
    ['Seam on landing', `${Math.round(b.seamContact * 100)}% upright`],
    ['Seam movement', deg(b.seamDeflectionDeg)],
    ['Total deviation', deg(b.deviationDeg)],
    ['Surface', b.inCrack ? '<span class="flag">hit a crack</span>' : b.footmark > 0.05 ? `<span class="flag">footmarks ${Math.round(b.footmark * 100)}%</span>` : 'clean'],
  ] : [['', 'Did not bounce']]);
  rows('atBatter', [
    ['At popping crease', at ? `${lineName(at.y)}, ${at.z.toFixed(2)} m high` : '—'],
    ['Speed at crease', at ? `${at.speedKph.toFixed(0)} km/h` : '—'],
    ['Time to crease', at ? `${at.t.toFixed(3)} s` : '—'],
    ['At the stumps', r.atStumps ? (r.atStumps.hitting ? '<span class="flag">hitting</span>' : r.atStumps.z - 0.036 > PITCH.stumpsHeight ? 'over the top' : 'missing') : '—'],
  ]);
  $('shotCard').hidden = !shot;
  if (shot) {
    const s = shot;
    const hit = s.contact !== 'missed' && s.contact !== 'left alone';
    const ball = S.mode === 'over' && overRes ? overRes.balls[ballIdx] : null;
    const o = ball?.outcome;
    const outcome = !o ? null : o.wicket ? `<span class="flag">OUT, ${o.wicket.kind}${o.wicket.fielder ? ` (${o.wicket.fielder})` : ''}</span>`
      : o.boundary ? `<span class="flag">${o.boundary}</span>` : o.wide ? 'wide' : `${o.runs} run${o.runs === 1 ? '' : 's'}${o.noBall ? ' + no-ball' : ''}`;
    rows('shotOut', [
      ...(o ? [['Result', outcome!] as [string, string]] : []),
      ...(o?.lbw ? [['LBW review', `${o.lbw.out ? '<span class="flag">out</span>' : 'not out'}: ${o.lbw.reason}`] as [string, string]] : []),
      ...(o?.fielding?.catchChance !== undefined ? [['Catch', `${o.fielding.difficulty}, ${Math.round(o.fielding.catchChance * 100)}% chance (${o.fielding.fielder})`] as [string, string]] : []),
      ['Shot', s.label],
      ['Approach', s.intent],
      ['Saw it as', `${s.predicted.lengthFromStumps.toFixed(1)} m, ${s.predicted.lineOutsideOff >= 0 ? `${s.predicted.lineOutsideOff.toFixed(2)} m outside off` : `${(-s.predicted.lineOutsideOff).toFixed(2)} m inside off stump`}`],
      ['Contact', s.contact === 'middle' ? 'middled' : `<span class="flag">${s.contact}</span>`],
      ...(s.contact === 'left alone' ? [] : [
        ['Timing', `${Math.abs(s.errors.timingMs).toFixed(1)} ms ${s.errors.timingMs > 0 ? 'late' : 'early'}`],
        ['Off the sweet spot', `${s.errors.alongCm.toFixed(1)} cm along, ${s.errors.acrossCm.toFixed(1)} cm across`],
        ['Unseen movement', `${s.errors.unseenAcrossCm.toFixed(1)} cm across, ${s.errors.unseenAlongCm.toFixed(1)} cm up/down`],
      ] as [string, string][]),
      ...(hit ? [
        ['Bat speed', `${s.batSpeed.toFixed(1)} m/s`],
        ['Off the bat', `${s.exitSpeedKph.toFixed(0)} km/h, ${s.launchAngleDeg.toFixed(1)}° ${s.launchAngleDeg >= 0 ? 'up' : 'down'}`],
        ['Direction', `${s.region} (${s.azimuthDeg.toFixed(0)}°)`],
        ['In the air', s.carryM > 0.5 ? `${s.carryM.toFixed(1)} m` : 'along the ground'],
        ...(ball ? [] : [['Travelled', s.reachedBoundary ? '<span class="flag">reached the boundary</span>' : `${s.distanceM.toFixed(0)} m (no fielders here)`] as [string, string]]),
      ] as [string, string][] : []),
    ]);
  }
  $('spreadCard').hidden = spread.length === 0;
  if (spread.length) {
    const bs = spread.map((x) => x.bounces[0]).filter(Boolean);
    const avg = (xs: number[]) => xs.reduce((a, c) => a + c, 0) / xs.length;
    const hs = spread.map((x) => x.atPoppingCrease?.z ?? 0);
    const sdev = (xs: number[]) => Math.sqrt(avg(xs.map((v) => (v - avg(xs)) ** 2)));
    const lengths = bs.map((x) => x.lengthFromStumpsM);
    rows('spreadOut', [
      ['Length spread (sd)', `${sdev(lengths).toFixed(2)} m`],
      ['Line spread (sd)', `${sdev(bs.map((x) => x.position.y)).toFixed(2)} m`],
      ['Mean swing', m(avg(spread.map((x) => x.air.swingM)))],
      ['Mean seam movement', `${avg(bs.map((x) => Math.abs(x.seamDeflectionDeg))).toFixed(2)}°`],
      ['Mean deviation', deg(avg(bs.map((x) => x.deviationDeg)))],
      ['Height at crease', `${Math.min(...hs).toFixed(2)} to ${Math.max(...hs).toFixed(2)} m`],
      ['Hitting the stumps', `${spread.filter((x) => x.atStumps?.hitting).length} of 30`],
      ...(spreadShots.length ? [
        ['Middled / edged / missed', `${spreadShots.filter((s) => s.contact === 'middle').length} / ${spreadShots.filter((s) => s.contact.includes('edge')).length} / ${spreadShots.filter((s) => s.contact === 'missed').length}`],
        ['Reached the boundary', `${spreadShots.filter((s) => s.reachedBoundary).length} of 30`],
      ] as [string, string][] : []),
    ]);
  }
}

// ---------------------------------------------------------------- drawing
const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
function fit(c: HTMLCanvasElement) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = c.clientWidth;
  const h = c.clientHeight;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
  }
  const g = c.getContext('2d')!;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { g, w, h };
}
function pitchColour() {
  // Blend straw (dry) toward green (grass) and darker (moist).
  const a = pitch.aged;
  const mix = (x: number, y: number, t: number) => Math.round(x + (y - x) * t);
  const t = Math.min(1, a.grass * 0.8);
  const dark = 1 - 0.25 * a.moisture;
  return `rgb(${mix(214, 150, t) * dark},${mix(192, 170, t) * dark},${mix(140, 95, t) * dark})`;
}
/** Ball positions up to time t: the delivery until the bat, then the shot. */
function visible(r: DeliveryResult, t: number): { t: number; p: Vec3 }[] {
  const hit = shot && shot.samples.length && r === result ? shot : null;
  const cut = hit ? hit.contactTime : Infinity;
  const a: { t: number; p: Vec3 }[] = r.samples.filter((s) => s.t <= Math.min(t, cut));
  return hit ? a.concat(hit.samples.filter((s) => s.t <= t)) : a;
}

/** Broadcast camera behind and above the bowler. */
function tvView(t: number) {
  const c = $('tv') as HTMLCanvasElement;
  const { g, w, h } = fit(c);
  const cam = v3(-30, 0, 4.6);
  const tgt = v3(BATTER_STUMPS_X - 2, 0, 0.9);
  const fw = norm3(sub3(tgt, cam));
  const rt = norm3(cross3(fw, v3(0, 0, 1)));
  const up = cross3(rt, fw);
  const fl = h * 8.5;
  const P = (p: Vec3): [number, number, number] => {
    const d = sub3(p, cam);
    const z = dot3(d, fw);
    return [w / 2 + (fl * dot3(d, rt)) / z, h * 0.52 - (fl * dot3(d, up)) / z, z];
  };
  // Sky/outfield
  const grd = g.createLinearGradient(0, 0, 0, h);
  grd.addColorStop(0, '#3f7751');
  grd.addColorStop(1, '#234b32');
  g.fillStyle = grd;
  g.fillRect(0, 0, w, h);
  // Mowing stripes
  for (let i = -10; i < 14; i++) {
    const x0 = i * 4;
    poly(g, [P(v3(x0, -30, 0)), P(v3(x0 + 2, -30, 0)), P(v3(x0 + 2, 30, 0)), P(v3(x0, 30, 0))], i % 2 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.04)');
  }
  // Pitch strip
  const hw = PITCH.halfWidth;
  poly(g, [P(v3(-1.8, -hw, 0)), P(v3(BATTER_STUMPS_X + 1.8, -hw, 0)), P(v3(BATTER_STUMPS_X + 1.8, hw, 0)), P(v3(-1.8, hw, 0))], pitchColour());
  // Footmarks and cracks
  for (const fm of pitch.footmarks) {
    const pts: [number, number, number][] = [];
    for (let a = 0; a < Math.PI * 2; a += 0.3) pts.push(P(v3(fm.cx + Math.cos(a) * fm.rx, fm.cy + Math.sin(a) * fm.ry, 0)));
    poly(g, pts, `rgba(90,60,30,${0.12 + 0.35 * fm.intensity})`);
  }
  g.strokeStyle = 'rgba(60,40,20,0.75)';
  for (const ck of pitch.cracks) line(g, P(v3(ck.x0, ck.y0, 0)), P(v3(ck.x1, ck.y1, 0)), Math.max(1, ck.width * 120));
  // Creases
  g.strokeStyle = '#fff';
  for (const x of [0, BATTER_STUMPS_X]) line(g, P(v3(x, -PITCH.returnCreaseHalfWidth, 0)), P(v3(x, PITCH.returnCreaseHalfWidth, 0)), 1.5);
  for (const x of [BOWLER_POPPING_X, BATTER_POPPING_X]) line(g, P(v3(x, -1.83, 0)), P(v3(x, 1.83, 0)), 1.5);
  for (const y of [-PITCH.returnCreaseHalfWidth, PITCH.returnCreaseHalfWidth]) {
    line(g, P(v3(-1.22, y, 0)), P(v3(BOWLER_POPPING_X, y, 0)), 1.5);
    line(g, P(v3(BATTER_POPPING_X, y, 0)), P(v3(BATTER_STUMPS_X + 1.22, y, 0)), 1.5);
  }
  // Spread: pitching dots + arrival dots at the crease
  for (const r of spread) {
    const b = r.bounces[0];
    if (b) dot(g, P(b.position), 3, 'rgba(255,255,255,0.8)');
  }
  const drawStumps = (x: number) => {
    for (const y of [-0.114, 0, 0.114]) line(g, P(v3(x, y, 0)), P(v3(x, y, PITCH.stumpsHeight)), Math.max(2, (0.036 * fl) / P(v3(x, y, 0))[2]), '#f4ecd8');
  };
  drawStumps(0);
  // Trajectory shadow, path, ball
  const vis = visible(result, t);
  g.strokeStyle = 'rgba(0,0,0,0.25)';
  path(g, vis.map((s) => P(v3(s.p.x, s.p.y, 0))), 3);
  g.strokeStyle = 'rgba(255,255,255,0.55)';
  path(g, vis.map((s) => P(s.p)), 2);
  for (const r of spread) {
    const at = r.atPoppingCrease;
    if (at) dot(g, P(v3(BATTER_POPPING_X, at.y, at.z)), 3, 'rgba(255,211,77,0.9)');
  }
  const b0 = result.bounces[0];
  if (b0 && t >= b0.t) ring(g, P(b0.position), 7, '#ffd34d');
  drawStumps(BATTER_STUMPS_X);
  // The batter: legs, body and head where this shot puts them.
  if (shot) {
    for (const bx of [...shot.stance].sort((a, b) => b.cx - a.cx)) {
      const x = bx.cx - bx.hx;
      const col = bx.part === 'leg' ? 'rgba(244,240,228,0.9)' : bx.part === 'head' ? 'rgba(30,50,110,0.95)' : 'rgba(235,235,225,0.75)';
      poly(g, [P(v3(x, bx.cy - bx.hy, bx.z0)), P(v3(x, bx.cy + bx.hy, bx.z0)), P(v3(x, bx.cy + bx.hy, bx.z1)), P(v3(x, bx.cy - bx.hy, bx.z1))], col);
    }
  }
  const cur = vis[vis.length - 1];
  if (cur) {
    const sh = P(v3(cur.p.x, cur.p.y, 0));
    dot(g, sh, Math.max(2, (0.03 * fl) / sh[2]), 'rgba(0,0,0,0.35)');
    const bp = P(cur.p);
    dot(g, bp, Math.max(3, (0.036 * fl) / bp[2]), '#d4202c');
  }
  g.fillStyle = 'rgba(255,255,255,0.85)';
  g.font = '600 14px Barlow, sans-serif';
  const off = P(v3(BATTER_STUMPS_X - 4, 2.6 * offSign(), 0));
  const leg = P(v3(BATTER_STUMPS_X - 4, -2.6 * offSign(), 0));
  g.textAlign = 'center';
  g.fillText('off side', off[0], off[1]);
  g.fillText('leg side', leg[0], leg[1]);
}

function sideView(t: number) {
  const { g, w, h } = fit($('side') as HTMLCanvasElement);
  g.fillStyle = '#0f261a';
  g.fillRect(0, 0, w, h);
  const x0 = -0.5, x1 = BATTER_STUMPS_X + 1.2;
  const sx = (x: number) => 10 + ((x - x0) / (x1 - x0)) * (w - 20);
  const ground = h - 18;
  const sz = (z: number) => ground - z * ((w - 20) / (x1 - x0)) * 2;
  g.fillStyle = pitchColour();
  g.fillRect(sx(0), ground, sx(BATTER_STUMPS_X) - sx(0), 5);
  g.strokeStyle = '#f4ecd8';
  for (const x of [0, BATTER_STUMPS_X]) line(g, [sx(x), sz(0), 1], [sx(x), sz(PITCH.stumpsHeight), 1], 3);
  g.strokeStyle = 'rgba(255,255,255,0.35)';
  line(g, [sx(BATTER_POPPING_X), ground, 1], [sx(BATTER_POPPING_X), sz(2), 1], 1);
  for (const r of spread) {
    g.strokeStyle = 'rgba(255,211,77,0.25)';
    path(g, r.samples.map((s) => [sx(s.p.x), sz(s.p.z), 1]), 1);
  }
  const vis = visible(result, t);
  g.strokeStyle = 'rgba(255,255,255,0.75)';
  path(g, vis.map((s) => [sx(s.p.x), sz(s.p.z), 1]), 2);
  const cur = vis[vis.length - 1];
  if (cur) dot(g, [sx(cur.p.x), sz(cur.p.z), 1], 5, '#d4202c');
  g.fillStyle = 'rgba(255,255,255,0.7)';
  g.font = '13px Barlow, sans-serif';
  g.textAlign = 'left';
  g.fillText('bowler', sx(0) + 4, ground + 15);
  g.textAlign = 'right';
  g.fillText('batter', sx(BATTER_STUMPS_X) - 4, ground + 15);
}

function mapView(t: number) {
  const { g, w, h } = fit($('map') as HTMLCanvasElement);
  g.fillStyle = '#0f261a';
  g.fillRect(0, 0, w, h);
  const x0 = -0.5, x1 = BATTER_STUMPS_X + 1.2;
  const k = (w - 20) / (x1 - x0);
  const sx = (x: number) => 10 + (x - x0) * k;
  const sy = (y: number) => h / 2 - y * k * 3;
  g.fillStyle = pitchColour();
  g.fillRect(sx(-0.5), sy(PITCH.halfWidth), sx(BATTER_STUMPS_X + 1.2) - sx(-0.5), sy(-PITCH.halfWidth) - sy(PITCH.halfWidth));
  // Length zones measured back from the batter's stumps.
  const zones: [number, number, string][] = [[0, 2, 'yorker'], [2, 5, 'full'], [5, 8, 'good'], [8, 10, 'back'], [10, 14, 'short']];
  g.font = '12px Barlow, sans-serif';
  g.textAlign = 'center';
  zones.forEach(([a, b, name], i) => {
    g.fillStyle = i % 2 ? 'rgba(0,0,0,0.06)' : 'rgba(255,255,255,0.08)';
    g.fillRect(sx(BATTER_STUMPS_X - b), sy(PITCH.halfWidth), (b - a) * k, sy(-PITCH.halfWidth) - sy(PITCH.halfWidth));
    g.fillStyle = 'rgba(20,30,20,0.7)';
    if ((b - a) * k > 34) g.fillText(name, sx(BATTER_STUMPS_X - (a + b) / 2), sy(-PITCH.halfWidth) - 4);
  });
  for (const fm of pitch.footmarks) {
    g.fillStyle = `rgba(90,60,30,${0.12 + 0.35 * fm.intensity})`;
    g.beginPath();
    g.ellipse(sx(fm.cx), sy(fm.cy), fm.rx * k, fm.ry * k * 3, 0, 0, Math.PI * 2);
    g.fill();
  }
  g.strokeStyle = 'rgba(60,40,20,0.8)';
  for (const ck of pitch.cracks) line(g, [sx(ck.x0), sy(ck.y0), 1], [sx(ck.x1), sy(ck.y1), 1], 1.2);
  g.strokeStyle = '#fff';
  for (const x of [BOWLER_POPPING_X, BATTER_POPPING_X]) line(g, [sx(x), sy(1.83), 1], [sx(x), sy(-1.83), 1], 1);
  g.strokeStyle = '#f4ecd8';
  for (const x of [0, BATTER_STUMPS_X]) line(g, [sx(x), sy(0.114), 1], [sx(x), sy(-0.114), 1], 4);
  for (const r of spread) if (r.bounces[0]) dot(g, [sx(r.bounces[0].position.x), sy(r.bounces[0].position.y), 1], 3, 'rgba(255,255,255,0.85)');
  const vis = visible(result, t);
  g.strokeStyle = 'rgba(212,32,44,0.9)';
  path(g, vis.map((s) => [sx(s.p.x), sy(s.p.y), 1]), 2);
  const b0 = result.bounces[0];
  if (b0 && t >= b0.t) ring(g, [sx(b0.position.x), sy(b0.position.y), 1], 6, '#ffd34d');
  g.fillStyle = 'rgba(255,255,255,0.7)';
  g.textAlign = 'left';
  g.fillText(S.batter === 'right' ? 'off side' : 'leg side', 12, 14);
  g.fillText(S.batter === 'right' ? 'leg side' : 'off side', 12, h - 6);
}

// small drawing helpers
type P3 = [number, number, number];
function poly(g: CanvasRenderingContext2D, pts: P3[], fill: string) {
  if (pts.some((p) => p[2] <= 0.1)) return;
  g.beginPath();
  pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
  g.closePath();
  g.fillStyle = fill;
  g.fill();
}
function line(g: CanvasRenderingContext2D, a: P3, b: P3, width: number, color?: string) {
  if (color) g.strokeStyle = color;
  g.lineWidth = width;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(a[0], a[1]);
  g.lineTo(b[0], b[1]);
  g.stroke();
}
function path(g: CanvasRenderingContext2D, pts: P3[], width: number) {
  if (pts.length < 2) return;
  g.lineWidth = width;
  g.lineJoin = 'round';
  g.beginPath();
  pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
  g.stroke();
}
function dot(g: CanvasRenderingContext2D, p: P3, r: number, fill: string) {
  g.fillStyle = fill;
  g.beginPath();
  g.arc(p[0], p[1], r, 0, Math.PI * 2);
  g.fill();
}
function ring(g: CanvasRenderingContext2D, p: P3, r: number, stroke: string) {
  g.strokeStyle = stroke;
  g.lineWidth = 2;
  g.beginPath();
  g.arc(p[0], p[1], r, 0, Math.PI * 2);
  g.stroke();
}
const sub3 = (a: Vec3, b: Vec3) => v3(a.x - b.x, a.y - b.y, a.z - b.z);
const dot3 = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross3 = (a: Vec3, b: Vec3) => v3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const norm3 = (a: Vec3) => { const l = Math.hypot(a.x, a.y, a.z); return v3(a.x / l, a.y / l, a.z / l); };

// ---------------------------------------------------------------- animation
let t0 = 0;
let raf = 0;
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
function endTime() {
  const d = result.samples[result.samples.length - 1].t;
  return shot && shot.samples.length ? Math.max(d, shot.samples[shot.samples.length - 1].t) : d;
}
function drawAll(t: number) { tvView(t); sideView(t); mapView(t); fieldView(t); }

let fieldXf = { cx: 0, cy: 0, k: 1, mid: BATTER_STUMPS_X / 2 };
/** Whole ground from above: the shot's path and (for spreads) a wagon wheel. */
function fieldView(t: number) {
  const { g, w, h } = fit($('field') as HTMLCanvasElement);
  const cx = w / 2, cy = h / 2;
  const R = 68;
  const k = (Math.min(w, h) / 2 - 8) / R;
  const mid = BATTER_STUMPS_X / 2;
  // Bowler's end at the top; looking down, the bowler's left (+y) is screen right.
  const X = (p: Vec3): P3 => [cx + p.y * k, cy + (p.x - mid) * k, 1];
  fieldXf = { cx, cy, k, mid };
  g.fillStyle = '#0f261a';
  g.fillRect(0, 0, w, h);
  g.fillStyle = '#2d5a3c';
  g.beginPath(); g.arc(cx, cy, 65 * k, 0, Math.PI * 2); g.fill();
  g.strokeStyle = 'rgba(255,255,255,0.8)'; g.lineWidth = 1.5;
  g.beginPath(); g.arc(cx, cy, 65 * k, 0, Math.PI * 2); g.stroke();
  g.strokeStyle = 'rgba(255,255,255,0.25)'; g.setLineDash([4, 4]);
  g.beginPath(); g.arc(cx, cy, 27.4 * k, 0, Math.PI * 2); g.stroke();
  g.setLineDash([]);
  const a = X(v3(0, -1.5, 0)), b = X(v3(BATTER_STUMPS_X, 1.5, 0));
  g.fillStyle = pitchColour();
  g.fillRect(Math.min(a[0], b[0]), a[1], Math.abs(b[0] - a[0]), b[1] - a[1]);
  for (const s of spreadShots) {
    if (!s.samples.length) continue;
    const end = s.samples[s.samples.length - 1].p;
    g.strokeStyle = s.contact === 'middle' ? 'rgba(255,255,255,0.45)' : 'rgba(255,211,77,0.7)';
    line(g, X(s.contactPoint!), X(end), 1.2);
  }
  // Fielders (over mode): the one involved in this ball is highlighted.
  const involved = S.mode === 'over' && overRes ? (overRes.balls[ballIdx].outcome.fielding?.fielder ?? '') : '';
  g.font = '11px Barlow, sans-serif';
  for (const f of fielders) {
    const p = X(f.p);
    const hot = f.name === involved;
    dot(g, p, hot ? 6 : 4.5, hot ? '#ffd34d' : '#f3f1e8');
    g.fillStyle = hot ? '#ffd34d' : 'rgba(255,255,255,0.75)';
    g.textAlign = 'center';
    const cordon = f.keeper || f.name.includes('slip');
    if (!cordon || hot) labelFielder(g, f, p[0], p[1], cx);
  }
  const cordon = fielders.filter((f) => f.keeper || f.name.includes('slip'));
  if (cordon.length > 1 && !cordon.some((f) => f.name === involved)) {
    const avg = cordon.reduce((a, f) => v3(a.x + f.p.x / cordon.length, a.y + f.p.y / cordon.length, 0), v3(0, 0, 0));
    const p = X(avg);
    g.fillStyle = 'rgba(255,255,255,0.75)';
    g.fillText(cordon.length > 2 ? `keeper and ${cordon.length - 1} slip${cordon.length > 2 ? 's' : ''}` : 'keeper and slip', p[0], p[1] + 18);
  }
  if (shot && shot.samples.length) {
    const pts = shot.samples.filter((s) => s.t <= t).map((s) => X(s.p));
    g.strokeStyle = '#ffffff';
    path(g, pts, 2);
    const cur = pts[pts.length - 1];
    if (cur) dot(g, cur, 4, '#d4202c');
  }
  g.fillStyle = 'rgba(255,255,255,0.8)';
  g.font = '13px Barlow, sans-serif';
  g.textAlign = 'center';
  const offRight = offSign() > 0;
  g.fillText(offRight ? 'off side' : 'leg side', w - 40, cy);
  g.fillText(offRight ? 'leg side' : 'off side', 40, cy);
  g.fillText('bowler\'s end', cx, cy - 65 * k + 16);
  const end = shot?.samples.length ? shot.samples[shot.samples.length - 1].t : 0;
  if (S.mode === 'over' && overRes && t >= end) {
    const o = overRes.balls[ballIdx].outcome;
    const word = o.wicket ? 'OUT' : o.boundary ? String(o.boundary) : o.wide ? 'WIDE' : o.runs ? `${o.runs} run${o.runs > 1 ? 's' : ''}` : '';
    if (word) {
      g.font = '700 30px "Barlow Condensed", sans-serif';
      g.fillStyle = o.wicket ? '#ff6b6b' : '#ffd34d';
      g.textAlign = 'left';
      g.fillText(word, 14, 34);
    }
  }
}
function startAnim() {
  cancelAnimationFrame(raf);
  if (reduced) { drawAll(endTime()); animDone(); return; }
  t0 = performance.now();
  const step = () => {
    const speed = Number(($('slow') as HTMLSelectElement).value);
    const t = ((performance.now() - t0) / 1000) * speed;
    drawAll(Math.min(t, endTime()));
    if (t < endTime()) raf = requestAnimationFrame(step);
    else animDone();
  };
  raf = requestAnimationFrame(step);
}

// ---------------------------------------------------------------- events
function save() {
  try { localStorage.setItem('delivery-lab-v2', JSON.stringify(S)); } catch { /* storage unavailable */ }
  (window as any).claude?.hot?.snapshot?.(() => S);
}
for (const [k, , , , , fmt] of ALL) {
  $(k).addEventListener('input', (e) => {
    setV(k, Number((e.target as HTMLInputElement).value));
    $(`${k}-o`).textContent = fmt(getV(k));
    $('paceNote').textContent = paceNote();
    save();
    run();
  });
}
const onSel = (id: string, fn: (v: string) => void) => $(id).addEventListener('change', (e) => {
  fn((e.target as HTMLSelectElement).value);
  syncControls();
  save();
  run();
});
onSel('batOn', (v) => { S.batOn = v as State['batOn']; });
onSel('batterPreset', (v) => {
  const b = SAMPLE_BATTERS.find((x) => x.name === v)!;
  S.batterPreset = v; S.batSkill = b.skill; S.batPower = b.power; S.batHeight = b.heightM; S.batter = b.hand;
  S.batTechnique = b.technique ?? b.skill; S.batFootwork = b.footwork ?? 10; S.batStance = b.stance ?? 'balanced'; S.batMent = { ...DEFAULT_MENTAL, ...b.mental };
  innings = null;
});
onSel('mode', (v) => { S.mode = v as State['mode']; S = S.mode === 'manual' ? fromPreset(S.preset, S) : fromType(S.dtype, S); innings = null; });
onSel('approach', (v) => { S.approach = v as State['approach']; });
onSel('tempoThis', (v) => { S.tempoThis = v as State['tempoThis']; });
onSel('tempoOther', (v) => { S.tempoOther = v as State['tempoOther']; });
onSel('otherBowler', (v) => { S.otherBowler = v; innings = null; });
onSel('batStance', (v) => { S.batStance = v as Stance; });
onSel('managerStance', (v) => { S.managerStance = v as State['managerStance']; });
onSel('wear', (v) => { S.wear = v as State['wear']; innings = null; });
onSel('strategy', (v) => { S.strategy = v; });
onSel('nonStriker', (v) => { S.nonStriker = v; innings = null; });
onSel('batter', (v) => { S.batter = v as State['batter']; });
onSel('arm', (v) => { S.arm = v as State['arm']; });
onSel('wicket', (v) => { S.wicket = v as State['wicket']; });
onSel('bowlerPreset', (v) => { S = fromBowler(v, S); });
onSel('dtype', (v) => { S = fromType(v as DeliveryType, S); });
onSel('style', (v) => { S.style = v as BowlerStyle; });
onSel('fieldMode', (v) => {
  // Switching to custom starts from the field on show.
  if (v === 'custom' && !S.customField) S.customField = currentSpots();
  S.fieldMode = v;
});
onSel('plan', (v) => { S.plan = v; });
onSel('preset', (v) => { S = fromPreset(v, S); });
onSel('shiny', (v) => { S.shiny = v as State['shiny']; });
onSel('brand', (v) => { S.brand = v as BallBrand; });
onSel('pitchPreset', (v) => { S = fromPitch(v, S); });
$('bowl').addEventListener('click', () => { S.seed = 1 + Math.floor(Math.random() * 99999); save(); run(); });
$('nextOver').addEventListener('click', () => nextOver());
$('nextBall').addEventListener('click', () => nextBall());
$('sim5').addEventListener('click', () => simOvers(5));
$('simN').addEventListener('click', () => simOvers(Math.max(1, Math.min(90, Math.round(Number(($('simCount') as HTMLInputElement).value) || 10)))));
$('newInnings').addEventListener('click', () => { innings = null; overLog = []; S.seed = 1 + Math.floor(Math.random() * 99999); save(); bowlOver(); });
$('replay').addEventListener('click', () => { autoplay = false; startAnim(); });
$('spread').addEventListener('click', () => runSpread());
$('spell').addEventListener('click', () => runSpell());
// Field editor: drag fielders on the ground view.
{
  const fc = $('field') as HTMLCanvasElement;
  let dragging = -1;
  const local = (e: PointerEvent) => { const r = fc.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const toScreen = (p: Vec3) => [fieldXf.cx + p.y * fieldXf.k, fieldXf.cy + (p.x - fieldXf.mid) * fieldXf.k];
  const hit = (px: number, py: number) => {
    let best = -1;
    let bd = 16;
    fielders.forEach((f, i) => {
      if (f.keeper || f.bowler) return;
      const [sx, sy] = toScreen(f.p);
      const d = Math.hypot(sx - px, sy - py);
      if (d < bd) { bd = d; best = i; }
    });
    return best;
  };
  fc.addEventListener('pointerdown', (e) => {
    if (S.mode !== 'over' || !fielders.length) return;
    const [px, py] = local(e);
    dragging = hit(px, py);
    if (dragging < 0) return;
    autoplay = false;
    fc.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  fc.addEventListener('pointermove', (e) => {
    const [px, py] = local(e);
    if (dragging < 0) { fc.style.cursor = S.mode === 'over' && hit(px, py) >= 0 ? 'grab' : ''; return; }
    fc.style.cursor = 'grabbing';
    let y = (px - fieldXf.cx) / fieldXf.k;
    let x = (py - fieldXf.cy) / fieldXf.k + fieldXf.mid;
    const r = Math.hypot(x - fieldXf.mid, y);
    if (r > 63) { x = fieldXf.mid + ((x - fieldXf.mid) * 63) / r; y = (y * 63) / r; }
    const off = overRes ? (overRes.balls[ballIdx].strikerHand === 'right' ? 1 : -1) : 1;
    const az = (Math.atan2(off * y, BATTER_STUMPS_X - x) * 180) / Math.PI;
    const d = Math.hypot(BATTER_STUMPS_X - x, y);
    fielders[dragging] = { ...fielders[dragging], p: v3(x, y, 0), az, d, name: positionName(az, d) };
    drawAll(endTime());
  });
  const drop = () => {
    if (dragging < 0) return;
    dragging = -1;
    fc.style.cursor = '';
    const off = overRes ? (overRes.balls[ballIdx].strikerHand === 'right' ? 1 : -1) : 1;
    S.customField = fielders.map((f) => {
      const az = (Math.atan2(off * f.p.y, BATTER_STUMPS_X - f.p.x) * 180) / Math.PI;
      const d = Math.hypot(BATTER_STUMPS_X - f.p.x, f.p.y);
      return { name: f.keeper ? 'the keeper' : f.bowler ? 'the bowler' : positionName(az, d), az, d };
    });
    S.fieldMode = 'custom';
    syncControls();
    save();
    // Bowl the same over again with the new field.
    bowlOver(false, ballIdx);
  };
  fc.addEventListener('pointerup', drop);
  fc.addEventListener('pointercancel', drop);
}
const ro = new ResizeObserver(() => { if (result) drawAll(endTime()); });
ro.observe($('tv'));

function start(saved: Partial<State> | null) {
  if (!saved || !Object.keys(saved).length) {
    try { saved = JSON.parse(localStorage.getItem('delivery-lab-v2') || 'null', renameOldPlans); } catch { saved = null; }
  }
  if (saved && typeof saved === 'object') S = { ...S, ...saved, attr: { ...S.attr, ...(saved.attr ?? {}) }, phys: { ...S.phys, ...(saved.phys ?? {}) }, ment: { ...S.ment, ...(saved.ment ?? {}) }, batMent: { ...S.batMent, ...(saved.batMent ?? {}) } };
  syncControls();
  run();
}
const hot = (window as any).claude?.hot;
if (hot?.ready) hot.ready((d: Partial<State>) => start(d)); else start(null);
