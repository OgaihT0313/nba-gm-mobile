// Visual customization data for Minha Carreira (pure module, no three.js).
//
// Keeps stable option ids and pt-BR labels for hairstyle, hair color, beard,
// eyes, accessories, socks and sneakers. Uniform/accessory colors store their
// semantic role (white, black, team primary, team secondary) instead of raw hex
// so the look follows team changes cleanly.
//
// `lookFromSeed(playerId)` reproduces the legacy seeded draw in PlayerRig.ts
// bit-for-bit so existing saves without `Player.look` keep the exact same look.

export type HairStyleIdx = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;
export type BeardStyleIdx = 0 | 1 | 2 | 3;
export type HairColorId = 'black' | 'dark_brown' | 'brown' | 'light_brown' | 'blonde';
export type EyeColorId = 'dark_brown' | 'brown' | 'amber' | 'hazel' | 'green';
export type AccessoryColor = 'white' | 'black' | 'primary' | 'secondary';
export type HeadbandStyle = 'none' | 'on';
export type SleeveStyle = 'none' | 'right_full' | 'left_full' | 'both_full' | 'right_half' | 'left_half' | 'both_half';
export type WristbandStyle = 'none' | 'right' | 'left' | 'both';
export type LegwearStyle = 'none' | 'sleeve_right' | 'sleeve_left' | 'sleeve_both' | 'pad_right' | 'pad_left' | 'pad_both';
export type ShoeColorId =
  | 'team_secondary'
  | 'team_primary'
  | 'white'
  | 'black'
  | 'red'
  | 'volt'
  | 'teal'
  | 'orange'
  | 'pink'
  | 'blue'
  | 'purple';

export interface CareerLook {
  /** Index into PlayerRig HAIR_STYLES (0 = Careca .. 7 = De lado). */
  hair: HairStyleIdx;
  hairColor: HairColorId;
  /** Index into PlayerRig BEARD_STYLES (0 = Sem barba, 1 = Cheia, 2 = Cavanhaque, 3 = Curta). */
  beard: BeardStyleIdx;
  eyes?: EyeColorId;
  headband: { style: HeadbandStyle; color: AccessoryColor };
  sleeve: { style: SleeveStyle; color: AccessoryColor };
  wristband: { style: WristbandStyle; color: AccessoryColor };
  legwear: { style: LegwearStyle; color: AccessoryColor };
  socks: AccessoryColor;
  shoe: ShoeColorId;
}

export const LOOK_WHITE = '#f4f4f4';
export const LOOK_BLACK = '#15161a';
export const LOOK_SHOE_BLACK = '#1a1b20';

/** Hairstyles ordered for the 4x2 creation grid (ids match HAIR_STYLES in PlayerRig.ts). */
export const HAIR_OPTIONS: readonly { id: HairStyleIdx; label: string }[] = [
  { id: 1, label: 'Raspado' },
  { id: 2, label: 'Corte alto' },
  { id: 3, label: 'Afro' },
  { id: 4, label: 'Cachos' },
  { id: 5, label: 'Trança' },
  { id: 6, label: 'Dreads' },
  { id: 7, label: 'De lado' },
  { id: 0, label: 'Careca' },
];

export const HAIR_COLOR_OPTIONS: readonly { id: HairColorId; label: string; hex: string }[] = [
  { id: 'black', label: 'Preto', hex: '#14110f' },
  { id: 'dark_brown', label: 'Castanho escuro', hex: '#191411' },
  { id: 'brown', label: 'Castanho', hex: '#261b14' },
  { id: 'light_brown', label: 'Castanho claro', hex: '#382619' },
  { id: 'blonde', label: 'Loiro', hex: '#c8a45c' },
];

