// Minha Carreira: dados puros da tela Liga (Tabela, Prêmios, Jogos e Times).
// Sem React, sem mutação de estado e compatível com modo eras, temporadas curtas
// e saves antigos (sem draftNight ou campos opcionais novos).
import type {
  Player,
  PlayoffConference,
  PlayoffFormat,
  PlayoffSeries,
  SeasonState,
  StaffMember,
  StaffRole,
  Team,
} from '../../types';
import {
  coachOf,
  getPlayerAttributes,
  getTeamNickname,
  getTeamTricode,
  tricodeOf,
} from '../../constants';
import { eraIdentity, teamNameFor } from '../../src/eraIdentity';
import { eraEndYearOf, playoffFormatFor, seedCuts } from '../../src/eraYear';
import { currentStreak, teamResults } from '../formService';
import {
  GAMES_PER_SEASON,
  seasonDays,
  seasonGamesOf,
  sortStandings,
} from '../scheduleService';
import {
  getRotationWeights,
  mvpScore,
  simulationEngine,
} from '../simulationService';
import { ROLE_LABEL, STAFF_ROLES, trainerDurationMult } from '../staffService';
import { TRADE_DEADLINE_GAME } from '../tradeService';
import type { CareerState } from './careerTypes';
import { me, myTeam } from './careerLeague';
import { findDraftRival } from './careerStories';
import { getRotationWeightsFor } from './careerTrust';
import { lockerHome } from './careerLife';

/* ------------------------------------------------------------------ */
/* Helpers puros de formatação, era e escala da temporada              */
/* ------------------------------------------------------------------ */

export type ConferenceKey = 'East' | 'West';
export type AwardKey = 'mvp' | 'roy' | 'dpoy' | 'smoy';

export const AWARD_META: Record<
  AwardKey,
  { short: string; title: string }
> = {
  mvp: { short: 'MVP', title: 'MVP da temporada' },
  roy: { short: 'Novato', title: 'Novato do Ano' },
  dpoy: { short: 'Defensor', title: 'Defensor do Ano' },
  smoy: { short: 'Sexto Homem', title: 'Sexto Homem do Ano' },
};

export const AWARD_ORDER: readonly AwardKey[] = ['mvp', 'roy', 'dpoy', 'smoy'];

/** Formata número decimal com vírgula em pt-BR, sempre finito. */
export const formatDecimal = (value: number, decimals = 1): string => {
  const safe = Number.isFinite(value) ? value : 0;
  return safe.toFixed(decimals).replace('.', ',');
};

/** Escala um marco de 82 jogos para a temporada atual (50, 66, 72 ou 82) sem estado global. */
const scaleToSeason = (day82: number, seasonGames: number): number =>
  seasonGames === GAMES_PER_SEASON
    ? day82
    : Math.max(1, Math.round((day82 * seasonGames) / GAMES_PER_SEASON));

const formatStreakLabel = (streak: number): string => {
  if (streak > 0) return `V${streak}`;
  if (streak < 0) return `D${Math.abs(streak)}`;
  return '-';
};

const safeTeamNick = (team: Team | undefined, endYear: number | null): string =>
  team ? getTeamNickname(team, endYear) : '';

const safeTeamCode = (
  team: Team | undefined,
  endYear: number | null,
  fallbackId?: string,
): string => {
  if (team) return getTeamTricode(team, endYear);
  if (fallbackId) return eraIdentity(fallbackId, endYear)?.tricode ?? tricodeOf(fallbackId);
  return '???';
};

const buildTeamMap = (league: SeasonState): Map<string, Team> => {
  const map = new Map<string, Team>();
  for (const t of league.teams) {
    for (const pId of t.roster) map.set(pId, t);
  }
  return map;
};

/** Mínimo proporcional de jogos disputados para elegibilidade em prêmios e líderes. */
const proportionalMinGp = (
  league: SeasonState,
  baseMin82: number,
): number => {
  const seasonGames = seasonGamesOf(league.schedule);
  const fullMin = scaleToSeason(baseMin82, seasonGames);
  const days = seasonDays(league.schedule);
  if (league.status !== 'active' || league.gamesPlayed >= days) return fullMin;
  if (league.gamesPlayed <= 0) return 1;
  const progress = Math.min(1, league.gamesPlayed / Math.max(1, days));
  return Math.max(1, Math.floor(fullMin * progress));
};

/**
 * Converte pesos positivos em porcentagens inteiras cuja soma é exatamente 100
 * (método dos maiores restos). Qualquer subconjunto da lista terá soma <= 100.
 */
const normalizePercentages = (scores: number[]): number[] => {
  const total = scores.reduce((sum, v) => sum + (v > 0 ? v : 0), 0);
  if (total <= 0) return scores.map(() => 0);

  const exact = scores.map((v) => (v > 0 ? (v / total) * 100 : 0));
  const floored = exact.map((v) => Math.floor(v));
  let remainder = 100 - floored.reduce((sum, v) => sum + v, 0);

  const order = exact
    .map((v, idx) => ({ idx, frac: v - floored[idx], raw: v }))
    .filter((x) => x.raw > 0)
    .sort((a, b) => b.frac - a.frac || b.raw - a.raw || a.idx - b.idx);

  for (let i = 0; i < order.length && remainder > 0; i++) {
    floored[order[i].idx] += 1;
    remainder -= 1;
  }
  return floored;
};

const pointWord = (v: number): string =>
  Math.abs(v - 1) < 0.05 ? 'ponto' : 'pontos';

/** Aba inicial de Prêmios: Novato no 1º ano, MVP a partir do 2º. */
export const defaultAwardFor = (career: CareerState): AwardKey =>
  career.seasons.length === 0 ? 'roy' : 'mvp';

/** Etiqueta curta do momento da temporada para o topo da tela Prêmios. */
export const seasonProgressLabel = (career: CareerState): string => {
  const lg = career.league;
  if (lg.status === 'offseason') return 'Temporada encerrada';
  if (lg.status !== 'active') return 'Playoffs';
  const totalDays = seasonDays(lg.schedule);
  if (lg.gamesPlayed <= 0) return 'Início da temporada';
  const frac = lg.gamesPlayed / Math.max(1, totalDays);
  if (frac >= 0.45 && frac <= 0.55) return 'Metade da temporada';
  return `Dia ${lg.gamesPlayed} de ${totalDays}`;
};

/* ------------------------------------------------------------------ */
/* Tabela (Classificação por conferência)                              */
/* ------------------------------------------------------------------ */

