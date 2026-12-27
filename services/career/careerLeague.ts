// The career's league: a normal SeasonState with nobody at the controls
// (userTeamId = NO_TEAM), advanced by the same pure services the GM mode uses
// -- simulateOneDay, the playoff rounds, the three offseason steps. Around
// each step the career reads what happened to its player (his box score, his
// role, a trade) and keeps the coach's trust and his training going.
//
// Everything here is pure and synchronous, so a whole career can run headless
// (scripts/check_career.ts) exactly the way the screens run it.
import type { Player, SeasonState, Team } from '../../types';
import { simulationEngine, getRotationWeights } from '../simulationService';
import { simulateOneDay, type PinnedGameResult } from '../seasonRunner';
import { makeScoutReport } from '../draftService';
import { startOffseason, finishDraft, startSeason } from '../offseasonService';
import { createSeason, withPlayoff } from '../seasonLifecycle';
import { MAX_ROSTER_SIZE } from '../tradeService';
import { eraById } from '../../data/eras';
import { NO_TEAM, type CareerGame, type CareerSeasonLine, type CareerState, type CareerCreation, type CombineResult } from './careerTypes';
import { buildCareerPlayer, rollPotential, startingOvrFor } from './careerCreate';
import { initialFameForOrigin, initialRelationsForOrigin, originById } from './careerOrigin';
import { afterGame, favorFor, roleOf, roleFromMinutes, initialTrust, applyWeeklyTraining, TRAINING_DAYS, capAtCeiling } from './careerTrust';
import { trustFromMoments, momentTotals, type MomentResult } from './careerMoments';
import { relationsAfterGame, tickPress } from './careerLife';
import {
  checkPromisesAfterGame,
  onTeamChanged,
  resetStoriesForNewSeason,
  resolveStoryFallback,
  tickStory,
} from './careerStories';
import { buildSeasonGoals, ensureSeasonGoals, settleSeasonGoals } from './careerGoals';
import {
  applyFamilyTrustEffect,
  familyOf,
  onTeamChangedOffCourt,
  resetOffCourtForNewSeason,
  tickOffCourtDay,
} from './careerOffCourt';

/* ------------------------------------------------------------------ */
/* Starting a career                                                    */
/* ------------------------------------------------------------------ */

/**
 * The league, nobody's GM -- the season before your draft: 2025-26, or an
 * era's real season (fase 5). An era league is chained like a GM era save
 * (era / eraChainIndex), so the summer replays the real moves and the draft
 * after it is the REAL class -- with you inserted in it.
 */
export const newLeague = (eraId?: string): SeasonState =>
  // The GM's own first season (services/seasonLifecycle), with nobody at the
  // controls. Every team has its staff, as in the GM (PLANO-STAFF fase 3): your
  // team's preparador and vestiário weigh on you, and the CPU runs them all.
  createSeason(NO_TEAM, eraId);

/** First year of the career league's first season (2025 for the live league). */
export const startYearOf = (s: CareerState) => s.startYear ?? 2025;

/** A new career: the prospect exists, the league starts the season before his draft. */
export const newCareer = (creation: CareerCreation, eraId?: string): CareerState => {
  const origin = originById(creation.origin);
  const startOvr = startingOvrFor(creation);
  const { tier, ceiling: rolledCeiling } = rollPotential();
  const ceiling = Math.max(startOvr, rolledCeiling + origin.ceilingDelta);
  const me = buildCareerPlayer(creation, startOvr, tier);
  const era = eraId ? eraById(eraId) : undefined;
  return {
    version: 1,
    mode: era ? 'era' : 'live',
    startYear: era ? parseInt(era.seasonLabel, 10) : 2025,
    phase: 'predraft',
    league: newLeague(era?.id),
    meId: me.id,
    creation,
    ceiling,
    trust: Math.max(0, Math.min(100, 50 + origin.trustDelta)),
    relations: initialRelationsForOrigin(creation.origin),
    fame: initialFameForOrigin(creation.origin),
    money: 0,
    training: 'shooting',
    devPoints: 0,
    spent: {},
    ratingCarry: 0,
    games: [],
    seasons: [],
    lastTrainingDay: 0,
    feed: [],
    // The prospect waits outside the league until the draft.
    prospect: me,
  };
};

/* ------------------------------------------------------------------ */
/* Reading the league                                                   */
/* ------------------------------------------------------------------ */