/** Facial hair options (ids match BEARD_STYLES in PlayerRig.ts). */
export const BEARD_OPTIONS: readonly { id: BeardStyleIdx; label: string }[] = [
  { id: 0, label: 'Sem barba' },
  { id: 3, label: 'Curta' },
  { id: 2, label: 'Cavanhaque' },
  { id: 1, label: 'Cheia' },
];

export const EYE_COLOR_OPTIONS: readonly { id: EyeColorId; label: string; hex: string }[] = [
  { id: 'dark_brown', label: 'Castanho escuro', hex: '#2b1b12' },
  { id: 'brown', label: 'Castanho', hex: '#3a2417' },
  { id: 'amber', label: 'Mel', hex: '#4b311e' },
  { id: 'hazel', label: 'Avelã', hex: '#2f251b' },
  { id: 'green', label: 'Esverdeado', hex: '#4d4434' },
];

export const ACCESSORY_COLOR_OPTIONS: readonly { id: AccessoryColor; label: string }[] = [
  { id: 'white', label: 'Branco' },
  { id: 'black', label: 'Preto' },
  { id: 'primary', label: 'Cor do time' },
  { id: 'secondary', label: 'Segunda cor' },
];

export const HEADBAND_OPTIONS: readonly { id: HeadbandStyle; label: string }[] = [
  { id: 'none', label: 'Nenhuma' },
  { id: 'on', label: 'Com faixa' },
];

export const SLEEVE_OPTIONS: readonly { id: SleeveStyle; label: string }[] = [
  { id: 'none', label: 'Nenhuma' },
  { id: 'right_full', label: 'Direita inteira' },
  { id: 'left_full', label: 'Esquerda inteira' },
  { id: 'both_full', label: 'Duas inteiras' },
  { id: 'right_half', label: 'Direita curta' },
  { id: 'left_half', label: 'Esquerda curta' },
  { id: 'both_half', label: 'Duas curtas' },
];

export const WRISTBAND_OPTIONS: readonly { id: WristbandStyle; label: string }[] = [
  { id: 'none', label: 'Nenhuma' },
  { id: 'right', label: 'Direita' },
  { id: 'left', label: 'Esquerda' },
  { id: 'both', label: 'Ambas' },
];

export const LEGWEAR_OPTIONS: readonly { id: LegwearStyle; label: string }[] = [
  { id: 'none', label: 'Nenhuma' },
  { id: 'sleeve_right', label: 'Manga direita' },
  { id: 'sleeve_left', label: 'Manga esquerda' },
  { id: 'sleeve_both', label: 'Duas mangas' },
  { id: 'pad_right', label: 'Joelheira direita' },
  { id: 'pad_left', label: 'Joelheira esquerda' },
  { id: 'pad_both', label: 'Duas joelheiras' },
];

export const SHOE_OPTIONS: readonly { id: ShoeColorId; label: string; hex?: string }[] = [
  { id: 'team_secondary', label: 'Segunda cor' },
  { id: 'team_primary', label: 'Cor do time' },
  { id: 'white', label: 'Branco', hex: LOOK_WHITE },
  { id: 'black', label: 'Preto', hex: LOOK_SHOE_BLACK },
  { id: 'red', label: 'Vermelho', hex: '#d6262e' },
  { id: 'volt', label: 'Verde-limão', hex: '#c8f031' },
  { id: 'teal', label: 'Turquesa', hex: '#1fb5ad' },
  { id: 'orange', label: 'Laranja', hex: '#ff7a1a' },
  { id: 'pink', label: 'Rosa', hex: '#ff5fa2' },
  { id: 'blue', label: 'Azul', hex: '#3f6fe0' },
  { id: 'purple', label: 'Roxo', hex: '#9b4dff' },
];

const LOUD_SHOE_IDS: readonly ShoeColorId[] = ['red', 'volt', 'teal', 'orange', 'pink', 'blue', 'purple'];
const OWN_COLOR_ROLES: readonly AccessoryColor[] = ['white', 'black', 'primary', 'secondary'];
const SLEEVE_SEED_ROLES: readonly AccessoryColor[] = ['black', 'white', 'primary'];
const LEG_SEED_ROLES: readonly AccessoryColor[] = ['black', 'white'];