export interface StandingRow {
  position: number;
  teamId: string;
  code: string;
  nickname: string;
  conference: ConferenceKey;
  wins: number;
  losses: number;
  record: string;
  streak: number;
  streakLabel: string;
  isMyTeam: boolean;
}

export interface ConferenceStandingsResult {
  conference: ConferenceKey;
  rows: StandingRow[];
  myIndex: number;
  format: PlayoffFormat;
  cuts: { direct: number; playIn: number | null };
}

export const conferenceStandings = (
  career: CareerState,
  conference: ConferenceKey,
): ConferenceStandingsResult => {
  const lg = career.league;
  const endYear = eraEndYearOf(lg);
  const format = playoffFormatFor(endYear);
  const cuts = seedCuts(format);
  const mine = myTeam(career);

  const ranked = sortStandings(
    lg.teams.filter((t) => t.conference === conference),
    lg.schedule,
  );

  const rows: StandingRow[] = ranked.map((t, i) => {
    const wins = t.wins ?? 0;
    const losses = t.losses ?? 0;
    const streak = currentStreak(lg.schedule, t.id);
    return {
      position: i + 1,
      teamId: t.id,
      code: safeTeamCode(t, endYear),
      nickname: safeTeamNick(t, endYear),
      conference: t.conference,
      wins,
      losses,
      record: `${wins}-${losses}`,
      streak,
      streakLabel: formatStreakLabel(streak),
      isMyTeam: t.id === mine?.id,
    };
  });

  return {
    conference,
    rows,
    myIndex: rows.findIndex((r) => r.isMyTeam),
    format,
    cuts,
  };
};

/* ------------------------------------------------------------------ */
/* 1. leagueNews: até 3 notícias reais por prioridade                  */
/* ------------------------------------------------------------------ */

export type LeagueNewsKind =
  | 'rival'
  | 'injury'
  | 'streak'
  | 'mvp'
  | 'deadline'
  | 'trade';

export interface LeagueNewsItem {
  id: string;
  kind: LeagueNewsKind;
  title: string;
  sub: string;
  teamId?: string;
  playerId?: string;
  daysLeft?: number;
  streak?: number;
}

const cleanTradeMessage = (raw: string): string =>
  raw
    .replace(/^TROCA!\s*/i, '')
    .replace(/[—–]/g, ', ')
    .trim();

export const leagueNews = (career: CareerState): LeagueNewsItem[] => {
  const lg = career.league;
  const endYear = eraEndYearOf(lg);
  const mine = myTeam(career);
  const items: LeagueNewsItem[] = [];

  // 1. Jogo do rival (findDraftRival): média de pontos e último resultado do time dele.
  const rival = findDraftRival(career);
  if (rival?.team) {
    const rivalStats = rival.player.seasonStats;
    const rivalResults = teamResults(lg.schedule, rival.team.id);
    const lastGame = rivalResults[rivalResults.length - 1];
    if (rivalStats && rivalStats.gp > 0 && lastGame) {
      const oppTeam = lg.teams.find((t) => t.id === lastGame.opponentId);
      const oppNick = safeTeamNick(oppTeam, endYear) || safeTeamCode(oppTeam, endYear, lastGame.opponentId);
      const resultWord = lastGame.won ? 'Vitória' : 'Derrota';
      const where = lastGame.home ? 'em casa' : 'fora de casa';
      items.push({
        id: `rival:${rival.player.id}:${lastGame.day}`,
        kind: 'rival',
        title: `Seu rival tem ${formatDecimal(rivalStats.ppg, 1)} pts por jogo`,
        sub: `${rival.player.name} (${safeTeamNick(rival.team, endYear)}): ${resultWord} ${where}, ${lastGame.pf}-${lastGame.pa} contra ${oppNick}`,
        teamId: rival.team.id,
        playerId: rival.player.id,
      });
    }
  }

  // 2. Lesões de jogadores importantes (com dias que faltam).
  interface InjuryCandidate {
    team: Team;
    player: Player;
    duration: number;
    priority: number;
  }
  const injuredList: InjuryCandidate[] = [];
  for (const t of lg.teams) {
    if (!t.playerAbsences) continue;
    const topRoster = [...t.roster]
      .map((id) => lg.players[id])
      .filter((p): p is Player => !!p)
      .sort((a, b) => b.ovr - a.ovr);
    const top2Ids = new Set(topRoster.slice(0, 2).map((p) => p.id));

    for (const [pId, abs] of Object.entries(t.playerAbsences)) {
      if (abs.reason !== 'injury' || abs.duration <= 0) continue;
      if (!t.roster.includes(pId)) continue;
      const p = lg.players[pId];
      if (!p) continue;
      const important = p.ovr >= 80 || (top2Ids.has(p.id) && p.ovr >= 76);
      if (!important) continue;
      const priority =
        p.ovr * 2 +
        Math.min(20, abs.duration) +
        (top2Ids.has(p.id) ? 6 : 0) +
        (t.id === mine?.id ? 4 : 0);
      injuredList.push({ team: t, player: p, duration: abs.duration, priority });
    }
  }
  injuredList.sort((a, b) => b.priority - a.priority || b.player.ovr - a.player.ovr || a.player.id.localeCompare(b.player.id));
  if (injuredList.length > 0 && items.length < 3) {
    const top = injuredList[0];
    const dayWord = top.duration === 1 ? 'dia' : 'dias';
    const ppgNote =
      top.player.seasonStats && top.player.seasonStats.gp > 0
        ? ` · ${formatDecimal(top.player.seasonStats.ppg, 1)} pts por jogo`
        : '';
    items.push({
      id: `injury:${top.player.id}:${top.duration}`,
      kind: 'injury',
      title: `${safeTeamNick(top.team, endYear)} perde ${top.player.name}`,
      sub: `Fora por ${top.duration} ${dayWord}${ppgNote}`,
      teamId: top.team.id,
      playerId: top.player.id,
      daysLeft: top.duration,
    });
  }

  // 3. Sequências de 5+.
  const streaks = lg.teams
    .map((t) => ({ team: t, run: currentStreak(lg.schedule, t.id) }))
    .filter((x) => Math.abs(x.run) >= 5)
    .sort((a, b) =>
      Math.abs(b.run) - Math.abs(a.run) ||
      (b.run > 0 ? 1 : 0) - (a.run > 0 ? 1 : 0) ||
      (b.team.id === mine?.id ? 1 : 0) - (a.team.id === mine?.id ? 1 : 0) ||
      a.team.id.localeCompare(b.team.id),
    );
  if (streaks.length > 0 && items.length < 3) {
    const hot = streaks[0];
    const absRun = Math.abs(hot.run);
    const kindWord = hot.run > 0 ? 'vitórias' : 'derrotas';
    items.push({
      id: `streak:${hot.team.id}:${hot.run}`,
      kind: 'streak',
      title: `${safeTeamNick(hot.team, endYear)}: ${absRun} ${kindWord} seguidas`,
      sub: `Campanha ${hot.team.wins ?? 0}-${hot.team.losses ?? 0} (${formatStreakLabel(hot.run)})`,
      teamId: hot.team.id,
      streak: hot.run,
    });
  }

  // 4. Corrida ao MVP (mvpScore), a partir do dia 10 na temporada regular.
  if (lg.status === 'active' && lg.gamesPlayed >= 10 && items.length < 3) {
    const mvp = awardRace(career, 'mvp');
    const leader = mvp.candidates[0];
    if (leader) {
      const second = mvp.candidates[1];
      const runnerUp = second ? ` · à frente de ${second.playerName}` : '';
      items.push({
        id: `mvp:${leader.playerId}`,
        kind: 'mvp',
        title: `${leader.playerName} lidera a corrida ao MVP`,
        sub: `${leader.teamNickname}: ${formatDecimal(leader.ppg, 1)} pts, ${formatDecimal(leader.rpg, 1)} reb, ${formatDecimal(leader.apg, 1)} ast${runnerUp}`,
        teamId: leader.teamId ?? undefined,
        playerId: leader.playerId,
      });
    }
  }

  // 5. Prazo de trocas perto (até 15 dias antes do fechamento).
  if (lg.status === 'active' && items.length < 3) {
    const seasonGames = seasonGamesOf(lg.schedule);
    const deadline = scaleToSeason(TRADE_DEADLINE_GAME, seasonGames);
    const daysLeft = deadline - lg.gamesPlayed;
    if (daysLeft > 0 && daysLeft <= 15) {
      const dayWord = daysLeft === 1 ? 'dia' : 'dias';
      const asked = career.tradeRequestSeason === lg.gmLegacy.seasons;
      items.push({
        id: `deadline:${daysLeft}`,
        kind: 'deadline',
        title: `Prazo de trocas em ${daysLeft} ${dayWord}`,
        sub: asked
          ? 'Você pediu troca nesta temporada.'
          : `Janela fecha no dia ${deadline} da temporada.`,
        daysLeft,
      });
    }
  }

  // 6. Trocas recentes (do histórico real de eventos da liga).
  if (items.length < 3) {
    const tradeEvent = lg.events.find((e) => e.type === 'trade');
    if (tradeEvent) {
      const t1 = tradeEvent.teamIds?.[0]
        ? lg.teams.find((t) => t.id === tradeEvent.teamIds![0])
        : undefined;
      const t2 = tradeEvent.teamIds?.[1]
        ? lg.teams.find((t) => t.id === tradeEvent.teamIds![1])
        : undefined;
      const title =
        t1 && t2
          ? `Troca entre ${safeTeamNick(t1, endYear)} e ${safeTeamNick(t2, endYear)}`
          : 'Troca recente na liga';
      items.push({
        id: `trade:${tradeEvent.teamIds?.join('_') ?? 'recent'}`,
        kind: 'trade',
        title,
        sub: cleanTradeMessage(tradeEvent.message),
        teamId: t1?.id,
      });
    }
  }

  return items.slice(0, 3);
};

