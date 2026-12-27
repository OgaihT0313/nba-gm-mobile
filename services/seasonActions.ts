// What the GM does to his save from the screens -- a pick, a trade, a cut, a
// lineup change -- as pure functions: the season before in, the season after
// out. They used to live inside App.tsx as state updaters, where nothing
// headless could run them. App only wires them to setSeason now, and decides
// the toasts and the undo around them.
//
// Each one returns the season untouched when the move is not allowed (the
// player is gone, the rules say no), the same way the updaters did.
import type { Coach, Player, SeasonState, Team, TrainingFocus } from '../types';
import { picksOf, releaseWithDeadMoney } from '../constants';
import { ROTATION_MIN, ROTATION_MAX } from './simulationService';
import { canPromiseMinutes, promiseSeason } from './developmentService';
import { MIN_ROSTER_SIZE, evaluateTradeLegality } from './tradeService';
import { makeUserPick, scoutProspect, consensusValue } from './draftService';
import { signFreeAgentLegality, evaluateSigningInterest, signPlayer, askingSalary } from './freeAgencyService';
import { fireCoach, hireCoach } from './coachService';
import { EVENT_FEED_LIMIT } from './eventFeed';
import { settleHealth } from './healthService';

type PlayerMap = { [id: string]: Player };

/** The user's own team, changed by `fn`; every other team as it was. */
const withUserTeam = (season: SeasonState, fn: (team: Team) => Team): SeasonState => ({
  ...season,
  teams: season.teams.map((t) => (t.id === season.userTeamId ? fn(t) : t)),
});

const userTeamOf = (season: SeasonState) => season.teams.find((t) => t.id === season.userTeamId);

/* ------------------------------------------------------------------ */
/* Draft                                                                */
/* ------------------------------------------------------------------ */

export const draftPick = (season: SeasonState, playerId: string): SeasonState => {
  if (!season.draft) return season;
  const { draft, teams, players, events } = makeUserPick(season.draft, season.teams, season.players, season.userTeamId, playerId);
  return { ...season, draft, teams, players, events: [...events, ...season.events].slice(0, EVENT_FEED_LIMIT) };
};

/**
 * Skipping hands the pick to the same board the CPU uses -- the projected
 * rating, not the real one. "Let the staff decide" can bust too.
 */
export const autoDraftPick = (season: SeasonState): SeasonState => {
  const board = season.draft;
  if (!board || board.available.length === 0) return season;
  const bestId = [...board.available].sort((a, b) => consensusValue(board.reports[b]) - consensusValue(board.reports[a]))[0];
  return draftPick(season, bestId);
};

/**
 * Spends one scouting report on a prospect: tightens his projected band and
 * reveals a note. Untouched when the budget is gone or he's already fully
 * scouted -- scoutProspect decides, not the UI.
 */
export const scoutDraftProspect = (season: SeasonState, playerId: string): SeasonState => {
  if (!season.draft) return season;
  const draft = scoutProspect(season.draft, season.players, playerId);
  return draft ? { ...season, draft } : season;
};

/* ------------------------------------------------------------------ */
/* Free agency, cuts                                                    */
/* ------------------------------------------------------------------ */

/** Why a signing is refused, or null when it can go through. */
export const signRefusal = (season: SeasonState, playerId: string): string | null => {
  const player = season.players[playerId];
  const team = userTeamOf(season);
  if (!player || !team || season.teams.some((t) => t.roster.includes(playerId))) return 'Esse jogador não está mais no mercado.';
  const legality = signFreeAgentLegality(team, player, season.players);
  if (!legality.legal) return legality.reason ?? 'Contratação fora das regras.';
  // Players have agency -- a star won't ride the bench on a rebuild.
  const interest = evaluateSigningInterest(player, team, season.teams, season.players);
  if (!interest.willing) return interest.reason ?? `${player.name} não quer assinar com o seu time.`;
  return null;
};

export const signFreeAgent = (season: SeasonState, playerId: string): SeasonState => {
  if (signRefusal(season, playerId)) return season;
  const team = userTeamOf(season)!;
  const signed = signPlayer(team, season.players[playerId], season.players);
  const after = withUserTeam(season, () => signed.team);
  return {
    ...after,
    teams: settleHealth(after.teams),
    players: { ...season.players, [playerId]: signed.player },
  };
};

