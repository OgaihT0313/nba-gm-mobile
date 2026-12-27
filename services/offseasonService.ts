// The offseason, as three pure steps: crown-to-draft, draft-to-free-agency,
// free-agency-to-opening-night. Lifted out of App.tsx unchanged so a whole
// multi-year career can run headlessly (scripts/check_contracts.ts) -- the
// contract cycle only exists ACROSS seasons, and nothing that lived inside a
// setState callback could be measured there.

import type { Team, Player, SeasonState, DraftState, Event, OffseasonMove } from '../types';
import { getTeamSalary, LUXURY_TAX, teamsData } from '../constants';
import { teamNameFor } from '../src/eraIdentity';
import { eraEndYearOf, hasCup, seasonGamesFor } from '../src/eraYear';
import { ERAS, currentEra } from '../data/eras';
import { simulationEngine } from './simulationService';
import { buildSeasonOwner, luxuryTaxConfidenceHit } from './ownerService';
import { generateSchedule } from './scheduleService';
import { MIN_ROSTER_SIZE, MAX_ROSTER_SIZE } from './tradeService';
import {
    buildDraftBoard, grantNextWindowPick, PICK_WINDOW, UNDRAFTED_SALARY,
    generateDraftClass, generateRealDraftClass, generateUndraftedClass, advanceDraftToUser,
} from './draftService';
import { staffOffseason, buildStaffMarket, fillUserVacancies, ratingOf, traitOf, scoutBudgetFor, ROLE_LABEL } from './staffService';
import { processOffseasonContracts, runCpuFreeAgency, trimCpuRosters, askingSalary } from './freeAgencyService';
import { accumulateCareers, championRosterOf } from './careerService';
import { ageCoachesAndRetire, buildDevelopmentBonusMap } from './coachService';
import { retirePlayers } from './retirementService';
import { rivalriesAfterSeason } from './rivalryService';
import { settleMinutesPromise, applyPromiseMorale, PROMISE_DEV_BONUS } from './developmentService';
import { withWatchNews } from './watchListService';
import { applyRelocations, expansionTeams, realStayers, realDepartures, realArrivals } from './eraHistoryService';
import { EVENT_FEED_LIMIT } from './eventFeed';

// The season screen's feed shows only the user's own team, so before each
// category is cut to its share of the buffer, his events move to the front --
// otherwise a cut made for league-wide variety drops the ones he can see.
const mineFirst = (events: Event[], userTeamId: string): Event[] => [
  ...events.filter((e) => e.teamIds?.includes(userTeamId)),
  ...events.filter((e) => !e.teamIds?.includes(userTeamId)),
];

// Champion crowned -> progression, real NBA offseason moves replayed, contracts
// tick down, then the rookie draft (BEFORE free agency, matching the real
// calendar). CPU free agency waits until the draft finishes.
/** Minha Carreira's hooks into the offseason; absent in a GM save. */
export interface OffseasonOptions {
  /** Prospects to enter in this draft class (the career player), with the
   * league's scouting report on each. */
  extraProspects?: { players: { [id: string]: Player }; reports: DraftState['reports'] };
  /** Players whose training focus counts in progression wherever they play. */
  focusIds?: string[];
  /** Players the summer never retires: the career player decides that himself. */
  keepIds?: string[];
}

