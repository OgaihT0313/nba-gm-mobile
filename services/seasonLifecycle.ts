// Where a save begins and where its season ends -- the two steps that used to
// live only in App.tsx (initSeason, applyPlayoffUpdate). Every check script
// carried its own copy of them, a little different each time (no staff, no
// Cup, no owner verdict), so the tests ran a league the app never builds.
// App, Minha Carreira and the scripts all call these now.
//
// Pure and React-free, like seasonRunner: safe to run headless.
import type { PlayoffState, SeasonState, Team } from '../types';
import { teamsData, playersData } from '../constants';
import { ERAS, eraById } from '../data/eras';
import { realSeason } from '../data/realHistory';
import { simulationEngine } from './simulationService';
import { buildSeasonOwner, evaluateSeasonOutcome } from './ownerService';
import { generateSchedule } from './scheduleService';
import { initialPickAssets } from './draftService';
import { initCoaches } from './coachService';
import { initStaff } from './staffService';
import { buildSeasonRecord } from './historyService';
import { cupInYear, eraEndYearOf, seasonGamesFor } from '../src/eraYear';
import { teamNameFor } from '../src/eraIdentity';

import { EVENT_FEED_LIMIT } from './eventFeed';
import { restForPlayoffs } from './healthService';
import { evenRosters } from './eraRosterService';

/**
 * A new save's first season: the live league, or an era's real season when
 * `eraId` names one. `userTeamId` may be a team nobody plays (Minha Carreira's
 * league, a headless check): the owner is then built for the first team, and
 * nothing reads him.
 *
 * Teams and players are deep-copied from the data, so nothing a season does
 * can reach the seed another save (or another run of a script) starts from.
 */
export const createSeason = (userTeamId: string, eraId?: string | null): SeasonState => {
  const era = eraId ? eraById(eraId) : undefined;
  const endYear = era ? parseInt(era.seasonLabel, 10) + 1 : null;
  const games = seasonGamesFor(endYear);
  const seedTeams: Team[] = JSON.parse(JSON.stringify(era ? era.teams : teamsData));
  const seedPlayers: SeasonState['players'] = JSON.parse(JSON.stringify(era ? era.players : playersData));

  // Every team starts holding its own first-rounder for the next three drafts
  // (see PICK_WINDOW) -- the inventory the trade market runs on.
  const initialTeams: Team[] = initialPickAssets(
    seedTeams.map((t) => ({
      ...t,
      wins: 0,
      losses: 0,
      momentum: 0,
      stats: { ppg: 0, oppg: 0, rpg: 0, apg: 0, spg: 0, bpg: 0, tpg: 0 },
      performanceHistory: [{ gamesPlayed: 0, wins: 0 }],
    })),
    1,
  );
  const { teams: fullTeams, players } = era ? evenRosters(initialTeams, seedPlayers) : { teams: initialTeams, players: seedPlayers };
  const { coaches, teams: coached } = initCoaches(fullTeams);
  const teams = initStaff(coached);
  const ownerTeam = teams.find((t) => t.id === userTeamId) ?? teams[0];
  return {
    status: 'active',
    playoffStage: 'none',
    gamesPlayed: 0,
    teams,
    players,
    events: [],
    playoff: null,
    awards: null,
    userTeamId,
    cup: cupInYear(endYear) ? simulationEngine.initCupGroups(teams) : undefined,
    gmLegacy: { seasons: 0, titles: 0 },
    awardHistory: [],
    owner: buildSeasonOwner(ownerTeam, teams, players, undefined, games),
    schedule: generateSchedule(teams, games),
    coaches,
    era: era ? { id: era.id, label: era.label, seasonLabel: era.seasonLabel } : undefined,
    // Real-history replay starts at this era's own chain entry -- see
    // eraChainIndex's comment in types.ts.
    eraChainIndex: era ? ERAS.findIndex((e) => e.id === era.id) : undefined,
  };
};