export const myTeam = (s: CareerState): Team | undefined => s.league.teams.find((t) => t.roster.includes(s.meId));
export const me = (s: CareerState): Player | undefined => s.league.players[s.meId] ?? s.prospect;

/** The season label of the league's current season ("2026-27"). */
const labelForYear = (y: number) => `${y}-${String(y + 1).slice(-2)}`;
export const seasonLabel = (s: CareerState) => labelForYear(startYearOf(s) + s.league.gmLegacy.seasons);

/** Your team's next game in the schedule, if the season is on. */
export const nextGame = (s: CareerState) => {
  const t = myTeam(s);
  if (!t || s.league.status !== 'active') return null;
  const g = s.league.schedule.find((x) => !x.played && (x.homeTeamId === t.id || x.awayTeamId === t.id));
  if (!g) return null;
  const home = g.homeTeamId === t.id;
  return { day: g.day, home, opponentId: home ? g.awayTeamId : g.homeTeamId };
};

/* ------------------------------------------------------------------ */
/* One day                                                              */
/* ------------------------------------------------------------------ */

const withFavor = (league: SeasonState, meId: string, trust: number): SeasonState => {
  const p = league.players[meId];
  const stamina = p ? Math.max(0, Math.min(100, 100 - (p.load ?? 0))) : undefined;
  return {
    ...league,
    teams: league.teams.map((t) => {
      const mine = t.roster.includes(meId);
      if (!mine && !t.favor) return t;
      return { ...t, favor: mine ? { [meId]: favorFor(trust, stamina) } : undefined };
    }),
  };
};

/**
 * One day of the regular season. The coach's trust goes into tonight's
 * rotation (Team.favor), the day is simulated like any other, and then your
 * game -- if your team played -- is read off the box score.
 */
export interface PlayedGame {
  /** The score as it happened on screen, and everyone's minutes. */
  pinned: PinnedGameResult;
  /** Your moments, decided. */
  results: MomentResult[];
}

/** Trust a game you PLAY earns over the same game simulated (PLANO-CARREIRA: playing always pays more). */
export const PLAYED_BONUS = 0.3;