const startOffseasonCore = (prev: SeasonState, opts: OffseasonOptions = {}): SeasonState => {
  // Only from a finished season: a second tap would age everyone twice.
  if (prev.status !== 'offseason') return prev;
  // An era save whose franchise really moved this summer moves with it (the
  // Hornets to New Orleans in 2002): every reference to the old id, the user's
  // team included, takes the new one before anything else reads them.
  const relocated = applyRelocations(prev);
  prev = relocated.season;
  // The draft board is built from the just-finished records (lottery for the
  // top four), so it must read prev.teams BEFORE wins reset. It also settles
  // who OWNS each slot and consumes the picks spent on this draft, so its
  // updated teams are what the rest of the offseason has to build on.
  const draftNumber = prev.awardHistory.length;
  const board = buildDraftBoard(prev.teams, draftNumber);

  // League lifecycle, in a strict order (see services/careerService.ts):
  // credit the season just played to career totals FIRST, at the age it was
  // actually played and before handleStartSeason wipes seasonStats...
  const lastRecord = prev.awardHistory[prev.awardHistory.length - 1];
  const withCareers = accumulateCareers(
    prev.players,
    championRosterOf(prev.teams, lastRecord),
    prev.awards,
    prev.playoff?.awards.finalsMVP ?? lastRecord?.finalsMvp,
    [...(prev.allStar?.eastRoster || []), ...(prev.allStar?.westRoster || [])],
  );

  // Development credit uses the coach who actually ran the season just
  // played (prev.teams/prev.coaches), captured before anyone below ages or
  // retires — see coachService.buildDevelopmentBonusMap.
  const devBonus = buildDevelopmentBonusMap(prev.teams, prev.coaches);
  const teamOf: { [playerId: string]: string } = {};
  prev.teams.forEach((t) => t.roster.forEach((id) => { teamOf[id] = t.id; }));
  // The minutes promise for the season just played, judged on the minutes he
  // actually got, before progression reads them.
  const promise = settleMinutesPromise(prev, teamOf);
  if (promise?.kept) devBonus[promise.playerId] = (devBonus[promise.playerId] ?? 1) * PROMISE_DEV_BONUS;
  const { updatedPlayers: progressed, progressionEvents } = simulationEngine.runPlayerProgression(withCareers, devBonus, teamOf, prev.userTeamId, opts.focusIds);
  const updatedPlayers = promise ? applyPromiseMorale(progressed, promise) : progressed;
  // Snapshot last season's OVR so next season's MIP can measure real growth.
  for (const id in updatedPlayers) {
    updatedPlayers[id].ovrLastSeason = prev.players[id]?.ovr ?? updatedPlayers[id].ovr;
  }

  // Every coach ages a year; past 60 there's a rising chance he retires and
  // is auto-replaced (see ageCoachesAndRetire) — independent of the roster
  // work above, run on board.teams so the result flows into newTeams below
  // along with everything else buildDraftBoard already carried forward.
  const coaching = ageCoachesAndRetire(board.teams, prev.coaches);
  // The rest of the staff has its year too: contracts run out, CPU teams
  // refill, the user's openings go to this summer's market (staffService).
  const staffing = staffOffseason(coaching.teams, prev.userTeamId);
  const userAfterStaff = staffing.teams.find((t) => t.id === prev.userTeamId);
  const staffMarket = userAfterStaff?.staff ? buildStaffMarket(userAfterStaff, staffing.expiring) : undefined;
  // This class was scouted all year by the scout who worked last season, even
  // if his deal just ran out.
  const scoutRating = ratingOf(prev.teams.find((t) => t.id === prev.userTeamId), 'scout');
  const scoutTrait = traitOf(prev.teams.find((t) => t.id === prev.userTeamId), 'scout');

  // Annotated so the inferred literal type doesn't make wins/losses non-optional.
  const newTeams: Team[] = staffing.teams.map((t) => ({
    ...t,
    wins: 0,
    losses: 0,
    momentum: 0,
    stats: { ppg: 0, oppg: 0, rpg: 0, apg: 0, spg: 0, bpg: 0, tpg: 0 },
    performanceHistory: [{ gamesPlayed: 0, wins: 0 }],
    playerAbsences: undefined,
    playerStatusEffects: undefined,
    // Last season's give-up is not this season's: every team starts the
    // year trying, and decideTanking re-decides at the next deadline.
    tanking: undefined,
    // A demand made last season is settled. Everyone gets to ask again.
    tradeRequestedIds: undefined,
    // A new summer, a new mid-level exception.
    midLevelUsed: undefined,
  }));

  // Retirement comes right after aging, before real moves and contracts: a
  // player who hangs it up must not be re-signed or replayed into a trade.
  // In an era save, real players who really played next season are left alone
  // by the dice, and the ones who really left the league leave CPU rosters
  // and the market (eraHistoryService) — the user's roster is kept intact
  // apart from normal age retirement.
  const keep = new Set(opts.keepIds ?? []);
  const retiring = retirePlayers(newTeams, updatedPlayers, Math.random, draftNumber, new Set([...keep, ...realStayers(prev)]));
  const userRoster = retiring.teams.find((t) => t.id === prev.userTeamId)?.roster ?? [];
  const departing = realDepartures(prev, retiring.teams, retiring.players, draftNumber, new Set([...keep, ...userRoster]));
  newTeams.splice(0, newTeams.length, ...departing.teams);
  const rosterPlayers: { [id: string]: Player } = { ...departing.players };
  const retiredThisSummer = [...retiring.retired, ...departing.left].sort((a, b) => b.ovr - a.ovr);

  // The franchises the real league adds this season join before the moves,
  // so the real expansion draft and signings into them land.
  const expansion = expansionTeams(prev, newTeams, coaching.coaches, draftNumber + 1);
  newTeams.push(...expansion.teams);

  // Replay real NBA offseason moves -- ERA saves only, CPU teams only (skips
  // any player already moved elsewhere — see the roster.includes guard below).
  // Real history never alters the user's roster on its own:
  //   - outgoing moves (`fromTeamId === userTeamId`) are skipped; players
  //     under contract stay, and expiring ones go through normal contract
  //     processing (market, with the user's Bird rights if willing to stay);
  //   - incoming moves (`toTeamId === userTeamId`) release the player from his
  //     CPU team to the market with the user's Bird rights instead of placing
  //     him onto the roster unasked.
  // The live save used to replay the one real transition it had (today's
  // season into the next) and was deliberately cut loose from it
  // (2026-10-05): the user wants the "what if" -- from the first offseason
  // on, the league's trades and signings are the sim's own (free agency,
  // CPU trades, the draft), never a script. An ERA save walks the chain in
  // ERAS one entry per offseason (eraChainIndex) —
  // each entry is that era's own real season -> the next chronological
  // era's, generated by pipeline/sync_era_moves.py — so a 2010-11 save
  // keeps replaying real trades/signings every year instead of being a
  // single disconnected snapshot. Reading past the last chained era (or a
  // move that no longer matches current save state) resolves to an empty
  // list, so the chain quietly and permanently goes procedural once real
  // data runs out — no separate "chain exhausted" state needed.
  const moveEvents: Event[] = [];
  const eraEvents: Event[] = [];
  // The CPU-to-CPU moves that actually land, for the season screen's offseason
  // recap (SeasonState.lastOffseasonMoves). Collected here rather than read
  // back from data/eras because the guards below skip moves involving the
  // user's team or players the save has already diverged on.
  const appliedMoves: { playerName: string; fromTeamId: string; toTeamId: string }[] = [];
  const sortByOvr = (roster: string[]) => [...roster].sort((a, b) => (rosterPlayers[b]?.ovr || 0) - (rosterPlayers[a]?.ovr || 0));
  const dropStarter = (starters: Team['starters'], playerId: string): Team['starters'] =>
    starters ? Object.fromEntries(Object.entries(starters).filter(([, pid]) => pid !== playerId)) : starters;
  const applyMoves = (moves: OffseasonMove[]) => {
    moves.forEach((move) => {
      if (move.fromTeamId === prev.userTeamId) return;
      const fromIdx = newTeams.findIndex((t) => t.id === move.fromTeamId);
      const toIdx = newTeams.findIndex((t) => t.id === move.toTeamId);
      if (fromIdx === -1 || toIdx === -1 || !newTeams[fromIdx].roster.includes(move.playerId)) return;
      const fromName = newTeams[fromIdx].name;
      if (move.toTeamId === prev.userTeamId) {
        const p = rosterPlayers[move.playerId];
        if (!p) return;
        newTeams[fromIdx] = {
          ...newTeams[fromIdx],
          roster: newTeams[fromIdx].roster.filter((id) => id !== move.playerId),
          starters: dropStarter(newTeams[fromIdx].starters, move.playerId),
        };
        const onMarket: Player = { ...p, contractYears: 0, nextSalary: undefined, birdTeamId: prev.userTeamId };
        rosterPlayers[move.playerId] = { ...onMarket, salary: askingSalary(onMarket) };
        moveEvents.push({
          message: `🏀 ${move.playerName} deixou o ${fromName} e, na história real, jogou pelo seu time nesta temporada. Ele está no mercado, e você tem a preferência até a abertura.`,
          type: 'trade',
          teamIds: [prev.userTeamId],
        });
        return;
      }
      const toName = newTeams[toIdx].name;
      newTeams[fromIdx] = {
        ...newTeams[fromIdx],
        roster: newTeams[fromIdx].roster.filter((id) => id !== move.playerId),
        starters: dropStarter(newTeams[fromIdx].starters, move.playerId),
      };
      newTeams[toIdx] = { ...newTeams[toIdx], roster: sortByOvr([...newTeams[toIdx].roster, move.playerId]) };
      moveEvents.push({ message: `🏀 OFFSEASON: ${move.playerName} deixou o ${fromName} e agora joga pelo ${toName}.`, type: 'trade', teamIds: [move.fromTeamId, move.toTeamId] });
      appliedMoves.push({ playerName: move.playerName, fromTeamId: move.fromTeamId, toTeamId: move.toTeamId });
    });
  };
  let nextEraChainIndex = prev.eraChainIndex;
  if (prev.era) {
    applyMoves(prev.eraChainIndex !== undefined ? (ERAS[prev.eraChainIndex]?.offseasonMoves.moves ?? []) : []);
    nextEraChainIndex = prev.eraChainIndex !== undefined ? prev.eraChainIndex + 1 : undefined;
    // Crossing an era boundary is the one moment the save's identity
    // changes on its own, so it gets announced like any other league news.
    // Compared by group id, not index, so it fires once per era — not once
    // per season — and fires exactly once more when real history runs out
    // and the chain goes procedural (see currentEra in data/eras).
    const fromEra = currentEra(prev.eraChainIndex);
    const toEra = currentEra(nextEraChainIndex);
    if (fromEra && toEra && fromEra.groupId !== toEra.groupId) {
      eraEvents.push({
        message: toEra.seasonLabel
          ? `✨ NOVA ERA: começa a ${toEra.label} — sua carreira atravessa para ${toEra.seasonLabel}.`
          : `✨ NOVA ERA: a história real acaba aqui. Daqui para a frente é a ${toEra.label}, e a liga segue só pelo que você fizer dela.`,
        type: 'era',
      });
    }
  }

  // Last season's record decides who wants to stay -- read from prev.teams,
  // since newTeams already reset the standings.
  const winPct = Object.fromEntries(prev.teams.map((t) => {
    const g = (t.wins ?? 0) + (t.losses ?? 0);
    return [t.id, g ? (t.wins ?? 0) / g : 0.5];
  }));
  const settled = processOffseasonContracts(newTeams, rosterPlayers, prev.userTeamId, winPct);
  // Real comebacks and signings outside the draft, after contracts tick so the
  // real deal they arrive on isn't shortened by a year it never ran.
  const draftIds = new Set(
    (prev.era && prev.eraChainIndex !== undefined ? ERAS[prev.eraChainIndex]?.realDraftClass?.picks ?? [] : [])
      .map((p) => p.playerId).filter((id): id is string => !!id),
  );
  const arrivals = realArrivals(prev, settled.teams, settled.players, prev.userTeamId, draftIds);
  const contracts = { ...settled, teams: arrivals.teams, players: arrivals.players };
  // Both generators are seeded with the ids already in the league: prospect
  // ids are name-derived from a small name space, and these maps are merged
  // OVER the existing players, so an unseeded collision would silently
  // overwrite a real rostered player.
  //
  // A chained era save draws the REAL draft class for this transition
  // (ERAS[eraChainIndex].realDraftClass — see its own comment in
  // data/eras/index.ts): who enters the league is real, WHICH team lands
  // them still comes entirely from this save's own board above. Real
  // rookie ratings live on the NEXT chronological era's player pool (the
  // same season that class's rookie year was fetched into), so that's the
  // source read here. Falls back to the fully-procedural class exactly
  // like before once the chain has no realDraftClass at this index (a
  // live save, or an era save that's walked past the last chained draft).
  const chainEra = prev.era && prev.eraChainIndex !== undefined ? ERAS[prev.eraChainIndex] : undefined;
  const { prospects, reports, ids } = chainEra?.realDraftClass
    ? generateRealDraftClass(
        chainEra.realDraftClass.picks,
        ERAS[prev.eraChainIndex! + 1]?.players ?? {},
        Object.keys(contracts.players),
        board.order.length,
      )
    : generateDraftClass(30, Object.keys(contracts.players));
  // Undrafted/international fringe talent enters the market alongside the draft.
  const undrafted = generateUndraftedClass(10, [...Object.keys(contracts.players), ...ids]);
  const extra = opts.extraProspects;
  const playersWithProspects = { ...contracts.players, ...prospects, ...undrafted.players, ...(extra?.players ?? {}) };
  // `reports` is the fog of war: prospects carry their real rating in
  // `players` (the sim needs it the instant they're drafted), and this is the
  // only rating the draft screen and the CPU are allowed to read.
  const initialDraft: DraftState = {
    order: board.order, picks: [], available: [...ids, ...Object.keys(extra?.players ?? {})], complete: false,
    reports: { ...reports, ...(extra?.reports ?? {}) }, scoutBudget: scoutBudgetFor(scoutRating), scoutRating, scoutTrait,
  };
  // The window slides forward: everyone gets their own pick for the draft
  // that just entered the horizon (picks they traded away stay gone).
  const teamsWithPicks = grantNextWindowPick(contracts.teams, draftNumber + PICK_WINDOW);
  const advanced = advanceDraftToUser(initialDraft, teamsWithPicks, playersWithProspects, prev.userTeamId);

  return {
    ...prev,
    status: 'draft',
    playoffStage: 'none',
    gamesPlayed: 0,
    // An era save takes each franchise's name for the season it walks into:
    // the Sonics become the Thunder in 2008-09, the Bullets the Wizards in
    // 1997-98 (src/eraIdentity.ts). A live save keeps its names.
    teams: prev.era
      ? advanced.teams.map((t) => {
          const current = teamsData.find((c) => c.id === t.id)?.name ?? t.name;
          return { ...t, name: teamNameFor(t.id, eraEndYearOf({ era: prev.era, eraChainIndex: nextEraChainIndex }), current) };
        })
      : advanced.teams,
    // Not playersWithProspects: the CPU picks made above already lifted the
    // fog on those prospects (applyPick returns an updated map).
    players: advanced.players,
    draft: advanced.draft,
    // Settled above, whatever the outcome: one promise covers one season.
    minutesPromise: undefined,
    lastMinutesPromise: promise
      ? {
          playerId: promise.playerId, name: prev.players[promise.playerId]?.name ?? '', kept: promise.kept, mpg: promise.mpg,
          // His deal ran out this summer: the broken promise shows up as him
          // walking in free agency, not as a trade request.
          expiring: (prev.players[promise.playerId]?.contractYears ?? 0) <= 1,
        }
      : undefined,
    coaches: { ...coaching.coaches, ...expansion.coaches },
    staffMarket,
    // One offseason generates several HUNDRED events against a 60-slot
    // buffer, so this array is a budget, not a list. It used to be plain
    // concatenation, which meant the two biggest batches (draft picks and
    // expiring contracts) filled all 60 between them and silently erased
    // everything after — including the "🏀 OFFSEASON: X deixou o Y"
    // replays that are the entire point of chaining real NBA history, so
    // those had never actually reached a player.
    //
    // Each category now gets a slice of the buffer instead, ordered
    // most-narrative first: an era change (at most one, and the rarest
    // thing that can happen to a save) leads, then real history, then the
    // routine bulk. Nothing is monopolised and nothing is wiped out.
    events: [
      ...eraEvents,
      ...relocated.events,
      ...expansion.events,
      ...mineFirst(arrivals.events, prev.userTeamId).slice(0, 6),
      ...departing.left
        .filter((l) => l.teamId === prev.userTeamId || l.ovr >= 82)
        .slice(0, 4)
        .map((l) => ({ message: `👋 ${l.name} (${l.age}) deixou a NBA${l.teamId ? '' : ' sem time'}, como na história real.`, type: 'info', teamIds: l.teamId ? [l.teamId] : [] })),
      ...mineFirst(moveEvents, prev.userTeamId).slice(0, 18),
      ...mineFirst(advanced.events, prev.userTeamId).slice(0, 12),
      ...mineFirst(contracts.events, prev.userTeamId).slice(0, 6),
      ...board.events,
      ...mineFirst(coaching.events, prev.userTeamId).slice(0, 4),
      ...staffing.events.slice(0, 4),
      ...mineFirst(progressionEvents, prev.userTeamId).slice(0, 8),
      ...prev.events,
    ].slice(0, EVENT_FEED_LIMIT),
    playoff: null,
    awards: null,
    eraChainIndex: nextEraChainIndex,
    lastOffseasonMoves: appliedMoves,
    lastRetirements: retiredThisSummer,
    // Last spring's series feed the rivalries; everything cools a notch.
    rivalries: rivalriesAfterSeason(prev.rivalries, prev.playoff, prev.userTeamId, `temporada ${prev.gmLegacy.seasons}`),
    allStar: undefined,
    cup: undefined,
    schedule: [],
    tradeOffers: [],
  };
};

