// Era-specific arena configuration for the 3D court ("Assistir ao Jogo").
//
// Pure module (no three.js) returning frozen constants so every memo and
// React.memo boundary sees a referentially stable prop across 5 Hz scoreboard
// ticks. Court floor line markings depend on the exact season end year rather
// than the era band (see hasRestrictedArc and threePointRadius).

export type EraBand = '80s' | '90s' | '2000s' | 'now';
export type CourtsideBoardMode = 'wood_painted' | 'backlit_roll' | 'led_coarse' | 'led';
export type UpperFasciaMode = 'painted_matte' | 'painted_soft' | 'led_coarse' | 'led';
export type ScoreboardFaceStyle = 'bulb_amber' | 'bulb_duo' | 'modern';
export type JumboStyle = 'mono_amber' | 'tri_color' | 'modern';
export type TableScreensMode = 'none' | 'crt' | 'modern';
export type VipChairStyle = 'bench_dark' | 'bench_team_dark' | 'vip';
export type CoachAttireStyle = 'suit_80s' | 'suit_90s' | 'suit_dark' | 'pullover';

export interface BenchAttire {
  readonly coachStyle: CoachAttireStyle;
  /** Per-instance [top, bottom/lapel] color pairs for coaches & assistants. */
  readonly coachPalettes: readonly (readonly [string, string])[];
  /** True in 80s: bench warm-ups pair both team colors (primary top, secondary bottom). */
  readonly warmupTwoTone: boolean;
}

export interface EraArena {
  readonly band: EraBand;
  readonly courtsideBoard: CourtsideBoardMode;
  readonly courtsideEmissive: number;
  readonly courtsideFlare: boolean;
  readonly courtsideScrollBase: number;
  readonly courtsideScrollPeak: number;
  readonly courtsideRollPeriodS: number;
  readonly upperFascia: UpperFasciaMode;
  readonly upperEmissive: number;
  readonly scoreboard: {
    readonly scale: number;
    readonly faceStyle: ScoreboardFaceStyle;
    readonly chassisColor: string;
    readonly screenEmissive: number;
    readonly cornerPillars: boolean;
    readonly rings: 'none' | 'single_primary' | 'full';
    readonly trimEmissive: number;
    readonly accentEmissive: number;
  };
  readonly jumboStyle: JumboStyle;
  readonly jumboTopBarEmissive: number;
  readonly backboardLed: boolean;
  readonly clockTopLed: boolean;
  readonly spotBeamsStrength: number;
  readonly roofLampColor: string;
  readonly lights: {
    readonly keyColor: string;
    readonly keyScale: number;
    readonly hemiSky: string;
    readonly ambientColor: string;
    readonly fillColor: string;
    readonly rimColor: string;
  };
  readonly env: {
    readonly bankColor: string;
    readonly bankBoost: number;
    readonly coolColor: string;
    readonly coolBoost: number;
    readonly horizonPrimaryBoost: number;
    readonly horizonSecondaryBoost: number;
  };
  readonly tableScreens: TableScreensMode;
  readonly vipChairStyle: VipChairStyle;
  readonly tvCameraCount: 2 | 4;
  readonly floorVarnish: {
    readonly roughnessMapScale: number;
    readonly roughnessFlat: number;
    readonly envMapIntensity: number;
    readonly decalRoughness: number;
    readonly decalEnvMapIntensity: number;
  };
  readonly benchAttire: BenchAttire;
}

const LIGHTS_MODERN = Object.freeze({
  keyColor: '#fff4e2',
  keyScale: 1.0,
  hemiSky: '#e2ecff',
  ambientColor: '#9aa8c4',
  fillColor: '#fff0dc',
  rimColor: '#cde0ff',
});

const ENV_MODERN = Object.freeze({
  bankColor: '#fff5e4',
  bankBoost: 4.2,
  coolColor: '#dceaff',
  coolBoost: 2.6,
  horizonPrimaryBoost: 1.3,
  horizonSecondaryBoost: 1.1,
});

const VARNISH_MODERN = Object.freeze({
  roughnessMapScale: 1.0,
  roughnessFlat: 0.32,
  envMapIntensity: 0.60,
  decalRoughness: 0.34,
  decalEnvMapIntensity: 0.72,
});

// Coaches moved from suits to quarter-zip pullovers starting in 2020-21 (end year 2021).
const ATTIRE_PULLOVER: BenchAttire = Object.freeze({
  coachStyle: 'pullover',
  coachPalettes: Object.freeze([
    Object.freeze(['#1b1e26', '#151820'] as const),
    Object.freeze(['#242833', '#161922'] as const),
  ]),
  warmupTwoTone: false,
});