const HAIR_COLOR_BY_ID = new Map<HairColorId, string>(HAIR_COLOR_OPTIONS.map((o) => [o.id, o.hex]));
const EYE_COLOR_BY_ID = new Map<EyeColorId, string>(EYE_COLOR_OPTIONS.map((o) => [o.id, o.hex]));
const SHOE_HEX_BY_ID = new Map<ShoeColorId, string>(
  SHOE_OPTIONS.filter((o): o is { id: ShoeColorId; label: string; hex: string } => !!o.hex).map((o) => [o.id, o.hex]),
);

const VALID_HAIR_COLORS = new Set<string>(HAIR_COLOR_OPTIONS.map((o) => o.id));
const VALID_EYE_COLORS = new Set<string>(EYE_COLOR_OPTIONS.map((o) => o.id));
const VALID_ACC_COLORS = new Set<string>(ACCESSORY_COLOR_OPTIONS.map((o) => o.id));
const VALID_HEADBANDS = new Set<string>(HEADBAND_OPTIONS.map((o) => o.id));
const VALID_SLEEVES = new Set<string>(SLEEVE_OPTIONS.map((o) => o.id));
const VALID_WRISTBANDS = new Set<string>(WRISTBAND_OPTIONS.map((o) => o.id));
const VALID_LEGWEAR = new Set<string>(LEGWEAR_OPTIONS.map((o) => o.id));
const VALID_SHOES = new Set<string>(SHOE_OPTIONS.map((o) => o.id));

/** Default visual for a fresh career player on Step 1. */
export const DEFAULT_CAREER_LOOK: CareerLook = {
  hair: 2,
  hairColor: 'black',
  beard: 3,
  eyes: 'dark_brown',
  headband: { style: 'none', color: 'white' },
  sleeve: { style: 'none', color: 'black' },
  wristband: { style: 'none', color: 'white' },
  legwear: { style: 'none', color: 'black' },
  socks: 'white',
  shoe: 'team_secondary',
};

/** Stable FNV-1a roll in [0, 1), identical to PlayerRig.ts. */
export const seeded = (id: string): number => {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10000) / 10000;
};

const pickSeeded = <T>(playerId: string, salt: string, list: readonly T[]): T =>
  list[Math.floor(seeded(playerId + salt) * list.length)];

/**
 * Reproduces the legacy seeded visual draw in PlayerRig.setPlayer bit-for-bit.
 * Used both as the fallback for saves without `look` and as the single source
 * of truth for procedural players in GM and Career modes.
 */