export const simDay = (s: CareerState, played?: PlayedGame): CareerState => {
  if (s.league.status !== 'active') return s;
  // Se uma história ficou pendente quando o tempo avança ("Até o fim" ou simulação headless),
  // resolve pelo caminho seguro (fallback) e registra no feed.
  const base = s.story ? resolveStoryFallback(s) : s;
  const started = base.phase === 'season' ? ensureSeasonGoals(base) : base;
  const before = started.league;
  const teamBefore = myTeam(started);
  const statsBefore = before.players[started.meId]?.seasonStats;
  const dayIdx = before.gamesPlayed + 1;
  let league = simulateOneDay(withFavor(before, started.meId, started.trust), played?.pinned).season;
  // Your moments on top of the box score the engine split: it already counts a
  // player of your rating deciding like an average one, so only the
  // difference is added (careerMoments.ts). With the game's own box score
  // (pinned.box) the baskets of your moments are in it already.
  if (played && league.players[started.meId]?.seasonStats) {
    const totals = momentTotals(played.results);
    const add = played.pinned.box ? { ...totals, pts: 0 } : totals;
    const st = league.players[started.meId].seasonStats!;
    const bump = (avg: number, delta: number) => Math.max(0, avg * st.gp + delta) / st.gp;
    league = {
      ...league,
      players: {
        ...league.players,
        [started.meId]: { ...league.players[started.meId], seasonStats: { ...st, ppg: bump(st.ppg, add.pts), apg: bump(st.apg, add.ast), spg: bump(st.spg, add.stl) } },
      },
    };
  }
  // Nobody is the GM: anything raised for a user team is moot. (None should
  // be -- the user team doesn't exist -- but a queued decision would stop a
  // GM's clock, so make sure.)
  if (league.decisions?.length) league = { ...league, decisions: [] };

  let next: CareerState = { ...started, league };
  const team = myTeam(next);
  let feed = [...started.feed];
  if (teamBefore && team && teamBefore.id !== team.id) {
    next = onTeamChanged(next, teamBefore.id, team.id);
    next = onTeamChangedOffCourt(next, teamBefore.id, team.id);
    feed = [{ day: dayIdx, text: `Você foi trocado: agora joga pelo ${team.name}.` }, ...next.feed];
    next = { ...next, feed };
  }

  const game = teamBefore
    ? league.schedule.find((g) => g.day === dayIdx && (g.homeTeamId === teamBefore.id || g.awayTeamId === teamBefore.id))
    : undefined;
  let teamPlayedToday = false;
  let playedLine: CareerGame['line'] = undefined;
  if (game && game.played) {
    teamPlayedToday = true;
    const home = game.homeTeamId === teamBefore!.id;
    const statsAfter = league.players[started.meId]?.seasonStats;
    const line = gameLine(statsBefore, statsAfter);
    playedLine = line;
    const teamScore = (home ? game.homeScore : game.awayScore) ?? 0;
    const oppScore = (home ? game.awayScore : game.homeScore) ?? 0;
    const momentsTrust = played ? trustFromMoments(played.results) + PLAYED_BONUS : 0;
    const baseTrust = applyFamilyTrustEffect(started.trust, afterGame(started, line, teamScore > oppScore), familyOf(started));
    const trust = Math.max(0, Math.min(100, baseTrust + momentsTrust));
    const g: CareerGame = {
      day: dayIdx, opponentId: home ? game.awayTeamId : game.homeTeamId, home, teamScore, oppScore, line, trust,
      played: played ? { moments: played.results.length, good: played.results.filter((r) => r.good).length, made: played.results.filter((r) => r.success).length } : undefined,
    };
    const injuredToday = !!teamBefore!.playerAbsences?.[started.meId] || !!team?.playerAbsences?.[started.meId];
    next = {
      ...next, trust, games: [...started.games, g],
      relations: relationsAfterGame(started, teamScore > oppScore, line, played ? played.results.reduce((n, r) => n + r.ast, 0) : 0),
    };
    next = checkPromisesAfterGame(next, g, injuredToday);
    next = tickPress(next);
    next = tickStory(next);
    feed = [...next.feed];
    // A role change is news once it has held for ROLE_HOLD games: the
    // rotation's tail flickers night to night, and the feed shouldn't.
    const role = roleOf(next);
    const announced = started.announcedRole ?? role.rank;
    let pendingRole = started.pendingRole;
    let announcedRole = started.announcedRole ?? role.rank;
    if (role.rank === announced || role.label === 'Lesionado') pendingRole = undefined;
    else if (!pendingRole || pendingRole.rank !== role.rank) pendingRole = { rank: role.rank, since: dayIdx };
    else if (dayIdx - pendingRole.since >= ROLE_HOLD) {
      feed.unshift({ day: dayIdx, text: role.rank < announced ? `O técnico te deu mais espaço: ${role.label.toLowerCase()}.` : `Você perdeu espaço: ${role.label.toLowerCase()}.` });
      announcedRole = role.rank;
      pendingRole = undefined;
    }
    next = { ...next, announcedRole, pendingRole };
  }
  if (league.gamesPlayed - next.lastTrainingDay >= TRAINING_DAYS) next = applyWeeklyTraining(next);
  next = { ...next, feed: feed.slice(0, 40) };
  next = tickOffCourtDay(next, { dayIdx, teamPlayed: teamPlayedToday, line: playedLine });
  // Your season's regular season is over (the one before your draft has no
  // playoffs of yours to speak of: it stays 'predraft').
  if (league.status !== 'active' && started.phase === 'season') {
    if (next.story) next = resolveStoryFallback(next);
    next = settleSeasonGoals(next);
    next = { ...next, phase: 'playoffs', promises: [] };
  }
  return next;
};

/** Tonight's line, from the season averages before and after. */
const gameLine = (before: Player['seasonStats'], after: Player['seasonStats']): CareerGame['line'] => {
  if (!after) return undefined;
  const gp0 = before?.gp ?? 0;
  if (after.gp <= gp0) return undefined;
  const tot = (k: 'mpg' | 'ppg' | 'rpg' | 'apg' | 'spg' | 'bpg' | 'tpg') =>
    Math.max(0, Math.round(after[k] * after.gp - (before ? before[k] * gp0 : 0)));
  return { min: tot('mpg'), pts: tot('ppg'), reb: tot('rpg'), ast: tot('apg'), stl: tot('spg'), blk: tot('bpg'), tov: tot('tpg') };
};

/** Games a new role has to hold before the feed calls it. */
const ROLE_HOLD = 5;

