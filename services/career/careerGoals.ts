// Objetivos da temporada em Minha Carreira (puro, sem React).
//
// Três objetivos criados no início de cada temporada a partir da produção real
// projetada deste jogador no motor (minutos esperados da rotação, estilo,
// atributos, média da temporada anterior e força relativa do elenco):
//   1. Individual (pontos, assistências, rebotes ou roubos por jogo).
//   2. Posição/espaço (Top N dos novatos em pontos no 1º ano; depois minutos ou titular).
//   3. Time (Top 4, playoffs ou meta de vitórias conforme a força na conferência).
//
// Durante a temporada, objetivos no ritmo certo aparecem como "no caminho"
// (barra verde, sem ✓); o ✓ só aparece no fim da temporada ou quando já não dá
// mais para perder (ex.: meta de vitórias batida).
// No fim da temporada regular, cada objetivo cumprido dá +2 evolução e +3 diretoria.
import type { Player, Team } from '../../types';
import { getPlayerAttributes } from '../../constants';
import { getRotationWeights, usageOf } from '../simulationService';
import { seasonGamesOf, sortStandings, teamGamesPlayed } from '../scheduleService';
import type { CareerState } from './careerTypes';
import { relationsOf } from './careerLife';
import { favorFor, roleOf } from './careerTrust';

export type SeasonGoalSlot = 'individual' | 'position' | 'team';

export type SeasonGoalKind =
  | 'ind_ppg'
  | 'ind_apg'
  | 'ind_rpg'
  | 'ind_spg'
  | 'pos_rookie_pts_rank'
  | 'pos_mpg'
  | 'pos_starter'
  | 'team_playoffs'
  | 'team_top4'
  | 'team_wins';

export interface SeasonGoal {
  id: string;
  slot: SeasonGoalSlot;
  kind: SeasonGoalKind;
  label: string;
  target: number;
  season: number;
  settled?: boolean;
}

export type GoalStatus = 'pending' | 'on_track' | 'done';