export const lookFromSeed = (playerId: string): CareerLook => {
  const hairRoll = seeded(playerId + 'hairstyle');
  const styleIdx = hairRoll < 0.12 ? 0 : 1 + Math.floor(((hairRoll - 0.12) / 0.88) * 7);
  const hair = Math.min(7, styleIdx) as HairStyleIdx;

  const hairColorRoll = seeded(playerId + 'haircol');
  const hairColor: HairColorId = hairColorRoll < 0.56 ? 'black'
    : hairColorRoll < 0.78 ? 'dark_brown'
      : hairColorRoll < 0.90 ? 'brown'
        : hairColorRoll < 0.96 ? 'light_brown'
          : 'blonde';

  const beardRoll = seeded(playerId + 'beard');
  const beard = (beardRoll < 0.44 ? 0 : beardRoll < 0.68 ? 1 : beardRoll < 0.84 ? 2 : 3) as BeardStyleIdx;

  const eyes = pickSeeded(playerId, 'eye', EYE_COLOR_OPTIONS).id;

  const headbandOn = seeded(playerId + 'band') < 0.22;
  const headbandColor = pickSeeded(playerId, 'bandc', OWN_COLOR_ROLES);

  const sleeveSide = seeded(playerId + 'sleeve');
  const sleeveColor = pickSeeded(playerId, 'sleevec', SLEEVE_SEED_ROLES);
  const full = seeded(playerId + 'full') < 0.48;
  const sleeveStyle: SleeveStyle = sleeveSide < 0.20
    ? (full ? 'left_full' : 'left_half')
    : sleeveSide < 0.29
      ? (full ? 'right_full' : 'right_half')
      : 'none';
  const leftForearmCovered = sleeveStyle === 'left_full';

  const bands = seeded(playerId + 'wrist');
  const wristColor = pickSeeded(playerId, 'wristc', OWN_COLOR_ROLES);
  const wristStyle: WristbandStyle = bands < 0.16 && !leftForearmCovered
    ? 'both'
    : bands < 0.30
      ? 'right'
      : 'none';

  const leg = seeded(playerId + 'leg');
  const legColor = pickSeeded(playerId, 'legc', LEG_SEED_ROLES);
  const legStyle: LegwearStyle = leg < 0.11 ? 'sleeve_right'
    : leg < 0.20 ? 'sleeve_left'
      : leg < 0.26 ? 'pad_right'
        : leg < 0.30 ? 'pad_left'
          : 'none';

  const socks: AccessoryColor = seeded(playerId + 'sock') < 0.26 ? 'black' : 'white';

  const shoeRoll = seeded(playerId + 'shoe');
  const shoe: ShoeColorId = shoeRoll < 0.42 ? 'team_secondary'
    : shoeRoll < 0.62 ? 'white'
      : shoeRoll < 0.82 ? 'black'
        : pickSeeded(playerId, 'shoec', LOUD_SHOE_IDS);

  return {
    hair,
    hairColor,
    beard,
    eyes,
    headband: { style: headbandOn ? 'on' : 'none', color: headbandColor },
    sleeve: { style: sleeveStyle, color: sleeveColor },
    wristband: { style: wristStyle, color: wristColor },
    legwear: { style: legStyle, color: legColor },
    socks,
    shoe,
  };
};

const clampInt = (v: unknown, lo: number, hi: number, fallback: number): number => {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  const r = Math.round(v);
  return r < lo ? lo : r > hi ? hi : r;
};

const pickValid = <T extends string>(v: unknown, valid: Set<string>, fallback: T): T =>
  (typeof v === 'string' && valid.has(v) ? (v as T) : fallback);

/**
 * Safely normalizes a CareerLook (including malformed or partial data from a
 * save file), clamping numeric indices and replacing unknown ids with defaults.
 */
export const normalizeCareerLook = (raw: unknown, fallback: CareerLook = DEFAULT_CAREER_LOOK): CareerLook => {
  if (!raw || typeof raw !== 'object') return { ...fallback };
  const o = raw as Record<string, unknown>;
  const hb = o.headband && typeof o.headband === 'object' ? (o.headband as Record<string, unknown>) : null;
  const sl = o.sleeve && typeof o.sleeve === 'object' ? (o.sleeve as Record<string, unknown>) : null;
  const wr = o.wristband && typeof o.wristband === 'object' ? (o.wristband as Record<string, unknown>) : null;
  const lg = o.legwear && typeof o.legwear === 'object' ? (o.legwear as Record<string, unknown>) : null;

  return {
    hair: clampInt(o.hair, 0, 7, fallback.hair) as HairStyleIdx,
    hairColor: pickValid(o.hairColor, VALID_HAIR_COLORS, fallback.hairColor),
    beard: clampInt(o.beard, 0, 3, fallback.beard) as BeardStyleIdx,
    eyes: o.eyes === undefined
      ? fallback.eyes
      : pickValid(o.eyes, VALID_EYE_COLORS, fallback.eyes ?? 'dark_brown'),
    headband: {
      style: pickValid(hb?.style, VALID_HEADBANDS, fallback.headband.style),
      color: pickValid(hb?.color, VALID_ACC_COLORS, fallback.headband.color),
    },
    sleeve: {
      style: pickValid(sl?.style, VALID_SLEEVES, fallback.sleeve.style),
      color: pickValid(sl?.color, VALID_ACC_COLORS, fallback.sleeve.color),
    },
    wristband: {
      style: pickValid(wr?.style, VALID_WRISTBANDS, fallback.wristband.style),
      color: pickValid(wr?.color, VALID_ACC_COLORS, fallback.wristband.color),
    },
    legwear: {
      style: pickValid(lg?.style, VALID_LEGWEAR, fallback.legwear.style),
      color: pickValid(lg?.color, VALID_ACC_COLORS, fallback.legwear.color),
    },
    socks: pickValid(o.socks, VALID_ACC_COLORS, fallback.socks),
    shoe: pickValid(o.shoe, VALID_SHOES, fallback.shoe),
  };
};