// Draft over -> CPUs fill holes via free agency (now that rookies landed), then
// the market opens for the user.
const finishDraftCore = (prev: SeasonState): SeasonState => {
  // Whoever nobody picked enters the market as an undrafted free agent. Left
  // flagged as a prospect he was invisible for good -- off the market
  // (getFreeAgents), never retired -- and every era with fewer than 30 teams
  // lost several a summer, real players of the class among them. Swept over
  // every unrostered prospect, not just this board, so a save that already
  // lost some gets them back.
  const rostered = new Set(prev.teams.flatMap((t) => t.roster));
  const released: { [id: string]: Player } = { ...prev.players };
  for (const id in released) {
    if (released[id].prospect && !rostered.has(id)) {
      released[id] = { ...released[id], prospect: undefined, contractYears: 0, salary: UNDRAFTED_SALARY };
    }
  }
  prev = { ...prev, players: released };
  const trimmed = trimCpuRosters(prev.teams, prev.players, prev.userTeamId);
  const cpuFa = runCpuFreeAgency(trimmed.teams, trimmed.players, prev.userTeamId);
  return {
    ...prev,
    status: 'free_agency',
    teams: cpuFa.teams,
    players: cpuFa.players,
    // Budgeted for the same reason the offseason batch above is: the CPU
    // signs across all 29 teams at once, which on its own overruns the
    // 60-slot buffer and wipes every earlier offseason headline out of
    // the save. Capped, the buffer keeps a mix instead of one stage's
    // worth of routine signings.
    events: [...mineFirst(cpuFa.events, prev.userTeamId).slice(0, 15), ...prev.events].slice(0, EVENT_FEED_LIMIT),
    draft: undefined,
    };
};