/* ------------------------------------------------------------------ */
/* 2. awardRace: corrida real com as fórmulas exatas de generateAwards */
/* ------------------------------------------------------------------ */

// Constantes copiadas de generateAwards em services/simulationService.ts
// (sem alterar simulationService.ts):
//   AWARD_MIN_GP = 41 (MVP e DPOY)
//   ROOKIE_MIN_GP = 20 (ROY)
//   SIXTH_MAN_MIN_GP = 30 (SMOY)
//   weightedRandomPick topN: MVP=6, DPOY=8, ROY=6, SMOY=8.
const AWARD_MIN_GP_82: Record<AwardKey, number> = {
  mvp: 41,
  dpoy: 41,
  roy: 20,
  smoy: 30,
};

const AWARD_TOP_N: Record<AwardKey, number> = {
  mvp: 6,
  dpoy: 8,
  roy: 6,
  smoy: 8,
};

export const AWARD_RACE_START_DAY = 10;

export interface AwardCandidate {
  rank: number;
  playerId: string;
  playerName: string;
  teamId: string | null;
  teamCode: string;
  teamNickname: string;
  score: number;
  /** Porcentagem inteira normalizada do sorteio ponderado (0..100). */
  pct: number;
  gp: number;
  ppg: number;
  rpg: number;
  apg: number;
  spg: number;
  bpg: number;
  teamWins: number;
  isMe: boolean;
  isRival: boolean;
  inWeightedPool: boolean;
}

export interface AwardRaceResult {
  award: AwardKey;
  title: string;
  tooEarly: boolean;
  finished: boolean;
  minGp: number;
  statusMessage: string | null;
  /** Frase "O que falta para você" calculada da diferença real de nota. */
  gapText: string | null;
  /** Vencedor oficial de league.awards quando a temporada regular terminou. */
  winner: AwardCandidate | null;
  /** Top 4 + você (se você for elegível e estiver fora do top 4). */
  rows: AwardCandidate[];
  /** Candidatos considerados por weightedRandomPick (score > 0, top N). */
  weightedPool: AwardCandidate[];
  /** Todos os candidatos elegíveis ordenados por nota. */
  candidates: AwardCandidate[];
}

const isRookieInLeague = (
  player: Player,
  careersKnown: boolean,
): boolean =>
  careersKnown
    ? (player.career?.seasons ?? 0) === 0 && player.age <= 24
    : player.age <= 21;

const resolveWinnerId = (league: SeasonState, award: AwardKey): string | null => {
  if (league.awards?.[award]) return league.awards[award];
  // Fora do verão, o último do histórico ainda é o do ano passado.
  if (league.status !== 'offseason') return null;
  const last = league.awardHistory[league.awardHistory.length - 1];
  return last?.[award] || null;
};

