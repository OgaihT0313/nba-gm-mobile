// Verificação da tela Liga de Minha Carreira (services/career/careerLeagueView.ts).
// Roda uma temporada de carreira parando nos dias 5, 20, 41, 82 e playoffs,
// além de era antiga (1980-81), temporada curta (1998-99, 50 jogos) e save sem
// draftNight. Confere pureza (JSON intacto), ausência de NaN/undefined/travessão,
// ordem de sortStandings, corrida de prêmios x generateAwards, líderes, sequências,
// placares da rodada e aderência de cada notícia ao estado real.
//
// Rodar via: npm run check -- career_league
import './harness';
import type { ScheduleGame, SeasonState } from '../types';
import {
  CAREER_STYLES,
  HEIGHT_RANGE,
  defaultWeight,
  finishCombine,
  interviewScore,
  runCombineTest,
} from '../services/career/careerCreate';
import {
  me,
  myTeam,
  newCareer,
  runSummer,
  simDay,
  simPlayoffRound,
  simPlayoffs,
} from '../services/career/careerLeague';
import { findDraftRival } from '../services/career/careerStories';
import { getRotationWeightsFor } from '../services/career/careerTrust';
import type { CareerCreation, CareerState } from '../services/career/careerTypes';
import {
  AWARD_ORDER,
  awardRace,
  conferenceStandings,
  defaultAwardFor,
  leaderMinGames,
  leagueLeaders,
  leagueNews,
  myRanks,
  roundOf,
  seasonProgressLabel,
  teamView,
  type AwardKey,
  type ConferenceKey,
} from '../services/career/careerLeagueView';
import {
  GAMES_PER_SEASON,
  seasonDays,
  seasonGamesOf,
  sortStandings,
} from '../services/scheduleService';
import { TRADE_DEADLINE_GAME } from '../services/tradeService';
import { eraEndYearOf, playoffFormatFor, seedCuts } from '../src/eraYear';

let failures = 0;
let checksRun = 0;

const check = (label: string, ok: boolean, detail = '') => {
  checksRun++;
  if (!ok) {
    failures++;
    console.log(`  FAIL ${label}${detail ? `: ${detail}` : ''}`);
  }
};

const BAD_TEXT_RE = /\bNaN\b|\bundefined\b|Infinity|[—–]/;

const walkCleanValues = (
  value: unknown,
  path: string,
  errors: string[],
): void => {
  if (typeof value === 'string') {
    if (BAD_TEXT_RE.test(value)) {
      errors.push(`${path}="${value}"`);
    }
    return;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      errors.push(`${path}=${String(value)}`);
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, idx) => walkCleanValues(item, `${path}[${idx}]`, errors));
    return;
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      walkCleanValues(v, `${path}.${k}`, errors);
    }
  }
};

/** Cálculo direto de sequência a partir da agenda (sem depender de formService). */
const directStreak = (schedule: ScheduleGame[], teamId: string): number => {
  const played = schedule
    .filter((g) => g.played && (g.homeTeamId === teamId || g.awayTeamId === teamId))
    .sort((a, b) => a.day - b.day);
  if (played.length === 0) return 0;
  const wonAt = (g: ScheduleGame) => {
    const home = g.homeTeamId === teamId;
    const pf = (home ? g.homeScore : g.awayScore) ?? 0;
    const pa = (home ? g.awayScore : g.homeScore) ?? 0;
    return pf > pa;
  };
  const lastWon = wonAt(played[played.length - 1]);
  let run = 0;
  for (let i = played.length - 1; i >= 0 && wonAt(played[i]) === lastWon; i--) {
    run++;
  }
  return lastWon ? run : -run;
};

const scaleToSeason = (day82: number, seasonGames: number): number =>
  seasonGames === GAMES_PER_SEASON
    ? day82
    : Math.max(1, Math.round((day82 * seasonGames) / GAMES_PER_SEASON));

const makeCreation = (idx: number): CareerCreation => {
  const style = CAREER_STYLES[idx % CAREER_STYLES.length];
  const position = style.positions[idx % style.positions.length];
  const [lo, hi] = HEIGHT_RANGE[position];
  const heightCm = Math.round((lo + hi) / 2);
  return {
    firstName: 'Davi',
    lastName: `Rocha${idx}`,
    number: 13,
    position,
    style: style.id,
    heightCm,
    weightKg: defaultWeight(heightCm),
    skinTone: '#8a5a3c',
    personality: 'guerreiro',
  };
};