/** The season with its bracket moved on: the games played since come off the absences of the teams that played them. */
export const withPlayoff = (season: SeasonState, playoff: PlayoffState): SeasonState => ({
  ...season,
  playoff,
  teams: restForPlayoffs(season.teams, season.playoff?.played, playoff.played),
});

/** A user id no bracket ever holds: headless playoffs never stop for a live Game 7. */
const HEADLESS = '__headless__';

/**
 * The whole postseason at once, headless (the checks): every series simulated,
 * the user's Game 7 included, then crownChampion. The app plays it round by
 * round instead, and the user's deciders live, but ends in the same step.
 */
export const simulatePlayoffs = (season: SeasonState): SeasonState => {
  if (!season.playoff) throw new Error('simulatePlayoffs: the season has no bracket');
  let playoff = season.playoff;
  for (let i = 0; i < 20; i++) {
    const r = simulationEngine.advancePlayoffRound(playoff, season.players, season.coaches, HEADLESS);
    playoff = r.updatedPlayoff;
    if (r.newChampion) return crownChampion(season, playoff, r.newChampion);
  }
  throw new Error('simulatePlayoffs: no champion after 20 rounds');
};

/**
 * The season is over: `champion` won `playoff`. The owner judges the user's
 * season (keep or fire), the honors go into awardHistory, the season into
 * seasonHistory, gmLegacy ticks up, and an era save hears who really won.
 * The save moves to the offseason.
 */
export const crownChampion = (season: SeasonState, playoff: PlayoffState, champion: Team): SeasonState => {
  // Crowned once: a second tap on the same result must not add another season.
  if (season.status === 'offseason') return season;
  season = withPlayoff(season, playoff);
  const userId = season.userTeamId;
  const inRound = (round: 'round1' | 'round3') =>
    [playoff.east, playoff.west].some((conf) => conf.bracket[round].some((s) => s.m.some((t) => t?.id === userId)));

  let owner = season.owner;
  const userTeam = season.teams.find((t) => t.id === userId);
  if (userTeam) {
    // "Made the playoffs" = reached the real bracket, not just the play-in.
    const outcome = evaluateSeasonOutcome(season.owner, userTeam, inRound('round1'), champion.id === userId, inRound('round3'));
    owner = { ...season.owner, confidence: outcome.confidence, fired: outcome.fired, note: outcome.message };
  }

  const awardHistory = season.awards
    ? [
        ...season.awardHistory,
        {
          season: season.gmLegacy.seasons + 1,
          championId: champion.id,
          mvp: season.awards.mvp,
          dpoy: season.awards.dpoy,
          roy: season.awards.roy,
          smoy: season.awards.smoy,
          mip: season.awards.mip,
          finalsMvp: playoff.awards.finalsMVP,
        },
      ]
    : season.awardHistory;

  // E4: an era save hears who really won this season, next to its own champion.
  const endYear = eraEndYearOf(season);
  const real = endYear !== null ? realSeason(endYear) : undefined;
  const realName = (id: string) => teamNameFor(id, endYear, season.teams.find((t) => t.id === id)?.name ?? id.toUpperCase());
  const events = real && endYear !== null
    ? [{
        message: `📜 Na história real, ${endYear - 1}-${String(endYear).slice(2)} terminou com o ${realName(real.champion)} campeão sobre o ${realName(real.runnerUp)} (MVP das Finais: ${real.finalsMvp}).${real.champion === champion.id ? ' Desta vez, também.' : ''}`,
        type: 'era' as const,
      }, ...season.events].slice(0, EVENT_FEED_LIMIT)
    : season.events;

  return {
    ...season,
    playoff,
    seasonHistory: [...(season.seasonHistory ?? []), buildSeasonRecord(season, playoff, champion)],
    status: 'offseason',
    events,
    owner,
    awardHistory,
    gmLegacy: {
      seasons: season.gmLegacy.seasons + 1,
      titles: season.gmLegacy.titles + (champion.id === userId ? 1 : 0),
    },
  };
};