/** Why a cut is refused, or null when it can go through. */
export const waiveRefusal = (season: SeasonState, playerId: string): string | null => {
  const team = userTeamOf(season);
  if (!team || !season.players[playerId] || !team.roster.includes(playerId)) return 'Esse jogador não está no seu elenco.';
  if (team.roster.length <= MIN_ROSTER_SIZE) return `Você não pode ficar com menos de ${MIN_ROSTER_SIZE} jogadores no elenco.`;
  return null;
};

export const waivePlayer = (season: SeasonState, playerId: string): SeasonState => {
  if (waiveRefusal(season, playerId)) return season;
  const player = season.players[playerId];
  return {
    ...withUserTeam(season, (team) => ({
      ...team,
      roster: team.roster.filter((id) => id !== playerId),
      // Drop the fixed-starter pick if the cut player held one, so the sim
      // doesn't try to start a player the team no longer has.
      starters: team.starters
        ? Object.fromEntries(Object.entries(team.starters).filter(([, id]) => id !== playerId))
        : team.starters,
      deadMoney: releaseWithDeadMoney(team, player),
    })),
    // Cut loose, he asks the market for what he is worth now. No Bird
    // right: you released him, you do not get to bring him back over the cap.
    players: { ...season.players, [playerId]: { ...player, contractYears: 0, salary: askingSalary(player), birdTeamId: undefined, nextSalary: undefined } },
    // Any pending CPU offer that wanted this now-gone player is void.
    tradeOffers: (season.tradeOffers || []).filter((o) => !o.requestIds.includes(playerId)),
  };
};

/* ------------------------------------------------------------------ */
/* Trades                                                               */
/* ------------------------------------------------------------------ */

// Rosters are "best player first" by convention (the sim reads
// roster.slice(0,8) as the rotation), so incoming players MUST be re-sorted by
// OVR, not appended -- this was a real bug in the web app where a
// newly-acquired star contributed nothing.
const sortByOvr = (players: PlayerMap) => (roster: string[]) =>
  [...roster].sort((a, b) => (players[b]?.ovr || 0) - (players[a]?.ovr || 0));

export interface UserTrade {
  partnerTeamId: string;
  userAssets: string[];
  partnerAssets: string[];
  userPickIds?: string[];
  partnerPickIds?: string[];
  /**
   * Protection the user attached to his OWN outgoing picks, by pick id. The
   * CPU already priced these in (pickAssetValue discounts a protected pick),
   * so the flag just has to survive onto the asset that changes hands.
   */
  protections?: { [pickId: string]: number };
}

/**
 * Why a trade the partner accepted can no longer go through, or null when it
 * can: every player still on the side that sends him, every pick still held,
 * and the league rules on the rosters as they are now.
 */
export const tradeRefusal = (season: SeasonState, trade: UserTrade): string | null => {
  const { partnerTeamId, userAssets, partnerAssets, userPickIds = [], partnerPickIds = [] } = trade;
  const user = userTeamOf(season);
  const partner = season.teams.find((t) => t.id === partnerTeamId);
  if (!user || !partner) return 'Esse time não está na liga.';
  if (!userAssets.every((id) => user.roster.includes(id)) || !partnerAssets.every((id) => partner.roster.includes(id))) {
    return 'Um dos jogadores da troca já não está no elenco.';
  }
  const holds = (team: typeof user, ids: string[]) => ids.every((id) => picksOf(team).some((p) => p.id === id));
  if (!holds(user, userPickIds) || !holds(partner, partnerPickIds)) return 'Uma das escolhas de draft da troca já mudou de dono.';
  const legality = evaluateTradeLegality(
    user, userAssets, partner, partnerAssets, season.players, season.gamesPlayed, userPickIds.length, partnerPickIds.length);
  return legality.legal ? null : legality.reason ?? 'Troca fora das regras.';
};

/** A trade the user proposed and the partner accepted (Trade Center checked it; tradeRefusal checks it again). */
export const executeTrade = (season: SeasonState, trade: UserTrade): SeasonState => {
  const { partnerTeamId, userAssets, partnerAssets, userPickIds = [], partnerPickIds = [], protections = {} } = trade;
  if (tradeRefusal(season, trade)) return season;
  const sender = userTeamOf(season)!;
  const partner = season.teams.find((t) => t.id === partnerTeamId)!;
  const order = sortByOvr(season.players);
  // A team can only send picks it holds, so both lists are filtered against
  // the actual inventories rather than trusted from the caller.
  const toPartner = picksOf(sender).filter((p) => userPickIds.includes(p.id))
    .map((p) => (protections[p.id] ? { ...p, protection: protections[p.id] } : p));
  const toUser = picksOf(partner).filter((p) => partnerPickIds.includes(p.id));
  return {
    ...season,
    teams: settleHealth(season.teams.map((t) => {
      if (t.id === sender.id) return {
        ...t,
        roster: order(t.roster.filter((id) => !userAssets.includes(id)).concat(partnerAssets)),
        picks: [...picksOf(t).filter((p) => !userPickIds.includes(p.id)), ...toUser],
      };
      if (t.id === partner.id) return {
        ...t,
        roster: order(t.roster.filter((id) => !partnerAssets.includes(id)).concat(userAssets)),
        picks: [...picksOf(t).filter((p) => !partnerPickIds.includes(p.id)), ...toPartner],
      };
      return t;
    })),
  };
};