const draftReadyCareer = (idx: number, eraId?: string): CareerState => {
  let s = newCareer(makeCreation(idx), eraId);
  while (s.league.status === 'active') s = simDay(s);
  s = simPlayoffs(s);
  const p0 = s.prospect!;
  const combine = finishCombine(
    runCombineTest(p0.attributes!.shooting, 'safe'),
    runCombineTest(p0.attributes!.athleticism, 'bold'),
    interviewScore('humble'),
  );
  const prospect = {
    ...p0,
    ovr: p0.ovr + combine.ovrDelta,
    off: p0.off + combine.ovrDelta,
    def: p0.def + combine.ovrDelta,
  };
  return {
    ...runSummer({ ...s, combine }, { player: prospect, combine }),
    phase: 'season',
  };
};

const checkSnapshot = (label: string, s: CareerState): void => {
  const lg: SeasonState = s.league;
  const beforeJson = JSON.stringify(s);
  const mine = myTeam(s);
  const otherTeam = lg.teams.find((t) => t.id !== mine?.id) ?? lg.teams[0];

  // Executa todas as funções puras.
  const eastTable = conferenceStandings(s, 'East');
  const westTable = conferenceStandings(s, 'West');
  const news = leagueNews(s);
  const races = Object.fromEntries(
    AWARD_ORDER.map((k) => [k, awardRace(s, k)]),
  ) as Record<AwardKey, ReturnType<typeof awardRace>>;
  const leaders = leagueLeaders(s);
  const ranks = myRanks(s);
  const progress = seasonProgressLabel(s);
  const roundDefault = roundOf(s);
  const roundDay1 = roundOf(s, 1);
  const myTeamData = teamView(s, mine?.id);
  const otherTeamData = teamView(s, otherTeam?.id);

  // 1. Nenhuma função muda o estado (JSON igual antes e depois).
  const afterJson = JSON.stringify(s);
  check(`${label}: estado imutável (JSON idêntico)`, beforeJson === afterJson);

  // 2. Nenhum NaN, undefined, Infinity ou travessão em qualquer texto/número.
  const badValues: string[] = [];
  walkCleanValues(
    {
      eastTable,
      westTable,
      news,
      races,
      leaders,
      ranks,
      progress,
      roundDefault,
      roundDay1,
      myTeamData,
      otherTeamData,
    },
    label,
    badValues,
  );
  check(
    `${label}: sem NaN, undefined ou travessão`,
    badValues.length === 0,
    badValues.slice(0, 4).join(', '),
  );

  // 3. Tabela na mesma ordem de sortStandings + cortes de era + sequência confere com agenda.
  const expectedCuts = seedCuts(playoffFormatFor(eraEndYearOf(lg)));
  for (const [conf, table] of [
    ['East', eastTable],
    ['West', westTable],
  ] as [ConferenceKey, typeof eastTable][]) {
    const expectedIds = sortStandings(
      lg.teams.filter((t) => t.conference === conf),
      lg.schedule,
    ).map((t) => t.id);
    const actualIds = table.rows.map((r) => r.teamId);
    check(
      `${label}: tabela ${conf} segue sortStandings`,
      JSON.stringify(actualIds) === JSON.stringify(expectedIds),
    );
    check(
      `${label}: cortes ${conf} batem com seedCuts`,
      table.cuts.direct === expectedCuts.direct &&
        table.cuts.playIn === expectedCuts.playIn,
    );
    for (const row of table.rows) {
      const ds = directStreak(lg.schedule, row.teamId);
      check(
        `${label}: sequência de ${row.teamId} confere com agenda`,
        row.streak === ds,
        `row=${row.streak} direct=${ds}`,
      );
      const expectedLabel = ds > 0 ? `V${ds}` : ds < 0 ? `D${Math.abs(ds)}` : '-';
      check(
        `${label}: rótulo de sequência de ${row.teamId}`,
        row.streakLabel === expectedLabel,
        `got=${row.streakLabel} exp=${expectedLabel}`,
      );
    }
  }

  // 4. Corrida aos prêmios: < 10 jogos, porcentagens 0..100 com soma <= 100 e vencedor real entre candidatos.
  const isBeforeTen = lg.status === 'active' && lg.gamesPlayed < 10;
  for (const key of AWARD_ORDER) {
    const r = races[key];
    if (isBeforeTen) {
      check(
        `${label}: ${key} antes de 10 jogos bloqueia corrida`,
        r.tooEarly && r.statusMessage === 'A corrida começa depois de 10 jogos.',
      );
    } else {
      check(`${label}: ${key} tem candidatos`, r.candidates.length > 0);
      const allInRange = r.candidates.every((c) => c.pct >= 0 && c.pct <= 100);
      const rowsSum = r.rows.reduce((sum, c) => sum + c.pct, 0);
      const poolSum = r.weightedPool.reduce((sum, c) => sum + c.pct, 0);
      check(
        `${label}: ${key} porcentagens em 0..100`,
        allInRange,
      );
      check(
        `${label}: ${key} soma da lista <= 100`,
        rowsSum <= 100 && poolSum <= 100,
        `rowsSum=${rowsSum} poolSum=${poolSum}`,
      );
      check(
        `${label}: ${key} lista tem top 4 ou top 4 + você`,
        r.rows.length <= 5 &&
          r.rows.slice(0, 4).every((row, idx) => row.playerId === r.candidates[idx]?.playerId),
      );
      const meCand = r.candidates.find((c) => c.isMe);
      if (meCand && meCand.rank > 4) {
        check(
          `${label}: ${key} inclui você quando fora do top 4`,
          r.rows.length === 5 && r.rows[4].playerId === s.meId,
        );
      }

      // Quando a temporada regular terminou, o vencedor real de league.awards está entre os candidatos.
      const realWinnerId = lg.awards?.[key];
      if (lg.status !== 'active' && realWinnerId) {
        check(
          `${label}: vencedor real de ${key} está entre os candidatos`,
          r.candidates.some((c) => c.playerId === realWinnerId),
          `winner=${realWinnerId}`,
        );
        check(
          `${label}: vencedor real de ${key} está no sorteio ponderado`,
          r.weightedPool.some((c) => c.playerId === realWinnerId),
          `winner=${realWinnerId}`,
        );
        check(
          `${label}: ${key} expõe winner oficial`,
          r.winner?.playerId === realWinnerId,
        );
      }
    }
  }

  // 5. Líderes conferem com cálculo direto.
  const minGp = leaderMinGames(s);
  const rostered = lg.teams.flatMap((t) =>
    t.roster
      .map((id) => lg.players[id])
      .filter((p) => !!p?.seasonStats && p.seasonStats.gp >= minGp),
  );
  for (const item of leaders) {
    if (rostered.length === 0) {
      check(`${label}: líder ${item.stat} vazio sem jogos`, item.playerId === null);
      continue;
    }
    const maxVal = rostered.reduce(
      (best, p) => Math.max(best, p.seasonStats![item.stat]),
      -Infinity,
    );
    check(
      `${label}: líder ${item.stat} bate com máximo direto`,
      Math.abs(item.value - maxVal) < 1e-9,
      `got=${item.value} direct=${maxVal}`,
    );
    const playerObj = item.playerId ? lg.players[item.playerId] : undefined;
    check(
      `${label}: jogador líder ${item.stat} tem o valor informado`,
      !!playerObj?.seasonStats &&
        Math.abs(playerObj.seasonStats[item.stat] - item.value) < 1e-9,
    );
  }

  // 6. Você entre os novatos / Você na liga.
  const myPlayer = me(s);
  const expectedRanksTitle =
    s.seasons.length === 0 ? 'Você entre os novatos' : 'Você na liga';
  check(`${label}: título de myRanks`, ranks.title === expectedRanksTitle);
  if (myPlayer?.seasonStats && myPlayer.seasonStats.gp > 0) {
    check(`${label}: myRanks tem 3 estatísticas`, ranks.hasStats && ranks.items.length === 3);
    for (const rk of ranks.items) {
      check(
        `${label}: rank ${rk.stat} dentro do grupo`,
        rk.rank >= 1 && rk.rank <= rk.total,
        `${rk.rank}/${rk.total}`,
      );
    }
  }

  // 7. Placares da rodada conferem com a agenda (e playoffs quando houver).
  const checkRoundMatchesSchedule = (rLabel: string, r: ReturnType<typeof roundOf>) => {
    const schedGames = lg.schedule.filter((g) => g.day === r.day);
    check(
      `${label}: ${rLabel} tem mesma quantidade de jogos da agenda`,
      r.games.length === schedGames.length,
      `got=${r.games.length} sched=${schedGames.length}`,
    );
    const rivalTeamId = findDraftRival(s)?.team?.id ?? null;
    for (const g of r.games) {
      const match = schedGames.find(
        (sg) => sg.homeTeamId === g.homeTeamId && sg.awayTeamId === g.awayTeamId,
      );
      check(`${label}: ${rLabel} jogo existe na agenda`, !!match);
      if (match) {
        check(
          `${label}: ${rLabel} placar bate com agenda`,
          g.played === match.played &&
            (g.played
              ? g.homeScore === (match.homeScore ?? 0) && g.awayScore === (match.awayScore ?? 0)
              : g.homeScore === null && g.awayScore === null),
        );
      }
      const expMine = !!mine && (g.homeTeamId === mine.id || g.awayTeamId === mine.id);
      const expRival =
        !!rivalTeamId &&
        (g.homeTeamId === rivalTeamId || g.awayTeamId === rivalTeamId);
      check(
        `${label}: ${rLabel} marcação seu jogo / rival`,
        g.isMyGame === expMine && g.isRivalGame === expRival,
      );
    }
  };
  checkRoundMatchesSchedule('roundDefault', roundDefault);
  if (lg.schedule.length > 0) checkRoundMatchesSchedule('roundDay1', roundDay1);
  if (lg.status !== 'active' && lg.playoff) {
    check(
      `${label}: roundOf expõe séries dos playoffs`,
      !!roundDefault.playoffs && roundDefault.playoffs.stages.length > 0,
    );
  }

  // 8. Cada notícia bate com o estado real (time, dias de lesão, sequência, etc.).
  check(`${label}: no máximo 3 notícias`, news.length <= 3);
  const seasonGames = seasonGamesOf(lg.schedule);
  const deadline = scaleToSeason(TRADE_DEADLINE_GAME, seasonGames);
  for (const item of news) {
    if (item.kind === 'rival') {
      const rival = findDraftRival(s);
      check(
        `${label}: notícia rival bate com findDraftRival`,
        !!rival && item.playerId === rival.player.id && item.teamId === rival.team?.id,
      );
    } else if (item.kind === 'injury') {
      const t = lg.teams.find((x) => x.id === item.teamId);
      const abs = item.playerId ? t?.playerAbsences?.[item.playerId] : undefined;
      check(
        `${label}: notícia lesão bate com playerAbsences`,
        !!t && !!abs && abs.reason === 'injury' && abs.duration === item.daysLeft,
        `days=${item.daysLeft} actual=${abs?.duration}`,
      );
    } else if (item.kind === 'streak') {
      const ds = item.teamId ? directStreak(lg.schedule, item.teamId) : 0;
      check(
        `${label}: notícia sequência bate com agenda (5+)`,
        Math.abs(ds) >= 5 && item.streak === ds,
        `item=${item.streak} direct=${ds}`,
      );
    } else if (item.kind === 'mvp') {
      check(
        `${label}: notícia MVP bate com líder da corrida`,
        lg.gamesPlayed >= 10 && item.playerId === races.mvp.candidates[0]?.playerId,
      );
    } else if (item.kind === 'deadline') {
      const expectedLeft = deadline - lg.gamesPlayed;
      check(
        `${label}: notícia prazo de trocas bate com calendário`,
        expectedLeft > 0 && expectedLeft <= 15 && item.daysLeft === expectedLeft,
      );
    } else if (item.kind === 'trade') {
      check(
        `${label}: notícia troca existe nos eventos da liga`,
        lg.events.some((e) => e.type === 'trade'),
      );
    }
  }

  // 9. teamView: seu time (ordem do técnico + staff) e outro time (ordem de minutos).
  check(`${label}: teamView do seu time encontrado`, !!myTeamData && myTeamData.isMyTeam);
  if (myTeamData && mine) {
    const rotOrder = getRotationWeightsFor(s);
    const headIds = myTeamData.roster.slice(0, rotOrder.length).map((r) => r.playerId);
    check(
      `${label}: elenco do seu time segue ordem do técnico`,
      JSON.stringify(headIds) === JSON.stringify(rotOrder),
    );
    check(
      `${label}: sequência do teamView bate com agenda`,
      myTeamData.streak === directStreak(lg.schedule, mine.id),
    );
    if (mine.staff) {
      check(`${label}: staff presente no seu time`, myTeamData.staff.length > 0);
    }
  }
  if (otherTeamData && otherTeam) {
    check(`${label}: outro time sem staff`, !otherTeamData.isMyTeam && otherTeamData.staff.length === 0);
    if (lg.gamesPlayed >= 5) {
      let orderedByMpg = true;
      for (let i = 1; i < otherTeamData.roster.length; i++) {
        if (otherTeamData.roster[i].mpg > otherTeamData.roster[i - 1].mpg + 1e-6) {
          orderedByMpg = false;
          break;
        }
      }
      check(`${label}: outro time ordenado por minutos`, orderedByMpg);
    }
    for (const r of otherTeamData.roster) {
      const abs = otherTeam.playerAbsences?.[r.playerId];
      const expectedDays = abs && abs.duration > 0 ? abs.duration : null;
      check(
        `${label}: ausência de ${r.playerId} bate com roster`,
        r.injuryDays === expectedDays,
      );
    }
  }
};