export const awardRace = (
  career: CareerState,
  award: AwardKey,
): AwardRaceResult => {
  const lg = career.league;
  const endYear = eraEndYearOf(lg);
  const title = AWARD_META[award].title;
  const finished = lg.status !== 'active';
  const minGp = proportionalMinGp(lg, AWARD_MIN_GP_82[award]);

  if (!finished && lg.gamesPlayed < AWARD_RACE_START_DAY) {
    return {
      award,
      title,
      tooEarly: true,
      finished: false,
      minGp,
      statusMessage: 'A corrida começa depois de 10 jogos.',
      gapText: null,
      winner: null,
      rows: [],
      weightedPool: [],
      candidates: [],
    };
  }

  const allPlayers = Object.values(lg.players);
  const teamOf = buildTeamMap(lg);
  const rivalId = findDraftRival(career)?.player.id ?? null;
  const careersKnown = allPlayers.some((p) => (p.career?.seasons ?? 0) > 0);
  const played = (p: Player) => !!p.seasonStats && p.seasonStats.gp >= minGp;

  // Para Sexto Homem: mesma definição exata de titulares de generateAwards
  // (tanking: false, playerAbsences: {}, top 5 via simulationEngine.getTeamRotation).
  const startersByTeam = new Map<string, Set<string>>();
  if (award === 'smoy') {
    for (const t of lg.teams) {
      const starters = simulationEngine.getTeamRotation(
        { ...t, tanking: false, playerAbsences: {} },
        lg.players,
        5,
      );
      startersByTeam.set(t.id, new Set(starters));
    }
  }

  // Cálculo exato das notas de generateAwards em services/simulationService.ts:
  // - MVP: mvpScore(p, team) = ppg + 1.4*apg + 1.1*rpg + 0.7*spg + 0.7*bpg - 1.0*tpg + 0.35*wins
  // - DPOY: 2.4*spg + 2.6*bpg + 0.5*rpg + 0.12*(perimeterD + interiorD)
  // - ROY: ppg + 1.2*apg + 1.0*rpg
  // - SMOY: ppg + 0.8*apg + 0.6*rpg
  const raw: { player: Player; team: Team | undefined; score: number }[] = [];

  for (const p of allPlayers) {
    if (!played(p)) continue;
    const team = teamOf.get(p.id);
    const s = p.seasonStats!;

    if (award === 'mvp') {
      if (!team) continue;
      raw.push({ player: p, team, score: mvpScore(p, team) });
    } else if (award === 'dpoy') {
      if (!team) continue;
      const a = getPlayerAttributes(p);
      const score =
        2.4 * s.spg +
        2.6 * s.bpg +
        0.5 * s.rpg +
        0.12 * (a.perimeterD + a.interiorD);
      raw.push({ player: p, team, score });
    } else if (award === 'roy') {
      if (!isRookieInLeague(p, careersKnown)) continue;
      const score = s.ppg + 1.2 * s.apg + 1.0 * s.rpg;
      raw.push({ player: p, team, score });
    } else {
      if (!team) continue;
      if (startersByTeam.get(team.id)?.has(p.id)) continue;
      const score = s.ppg + 0.8 * s.apg + 0.6 * s.rpg;
      raw.push({ player: p, team, score });
    }
  }

  raw.sort(
    (a, b) =>
      b.score - a.score ||
      (b.player.seasonStats?.ppg ?? 0) - (a.player.seasonStats?.ppg ?? 0) ||
      a.player.id.localeCompare(b.player.id),
  );

  // Mesmo recorte de weightedRandomPick(candidates, topN): score > 0, top N.
  const topN = AWARD_TOP_N[award];
  const positivePool = raw.filter((c) => c.score > 0).slice(0, topN);
  const pctByIndex = normalizePercentages(positivePool.map((c) => c.score));
  const pctMap = new Map<string, number>();
  positivePool.forEach((c, idx) => pctMap.set(c.player.id, pctByIndex[idx] ?? 0));

  const candidates: AwardCandidate[] = raw.map((c, idx) => {
    const s = c.player.seasonStats!;
    return {
      rank: idx + 1,
      playerId: c.player.id,
      playerName: c.player.name,
      teamId: c.team?.id ?? null,
      teamCode: safeTeamCode(c.team, endYear),
      teamNickname: safeTeamNick(c.team, endYear) || 'Sem time',
      score: c.score,
      pct: pctMap.get(c.player.id) ?? 0,
      gp: s.gp,
      ppg: s.ppg,
      rpg: s.rpg,
      apg: s.apg,
      spg: s.spg,
      bpg: s.bpg,
      teamWins: c.team?.wins ?? 0,
      isMe: c.player.id === career.meId,
      isRival: c.player.id === rivalId,
      inWeightedPool: pctMap.has(c.player.id),
    };
  });

  const weightedPool = candidates.filter((c) => c.inWeightedPool);
  const top4 = candidates.slice(0, 4);
  const myCandidate = candidates.find((c) => c.isMe) ?? null;
  const rows =
    myCandidate && myCandidate.rank > 4 ? [...top4, myCandidate] : top4;

  // Vencedor oficial quando a temporada regular terminou.
  let winner: AwardCandidate | null = null;
  if (finished) {
    const winnerId = resolveWinnerId(lg, award);
    if (winnerId) {
      const fromPool = candidates.find((c) => c.playerId === winnerId);
      if (fromPool) {
        winner = fromPool;
      } else {
        const wp = lg.players[winnerId];
        if (wp) {
          const wt = teamOf.get(wp.id);
          const ws = wp.seasonStats;
          winner = {
            rank: 1,
            playerId: wp.id,
            playerName: wp.name,
            teamId: wt?.id ?? null,
            teamCode: safeTeamCode(wt, endYear),
            teamNickname: safeTeamNick(wt, endYear) || 'Sem time',
            score: 0,
            pct: 100,
            gp: ws?.gp ?? 0,
            ppg: ws?.ppg ?? 0,
            rpg: ws?.rpg ?? 0,
            apg: ws?.apg ?? 0,
            spg: ws?.spg ?? 0,
            bpg: ws?.bpg ?? 0,
            teamWins: wt?.wins ?? 0,
            isMe: wp.id === career.meId,
            isRival: wp.id === rivalId,
            inWeightedPool: false,
          };
        }
      }
    }
  }

  // Frase "O que falta para você" baseada na diferença real de nota até o 3º ou líder.
  const gapText = buildAwardGapText(
    career,
    award,
    candidates,
    myCandidate,
    minGp,
    careersKnown,
    startersByTeam,
    finished,
    winner,
  );

  return {
    award,
    title,
    tooEarly: false,
    finished,
    minGp,
    statusMessage:
      candidates.length === 0 ? 'Nenhum candidato qualificado ainda.' : null,
    gapText,
    winner,
    rows,
    weightedPool,
    candidates,
  };
};