const ATTIRE_DARK_SUIT: BenchAttire = Object.freeze({
  coachStyle: 'suit_dark',
  coachPalettes: Object.freeze([
    Object.freeze(['#1c2436', '#141a28'] as const),
    Object.freeze(['#252a34', '#181c24'] as const),
    Object.freeze(['#1f293d', '#151c2b'] as const),
    Object.freeze(['#2d323d', '#1c2028'] as const),
  ]),
  warmupTwoTone: false,
});

const ATTIRE_90S_SUIT: BenchAttire = Object.freeze({
  coachStyle: 'suit_90s',
  coachPalettes: Object.freeze([
    Object.freeze(['#585d68', '#343842'] as const),
    Object.freeze(['#244537', '#172d24'] as const),
    Object.freeze(['#5c2432', '#3a1620'] as const),
    Object.freeze(['#474d59', '#2b2f38'] as const),
  ]),
  warmupTwoTone: false,
});

const ATTIRE_80S_SUIT: BenchAttire = Object.freeze({
  coachStyle: 'suit_80s',
  coachPalettes: Object.freeze([
    Object.freeze(['#b89f7d', '#5c4938'] as const),
    Object.freeze(['#7c5b42', '#3e2f24'] as const),
    Object.freeze(['#928875', '#4b463d'] as const),
    Object.freeze(['#9e7b5a', '#4d3b2c'] as const),
  ]),
  warmupTwoTone: true,
});

export const ERA_NOW: EraArena = Object.freeze({
  band: 'now',
  courtsideBoard: 'led',
  courtsideEmissive: 1.05,
  courtsideFlare: true,
  courtsideScrollBase: 0.065,
  courtsideScrollPeak: 0.24,
  courtsideRollPeriodS: 0,
  upperFascia: 'led',
  upperEmissive: 0.72,
  scoreboard: Object.freeze({
    scale: 1.0,
    faceStyle: 'modern',
    chassisColor: '#141720',
    screenEmissive: 1.0,
    cornerPillars: true,
    rings: 'full',
    trimEmissive: 0.75,
    accentEmissive: 0.65,
  }),
  jumboStyle: 'modern',
  jumboTopBarEmissive: 0.65,
  backboardLed: true,
  clockTopLed: true,
  spotBeamsStrength: 0.09,
  roofLampColor: '#fff6e4',
  lights: LIGHTS_MODERN,
  env: ENV_MODERN,
  tableScreens: 'modern',
  vipChairStyle: 'vip',
  tvCameraCount: 4,
  floorVarnish: VARNISH_MODERN,
  benchAttire: ATTIRE_PULLOVER,
});

// 2013-2020: identical modern arena, coaches still in dark navy/graphite suits.
const ERA_NOW_SUIT: EraArena = Object.freeze({
  ...ERA_NOW,
  benchAttire: ATTIRE_DARK_SUIT,
});

const ERA_2000S_SCOREBOARD = Object.freeze({
  scale: 1.0,
  faceStyle: 'modern' as const,
  chassisColor: '#141720',
  screenEmissive: 0.82,
  cornerPillars: true,
  rings: 'full' as const,
  trimEmissive: 0.45,
  accentEmissive: 0.40,
});

const ERA_2000S: EraArena = Object.freeze({
  band: '2000s',
  courtsideBoard: 'led_coarse',
  courtsideEmissive: 0.95,
  courtsideFlare: true,
  courtsideScrollBase: 0.038,
  courtsideScrollPeak: 0.14,
  courtsideRollPeriodS: 0,
  upperFascia: 'led_coarse',
  upperEmissive: 0.62,
  scoreboard: ERA_2000S_SCOREBOARD,
  jumboStyle: 'modern',
  jumboTopBarEmissive: 0.65,
  backboardLed: true,
  clockTopLed: true,
  spotBeamsStrength: 0.09,
  roofLampColor: '#fff6e4',
  lights: LIGHTS_MODERN,
  env: ENV_MODERN,
  tableScreens: 'modern',
  vipChairStyle: 'vip',
  tvCameraCount: 4,
  floorVarnish: VARNISH_MODERN,
  benchAttire: ATTIRE_DARK_SUIT,
});

// Red backboard perimeter LEDs debuted in 2002-03 (end year 2003).
const ERA_2000S_EARLY: EraArena = Object.freeze({
  ...ERA_2000S,
  backboardLed: false,
});

