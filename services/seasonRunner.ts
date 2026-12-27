// Pure, React-free season simulation runner.
//
// This is the heavy per-day simulation logic that used to live inline in
// App.tsx's `simulateDay`. Extracted here with NO React / DOM access, the same
// code runs in the app, in Minha Carreira (services/career) and headless in
// the checks (scripts/). There is no Web Worker: the app runs it on the JS
// thread, a day per timer tick. Anything that used to call `addNotification` /
// `setView` returns a serializable **effect** instead, which App replays after
// applying the new state.
//
// Keep this file free of any import that touches `window`/`document`/React —
// the checks run it in Node.

import { Team, Player, SeasonState } from '../types';
import { simulationEngine, DEFAULT_ROTATION_SIZE } from './simulationService';
import { tradeDeadlineGame, generateCpuTradeOffer, OFFER_TTL, MAX_PENDING_OFFERS } from './tradeService';
import { projectConfidence, confidenceZone, shouldFireMidSeason } from './ownerService';
import { generateDecisions } from './decisionService';
import { notePressHeld } from './pressService';
import { seasonDays, seasonGamesOf, setSeasonGames, onSeasonScale } from './scheduleService';
import { playoffFormatOf } from '../src/eraYear';
import { watchNews } from './watchListService';
import { trackMoves, applyRevengeNights, markRevengeFaced, settleUserGame, isRival } from './rivalryService';
import { milestonesCrossed, MILESTONE_MORALE } from './milestoneService';
import { EVENT_FEED_LIMIT } from './eventFeed';

// Calendar checkpoints (moved out of App.tsx so the runner is self-contained).
// Roughly where the real All-Star break falls on the 82-game calendar, a few
// games after the trade deadline.
export const ALL_STAR_GAME = 58;
/** The All-Star break of the season being played: day 58 of 82, in proportion in a short season. */
export const allStarGame = (): number => onSeasonScale(ALL_STAR_GAME);
// Group-stage window for the NBA Cup — knockout resolves at the same checkpoint.
export const CUP_GROUP_END = 16;
// Daily odds a CPU GM calls the user with an offer, and with names on his trade block.
const OFFER_CHANCE = 0.07;
const OFFER_CHANCE_ON_BLOCK = 0.14;

/**
 * Where "simulate to the next milestone" stops: the first checkpoint of the
 * calendar still ahead. A rival game stops the day before, so it can be
 * watched; the trade deadline stops on the last day trades are still open.
 * `target` is a gamesPlayed value, what runSimulation takes.
 */
export function nextStop(season: SeasonState): { target: number; label: string } | null {
    const gp = season.gamesPlayed;
    const days = seasonDays(season.schedule);
    if (season.status !== 'active' || gp >= days) return null;
    const rivalDay = season.schedule
        .filter(g => !g.played && g.day - 1 > gp && (g.homeTeamId === season.userTeamId || g.awayTeamId === season.userTeamId))
        .filter(g => isRival(season.rivalries, g.homeTeamId === season.userTeamId ? g.awayTeamId : g.homeTeamId))
        .reduce((min, g) => Math.min(min, g.day), Infinity);
    const stops = [
        { target: rivalDay - 1, label: 'Até o rival' },
        ...(season.cup ? [{ target: CUP_GROUP_END, label: 'Até a Copa' }] : []),
        { target: Math.floor(days / 2), label: 'Metade' },
        { target: tradeDeadlineGame() - 1, label: 'Até o prazo' },
        { target: allStarGame(), label: 'All-Star' },
        { target: days, label: 'Até o fim' },
    ];
    return stops.filter(s => s.target > gp).sort((a, b) => a.target - b.target)[0];
}

// Side effects the pure runner can't perform itself (they touch React state on
// the main thread). The runner collects these in order; the caller replays them.
export type SimEffect =
    | { kind: 'notification'; message: string; type: string }
    | { kind: 'view'; view: 'allstar' | 'awards' }
    // Something the GM should look at before more days go by (an offer that
    // expires, the owner turning): a multi-day run stops after this day.
    | { kind: 'pause'; reason: string };

