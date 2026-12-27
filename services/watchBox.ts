// Pure in-game box score and period line accumulator for "Assistir ao jogo".
// No React or three imports so headless checks can exercise it directly.
import type { Player, Team } from '../types';
import { REGULATION_QUARTERS, type CourtSide, type Possession, type QuarterPlan } from './watchDirector';

export interface BoxPlayer {
  id: string | null;
  side: CourtSide;
  name: string;
  pts: number;
  ast: number;
}

export interface PeriodEntry {
  quarter: number;
  label: string;
  home: number;
  away: number;
}

export interface WatchBox {
  /** Roster name-to-id lookup per side so possessions stripped of fiveHome/fiveAway still link to player ids. */
  rosterIds: Record<CourtSide, Map<string, string>>;
  /** Keyed by `${side}|${name}` so matching names across teams never collide. */
  players: Map<string, BoxPlayer>;
  /** Cumulative SHOWN score recorded at the end of each completed period (quarter -> score). */
  periodEnds: Map<number, { home: number; away: number }>;
}

const playerKey = (side: CourtSide, name: string) => `${side}|${name}`;

const buildRosterLookup = (team: Team, players: { [id: string]: Player }): Map<string, string> => {
  const map = new Map<string, string>();
  team.roster.forEach((id) => {
    const p = players[id];
    if (p && !map.has(p.name)) map.set(p.name, p.id);
  });
  return map;
};

export const createWatchBox = (
  home: Team,
  away: Team,
  players: { [id: string]: Player },
): WatchBox => ({
  rosterIds: {
    home: buildRosterLookup(home, players),
    away: buildRosterLookup(away, players),
  },
  players: new Map(),
  periodEnds: new Map(),
});

const ensureEntry = (box: WatchBox, side: CourtSide, name: string): BoxPlayer => {
  const key = playerKey(side, name);
  let entry = box.players.get(key);
  if (!entry) {
    entry = {
      id: box.rosterIds[side].get(name) ?? null,
      side,
      name,
      pts: 0,
      ast: 0,
    };
    box.players.set(key, entry);
  }
  return entry;
};

/** Counts one possession's made basket and assist. Missed shots are ignored. */
export const recordPossession = (box: WatchBox, p: Possession): void => {
  if (!p.made || p.points <= 0) return;
  if (p.scorerName) {
    const scorer = ensureEntry(box, p.side, p.scorerName);
    scorer.pts += p.points;
  }
  if (p.assistName) {
    const assister = ensureEntry(box, p.side, p.assistName);
    assister.ast += 1;
  }
};

/**
 * Counts every possession in `plan` from `fromIndex` whose event time is at or
 * before `until` (defaults to the whole plan), returning the next unread index
 * so callers can advance their cursor without double-counting.
 */
export const recordFromPlan = (
  box: WatchBox,
  plan: QuarterPlan,
  fromIndex = 0,
  until = Infinity,
): number => {
  const list = plan.possessions;
  let i = fromIndex;
  while (i < list.length && (list[i].blockAt ?? list[i].shotAt) <= until) {
    recordPossession(box, list[i]);
    i++;
  }
  return i;
};

/** Records the cumulative scoreboard value shown when `quarter` ends. */
export const recordPeriodEnd = (
  box: WatchBox,
  quarter: number,
  shownScore: { home: number; away: number },
): void => {
  box.periodEnds.set(quarter, { home: shownScore.home, away: shownScore.away });
};

export const periodColumnLabel = (quarter: number): string =>
  quarter <= REGULATION_QUARTERS ? `${quarter}º` : `P${quarter - REGULATION_QUARTERS}`;

/**
 * Per-period partials derived by subtracting consecutive shown cumulative totals,
 * guaranteeing that partials always sum to the exact score shown on screen even
 * with career moment adjustments or the final-OT tiebreaker point.
 */
export const periodLine = (box: WatchBox): PeriodEntry[] => {
  const quarters = [...box.periodEnds.keys()].sort((a, b) => a - b);
  const out: PeriodEntry[] = [];
  let prevHome = 0;
  let prevAway = 0;
  for (const quarter of quarters) {
    const end = box.periodEnds.get(quarter)!;
    out.push({
      quarter,
      label: periodColumnLabel(quarter),
      home: end.home - prevHome,
      away: end.away - prevAway,
    });
    prevHome = end.home;
    prevAway = end.away;
  }
  return out;
};

/** Every player's points and assists by id, the shape PinnedGameResult.box takes into the season. */
export const boxLines = (box: WatchBox): { [playerId: string]: { pts: number; ast: number } } => {
  const out: { [playerId: string]: { pts: number; ast: number } } = {};
  box.players.forEach((p) => {
    if (p.id) out[p.id] = { pts: (out[p.id]?.pts ?? 0) + p.pts, ast: (out[p.id]?.ast ?? 0) + p.ast };
  });
  return out;
};

/** Players sorted by points descending (then assists, then name), optionally filtered by side. */
export const topScorers = (box: WatchBox, side?: CourtSide, limit?: number): BoxPlayer[] => {
  const list: BoxPlayer[] = [];
  box.players.forEach((p) => {
    if (!side || p.side === side) list.push(p);
  });
  list.sort((a, b) => b.pts - a.pts || b.ast - a.ast || a.name.localeCompare(b.name));
  return limit !== undefined ? list.slice(0, limit) : list;
};

/** Leading scorer of the game for the arena jumbotron (matches first-to-reach tie semantics). */
export const gameLeader = (box: WatchBox): { name: string; pts: number } | undefined => {
  let top: { name: string; pts: number } | undefined;
  box.players.forEach((p) => {
    if (p.pts > 0 && (!top || p.pts > top.pts)) top = { name: p.name, pts: p.pts };
  });
  return top;
};

/** Points and assists logged so far for a specific player on `side`. */
export const playerLine = (
  box: WatchBox,
  side: CourtSide,
  playerId: string,
  fallbackName?: string,
): { pts: number; ast: number } => {
  if (fallbackName) {
    const direct = box.players.get(playerKey(side, fallbackName));
    if (direct) return { pts: direct.pts, ast: direct.ast };
  }
  for (const p of box.players.values()) {
    if (p.side === side && p.id === playerId) return { pts: p.pts, ast: p.ast };
  }
  return { pts: 0, ast: 0 };
};