const buildAwardGapText = (
  career: CareerState,
  award: AwardKey,
  candidates: AwardCandidate[],
  myCandidate: AwardCandidate | null,
  minGp: number,
  careersKnown: boolean,
  startersByTeam: Map<string, Set<string>>,
  finished: boolean,
  winner: AwardCandidate | null,
): string | null => {
  if (finished) {
    if (winner?.isMe) return 'Você venceu este prêmio na temporada.';
    if (winner) return `Vencedor oficial: ${winner.playerName} (${winner.teamNickname}).`;
    return 'Temporada encerrada.';
  }

  const p = me(career);
  const mine = myTeam(career);
  if (!p || !mine) return null;

  if (!myCandidate) {
    if (award === 'roy' && !isRookieInLeague(p, careersKnown)) {
      return 'Prêmio exclusivo para novatos.';
    }
    if (award === 'smoy' && startersByTeam.get(mine.id)?.has(p.id)) {
      return 'Como titular, você disputa MVP e Defensor.';
    }
    const gp = p.seasonStats?.gp ?? 0;
    if (gp < minGp) {
      const left = minGp - gp;
      return `Faltam ${left} ${left === 1 ? 'jogo' : 'jogos'} para entrar na corrida.`;
    }
    return 'Sem amostra suficiente para entrar na corrida.';
  }

  if (myCandidate.rank === 1) {
    const second = candidates[1];
    if (!second) return 'Você lidera a corrida.';
    const margin = Math.max(0.1, myCandidate.score - second.score);
    if (award === 'dpoy') {
      return `Você lidera a corrida por ${formatDecimal(margin, 1)} ${pointWord(margin)} na nota defensiva.`;
    }
    return `Você lidera a corrida por ${formatDecimal(margin, 1)} ${pointWord(margin)} por jogo.`;
  }

  // Até o líder (se já estiver em 2º ou 3º) ou até o 3º colocado (se 4º ou abaixo).
  const chasingLeader = myCandidate.rank <= 3 || candidates.length < 3;
  const target = chasingLeader ? candidates[0] : candidates[2];
  if (!target) return null;

  const diff = Math.max(0.1, target.score - myCandidate.score);
  const goalPhrase = chasingLeader ? 'para liderar' : 'para o top 3';
  const needWins = award === 'mvp' && target.teamWins > myCandidate.teamWins;
  const winsSuffix = needWins ? ' e mais vitórias' : '';

  if (award === 'dpoy') {
    return `O que falta para você: ${formatDecimal(diff, 1)} ${pointWord(diff)} na nota defensiva ${goalPhrase}.`;
  }
  return `O que falta para você: ${formatDecimal(diff, 1)} ${pointWord(diff)} por jogo ${goalPhrase}${winsSuffix}.`;
};

/* ------------------------------------------------------------------ */
/* 3. leagueLeaders: líderes de pontos, rebotes e assistências         */
/* ------------------------------------------------------------------ */

export type LeaderStatKey = 'ppg' | 'rpg' | 'apg';

export interface LeagueLeaderItem {
  stat: LeaderStatKey;
  label: string;
  playerId: string | null;
  playerName: string;
  teamId: string | null;
  teamCode: string;
  teamNickname: string;
  value: number;
  formattedValue: string;
  gp: number;
  minGp: number;
}

const LEADER_SPECS: readonly { stat: LeaderStatKey; label: string }[] = [
  { stat: 'ppg', label: 'Pontos' },
  { stat: 'rpg', label: 'Rebotes' },
  { stat: 'apg', label: 'Assistências' },
];

/** Mínimo proporcional de jogos para líderes da liga (mesma fração de AWARD_MIN_GP). */
export const leaderMinGames = (career: CareerState): number =>
  proportionalMinGp(career.league, 41);

export const leagueLeaders = (career: CareerState): LeagueLeaderItem[] => {
  const lg = career.league;
  const endYear = eraEndYearOf(lg);
  const minGp = leaderMinGames(career);
  const teamOf = buildTeamMap(lg);

  const eligible: { player: Player; team: Team }[] = [];
  for (const t of lg.teams) {
    for (const id of t.roster) {
      const p = lg.players[id];
      if (!p?.seasonStats || p.seasonStats.gp < minGp) continue;
      eligible.push({ player: p, team: t });
    }
  }

  return LEADER_SPECS.map(({ stat, label }) => {
    let best: { player: Player; team: Team; value: number } | null = null;
    for (const entry of eligible) {
      const val = entry.player.seasonStats![stat];
      if (
        !best ||
        val > best.value ||
        (val === best.value &&
          (entry.player.seasonStats!.gp > best.player.seasonStats!.gp ||
            (entry.player.seasonStats!.gp === best.player.seasonStats!.gp &&
              entry.player.id.localeCompare(best.player.id) < 0)))
      ) {
        best = { player: entry.player, team: entry.team, value: val };
      }
    }

    if (!best) {
      return {
        stat,
        label,
        playerId: null,
        playerName: 'Sem dados ainda',
        teamId: null,
        teamCode: '-',
        teamNickname: '',
        value: 0,
        formattedValue: '0,0',
        gp: 0,
        minGp,
      };
    }

    const bestTeam = teamOf.get(best.player.id) ?? best.team;
    return {
      stat,
      label,
      playerId: best.player.id,
      playerName: best.player.name,
      teamId: bestTeam.id,
      teamCode: safeTeamCode(bestTeam, endYear),
      teamNickname: safeTeamNick(bestTeam, endYear),
      value: best.value,
      formattedValue: formatDecimal(best.value, 1),
      gp: best.player.seasonStats!.gp,
      minGp,
    };
  });
};

/* ------------------------------------------------------------------ */
/* 4. myRanks: posição em 3 estatísticas (entre novatos ou na liga)    */
/* ------------------------------------------------------------------ */

export type RankStatKey = 'ppg' | 'rpg' | 'apg' | 'spg' | 'bpg';

export interface MyRankItem {
  stat: RankStatKey;
  label: string;
  rank: number;
  total: number;
  value: number;
  formattedValue: string;
}

export interface MyRanksResult {
  title: string;
  scope: 'rookies' | 'league';
  hasStats: boolean;
  totalPool: number;
  items: MyRankItem[];
}

const RANK_STAT_SPECS: readonly { stat: RankStatKey; label: string }[] = [
  { stat: 'ppg', label: 'Pontos' },
  { stat: 'rpg', label: 'Rebotes' },
  { stat: 'apg', label: 'Assistências' },
  { stat: 'spg', label: 'Roubos' },
  { stat: 'bpg', label: 'Tocos' },
];