// A game result already resolved by the 3D "Assistir ao Jogo" screen — the sum
// of the baskets that went in on court, quarter by quarter (see
// services/watchDirector.ts) — so the day's simulation doesn't re-roll
// simulateGame for that one fixture and risk disagreeing with what the user
// just watched.
export interface PinnedGameResult {
    homeTeamId: string;
    awayTeamId: string;
    scoreHome: number;
    scoreAway: number;
    /** Minutes each player actually played on screen, both teams. Feeds that
     * game's box score and the load it leaves behind. */
    minutes?: { [playerId: string]: number };
    /** The box on screen (watchBox.boxLines): each player's points go into the
     * season as they were scored, instead of split again by the engine. */
    box?: { [playerId: string]: { pts: number; ast: number } };
}

/**
 * Simulate a single "day" (all of the day's scheduled games) plus the calendar/
 * event/owner bookkeeping that follows. Pure: takes a season, returns the next
 * season, the effects to replay, and whether the GM was fired this tick.
 *
 * `pinnedResult`, when given, must match one of today's fixtures by
 * home/away team id — that game's score comes from it instead of a fresh
 * simulateGame() call.
 */
export function simulateOneDay(season: SeasonState, pinnedResult?: PinnedGameResult): { season: SeasonState; effects: SimEffect[]; fired: boolean } {
    const effects: SimEffect[] = [];
    const notify = (message: string, type: string) => effects.push({ kind: 'notification', message, type });
    // A short season (1998-99, 2011-12) moves every day-numbered milestone
    // with it (scheduleService.onSeasonScale).
    setSeasonGames(seasonGamesOf(season.schedule));

    // Deep clone, not a shallow array copy — the loop below mutates team objects
    // in place (wins/losses/stats), and a shallow copy would mutate the same
    // objects still referenced by the current `season` state.
    const newTeams: Team[] = JSON.parse(JSON.stringify(season.teams));
    // Players are copied too, but only as deep as the day writes: recordGameStats
    // adds to a player's seasonStats in place, everything else the day changes
    // (morale, the former-team mark, a new seasonStats) is a field of the player
    // himself. So each active player is a fresh object with a fresh seasonStats,
    // and the rest (career history, ratings, contract) is shared with
    // yesterday. A retired player is on no roster and only ever read here: he
    // is shared whole. The JSON copy of the whole map this replaced was a third
    // of the day's cost, and grew every season with every career's history.
    // scripts/bench_season.ts (GUARD=1) freezes the day before to prove
    // nothing writes into it.
    const newPlayers: { [key: string]: Player } = {};
    for (const id in season.players) {
        const p = season.players[id];
        // No seasonStats key at all when he has none: `seasonStats: undefined`
        // is not the same player to code that asks `'seasonStats' in p`.
        newPlayers[id] = p.retired ? p : p.seasonStats ? { ...p, seasonStats: { ...p.seasonStats } } : { ...p };
    }
    const newEvents = [...season.events];
    const newSchedule = [...season.schedule];

    // Today's real fixtures from the pre-generated schedule (scheduleService.ts).
    const dayIndex = season.gamesPlayed + 1;
    const todaysGames = season.schedule.filter(g => g.day === dayIndex);

    // Who changed teams since yesterday -- by any route -- and who is facing
    // his old team tonight. See services/rivalryService.ts.
    const seasonNo = season.awardHistory.length;
    const rosterSnapshot = trackMoves(season.rosterSnapshot, newTeams, newPlayers, seasonNo);
    applyRevengeNights(todaysGames, newTeams, newPlayers, seasonNo);
    let rivalries = season.rivalries;

    todaysGames.forEach(game => {
        const homeTeam = newTeams.find(t => t.id === game.homeTeamId);
        const awayTeam = newTeams.find(t => t.id === game.awayTeamId);
        if (!homeTeam || !awayTeam) return;

        const pinned = pinnedResult && pinnedResult.homeTeamId === game.homeTeamId && pinnedResult.awayTeamId === game.awayTeamId
            ? pinnedResult
            : undefined;
        const result = pinned
            ? (pinned.scoreHome >= pinned.scoreAway
                ? { winner: homeTeam, loser: awayTeam, scoreWinner: pinned.scoreHome, scoreLoser: pinned.scoreAway }
                : { winner: awayTeam, loser: homeTeam, scoreWinner: pinned.scoreAway, scoreLoser: pinned.scoreHome })
            : simulationEngine.simulateGame(homeTeam, awayTeam, newPlayers, game.homeTeamId, season.coaches);

        const winnerIdx = newTeams.findIndex(t => t.id === result.winner.id);
        const loserIdx = newTeams.findIndex(t => t.id === result.loser.id);

        newTeams[winnerIdx].wins = (newTeams[winnerIdx].wins || 0) + 1;
        newTeams[loserIdx].losses = (newTeams[loserIdx].losses || 0) + 1;

        // The user's rotation, read before the box score moves anyone.
        const userIdx = homeTeam.id === season.userTeamId ? newTeams.indexOf(homeTeam)
            : awayTeam.id === season.userTeamId ? newTeams.indexOf(awayTeam) : -1;
        const userRotation = userIdx >= 0
            ? simulationEngine.getTeamRotation(newTeams[userIdx], newPlayers, newTeams[userIdx].rotationSize ?? DEFAULT_ROTATION_SIZE)
            : [];

        simulationEngine.recordGameStats(newTeams[winnerIdx], result.scoreWinner, result.scoreLoser, newPlayers, pinned?.minutes, pinned?.box);
        simulationEngine.recordGameStats(newTeams[loserIdx], result.scoreLoser, result.scoreWinner, newPlayers, pinned?.minutes, pinned?.box);
        markRevengeFaced(game, newTeams, newPlayers, seasonNo);
        if (userIdx >= 0) {
            const opponentId = userIdx === winnerIdx ? newTeams[loserIdx].id : newTeams[winnerIdx].id;
            rivalries = settleUserGame(rivalries, newTeams[userIdx], opponentId, userIdx === winnerIdx,
                result.scoreWinner - result.scoreLoser, newPlayers, userRotation);
        }

        const totalGames = (newTeams[winnerIdx].wins || 0) + (newTeams[winnerIdx].losses || 0);
        if (totalGames % 5 === 0) {
            newTeams[winnerIdx].performanceHistory?.push({ gamesPlayed: totalGames, wins: newTeams[winnerIdx].wins || 0 });
            newTeams[loserIdx].performanceHistory?.push({ gamesPlayed: totalGames, wins: newTeams[loserIdx].wins || 0 });
        }

        // Record the result on the schedule entry so head-to-head/conference
        // tiebreakers have real fixture history to read later.
        const schedIdx = newSchedule.findIndex(g => g.day === game.day && g.homeTeamId === game.homeTeamId && g.awayTeamId === game.awayTeamId);
        if (schedIdx >= 0) {
            const homeScore = result.winner.id === homeTeam.id ? result.scoreWinner : result.scoreLoser;
            const awayScore = result.winner.id === awayTeam.id ? result.scoreWinner : result.scoreLoser;
            newSchedule[schedIdx] = { ...newSchedule[schedIdx], played: true, homeScore, awayScore };
        }
    });

    // Career marks reached tonight. The night he gets there lifts him.
    const teamOfId = new Map<string, string>();
    newTeams.forEach(t => t.roster.forEach(id => teamOfId.set(id, t.id)));
    const reached = milestonesCrossed(season.players, newPlayers, teamOfId, season.gamesPlayed + 1);
    reached.forEach(m => {
        const p = newPlayers[m.playerId];
        newPlayers[m.playerId] = { ...p, morale: Math.min(100, (p.morale ?? 70) + MILESTONE_MORALE) };
    });

    const { teams: teamsAfterEvents, event } = simulationEngine.handleRandomEvents(newTeams, newPlayers, season.gamesPlayed + 1, season.userTeamId);
    if (event) {
        newEvents.unshift(event);
        // League-wide news stays off the toasts too, same as the feed.
        if (event.teamIds?.includes(season.userTeamId)) notify(event.message, event.type);
    }

    // Update player morale from each team's situation (record, role, being
    // buried). Mutates newPlayers. A player who has had enough asks out through
    // the decision queue (decisionService), not through the feed.
    simulationEngine.updateMorale(teamsAfterEvents, newPlayers);

    const nextGamesPlayed = season.gamesPlayed + 1;
    let nextStatus = season.status;
    let nextPlayoff = season.playoff;
    let nextAwards = season.awards;
    let nextAllStar = season.allStar;
    let nextCup = season.cup;
    let nextTradeOffers = season.tradeOffers || [];

    if (nextGamesPlayed === tradeDeadlineGame()) {
        notify('🔒 PRAZO DE TROCAS! Nenhuma troca mais até a próxima temporada.', 'trade');
        nextTradeOffers = []; // pending offers expire at the deadline
        // Same moment a real front office decides whether it is buying or
        // selling: the teams out of the race shut their best players down and
        // play for lottery position from here to game 82.
        simulationEngine.decideTanking(teamsAfterEvents, newSchedule, season.userTeamId);
    }

    // Offers lapse after OFFER_TTL games -- an unanswered call is a no.
    nextTradeOffers = nextTradeOffers.filter(o => o.day === undefined || nextGamesPlayed - o.day < OFFER_TTL);

    // Occasionally a CPU GM proactively pitches the user a trade (never past the
    // deadline; capped so the inbox doesn't pile up). A user with names on his
    // trade block hears from the league twice as often, about one of them.
    const userTeamNow0 = teamsAfterEvents.find(t => t.id === season.userTeamId);
    const onBlock = (userTeamNow0?.tradeBlockIds ?? []).filter(id => userTeamNow0!.roster.includes(id));
    const offerChance = onBlock.length ? OFFER_CHANCE_ON_BLOCK : OFFER_CHANCE;
    if (nextGamesPlayed < tradeDeadlineGame() && nextTradeOffers.length < MAX_PENDING_OFFERS && Math.random() < offerChance) {
        const userTeamObj = userTeamNow0;
        if (userTeamObj) {
            const target = onBlock.length ? onBlock[Math.floor(Math.random() * onBlock.length)] : undefined;
            const offer = generateCpuTradeOffer(userTeamObj, teamsAfterEvents, newPlayers, nextGamesPlayed, season.awardHistory.length + 1, target);
            if (offer) {
                nextTradeOffers = [offer, ...nextTradeOffers];
                const fromName = teamsAfterEvents.find(t => t.id === offer.fromTeamId)?.name;
                notify(`📩 O ${fromName} enviou uma proposta de troca! Confira em Trocas.`, 'trade');
                effects.push({ kind: 'pause', reason: `proposta do ${fromName}` });
            }
        }
    }

    if (nextGamesPlayed === CUP_GROUP_END && season.cup) {
        nextCup = simulationEngine.resolveCupGroupStage(season.cup, teamsAfterEvents, newPlayers, newSchedule, season.coaches);
        const championName = teamsAfterEvents.find(t => t.id === nextCup!.championId)?.name;
        notify(`🏆 COPA NBA! O ${championName} venceu o torneio!`, 'info');
    }

    if (nextGamesPlayed === allStarGame()) {
        nextAllStar = simulationEngine.simulateAllStarWeekend(teamsAfterEvents, newPlayers, nextGamesPlayed);
        notify('🌟 Bem-vindo ao All-Star Weekend! Confira as escalações.', 'info');
        effects.push({ kind: 'view', view: 'allstar' });
    }

    // The last day of the calendar, not day 82: an odd league runs a few days
    // longer so every team still plays 82 (scheduleService).
    if (nextGamesPlayed >= seasonDays(season.schedule)) {
        nextStatus = 'playoffs_idle';
        // The season's own format: an era before 2020-21 has no play-in, and
        // older ones fewer teams and shorter first rounds (src/eraYear).
        nextPlayoff = simulationEngine.initializePlayIn(teamsAfterEvents, newSchedule, playoffFormatOf(season));
        nextAwards = simulationEngine.generateAwards(teamsAfterEvents, newPlayers);
        notify('Temporada regular encerrada! Confira os prêmios antes dos playoffs.', 'info');
        effects.push({ kind: 'view', view: 'awards' });
    }

    // Owner job security: recompute confidence from the user team's pace vs the
    // owner's target, warn when the seat gets hotter, and fire the GM on a total
    // mid-season collapse.
    let nextOwner = season.owner;
    const userTeamNow = teamsAfterEvents.find(t => t.id === season.userTeamId);
    let firedThisTick = false;
    if (userTeamNow && !season.owner.fired) {
        const newConfidence = projectConfidence(season.owner, userTeamNow);
        const prevZone = confidenceZone(season.owner.confidence);
        const newZone = confidenceZone(newConfidence);
        nextOwner = { ...season.owner, confidence: newConfidence };
        if (newZone !== prevZone && (newZone === 'warm' || newZone === 'hot')) {
            notify(
                newZone === 'hot'
                    ? '🔥 O dono perdeu a paciência — sua cadeira está pegando fogo.'
                    : '⚠️ A diretoria está de olho: os resultados estão abaixo do esperado.',
                'error'
            );
            effects.push({ kind: 'pause', reason: 'a diretoria cobrou resultados' });
        }
        if (shouldFireMidSeason(nextOwner, nextGamesPlayed)) {
            nextOwner = {
                ...nextOwner,
                fired: true,
                note: `Com um retrospecto de ${userTeamNow.wins}-${userTeamNow.losses}, o dono do ${userTeamNow.name} decidiu buscar um novo GM no meio da temporada.`,
            };
            firedThisTick = true;
            notify('Você foi demitido pela diretoria.', 'error');
        }
    }

    // Tomorrow's revenge nights, set tonight so a live game -- which plays
    // before the runner -- already sees them. The daily tick above has just
    // cleared tonight's.
    // Re-read the rosters first: tonight's events can include a CPU trade,
    // and a player moved tonight must face tomorrow as the player he now is
    // (seen in check_rivalry: a deadline deal left a stale formerTeam, so
    // the revenge was set against the wrong team and never marked done).
    const rosterSnapshotEnd = trackMoves(rosterSnapshot, teamsAfterEvents, newPlayers, seasonNo);
    applyRevengeNights(season.schedule.filter(g => g.day === dayIndex + 1), teamsAfterEvents, newPlayers, seasonNo);

    const nextSeason: SeasonState = {
        ...season,
        rosterSnapshot: rosterSnapshotEnd,
        rivalries,
        milestones: reached.length ? [...(season.milestones ?? []), ...reached].slice(-40) : season.milestones,
        gamesPlayed: nextGamesPlayed,
        teams: teamsAfterEvents,
        players: newPlayers,
        schedule: newSchedule,
        events: newEvents.slice(0, EVENT_FEED_LIMIT),
        status: nextStatus,
        playoff: nextPlayoff,
        allStar: nextAllStar,
        cup: nextCup,
        awards: nextAwards,
        owner: nextOwner,
        tradeOffers: nextTradeOffers,
    };

    // Raise any decisions tonight warrants. Done last, and against BOTH sides of
    // the tick, because "a starter just got hurt" is a difference rather than a
    // state — the absence map alone cannot say whether it happened tonight.
    // The caller stops advancing while the queue is non-empty.
    const raised = generateDecisions(season, nextSeason);
    if (raised.length) {
        nextSeason.decisions = [...(season.decisions ?? []), ...raised];
        nextSeason.owner = { ...nextSeason.owner, decisionsRaised: (nextSeason.owner.decisionsRaised ?? 0) + raised.length };
        // The conference counts as held the moment it is called, whatever the
        // answer: that is what spaces them out and caps them per season.
        if (raised.some(d => d.kind === 'press_conference')) {
            nextSeason.owner = notePressHeld(nextSeason, nextGamesPlayed).owner;
        }
        // Remember who has now made his demand. Done here rather than inside
        // generateDecisions so the write is visible at the place that owns the
        // next season object, and so the generator stays a pure read.
        const asked = raised
            .filter(d => d.kind === 'trade_request' && d.subjectId)
            .map(d => d.subjectId as string);
        if (asked.length) {
            nextSeason.teams = nextSeason.teams.map(t => t.id !== season.userTeamId ? t : {
                ...t,
                tradeRequestedIds: [...(t.tradeRequestedIds ?? []), ...asked],
            });
        }
    }

    // The watch list: anything that happened tonight to a player the GM is
    // keeping an eye on reaches his feed and his screen.
    const watched = watchNews(season, nextSeason);
    if (watched.length) {
        nextSeason.events = [...watched, ...nextSeason.events].slice(0, EVENT_FEED_LIMIT);
        watched.forEach(e => notify(e.message, 'info'));
    }

    return { season: nextSeason, effects, fired: firedThisTick };
}
