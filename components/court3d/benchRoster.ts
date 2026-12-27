// Pure bench-roster selection for the 3D sidelines (no three.js so check scripts can run it in Node).
//
// Picks up to 7 real active reserves per team (roster minus the 5 on court and
// injured/suspended players, ordered by who plays the most) and resolves
// deterministic skin tones and heights for reserves and head coaches.
import type { CareerLook } from '../../services/career/careerLook';

export const MAX_BENCH_RESERVES = 7;
export const DEFAULT_PLAYER_HEIGHT_CM = 198;
export const DEFAULT_COACH_HEIGHT_CM = 188;
/** Shared Z for all 20 team bench chairs, seated reserves/assistants, and coolers.
 *  Leaves ~2.32 ft to the sideline LED rear (-31.275) and ~2.0 ft to the safety rail (-36.45). */
export const BENCH_ROW_Z = -(25 + 8.6);

export const BENCH_SKIN_TONES = [
  '#f1c7a3',
  '#d9a57c',
  '#b97a52',
  '#8d5a3b',
  '#6b4029',
  '#4a2c1d',
] as const;

export interface BenchPerson {
  id: string;
  skinTone: string;
  heightCm: number;
  /** Optional custom career visual, so the career player keeps his hair on the bench. */
  look?: CareerLook;
}

export interface BenchPlayerLike {
  ovr?: number;
  heightCm?: number;
  skinTone?: string;
  look?: CareerLook;
}

export interface BenchRosterData {
  home: BenchPerson[];
  away: BenchPerson[];
  homeCoach?: BenchPerson;
  awayCoach?: BenchPerson;
}

/** Deterministic FNV-1a hash in [0, 2^32). */
const hashStr = (s: string): number => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};

/** Stable skin tone for a player/coach id or name, falling back to an indexed tone. */
export const skinToneFor = (key: string | undefined, fallbackIdx = 0): string => {
  if (!key) return BENCH_SKIN_TONES[((fallbackIdx % BENCH_SKIN_TONES.length) + BENCH_SKIN_TONES.length) % BENCH_SKIN_TONES.length];
  return BENCH_SKIN_TONES[hashStr(key) % BENCH_SKIN_TONES.length];
};

/** Build a head-coach descriptor with deterministic skin tone and natural height. */
export const coachPersonFor = (coachKey: string | undefined, fallbackIdx = 0): BenchPerson => {
  const key = coachKey?.trim() ?? '';
  const h = key ? hashStr(key) : fallbackIdx * 997;
  const heightCm = key ? 183 + (h % 14) : DEFAULT_COACH_HEIGHT_CM;
  return {
    id: key || `coach_${fallbackIdx}`,
    skinTone: skinToneFor(key || undefined, fallbackIdx),
    heightCm,
  };
};

/**
 * Selects up to 7 real bench reserves: active roster minus the 5 currently on
 * court and any absent/injured players, sorted by rotation order (`order`) and
 * falling back to OVR descending for players outside the rotation list.
 */
export function benchFor(
  roster: readonly string[],
  onCourt: readonly string[],
  absences: { [playerId: string]: unknown } | undefined,
  order: readonly string[] | undefined,
  players: { [playerId: string]: BenchPlayerLike | undefined },
): BenchPerson[] {
  const onFloor = new Set<string>(onCourt);
  const seen = new Set<string>();
  const rank = new Map<string, number>();
  if (order) {
    for (let i = 0; i < order.length; i++) {
      const id = order[i];
      if (id && !rank.has(id)) rank.set(id, i);
    }
  }

  const eligible: string[] = [];
  for (const id of roster) {
    if (!id || seen.has(id) || onFloor.has(id)) continue;
    if (absences && absences[id]) continue;
    if (!players[id]) continue;
    seen.add(id);
    eligible.push(id);
  }

  eligible.sort((a, b) => {
    const ra = rank.get(a);
    const rb = rank.get(b);
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return (players[b]?.ovr ?? 0) - (players[a]?.ovr ?? 0);
  });

  return eligible.slice(0, MAX_BENCH_RESERVES).map((id, idx) => {
    const p = players[id];
    return {
      id,
      skinTone: p?.skinTone ?? skinToneFor(id, idx),
      heightCm: p?.heightCm ?? DEFAULT_PLAYER_HEIGHT_CM,
      look: p?.look,
    };
  });
}