export const myRanks = (career: CareerState): MyRanksResult => {
  const lg = career.league;
  const isRookieYear = career.seasons.length === 0;
  const scope: 'rookies' | 'league' = isRookieYear ? 'rookies' : 'league';
  const title = isRookieYear ? 'Você entre os novatos' : 'Você na liga';

  const myPlayer = me(career);
  const myStats = myPlayer?.seasonStats;
  if (!myPlayer || !myStats || myStats.gp <= 0) {
    return {
      title,
      scope,
      hasStats: false,
      totalPool: 0,
      items: [],
    };
  }

  const allPlayers = Object.values(lg.players);
  const careersKnown = allPlayers.some((p) => (p.career?.seasons ?? 0) > 0);
  const propMin = proportionalMinGp(lg, isRookieYear ? 20 : 41);
  // Mantém você sempre dentro do grupo comparado, mesmo voltando de lesão.
  const minGp = Math.max(1, Math.min(myStats.gp, propMin));

  const seen = new Set<string>();
  const pool: Player[] = [];
  for (const t of lg.teams) {
    for (const id of t.roster) {
      if (seen.has(id)) continue;
      seen.add(id);
      const p = lg.players[id];
      if (!p?.seasonStats || p.seasonStats.gp < minGp) continue;
      if (isRookieYear && p.id !== myPlayer.id && !isRookieInLeague(p, careersKnown)) {
        continue;
      }
      pool.push(p);
    }
  }
  if (!seen.has(myPlayer.id)) pool.push(myPlayer);

  const allRanked: MyRankItem[] = RANK_STAT_SPECS.map(({ stat, label }) => {
    const val = myStats[stat];
    let better = 0;
    for (const other of pool) {
      if (other.id === myPlayer.id) continue;
      if ((other.seasonStats?.[stat] ?? 0) > val) better += 1;
    }
    return {
      stat,
      label,
      rank: better + 1,
      total: pool.length,
      value: val,
      formattedValue: formatDecimal(val, 1),
    };
  });

  // Sempre mostra Pontos + as 2 melhores colocações entre as demais estatísticas reais.
  const ptsItem = allRanked[0];
  const others = allRanked
    .slice(1)
    .sort((a, b) => a.rank - b.rank || b.value - a.value)
    .slice(0, 2);

  return {
    title,
    scope,
    hasStats: true,
    totalPool: pool.length,
    items: [ptsItem, ...others],
  };
};

/* ------------------------------------------------------------------ */
/* 5. roundOf: rodada por dia (e séries de playoff/offseason)          */
/* ------------------------------------------------------------------ */

export interface RoundGame {
  day: number;
  homeTeamId: string;
  awayTeamId: string;
  homeCode: string;
  awayCode: string;
  homeNickname: string;
  awayNickname: string;
  played: boolean;
  homeScore: number | null;
  awayScore: number | null;
  winnerId: string | null;
  isMyGame: boolean;
  isRivalGame: boolean;
}

export interface PlayoffSeriesView {
  id: string;
  stageLabel: string;
  conference: 'East' | 'West' | 'Finals';
  teamAId: string | null;
  teamBId: string | null;
  teamACode: string;
  teamBCode: string;
  teamANickname: string;
  teamBNickname: string;
  score: string;
  winnerId: string | null;
  bye: boolean;
  isMySeries: boolean;
  isRivalSeries: boolean;
}

export interface PlayoffStageGroup {
  stageLabel: string;
  series: PlayoffSeriesView[];
}

export interface PlayoffOverview {
  championId: string | null;
  championNickname: string | null;
  stages: PlayoffStageGroup[];
}

export interface RoundResult {
  mode: 'regular' | 'playoffs' | 'offseason';
  day: number;
  minDay: number;
  maxDay: number;
  prevDay: number | null;
  nextDay: number | null;
  lastPlayedDay: number;
  upcomingDay: number | null;
  games: RoundGame[];
  playoffs: PlayoffOverview | null;
  emptyMessage: string | null;
}

const buildPlayoffSeriesView = (
  id: string,
  stageLabel: string,
  conference: 'East' | 'West' | 'Finals',
  s: PlayoffSeries,
  endYear: number | null,
  myTeamId: string | null,
  rivalTeamId: string | null,
): PlayoffSeriesView | null => {
  const a = s.m[0] ?? null;
  const b = s.m[1] ?? null;
  if (!a && !b) return null;
  const teamAId = a?.id ?? null;
  const teamBId = b?.id ?? null;
  const isMySeries =
    !!myTeamId && (teamAId === myTeamId || teamBId === myTeamId);
  const isRivalSeries =
    !!rivalTeamId && (teamAId === rivalTeamId || teamBId === rivalTeamId);
  return {
    id,
    stageLabel,
    conference,
    teamAId,
    teamBId,
    teamACode: a ? safeTeamCode(a, endYear) : 'TBD',
    teamBCode: b ? safeTeamCode(b, endYear) : s.bye ? 'BYE' : 'TBD',
    teamANickname: a ? safeTeamNick(a, endYear) : 'A definir',
    teamBNickname: b ? safeTeamNick(b, endYear) : s.bye ? 'Folga' : 'A definir',
    score: s.bye ? 'Avança direto' : s.s && s.s.length > 0 ? s.s : '0-0',
    winnerId: s.w?.id ?? null,
    bye: !!s.bye,
    isMySeries,
    isRivalSeries,
  };
};