const runSeasonCheckpoints = (
  prefix: string,
  startState: CareerState,
  stopDays: number[],
): { atMid: CareerState; endOfSeason: CareerState } => {
  let s = startState;
  const totalDays = seasonDays(s.league.schedule);
  const targets = new Set(stopDays.filter((d) => d <= totalDays));
  targets.add(totalDays);

  let atMid = s;
  while (s.league.status === 'active') {
    s = simDay(s);
    const gp = s.league.gamesPlayed;
    if (targets.has(gp)) {
      checkSnapshot(`${prefix} dia ${gp}`, s);
      if (gp === 41 || (gp >= Math.floor(totalDays / 2) && atMid === startState)) {
        atMid = s;
      }
    }
  }

  // Início dos playoffs (antes da 1ª rodada).
  checkSnapshot(`${prefix} playoffs inicio`, s);
  // Após 1 rodada de playoffs.
  s = simPlayoffRound(s);
  checkSnapshot(`${prefix} playoffs rodada 1`, s);
  // Até o campeão / offseason.
  s = simPlayoffs(s);
  checkSnapshot(`${prefix} offseason`, s);

  return { atMid, endOfSeason: s };
};

/* ------------------------------------------------------------------ */
/* Execução principal                                                  */
/* ------------------------------------------------------------------ */