/**
 * Whether a CPU offer can still go through, checked on the current rosters:
 * a signing or a cut since the call came in can make the same deal illegal (a
 * 2-for-1 onto an 18-man roster, a payroll now over the cap), and a player or
 * a pick in it may have moved since. Null when it can.
 */
export const offerRefusal = (season: SeasonState, offerId: string): { teamName: string; reason: string } | null => {
  const offer = season.tradeOffers?.find((o) => o.id === offerId);
  if (!offer) return { teamName: 'time', reason: 'a proposta já expirou.' };
  const cpu = season.teams.find((t) => t.id === offer.fromTeamId);
  const user = userTeamOf(season);
  if (!cpu || !user) return { teamName: 'time', reason: 'esse time não está na liga.' };
  if (!offer.requestIds.every((id) => user.roster.includes(id)) || !offer.offerIds.every((id) => cpu.roster.includes(id))) {
    return { teamName: cpu.name, reason: 'um dos jogadores da troca já não está no elenco.' };
  }
  // Accepting used to go through without the pick, silently, when the CPU had
  // traded it away since: the user got less than the offer said.
  if (!(offer.offerPickIds ?? []).every((id) => picksOf(cpu).some((p) => p.id === id))) {
    return { teamName: cpu.name, reason: `o ${cpu.name} já não tem uma das escolhas de draft oferecidas.` };
  }
  const legality = evaluateTradeLegality(
    cpu, offer.offerIds, user, offer.requestIds, season.players, season.gamesPlayed, offer.offerPickIds?.length ?? 0, 0);
  return legality.legal ? null : { teamName: cpu.name, reason: legality.reason ?? '' };
};

/** Accept a CPU offer. Re-validated on the CURRENT rosters (offerRefusal: the offer may be stale); dropped either way. */
export const acceptTradeOffer = (season: SeasonState, offerId: string): SeasonState => {
  const offer = season.tradeOffers?.find((o) => o.id === offerId);
  if (!offer) return season;
  const remainingOffers = (season.tradeOffers || []).filter((o) => o.id !== offerId);
  if (offerRefusal(season, offerId)) return { ...season, tradeOffers: remainingOffers };
  const cpu = season.teams.find((t) => t.id === offer.fromTeamId)!;
  const user = userTeamOf(season)!;

  const order = sortByOvr(season.players);
  // Picks the CPU threw in move with the players, every one still held (offerRefusal).
  const offeredPickIds = offer.offerPickIds ?? [];
  const incomingPicks = picksOf(cpu).filter((p) => offeredPickIds.includes(p.id));
  return {
    ...season,
    tradeOffers: remainingOffers,
    teams: settleHealth(season.teams.map((t) => {
      if (t.id === user.id) return {
        ...t,
        roster: order(t.roster.filter((id) => !offer.requestIds.includes(id)).concat(offer.offerIds)),
        picks: [...picksOf(t), ...incomingPicks],
      };
      if (t.id === cpu.id) return {
        ...t,
        roster: order(t.roster.filter((id) => !offer.offerIds.includes(id)).concat(offer.requestIds)),
        picks: picksOf(t).filter((p) => !offeredPickIds.includes(p.id)),
      };
      return t;
    })),
  };
};

export const rejectTradeOffer = (season: SeasonState, offerId: string): SeasonState => ({
  ...season,
  tradeOffers: (season.tradeOffers || []).filter((o) => o.id !== offerId),
});

/** The user's trade block (Team.tradeBlockIds): on and off, one player at a time. */
export const toggleTradeBlock = (season: SeasonState, playerId: string): SeasonState =>
  withUserTeam(season, (t) => {
    if (!t.roster.includes(playerId)) return t;
    const block = (t.tradeBlockIds ?? []).filter((id) => t.roster.includes(id));
    return { ...t, tradeBlockIds: block.includes(playerId) ? block.filter((id) => id !== playerId) : [...block, playerId] };
  });