// Opening night. Returns the season unchanged while the user roster is below
// the legal minimum.
const startSeasonCore = (prev: SeasonState): SeasonState => {
  const uTeam0 = prev.teams.find((t) => t.id === prev.userTeamId);
  if (uTeam0 && (uTeam0.roster.length < MIN_ROSTER_SIZE || uTeam0.roster.length > MAX_ROSTER_SIZE)) return prev;
  // The user passed on his own free agents: the Bird right lapses and the
  // market gets one last look at everyone still unsigned, so nobody good sits
  // out a whole season because the user said no.
  const released: { [k: string]: Player } = { ...prev.players };
  for (const id in released) {
    if (released[id].birdTeamId === prev.userTeamId) released[id] = { ...released[id], birdTeamId: undefined };
  }
  const lastCall = runCpuFreeAgency(prev.teams, released, prev.userTeamId);
  prev = { ...prev, teams: lastCall.teams, players: lastCall.players, events: [...mineFirst(lastCall.events, prev.userTeamId).slice(0, 6), ...prev.events].slice(0, EVENT_FEED_LIMIT) };
  // Hiring closes: any staff role the user left open goes to an interim.
  const staffed = uTeam0 ? fillUserVacancies(prev.teams.find((t) => t.id === prev.userTeamId)!) : null;
  if (staffed && staffed.filled.length) {
    prev = {
      ...prev,
      teams: prev.teams.map((t) => (t.id === prev.userTeamId ? staffed.team : t)),
      events: [{
        message: `🧢 Cargos vagos na abertura da temporada (${staffed.filled.map((r) => ROLE_LABEL[r].toLowerCase()).join(', ')}): interinos nota 2 assumem até a offseason.`,
        type: 'info' as const, teamIds: [prev.userTeamId],
      }, ...prev.events].slice(0, EVENT_FEED_LIMIT),
    };
  }
  const uTeam = prev.teams.find((t) => t.id === prev.userTeamId);
  // Wipe last season's box scores so leaders/awards start clean.
  const freshPlayers: { [key: string]: Player } = {};
  for (const id in prev.players) freshPlayers[id] = { ...prev.players[id], seasonStats: undefined };
  // Re-derive the owner mandate now that rosters are final, carrying
  // confidence forward from last season's judgment.
  // A short season (1998-99, 2011-12) has fewer games, and the owner's target with them.
  const games = seasonGamesFor(eraEndYearOf(prev));
  let owner = uTeam ? buildSeasonOwner(uTeam, prev.teams, freshPlayers, prev.owner, games) : prev.owner;
  // The luxury tax bill lands on opening night, on rosters that are now final.
  const payroll = uTeam ? getTeamSalary(uTeam, freshPlayers) : 0;
  const taxHit = luxuryTaxConfidenceHit(payroll);
  if (taxHit > 0) {
    owner = {
      ...owner,
      confidence: Math.max(0, owner.confidence - taxHit),
      adjustment: -taxHit,
      note: `A folha de $${(payroll / 1_000_000).toFixed(1)}M passa da linha de imposto ($${(LUXURY_TAX / 1_000_000).toFixed(1)}M). `
        + `O dono paga a conta e cobra: -${taxHit} de confiança nesta temporada.`,
    };
  }
  return {
    ...prev,
    status: 'active',
    gamesPlayed: 0,
    players: freshPlayers,
    milestones: undefined,
    owner,
    // The Copa NBA only from 2023-24 on (src/eraYear.hasCup).
    cup: hasCup(prev) ? simulationEngine.initCupGroups(prev.teams) : undefined,
    schedule: generateSchedule(prev.teams, games),
    staffMarket: undefined,
  };
};

// Each step reports what it did to the players on the watch list
// (watchListService): progression, real moves, contracts and retirements in
// the first, the CPU's signings in the second, the last call in the third.
export const startOffseason = (prev: SeasonState, opts: OffseasonOptions = {}): SeasonState =>
  withWatchNews(prev, startOffseasonCore(prev, opts));
export const finishDraft = (prev: SeasonState): SeasonState => withWatchNews(prev, finishDraftCore(prev));
export const startSeason = (prev: SeasonState): SeasonState => withWatchNews(prev, startSeasonCore(prev));