const buildPlayoffOverview = (
  career: CareerState,
  endYear: number | null,
  myTeamId: string | null,
  rivalTeamId: string | null,
): PlayoffOverview | null => {
  const pf = career.league.playoff;
  if (!pf) return null;

  const stages: PlayoffStageGroup[] = [];

  const pushStage = (stageLabel: string, list: (PlayoffSeriesView | null)[]) => {
    const valid = list.filter((x): x is PlayoffSeriesView => x !== null);
    if (valid.length > 0) stages.push({ stageLabel, series: valid });
  };

  const confEntries: { key: 'East' | 'West'; label: string; data: PlayoffConference }[] = [
    { key: 'East', label: 'Leste', data: pf.east },
    { key: 'West', label: 'Oeste', data: pf.west },
  ];

  // Finais primeiro se já existem, ou ordem natural das rodadas ativas.
  const finalsList: (PlayoffSeriesView | null)[] = [];
  if (pf.finals) {
    finalsList.push(
      buildPlayoffSeriesView(
        'finals',
        'Finais da NBA',
        'Finals',
        pf.finals,
        endYear,
        myTeamId,
        rivalTeamId,
      ),
    );
  }
  pushStage('Finais da NBA', finalsList);

  const confFinals: (PlayoffSeriesView | null)[] = [];
  const semis: (PlayoffSeriesView | null)[] = [];
  const round1: (PlayoffSeriesView | null)[] = [];
  const playIn: (PlayoffSeriesView | null)[] = [];

  for (const c of confEntries) {
    (c.data.bracket?.round3 ?? []).forEach((s, i) => {
      confFinals.push(
        buildPlayoffSeriesView(
          `${c.key}:r3:${i}`,
          `Final do ${c.label}`,
          c.key,
          s,
          endYear,
          myTeamId,
          rivalTeamId,
        ),
      );
    });
    (c.data.bracket?.round2 ?? []).forEach((s, i) => {
      semis.push(
        buildPlayoffSeriesView(
          `${c.key}:r2:${i}`,
          `Semifinal do ${c.label}`,
          c.key,
          s,
          endYear,
          myTeamId,
          rivalTeamId,
        ),
      );
    });
    (c.data.bracket?.round1 ?? []).forEach((s, i) => {
      round1.push(
        buildPlayoffSeriesView(
          `${c.key}:r1:${i}`,
          `1ª rodada do ${c.label}`,
          c.key,
          s,
          endYear,
          myTeamId,
          rivalTeamId,
        ),
      );
    });
    if (c.data.playIn) {
      const pi = c.data.playIn;
      playIn.push(
        buildPlayoffSeriesView(
          `${c.key}:pi:78`,
          `Play-In ${c.label} (7º x 8º)`,
          c.key,
          pi.sevenEight,
          endYear,
          myTeamId,
          rivalTeamId,
        ),
        buildPlayoffSeriesView(
          `${c.key}:pi:910`,
          `Play-In ${c.label} (9º x 10º)`,
          c.key,
          pi.nineTen,
          endYear,
          myTeamId,
          rivalTeamId,
        ),
        buildPlayoffSeriesView(
          `${c.key}:pi:final`,
          `Play-In ${c.label} (vaga 8)`,
          c.key,
          pi.finalSeed,
          endYear,
          myTeamId,
          rivalTeamId,
        ),
      );
    }
  }

  pushStage('Finais de conferência', confFinals);
  pushStage('Semifinais de conferência', semis);
  pushStage('1ª rodada', round1);
  pushStage('Play-In', playIn);

  if (stages.length === 0) return null;

  return {
    championId: pf.champion?.id ?? null,
    championNickname: pf.champion ? safeTeamNick(pf.champion, endYear) : null,
    stages,
  };
};

export const roundOf = (career: CareerState, day?: number): RoundResult => {
  const lg = career.league;
  const endYear = eraEndYearOf(lg);
  const myTeamId = myTeam(career)?.id ?? null;
  const rivalTeamId = findDraftRival(career)?.team?.id ?? null;
  const teamById = new Map(lg.teams.map((t) => [t.id, t]));

  const mode: RoundResult['mode'] =
    lg.status === 'active'
      ? 'regular'
      : lg.status === 'offseason'
        ? 'offseason'
        : 'playoffs';

  const uniqueDays = Array.from(new Set(lg.schedule.map((g) => g.day))).sort(
    (a, b) => a - b,
  );
  const minDay = uniqueDays[0] ?? 0;
  const maxDay = uniqueDays[uniqueDays.length - 1] ?? 0;

  let lastPlayedDay = 0;
  let upcomingDay: number | null = null;
  for (const g of lg.schedule) {
    if (g.played) {
      if (g.day > lastPlayedDay) lastPlayedDay = g.day;
    } else {
      if (upcomingDay === null || g.day < upcomingDay) upcomingDay = g.day;
    }
  }

  const defaultDay =
    lastPlayedDay > 0 ? lastPlayedDay : upcomingDay ?? minDay;
  const targetDay =
    day !== undefined
      ? uniqueDays.length > 0
        ? Math.max(minDay, Math.min(maxDay, day))
        : day
      : defaultDay;

  const dayIdx = uniqueDays.indexOf(targetDay);
  const prevDay =
    dayIdx > 0
      ? uniqueDays[dayIdx - 1]
      : uniqueDays.filter((d) => d < targetDay).pop() ?? null;
  const nextDay =
    dayIdx >= 0 && dayIdx < uniqueDays.length - 1
      ? uniqueDays[dayIdx + 1]
      : uniqueDays.find((d) => d > targetDay) ?? null;

  const games: RoundGame[] = lg.schedule
    .filter((g) => g.day === targetDay)
    .map((g) => {
      const home = teamById.get(g.homeTeamId);
      const away = teamById.get(g.awayTeamId);
      const homeScore = g.played ? (g.homeScore ?? 0) : null;
      const awayScore = g.played ? (g.awayScore ?? 0) : null;
      const winnerId =
        g.played && homeScore !== null && awayScore !== null
          ? homeScore >= awayScore
            ? g.homeTeamId
            : g.awayTeamId
          : null;
      const isMyGame =
        !!myTeamId &&
        (g.homeTeamId === myTeamId || g.awayTeamId === myTeamId);
      const isRivalGame =
        !!rivalTeamId &&
        (g.homeTeamId === rivalTeamId || g.awayTeamId === rivalTeamId);
      return {
        day: g.day,
        homeTeamId: g.homeTeamId,
        awayTeamId: g.awayTeamId,
        homeCode: safeTeamCode(home, endYear, g.homeTeamId),
        awayCode: safeTeamCode(away, endYear, g.awayTeamId),
        homeNickname: safeTeamNick(home, endYear) || safeTeamCode(home, endYear, g.homeTeamId),
        awayNickname: safeTeamNick(away, endYear) || safeTeamCode(away, endYear, g.awayTeamId),
        played: g.played,
        homeScore,
        awayScore,
        winnerId,
        isMyGame,
        isRivalGame,
      };
    })
    .sort(
      (a, b) =>
        (b.isMyGame ? 2 : 0) +
        (b.isRivalGame ? 1 : 0) -
        ((a.isMyGame ? 2 : 0) + (a.isRivalGame ? 1 : 0)),
    );

  const playoffs =
    mode !== 'regular'
      ? buildPlayoffOverview(career, endYear, myTeamId, rivalTeamId)
      : null;

  let emptyMessage: string | null = null;
  if (mode !== 'regular' && !playoffs) {
    emptyMessage =
      mode === 'offseason'
        ? 'Temporada encerrada. Sem séries de playoff ativas.'
        : 'Séries de playoff ainda não definidas.';
  } else if (mode === 'regular' && games.length === 0) {
    emptyMessage = 'Nenhum jogo agendado para este dia.';
  }

  return {
    mode,
    day: targetDay,
    minDay,
    maxDay,
    prevDay,
    nextDay,
    lastPlayedDay,
    upcomingDay,
    games,
    playoffs,
    emptyMessage,
  };
};