// Subtle lighting warmth so it layers cleanly under EraTVFilter's own cast.
const ERA_90S: EraArena = Object.freeze({
  band: '90s',
  courtsideBoard: 'backlit_roll',
  courtsideEmissive: 0.42,
  courtsideFlare: false,
  courtsideScrollBase: 0,
  courtsideScrollPeak: 0,
  courtsideRollPeriodS: 18,
  upperFascia: 'painted_soft',
  upperEmissive: 0.22,
  scoreboard: Object.freeze({
    scale: 0.85,
    faceStyle: 'bulb_duo',
    chassisColor: '#11141c',
    screenEmissive: 0.95,
    cornerPillars: false,
    rings: 'single_primary',
    trimEmissive: 0,
    accentEmissive: 0.55,
  }),
  jumboStyle: 'tri_color',
  jumboTopBarEmissive: 0.25,
  backboardLed: false,
  clockTopLed: false,
  spotBeamsStrength: 0.032,
  roofLampColor: '#ffebd0',
  lights: Object.freeze({
    keyColor: '#fff0d8',
    keyScale: 0.96,
    hemiSky: '#e8ecfa',
    ambientColor: '#a6adbf',
    fillColor: '#ffebd0',
    rimColor: '#d8e2f4',
  }),
  env: Object.freeze({
    bankColor: '#ffebd0',
    bankBoost: 3.6,
    coolColor: '#e2e6f0',
    coolBoost: 1.8,
    horizonPrimaryBoost: 0.65,
    horizonSecondaryBoost: 0.55,
  }),
  tableScreens: 'crt',
  vipChairStyle: 'bench_team_dark',
  tvCameraCount: 4,
  floorVarnish: Object.freeze({
    roughnessMapScale: 1.45,
    roughnessFlat: 0.48,
    envMapIntensity: 0.40,
    decalRoughness: 0.50,
    decalEnvMapIntensity: 0.46,
  }),
  benchAttire: ATTIRE_90S_SUIT,
});

const ERA_80S: EraArena = Object.freeze({
  band: '80s',
  courtsideBoard: 'wood_painted',
  courtsideEmissive: 0,
  courtsideFlare: false,
  courtsideScrollBase: 0,
  courtsideScrollPeak: 0,
  courtsideRollPeriodS: 0,
  upperFascia: 'painted_matte',
  upperEmissive: 0,
  scoreboard: Object.freeze({
    scale: 0.70,
    faceStyle: 'bulb_amber',
    chassisColor: '#0c0d11',
    screenEmissive: 0.90,
    cornerPillars: false,
    rings: 'none',
    trimEmissive: 0,
    accentEmissive: 0,
  }),
  jumboStyle: 'mono_amber',
  jumboTopBarEmissive: 0,
  backboardLed: false,
  clockTopLed: false,
  spotBeamsStrength: 0,
  roofLampColor: '#ffd699',
  lights: Object.freeze({
    keyColor: '#ffe9c6',
    keyScale: 0.92,
    hemiSky: '#efe8dc',
    ambientColor: '#b2ab9e',
    fillColor: '#ffe4be',
    rimColor: '#e6dfd2',
  }),
  env: Object.freeze({
    bankColor: '#ffd99e',
    bankBoost: 3.0,
    coolColor: '#e6dcc8',
    coolBoost: 1.1,
    horizonPrimaryBoost: 0.25,
    horizonSecondaryBoost: 0.22,
  }),
  tableScreens: 'none',
  vipChairStyle: 'bench_dark',
  tvCameraCount: 2,
  floorVarnish: Object.freeze({
    roughnessMapScale: 1.95,
    roughnessFlat: 0.64,
    envMapIntensity: 0.24,
    decalRoughness: 0.66,
    decalEnvMapIntensity: 0.28,
  }),
  benchAttire: ATTIRE_80S_SUIT,
});

/** Arena look for a season END year (1985 = 1984-85); null or >= 2021 is modern. */
export const eraArenaFor = (year: number | null): EraArena => {
  if (year === null || year >= 2021) return ERA_NOW;
  if (year >= 2013) return ERA_NOW_SUIT;
  if (year <= 1990) return ERA_80S;
  if (year <= 2000) return ERA_90S;
  if (year <= 2002) return ERA_2000S_EARLY;
  return ERA_2000S;
};

/** 4 ft restricted-area arc debuted in 1997-98 (end year 1998). */
export const hasRestrictedArc = (year: number | null): boolean =>
  year === null || year >= 1998;

/** Shortened 22 ft uniform three-point arc ran from 1994-95 to 1996-97 (end years 1995-1997). */
export const threePointRadius = (year: number | null): number =>
  year !== null && year >= 1995 && year <= 1997 ? 22 : 23.75;