/** Days until your team's next game is played (or the regular season ends). */
export const simToNextGame = (s: CareerState): CareerState => {
  let next = s;
  const start = s.games.length;
  for (let guard = 0; guard < 10 && next.league.status === 'active' && next.games.length === start; guard++) next = simDay(next);
  return next;
};

/* ------------------------------------------------------------------ */
/* Playoffs and the summer                                              */
/* ------------------------------------------------------------------ */

/** One playoff round (the play-in counts as one). Crowns the champion at the end. */
export const simPlayoffRound = (s: CareerState): CareerState => {
  const base = s.story ? resolveStoryFallback(s) : s;
  const lg = base.league;
  if (!lg.playoff || lg.status === 'offseason') return base;
  const { updatedPlayoff, newChampion } = simulationEngine.advancePlayoffRound(lg.playoff, lg.players, lg.coaches, NO_TEAM);
  let league: SeasonState = withPlayoff(lg, updatedPlayoff);
  if (newChampion) {
    league = {
      ...league,
      status: 'offseason',
      awardHistory: [...lg.awardHistory, {
        season: lg.gmLegacy.seasons + 1,
        championId: newChampion.id,
        mvp: lg.awards?.mvp ?? '', dpoy: lg.awards?.dpoy ?? '', roy: lg.awards?.roy ?? '', smoy: lg.awards?.smoy ?? '', mip: lg.awards?.mip,
        finalsMvp: updatedPlayoff.awards.finalsMVP,
      }],
      gmLegacy: { seasons: lg.gmLegacy.seasons + 1, titles: 0 },
    };
  }
  return { ...base, league };
};

/** Every remaining playoff round. */
export const simPlayoffs = (s: CareerState): CareerState => {
  let next = s;
  for (let guard = 0; guard < 12 && next.league.status !== 'offseason'; guard++) next = simPlayoffRound(next);
  return next;
};

/** The finished season, as a line in your career. */
export const seasonLineFor = (s: CareerState): CareerSeasonLine | null => {
  const p = s.league.players[s.meId];
  const t = myTeam(s);
  if (!p || !t) return null;
  const st = p.seasonStats;
  const lg = s.league;
  const honors: string[] = [];
  const a = lg.awards;
  if (a?.mvp === s.meId) honors.push('MVP');
  if (a?.roy === s.meId) honors.push('Calouro do Ano');
  if (a?.dpoy === s.meId) honors.push('Defensor do Ano');
  if (a?.smoy === s.meId) honors.push('Sexto Homem');
  if (a?.mip === s.meId) honors.push('Maior Evolução');
  if (a?.allNba?.some((team) => team.includes(s.meId))) honors.push('All-NBA');
  if ([...(lg.allStar?.eastRoster ?? []), ...(lg.allStar?.westRoster ?? [])].includes(s.meId)) honors.push('All-Star');
  const champ = lg.awardHistory[lg.awardHistory.length - 1]?.championId;
  if (champ && champ === t.id) honors.push('Campeão');
  if (lg.playoff?.awards?.finalsMVP === s.meId) honors.push('MVP das Finais');
  return {
    season: s.seasons.length + 1,
    // Crowning the champion already counted this season as done.
    label: labelForYear(startYearOf(s) + lg.gmLegacy.seasons - 1),
    teamId: t.id,
    age: p.age,
    ovr: p.ovr,
    role: roleFromMinutes(st?.mpg ?? 0, p.ovr),
    gp: st?.gp ?? 0,
    mpg: st?.mpg ?? 0,
    ppg: st?.ppg ?? 0,
    rpg: st?.rpg ?? 0,
    apg: st?.apg ?? 0,
    teamWins: t.wins ?? 0,
    teamLosses: t.losses ?? 0,
    honors,
  };
};

/**
 * Champion crowned to opening night, the way the GM's offseason runs it with
 * nobody's team in it: progression (your training focus counts), retirements,
 * contracts, the draft, free agency. For the season before your draft this is
 * also where you enter the league (draftProspect).
 */