/* ------------------------------------------------------------------ */
/* Lineup, rotation, development                                        */
/* ------------------------------------------------------------------ */

/** The watch list (SeasonState.watchList): on and off from any player sheet. */
export const toggleWatch = (season: SeasonState, playerId: string): SeasonState => {
  const list = season.watchList ?? [];
  return { ...season, watchList: list.includes(playerId) ? list.filter((id) => id !== playerId) : [...list, playerId] };
};

/** The GM pins a starter to a lineup slot; getLineup honors it unless the player is out or in a real slump. */
export const setStarter = (season: SeasonState, pos: string, playerId: string): SeasonState =>
  withUserTeam(season, (t) => ({ ...t, starters: { ...t.starters, [pos]: playerId } }));

/** "Melhor cinco": every pinned starter let go, so getLineup puts the best available player in each slot again. */
export const autoLineup = (season: SeasonState): SeasonState =>
  withUserTeam(season, (t) => ({ ...t, starters: undefined }));

/**
 * How many players share real minutes -- clamped here (not just in the sim)
 * so the stored value itself is always valid, not merely read-clamped.
 */
export const setRotationSize = (season: SeasonState, size: number): SeasonState => {
  const clamped = Math.max(ROTATION_MIN, Math.min(ROTATION_MAX, Math.round(size)));
  return withUserTeam(season, (t) => ({ ...t, rotationSize: clamped }));
};

/** Load management for one of the user's players: a persistent flag, reducing his minutes until turned off. */
export const toggleLoadManagement = (season: SeasonState, playerId: string): SeasonState =>
  withUserTeam(season, (t) => {
    const current = t.loadManagedIds ?? [];
    return { ...t, loadManagedIds: current.includes(playerId) ? current.filter((id) => id !== playerId) : [...current, playerId] };
  });

/** The training focus of one of the user's players (developmentService). */
export const setTrainingFocus = (season: SeasonState, playerId: string, focus: TrainingFocus | undefined): SeasonState => {
  const p = season.players[playerId];
  return p ? { ...season, players: { ...season.players, [playerId]: { ...p, trainingFocus: focus } } } : season;
};

/** The minutes promise, when canPromiseMinutes allows it. */
export const promiseMinutes = (season: SeasonState, playerId: string): SeasonState => {
  const p = season.players[playerId];
  if (!p || !canPromiseMinutes(season, p).ok) return season;
  return { ...season, minutesPromise: { playerId, season: promiseSeason(season) } };
};

/** Raising a retired player's jersey: the franchise's call, made once. */
export const retireJersey = (season: SeasonState, playerId: string): SeasonState => {
  if (season.retiredJerseys?.some((j) => j.playerId === playerId)) return season;
  return { ...season, retiredJerseys: [...(season.retiredJerseys ?? []), { playerId, season: season.awardHistory.length }] };
};

/* ------------------------------------------------------------------ */
/* The bench                                                            */
/* ------------------------------------------------------------------ */

/**
 * Fire the user's coach. The team is left without one (CoachPanel then
 * prompts a hire) rather than auto-assigning a replacement -- unlike a coach
 * retiring mid-lifecycle, a voluntary firing is a deliberate choice the user
 * should immediately follow up on.
 */
export const fireUserCoach = (season: SeasonState): SeasonState => {
  const team = userTeamOf(season);
  if (!team || !team.coachId) return season;
  const firedName = season.coaches[team.coachId]?.name;
  return {
    ...withUserTeam(season, (t) => ({ ...t, coachId: undefined })),
    coaches: fireCoach(season.coaches, team),
    events: firedName
      ? [{ message: `🎓 ${firedName} foi demitido do comando do ${team.name}.`, type: 'info', teamIds: [team.id] }, ...season.events].slice(0, EVENT_FEED_LIMIT)
      : season.events,
  };
};

/**
 * Hiring while someone is already employed swaps directly -- the incumbent is
 * dropped first so he doesn't linger as an orphaned, unreferenced entry in
 * `coaches` (a closed set with no history to preserve, unlike players).
 */
export const hireUserCoach = (season: SeasonState, coach: Coach): SeasonState => {
  const team = userTeamOf(season);
  if (!team) return season;
  return {
    ...withUserTeam(season, (t) => ({ ...t, coachId: coach.id })),
    coaches: hireCoach(fireCoach(season.coaches, team), coach),
    events: [{ message: `🎓 ${coach.name} é o novo técnico do ${team.name}.`, type: 'info', teamIds: [team.id] }, ...season.events].slice(0, EVENT_FEED_LIMIT),
  };
};