/** Random look for the creation screen's "Sortear" button. */
export const randomCareerLook = (rng: () => number = Math.random): CareerLook => {
  const pick = <T>(list: readonly T[]): T => list[Math.floor(rng() * list.length)];
  const accCol = (): AccessoryColor => pick(ACCESSORY_COLOR_OPTIONS).id;
  return {
    hair: pick(HAIR_OPTIONS).id,
    hairColor: rng() < 0.72 ? pick(['black', 'dark_brown', 'brown'] as const) : pick(HAIR_COLOR_OPTIONS).id,
    beard: pick(BEARD_OPTIONS).id,
    eyes: pick(EYE_COLOR_OPTIONS).id,
    headband: { style: rng() < 0.28 ? 'on' : 'none', color: accCol() },
    sleeve: { style: rng() < 0.45 ? pick(SLEEVE_OPTIONS).id : 'none', color: accCol() },
    wristband: { style: rng() < 0.4 ? pick(WRISTBAND_OPTIONS).id : 'none', color: accCol() },
    legwear: { style: rng() < 0.4 ? pick(LEGWEAR_OPTIONS).id : 'none', color: accCol() },
    socks: rng() < 0.65 ? 'white' : accCol(),
    shoe: pick(SHOE_OPTIONS).id,
  };
};

/* ------------------------------------------------------------------ */
/* Resolving roles to concrete colors for a given team kit             */
/* ------------------------------------------------------------------ */

export const resolveHairHex = (id: HairColorId): string => HAIR_COLOR_BY_ID.get(id) ?? '#14110f';
export const resolveEyeHex = (id: EyeColorId | undefined): string => (id ? EYE_COLOR_BY_ID.get(id) : undefined) ?? '#2b1b12';

export const resolveAccessoryHex = (role: AccessoryColor, team: { primary: string; secondary: string }): string => {
  if (role === 'white') return LOOK_WHITE;
  if (role === 'black') return LOOK_BLACK;
  if (role === 'primary') return team.primary;
  return team.secondary;
};

export const resolveShoeHex = (id: ShoeColorId, team: { primary: string; secondary: string }): string => {
  if (id === 'team_secondary') return team.secondary;
  if (id === 'team_primary') return team.primary;
  return SHOE_HEX_BY_ID.get(id) ?? team.secondary;
};

const srgbToLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