/* ------------------------------------------------------------------ */
/* 6. teamView: resumo, técnico, elenco e staff (somente leitura)      */
/* ------------------------------------------------------------------ */

export interface TeamRosterRow {
  playerId: string;
  name: string;
  pos: string;
  ovr: number;
  age: number;
  mpg: number;
  ppg: number;
  rpg: number;
  apg: number;
  isMe: boolean;
  isRival: boolean;
  rotationSlot: number | null;
  injuryDays: number | null;
  absenceReason: 'injury' | 'suspension' | null;
}

export interface TeamStaffEntry {
  role: StaffRole;
  roleLabel: string;
  member: StaffMember;
  note?: string;
}

export interface TeamViewResult {
  teamId: string;
  code: string;
  nickname: string;
  fullName: string;
  conference: ConferenceKey;
  conferenceLabel: string;
  wins: number;
  losses: number;
  record: string;
  position: number;
  streak: number;
  streakLabel: string;
  coachName: string | null;
  isMyTeam: boolean;
  orderNote: string;
  roster: TeamRosterRow[];
  staff: TeamStaffEntry[];
}

export const teamView = (
  career: CareerState,
  teamId?: string,
): TeamViewResult | null => {
  const lg = career.league;
  const mine = myTeam(career);
  const team =
    (teamId ? lg.teams.find((t) => t.id === teamId) : undefined) ??
    mine ??
    lg.teams[0];
  if (!team) return null;

  const endYear = eraEndYearOf(lg);
  const isMyTeam = team.id === mine?.id;
  const confRanked = sortStandings(
    lg.teams.filter((t) => t.conference === team.conference),
    lg.schedule,
  );
  const position = confRanked.findIndex((t) => t.id === team.id) + 1;
  const streak = currentStreak(lg.schedule, team.id);
  const wins = team.wins ?? 0;
  const losses = team.losses ?? 0;

  const coach = coachOf(team, lg.coaches);
  const coachName = coach?.name || (team.coach ? team.coach : null);

  const rivalId = findDraftRival(career)?.player.id ?? null;

  let orderedIds: string[];
  let rotationCount = 0;

  if (isMyTeam) {
    // No seu time: ordem do técnico com a confiança entrando na conta (igual à antiga aba Time).
    const order = getRotationWeightsFor(career);
    rotationCount = order.length;
    const inOrder = new Set(order);
    const rest = team.roster
      .filter((id) => !inOrder.has(id))
      .sort(
        (a, b) =>
          (lg.players[b]?.seasonStats?.mpg ?? 0) -
            (lg.players[a]?.seasonStats?.mpg ?? 0) ||
          (lg.players[b]?.ovr ?? 0) - (lg.players[a]?.ovr ?? 0),
      );
    orderedIds = [...order, ...rest];
  } else {
    // Outros times: ordem real de minutos jogados; antes da 1ª rodada cai na rotação do time.
    const rotOrder = getRotationWeights(team, lg.players).ids;
    const rotRank = new Map(rotOrder.map((id, i) => [id, i]));
    orderedIds = [...team.roster].sort((a, b) => {
      const mpgA = lg.players[a]?.seasonStats?.mpg ?? 0;
      const mpgB = lg.players[b]?.seasonStats?.mpg ?? 0;
      if (Math.abs(mpgB - mpgA) > 1e-6) return mpgB - mpgA;
      const rA = rotRank.get(a) ?? 999;
      const rB = rotRank.get(b) ?? 999;
      if (rA !== rB) return rA - rB;
      return (lg.players[b]?.ovr ?? 0) - (lg.players[a]?.ovr ?? 0);
    });
  }

  const roster: TeamRosterRow[] = [];
  orderedIds.forEach((id, idx) => {
    const p = lg.players[id];
    if (!p) return;
    const st = p.seasonStats;
    const abs = team.playerAbsences?.[id];
    roster.push({
      playerId: p.id,
      name: p.name,
      pos: p.pos,
      ovr: p.ovr,
      age: p.age,
      mpg: st?.mpg ?? 0,
      ppg: st?.ppg ?? 0,
      rpg: st?.rpg ?? 0,
      apg: st?.apg ?? 0,
      isMe: p.id === career.meId,
      isRival: p.id === rivalId,
      rotationSlot: isMyTeam && idx < rotationCount ? idx + 1 : null,
      injuryDays: abs && abs.duration > 0 ? abs.duration : null,
      absenceReason: abs && abs.duration > 0 ? abs.reason : null,
    });
  });

  // Staff somente no seu time (somente leitura, igual à antiga aba Time).
  const staff: TeamStaffEntry[] = [];
  const myPlayer = me(career);
  if (isMyTeam && team.staff && myPlayer) {
    const duration = trainerDurationMult(team, myPlayer.age);
    const pct = Math.round(Math.abs(1 - duration) * 100);
    const notes: Partial<Record<StaffRole, string>> = {
      trainer: pct
        ? `Em você (${myPlayer.age} anos): uma lesão dura ${pct}% ${duration < 1 ? 'menos' : 'mais'}.`
        : `Em você (${myPlayer.age} anos): lesões no tempo de sempre.`,
      locker: `Puxa a sua relação com o vestiário para ${Math.round(lockerHome(career))} (50 é neutro).`,
    };
    for (const role of STAFF_ROLES) {
      const member = team.staff[role];
      if (!member) continue;
      staff.push({
        role,
        roleLabel: ROLE_LABEL[role],
        member,
        note: notes[role],
      });
    }
  }

  return {
    teamId: team.id,
    code: safeTeamCode(team, endYear),
    nickname: safeTeamNick(team, endYear),
    fullName: teamNameFor(team.id, endYear, team.name),
    conference: team.conference,
    conferenceLabel: team.conference === 'East' ? 'Leste' : 'Oeste',
    wins,
    losses,
    record: `${wins}-${losses}`,
    position,
    streak,
    streakLabel: formatStreakLabel(streak),
    coachName,
    isMyTeam,
    orderNote: isMyTeam
      ? 'Ordem do técnico. A confiança dele em você entra nessa conta.'
      : 'Elenco ordenado por minutos por jogo.',
    roster,
    staff,
  };
};