const t0 = Date.now();

// 1. Temporada moderna (82 jogos): dias 5, 20, 41, 82 e playoffs.
console.log('1. Temporada moderna (dias 5, 20, 41, 82 e playoffs)...');
const liveStart = draftReadyCareer(0);
check('1º ano começa em Novato do Ano', defaultAwardFor(liveStart) === 'roy');
const { atMid: liveDay41, endOfSeason: liveDone } = runSeasonCheckpoints(
  'live',
  liveStart,
  [5, 20, 41, 82],
);

// Confere 2º ano: prêmio padrão muda para MVP e myRanks muda para "Você na liga".
let year2 = runSummer(liveDone);
for (let d = 0; d < 12 && year2.league.status === 'active'; d++) year2 = simDay(year2);
check('2º ano começa em MVP', defaultAwardFor(year2) === 'mvp');
check('2º ano usa "Você na liga"', myRanks(year2).title === 'Você na liga');
checkSnapshot('live ano 2 dia 12', year2);

// Confere fallback curto quando playoffs/offseason não tem league.playoff.
const noPlayoffState: CareerState = {
  ...liveDone,
  league: { ...liveDone.league, playoff: null },
};
const noPfRound = roundOf(noPlayoffState);
check(
  'offseason sem league.playoff devolve texto curto sem erro',
  noPfRound.playoffs === null && !!noPfRound.emptyMessage && noPfRound.emptyMessage.length > 0,
);