/** Matches `new THREE.Color(shoe)` luminance check in PlayerRig.ts without importing three. */
export const soleColorForShoe = (hex: string): string => {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  const n = parseInt(h, 16) || 0;
  const r = srgbToLinear(((n >> 16) & 255) / 255);
  const g = srgbToLinear(((n >> 8) & 255) / 255);
  const b = srgbToLinear((n & 255) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.6 ? '#1c1d22' : '#f2f2ee';
};

export interface ResolvedLook {
  hairStyleIdx: HairStyleIdx;
  hairHex: string;
  beardIdx: BeardStyleIdx;
  beardHex: string;
  eyeHex: string;
  headbandOn: boolean;
  headbandHex: string;
  /** Indexed by PlayerRig driver side: 0 = anatomical right (-X), 1 = anatomical left (+X). */
  sleeveUpOn: [boolean, boolean];
  sleeveForeOn: [boolean, boolean];
  sleeveHex: string;
  wristOn: [boolean, boolean];
  wristHex: string;
  legSleeveOn: [boolean, boolean];
  kneePadOn: [boolean, boolean];
  legHex: string;
  sockHex: string;
  shoeHex: string;
  soleHex: string;
  accentHex: string;
}

/** Resolves a normalized CareerLook against a team's uniform colors. */
export const resolveLookForTeam = (
  look: CareerLook,
  team: { primary: string; secondary: string },
): ResolvedLook => {
  const hairHex = resolveHairHex(look.hairColor);
  // Bleached blonde hair keeps a dark natural beard (same rule as PlayerRig.ts).
  const beardHex = look.hairColor === 'blonde' ? resolveHairHex('dark_brown') : hairHex;
  const eyeHex = resolveEyeHex(look.eyes);

  const headbandOn = look.headband.style === 'on';
  const headbandHex = resolveAccessoryHex(look.headband.color, team);

  const sl = look.sleeve.style;
  const sleeveUpOn: [boolean, boolean] = [
    sl === 'right_half' || sl === 'right_full' || sl === 'both_half' || sl === 'both_full',
    sl === 'left_half' || sl === 'left_full' || sl === 'both_half' || sl === 'both_full',
  ];
  const sleeveForeOn: [boolean, boolean] = [
    sl === 'right_full' || sl === 'both_full',
    sl === 'left_full' || sl === 'both_full',
  ];
  const sleeveHex = resolveAccessoryHex(look.sleeve.color, team);

  const wr = look.wristband.style;
  const wristOn: [boolean, boolean] = [
    wr === 'right' || wr === 'both',
    wr === 'left' || wr === 'both',
  ];
  const wristHex = resolveAccessoryHex(look.wristband.color, team);

  const lg = look.legwear.style;
  const legSleeveOn: [boolean, boolean] = [
    lg === 'sleeve_right' || lg === 'sleeve_both',
    lg === 'sleeve_left' || lg === 'sleeve_both',
  ];
  const kneePadOn: [boolean, boolean] = [
    lg === 'pad_right' || lg === 'pad_both',
    lg === 'pad_left' || lg === 'pad_both',
  ];
  const legHex = resolveAccessoryHex(look.legwear.color, team);

  const sockHex = resolveAccessoryHex(look.socks, team);

  const shoeHex = resolveShoeHex(look.shoe, team);
  const soleHex = soleColorForShoe(shoeHex);
  const accentHex = shoeHex === team.secondary ? team.primary
    : shoeHex === LOOK_WHITE ? team.primary
      : team.secondary;

  return {
    hairStyleIdx: look.hair,
    hairHex,
    beardIdx: look.beard,
    beardHex,
    eyeHex,
    headbandOn,
    headbandHex,
    sleeveUpOn,
    sleeveForeOn,
    sleeveHex,
    wristOn,
    wristHex,
    legSleeveOn,
    kneePadOn,
    legHex,
    sockHex,
    shoeHex,
    soleHex,
    accentHex,
  };
};

export const hairLabel = (idx: HairStyleIdx): string =>
  HAIR_OPTIONS.find((o) => o.id === idx)?.label ?? 'Raspado';

export const hairColorLabel = (id: HairColorId): string =>
  HAIR_COLOR_OPTIONS.find((o) => o.id === id)?.label ?? 'Preto';

export const beardLabel = (idx: BeardStyleIdx): string =>
  BEARD_OPTIONS.find((o) => o.id === idx)?.label ?? 'Sem barba';