export interface SeasonGoalProgress {
  goal: SeasonGoal;
  /** Valor atual curto para exibir ao lado da barra (ex.: "13,2", "4º", "7º no Leste"). */
  currentText: string;
  /** Fração 0..1 para a barra de progresso. */
  frac: number;
  /** True quando o critério está atendido no momento (usado também na liquidação final). */
  met: boolean;
  /** Status visual: 'done' (✓) só no fim da temporada ou quando não dá mais para perder. */
  status: GoalStatus;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const roundHalf = (v: number) => Math.round(v * 2) / 2;
const round1 = (v: number) => Math.round(v * 10) / 10;
const fmt1 = (v: number) => v.toFixed(1).replace('.', ',');
const fmtTarget = (v: number) => (Number.isInteger(v) ? `${v}` : v.toFixed(1).replace('.', ','));
const pow = (v: number, e: number) => Math.pow(Math.max(0, v), e);

const myTeam = (s: CareerState): Team | undefined =>
  s.league.teams.find((t) => t.roster.includes(s.meId));

const standingOf = (s: CareerState): { rank: number; confLabel: string } => {
  const t = myTeam(s);
  if (!t) return { rank: 0, confLabel: '' };
  const conf = s.league.teams.filter((x) => x.conference === t.conference);
  const rank = sortStandings(conf, s.league.schedule).findIndex((x) => x.id === t.id) + 1;
  return { rank, confLabel: t.conference === 'East' ? 'Leste' : 'Oeste' };
};

/**
 * Estima a produção por jogo de um jogador na sua rotação usando exatamente os
 * mesmos pesos que `recordGameStats` (services/simulationService.ts).
 */
const projectPlayerOnTeam = (
  playerId: string,
  team: Team,
  players: { [id: string]: Player },
  favor?: { [id: string]: number },
): { mpg: number; ppg: number; rpg: number; apg: number; spg: number; slot: number } => {
  const t = favor ? { ...team, favor } : team;
  const rot = getRotationWeights(t, players);
  let ids = [...rot.ids];
  let weights = [...rot.weights];
  let idx = ids.indexOf(playerId);

  // Se ainda fora da rotação no Dia 0, projeta uma entrada modesta (10 min/j)
  // para que a meta não seja impossível nem zerada.
  const outOfRotation = idx < 0;
  if (outOfRotation && players[playerId]) {
    ids = [...ids, playerId];
    const sumW = weights.reduce((a, b) => a + b, 0) || 1;
    weights = [...weights, sumW * (10 / 230)];
    idx = ids.length - 1;
  }
  if (idx < 0 || !ids.length) {
    return { mpg: 10, ppg: 5, rpg: 2, apg: 1.5, spg: 0.4, slot: -1 };
  }

  const totalW = weights.reduce((a, b) => a + b, 0) || 1;
  const mins = weights.map((w) => (240 * w) / totalW);

  // Totais médios por jogo do motor (simulationService.recordGameStats).
  const teamPts = 113.5;
  const teamReb = 44.5;
  const teamAst = 26.5;
  const teamStl = 9.6;

  const ptsW: number[] = [];
  const rebW: number[] = [];
  const astW: number[] = [];
  const stlW: number[] = [];
  ids.forEach((id, i) => {
    const p = players[id];
    const a = getPlayerAttributes(p);
    const m = mins[i];
    ptsW.push(usageOf(p) * (p.ts ?? 0.57) * m);
    rebW.push(pow(a.rebounding - 58, 0.72) * m);
    astW.push(pow(a.playmaking - 58, 1.2) * m);
    stlW.push(pow(a.perimeterD - 58, 0.9) * m);
  });

  const share = (arr: number[], total: number) => {
    const sum = arr.reduce((a, b) => a + b, 0) || 1;
    return (total * arr[idx]) / sum;
  };

  return {
    mpg: mins[idx],
    ppg: share(ptsW, teamPts),
    rpg: share(rebW, teamReb),
    apg: share(astW, teamAst),
    spg: share(stlW, teamStl),
    slot: outOfRotation ? -1 : idx,
  };
};

/** Produção projetada para o jogador da carreira nesta temporada. */
export const projectMySeason = (s: CareerState) => {
  const p = s.league.players[s.meId];
  const t = myTeam(s);
  if (!p || !t) return { mpg: 18, ppg: 9, rpg: 3.5, apg: 2.5, spg: 0.7, slot: -1 };

  const base = projectPlayerOnTeam(s.meId, t, s.league.players, { [s.meId]: favorFor(s.trust) });
  // Mistura leve com a média real da temporada passada se continuar no mesmo time.
  const prev = s.seasons[s.seasons.length - 1];
  if (prev && prev.teamId === t.id && prev.gp >= 25) {
    const ovrGrowth = clamp(1 + (p.ovr - prev.ovr) * 0.035, 0.85, 1.2);
    return {
      ...base,
      mpg: base.mpg * 0.72 + prev.mpg * 0.28,
      ppg: base.ppg * 0.72 + prev.ppg * ovrGrowth * 0.28,
      rpg: base.rpg * 0.72 + prev.rpg * ovrGrowth * 0.28,
      apg: base.apg * 0.72 + prev.apg * ovrGrowth * 0.28,
    };
  }
  return base;
};

/** Classificação real entre os novatos da liga em pontos por jogo (1 = líder). */
export const rookiePointsRank = (s: CareerState): { rank: number; total: number } => {
  const draftIds = new Set((s.draftNight ?? []).map((x) => x.playerId));
  const rookies: Player[] = Object.values(s.league.players).filter((p) => {
    if (p.retired || p.prospect) return false;
    if (p.id === s.meId) return true;
    if (draftIds.size > 0) return draftIds.has(p.id);
    return !p.career?.seasons && (p.seasonStats?.gp ?? 0) > 0;
  });
  const sorted = [...rookies].sort(
    (a, b) => (b.seasonStats?.ppg ?? 0) - (a.seasonStats?.ppg ?? 0) || b.ovr - a.ovr,
  );
  const idx = sorted.findIndex((p) => p.id === s.meId);
  return { rank: idx >= 0 ? idx + 1 : sorted.length + 1, total: sorted.length };
};

/** Posição projetada entre os novatos em pontos no início do 1º ano. */
const projectedRookieRank = (s: CareerState): number => {
  const draftIds = new Set((s.draftNight ?? []).map((x) => x.playerId));
  const teamByPlayer = new Map<string, Team>();
  s.league.teams.forEach((tm) => tm.roster.forEach((id) => teamByPlayer.set(id, tm)));

  const rookies = Object.values(s.league.players).filter((p) => {
    if (p.retired || p.prospect) return false;
    if (p.id === s.meId) return true;
    if (draftIds.size > 0) return draftIds.has(p.id);
    return !p.career?.seasons;
  });

  const rows = rookies.map((p) => {
    const tm = teamByPlayer.get(p.id);
    if (!tm) return { id: p.id, ppg: 0 };
    const fav = p.id === s.meId ? { [s.meId]: favorFor(s.trust) } : undefined;
    return { id: p.id, ppg: projectPlayerOnTeam(p.id, tm, s.league.players, fav).ppg };
  });
  rows.sort((a, b) => b.ppg - a.ppg);
  const idx = rows.findIndex((r) => r.id === s.meId);
  return idx >= 0 ? idx + 1 : Math.max(5, rows.length);
};

const teamStrength = (t: Team, s: CareerState): number => {
  const ids = getRotationWeights(t, s.league.players).ids.slice(0, 8);
  if (!ids.length) return 75;
  return ids.reduce((sum, id) => sum + (s.league.players[id]?.ovr ?? 74), 0) / ids.length;
};

/**
 * Gera os 3 objetivos da temporada atual a partir da produção real projetada
 * deste jogador e da força relativa do time na conferência. Quando criado no
 * meio da temporada (save antigo), calibra para o que falta, sem prêmio de graça.
 */
export const buildSeasonGoals = (s: CareerState): SeasonGoal[] => {
  const p = s.league.players[s.meId];
  const t = myTeam(s);
  const season = s.league.gmLegacy.seasons;
  if (!p || !t) return [];

  const role = roleOf(s);
  const proj = projectMySeason(s);
  const st = p.seasonStats;
  const midSeason = (st?.gp ?? 0) >= 3 || teamGamesPlayed(t) >= 5;
  const totalGames = seasonGamesOf(s.league.schedule);
  const playedTeam = teamGamesPlayed(t);
  const remainingTeam = Math.max(0, totalGames - playedTeam);

  // 1. Objetivo individual baseado na produção real projetada no motor (~45-55% de cumprimento).
  // No 1º ano o jogador sobe muito em confiança e geral; nos anos seguintes o salto é menor.
  const indMult = s.seasons.length === 0 ? 1.26 : p.age <= 23 ? 1.18 : 1.12;
  const minMult = p.age <= 23 ? 1.13 : 1.07;
  let indKind: SeasonGoalKind = 'ind_ppg';
  let indTarget = 10;
  let indLabel = '';

  if (s.creation.style === 'playmaker') {
    indKind = 'ind_apg';
    const base = clamp(roundHalf(proj.apg * indMult), 2.5, 11.5);
    const cur = st?.apg ?? 0;
    indTarget = midSeason && cur >= base ? roundHalf(cur + 0.6) : base;
    indLabel = `${fmtTarget(indTarget)} assistências por jogo`;
  } else if (s.creation.style === 'rim_protector') {
    indKind = 'ind_rpg';
    const base = clamp(roundHalf(proj.rpg * indMult), 3.5, 13.5);
    const cur = st?.rpg ?? 0;
    indTarget = midSeason && cur >= base ? roundHalf(cur + 0.8) : base;
    indLabel = `${fmtTarget(indTarget)} rebotes por jogo`;
  } else if (s.creation.style === 'three_d') {
    indKind = 'ind_spg';
    const base = clamp(round1(proj.spg * indMult), 0.6, 2.4);
    const cur = st?.spg ?? 0;
    indTarget = midSeason && cur >= base ? round1(cur + 0.2) : base;
    indLabel = `${fmtTarget(indTarget)} roubos por jogo`;
  } else {
    indKind = 'ind_ppg';
    const raw = proj.ppg * indMult;
    const base = raw >= 10 ? clamp(Math.round(raw), 10, 32) : clamp(roundHalf(raw), 5.0, 10);
    const cur = st?.ppg ?? 0;
    indTarget = midSeason && cur >= base ? Math.ceil(cur + 1.5) : base;
    indLabel = `${fmtTarget(indTarget)} pontos por jogo`;
  }

  // 2. Objetivo de posição/espaço (sem prêmio inventado: mede o que existe no jogo).
  let posKind: SeasonGoalKind;
  let posTarget: number;
  let posLabel: string;
  const isRookie = s.seasons.length === 0;

  if (isRookie) {
    const projRank = projectedRookieRank(s);
    const baseN = clamp(projRank - 2, 2, 8);
    const curRank = midSeason ? rookiePointsRank(s).rank : 99;
    if (midSeason && curRank <= baseN) {
      if (curRank > 1) {
        posKind = 'pos_rookie_pts_rank';
        posTarget = Math.max(1, curRank - 1);
        posLabel = posTarget === 1 ? 'Líder novatos em pontos' : `Top ${posTarget} novatos em pontos`;
      } else {
        posKind = 'pos_mpg';
        posTarget = Math.min(38, Math.ceil((st?.mpg ?? proj.mpg) + 2.5));
        posLabel = `${posTarget} minutos por jogo`;
      }
    } else {
      posKind = 'pos_rookie_pts_rank';
      posTarget = baseN;
      posLabel = `Top ${baseN} novatos em pontos`;
    }
  } else if (role.rank > 1 && proj.slot >= 5 && proj.slot <= 6 && (!midSeason || (st?.mpg ?? 0) < 25)) {
    posKind = 'pos_starter';
    posTarget = 27;
    posLabel = 'Virar titular da equipe';
  } else {
    posKind = 'pos_mpg';
    const baseMin = clamp(Math.round(proj.mpg * minMult), 14, 36);
    const curMpg = st?.mpg ?? 0;
    posTarget = midSeason && curMpg >= baseMin ? Math.min(38, Math.ceil(curMpg + 2)) : baseMin;
    posLabel = `${posTarget} minutos por jogo`;
  }

  // 3. Objetivo do time baseado na força relativa da conferência (~45-55% de cumprimento).
  const allStr = s.league.teams.map((tm) => ({ id: tm.id, conf: tm.conference, str: teamStrength(tm, s) }));
  const leagueAvgStr = allStr.reduce((sum, x) => sum + x.str, 0) / Math.max(1, allStr.length);
  const confRanked = allStr.filter((x) => x.conf === t.conference).sort((a, b) => b.str - a.str);
  const projConfRank = confRanked.findIndex((x) => x.id === t.id) + 1;
  const myStr = allStr.find((x) => x.id === t.id)?.str ?? leagueAvgStr;
  const winsNow = t.wins ?? 0;

  let teamKind: SeasonGoalKind;
  let teamTarget: number;
  let teamLabel: string;

  if (midSeason) {
    const expRemWinPct = clamp(0.5 + (myStr - leagueAvgStr) * 0.04, 0.25, 0.72);
    const extraWins = Math.max(3, Math.ceil(remainingTeam * Math.min(0.75, expRemWinPct + 0.06)));
    const targetWins = Math.min(totalGames, winsNow + extraWins);
    const rankNow = standingOf(s).rank;
    if (rankNow > 8 && remainingTeam >= 12 && projConfRank <= 11) {
      teamKind = 'team_playoffs';
      teamTarget = 8;
      teamLabel = 'Chegar aos playoffs';
    } else if (rankNow > 4 && rankNow <= 8 && projConfRank <= 6 && remainingTeam >= 12) {
      teamKind = 'team_top4';
      teamTarget = 4;
      teamLabel = 'Top 4 da conferência';
    } else {
      teamKind = 'team_wins';
      teamTarget = targetWins;
      teamLabel = `Chegar a ${targetWins} vitórias`;
    }
  } else if (projConfRank <= 5) {
    teamKind = 'team_top4';
    teamTarget = 4;
    teamLabel = 'Top 4 da conferência';
  } else if (projConfRank <= 10) {
    teamKind = 'team_playoffs';
    teamTarget = 8;
    teamLabel = 'Chegar aos playoffs';
  } else {
    teamKind = 'team_wins';
    const expWinPct = clamp(0.5 + (myStr - leagueAvgStr) * 0.042, 0.28, 0.52);
    teamTarget = clamp(Math.round(totalGames * expWinPct), Math.round(totalGames * 0.26), Math.round(totalGames * 0.52));
    teamLabel = `Chegar a ${teamTarget} vitórias`;
  }

  return [
    { id: `goal_${season}_ind`, slot: 'individual', kind: indKind, label: indLabel, target: indTarget, season },
    { id: `goal_${season}_pos`, slot: 'position', kind: posKind, label: posLabel, target: posTarget, season },
    { id: `goal_${season}_team`, slot: 'team', kind: teamKind, label: teamLabel, target: teamTarget, season },
  ];
};

/** Garante que a temporada atual tem os 3 objetivos (inclusive para saves antigos). */
export const ensureSeasonGoals = (s: CareerState): CareerState => {
  if (s.phase === 'predraft' || s.phase === 'draft' || s.phase === 'retired') return s;
  const season = s.league.gmLegacy.seasons;
  if (s.goals?.length === 3 && s.goalsSeason === season) return s;
  const goals = buildSeasonGoals(s);
  if (!goals.length) return s;
  return { ...s, goals, goalsSeason: season };
};

/** Progresso real dos objetivos para exibir em Hoje e conferir no fim da temporada. */
export const evaluateSeasonGoals = (s: CareerState): SeasonGoalProgress[] => {
  const goals = s.goals?.length ? s.goals : buildSeasonGoals(s);
  const p = s.league.players[s.meId];
  const t = myTeam(s);
  if (!p || !t) return [];

  const st = p.seasonStats;
  const gp = st?.gp ?? 0;
  const teamGp = teamGamesPlayed(t);
  const { rank: confRank, confLabel } = standingOf(s);
  const role = roleOf(s);
  const seasonOver = s.league.status !== 'active';

  const statusOf = (goal: SeasonGoal, met: boolean, clinchedEarly = false): GoalStatus => {
    if (!met) return 'pending';
    if (seasonOver || goal.settled || clinchedEarly) return 'done';
    return 'on_track';
  };

  return goals.map((goal) => {
    switch (goal.kind) {
      case 'ind_ppg': {
        const cur = st?.ppg ?? 0;
        const met = gp > 0 && cur >= goal.target;
        return {
          goal,
          currentText: gp > 0 ? fmt1(cur) : '0,0',
          frac: clamp(cur / Math.max(1, goal.target), 0, 1),
          met,
          status: statusOf(goal, met),
        };
      }
      case 'ind_apg': {
        const cur = st?.apg ?? 0;
        const met = gp > 0 && cur >= goal.target;
        return {
          goal,
          currentText: gp > 0 ? fmt1(cur) : '0,0',
          frac: clamp(cur / Math.max(1, goal.target), 0, 1),
          met,
          status: statusOf(goal, met),
        };
      }
      case 'ind_rpg': {
        const cur = st?.rpg ?? 0;
        const met = gp > 0 && cur >= goal.target;
        return {
          goal,
          currentText: gp > 0 ? fmt1(cur) : '0,0',
          frac: clamp(cur / Math.max(1, goal.target), 0, 1),
          met,
          status: statusOf(goal, met),
        };
      }
      case 'ind_spg': {
        const cur = st?.spg ?? 0;
        const met = gp > 0 && cur >= goal.target;
        return {
          goal,
          currentText: gp > 0 ? fmt1(cur) : '0,0',
          frac: clamp(cur / Math.max(0.1, goal.target), 0, 1),
          met,
          status: statusOf(goal, met),
        };
      }
      case 'pos_rookie_pts_rank': {
        const { rank, total } = rookiePointsRank(s);
        const met = gp > 0 && rank <= goal.target;
        const frac = gp === 0 ? 0 : met ? 1 : clamp(1 - (rank - goal.target) / Math.max(5, total - goal.target), 0.1, 0.92);
        return {
          goal,
          currentText: gp > 0 ? `${rank}º` : '–',
          frac,
          met,
          status: statusOf(goal, met),
        };
      }
      case 'pos_starter': {
        const mpg = st?.mpg ?? 0;
        const met = gp > 0 && (role.rank <= 1 || mpg >= goal.target);
        return {
          goal,
          currentText: gp > 0 ? (role.rank <= 1 ? role.label : `${fmt1(mpg)} min`) : '0,0 min',
          frac: met ? 1 : clamp(mpg / goal.target, 0, 0.92),
          met,
          status: statusOf(goal, met),
        };
      }
      case 'pos_mpg': {
        const cur = st?.mpg ?? 0;
        const met = gp > 0 && cur >= goal.target;
        return {
          goal,
          currentText: gp > 0 ? `${fmt1(cur)} min` : '0,0 min',
          frac: clamp(cur / Math.max(1, goal.target), 0, 1),
          met,
          status: statusOf(goal, met),
        };
      }
      case 'team_playoffs':
      case 'team_top4': {
        const met = teamGp > 0 && confRank > 0 && confRank <= goal.target;
        const frac = teamGp === 0 || confRank === 0
          ? 0
          : met
            ? 1
            : clamp(1 - (confRank - goal.target) / Math.max(4, 15 - goal.target), 0.1, 0.9);
        return {
          goal,
          currentText: teamGp > 0 && confRank > 0 ? `${confRank}º ${confLabel}` : '0-0',
          frac,
          met,
          status: statusOf(goal, met),
        };
      }
      case 'team_wins': {
        const w = t.wins ?? 0;
        const met = w >= goal.target;
        // Meta de vitórias batida não pode mais ser perdida: ✓ imediato.
        return {
          goal,
          currentText: `${w}/${goal.target}V`,
          frac: clamp(w / Math.max(1, goal.target), 0, 1),
          met,
          status: statusOf(goal, met, met),
        };
      }
    }
  });
};

/**
 * Liquida os objetivos no fim da temporada regular: cada objetivo cumprido dá
 * +2 pontos de evolução e +3 diretoria, com linha no feed. Idempotente.
 */
export const settleSeasonGoals = (s: CareerState): CareerState => {
  if (!s.goals?.length || s.goals.every((g) => g.settled)) return s;
  const progress = evaluateSeasonGoals(s);
  let devBonus = 0;
  let frontBonus = 0;
  const feed = [...s.feed];
  const day = s.league.gamesPlayed;

  for (const item of progress) {
    if (item.goal.settled) continue;
    if (item.met) {
      devBonus += 2;
      frontBonus += 3;
      feed.unshift({ day, text: `Objetivo cumprido: ${item.goal.label} (+2 evolução, +3 diretoria).` });
    }
  }

  const r = relationsOf(s);
  return {
    ...s,
    devPoints: s.devPoints + devBonus,
    relations: { ...r, front: clamp(r.front + frontBonus, 0, 100) },
    goals: s.goals.map((g) => ({ ...g, settled: true })),
    feed: feed.slice(0, 40),
  };
};