// 2. Save antigo sem draftNight e sem campos opcionais novos.
console.log('2. Save antigo sem draftNight...');
const legacySave: CareerState = {
  ...JSON.parse(JSON.stringify(liveDay41)),
  draftNight: undefined,
  stories: undefined,
  skills: undefined,
  goals: undefined,
  fame: undefined,
  money: undefined,
};
checkSnapshot('save sem draftNight', legacySave);

// 3. Era antiga (showtime-begins-1979-80 -> ano de estreia 1980-81: 6 vagas/conf com folga, sem play-in).
console.log('3. Era antiga (1980-81)...');
const oldEraStart = draftReadyCareer(1, 'showtime-begins-1979-80');
const oldEndYear = eraEndYearOf(oldEraStart.league);
const oldFormat = playoffFormatFor(oldEndYear);
check(
  'era antiga usa formato de 6 vagas sem play-in',
  oldEndYear === 1981 && oldFormat.seedsPerConf === 6 && !oldFormat.playIn,
  `endYear=${oldEndYear} format=${JSON.stringify(oldFormat)}`,
);
runSeasonCheckpoints('era1981', oldEraStart, [5, 20, 41]);

// 4. Temporada curta (last-dance-1997-98 -> ano de estreia 1998-99: lockout de 50 jogos).
console.log('4. Temporada curta (1998-99, 50 jogos)...');
const shortStart = draftReadyCareer(2, 'last-dance-1997-98');
const shortGames = seasonGamesOf(shortStart.league.schedule);
check(
  'temporada curta 1998-99 tem 50 jogos',
  shortGames === 50,
  `games=${shortGames}`,
);
runSeasonCheckpoints('curta1999', shortStart, [5, 20, 41]);

const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
console.log(`\nConcluído em ${elapsed} s (${checksRun} verificações).`);
console.log(failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECK(S) FAILED`);