export const runSummer = (s: CareerState, draftProspect?: { player: Player; combine?: CombineResult }): CareerState => {
  if (s.league.status !== 'offseason') return s;
  let base = s.story ? resolveStoryFallback(s) : s;
  if (!draftProspect) base = settleSeasonGoals(base);
  const line = draftProspect ? null : seasonLineFor(base);
  const mine = base.league.players[base.meId];
  let league = base.league;
  if (mine) league = { ...league, players: { ...league.players, [base.meId]: { ...mine, trainingFocus: trainingFocusOf(base) } } };
  const extra = draftProspect ? (() => {
    const report = makeScoutReport(draftProspect.player);
    // A prospect the teams saw at the combine is a better-known one.
    if (draftProspect.combine) report.uncertainty = Math.max(2, report.uncertainty - 3);
    return { players: { [draftProspect.player.id]: draftProspect.player }, reports: { [draftProspect.player.id]: report } };
  })() : undefined;
  // keepIds: the summer never retires you -- that is your call (careerLegacy).
  league = startOffseason(league, { extraProspects: extra, focusIds: [base.meId], keepIds: [base.meId] });

  // Draft night, settled: where you went, or that nobody called your name.
  let draft = base.draft;
  let draftNight = base.draftNight;
  if (draftProspect && league.draft) {
    draftNight = league.draft.picks.map((p) => ({
      pick: p.pick, teamId: p.teamId, playerId: p.playerId,
      name: league.players[p.playerId]?.name ?? '', pos: league.players[p.playerId]?.pos ?? '',
    }));
    const pick = league.draft.picks.find((p) => p.playerId === base.meId);
    draft = pick
      ? { teamId: pick.teamId, pick: pick.pick, label: `${pick.pick}ª escolha` }
      : { teamId: null, pick: null, label: 'Não escolhido no draft' };
  }
  // finishDraft sends anyone left on the board to free agency, undrafted.
  league = finishDraft(league);
  league = startSeason(league);
  let next: CareerState = { ...base, league, draft, draftNight, phase: draftProspect ? 'draft' : 'season', games: [], lastTrainingDay: 0 };
  if (line) next = { ...next, seasons: [...base.seasons, line] };
  next = ensureOnRoster(next);
  if (draftProspect) {
    const origin = originById(next.creation.origin);
    const draftedOvr = next.league.players[next.meId]?.ovr ?? draftProspect.player.ovr;
    next = {
      ...next,
      prospect: undefined,
      // Ceiling can never end up below his actual entering OVR (e.g. after a big combine).
      ceiling: Math.max(next.ceiling, draftedOvr),
      // Origin trust shift survives the draft/summer onto opening night.
      trust: Math.max(0, Math.min(100, initialTrust(next.draft?.pick ?? null) + origin.trustDelta)),
      relations: initialRelationsForOrigin(next.creation.origin),
      fame: initialFameForOrigin(next.creation.origin),
      money: 0,
    };
  }
  next = capAtCeiling(next);
  next = resetStoriesForNewSeason(next);
  next = resetOffCourtForNewSeason(next);
  next = { ...next, goals: buildSeasonGoals(next), goalsSeason: next.league.gmLegacy.seasons };
  const t = myTeam(next);
  if (t) next = { ...next, feed: [{ day: 0, text: draftProspect ? `${next.draft?.label ?? ''}: você é do ${t.name}.` : `Nova temporada no ${t.name}.` }, ...next.feed].slice(0, 40) };
  return next;
};

const trainingFocusOf = (s: CareerState): Player['trainingFocus'] =>
  s.training === 'shooting' || s.training === 'defense' || s.training === 'physical' ? s.training : undefined;

/**
 * Nobody signed you (undrafted, or cut): the team with the most room at the
 * end of its bench gives you a minimum deal. A career doesn't stall on an
 * empty market in this phase -- being released is for later.
 */
const ensureOnRoster = (s: CareerState): CareerState => {
  if (myTeam(s)) return s;
  const p = s.league.players[s.meId];
  if (!p) return s;
  const team = [...s.league.teams]
    .filter((t) => t.roster.length < MAX_ROSTER_SIZE)
    .sort((a, b) => a.roster.length - b.roster.length)[0] ?? s.league.teams[0];
  const league = {
    ...s.league,
    players: { ...s.league.players, [s.meId]: { ...p, prospect: false, salary: 1_150_000, contractYears: 2 } },
    teams: s.league.teams.map((t) => (t.id === team.id ? { ...t, roster: [...t.roster, s.meId] } : t)),
  };
  return { ...s, league, feed: [{ day: 0, text: `Contrato mínimo de dois anos com o ${team.name}. Agora é conquistar espaço.` }, ...s.feed] };
};

export { getRotationWeights };
