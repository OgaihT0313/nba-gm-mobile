// Minha Carreira, etapa 5: vida fora da quadra (puro, sem React, sem Math.random).
//   - Família (0-100, começa 60, cai 0,35 por jogo do time):
//       58+ reduz em 15% quedas de confiança do técnico; abaixo de 25 aumenta 10%.
//   - Mentor (0-100, começa 50, sem queda): veterano real >= 32 anos no elenco;
//       4 visitas no tempo livre = +1 ponto de evolução (máximo 3 por temporada);
//       trocar de mentor ou de time zera a contagem e volta o vínculo para 50.
//   - Tempo livre: 1 escolha a cada 7 dias da liga, só na temporada regular, sem acumular.
//   - Patrocínios: 6 marcas inventadas (fama mínima 10/20/35/50/65/80), até 2 ativos,
//       41 jogos do time, pago a cada 7 dias da liga (Garantido ou Por desempenho 1,6x/0,5x).
//       Valor e meta fixados ao assinar; continua ao trocar de time; aposentadoria encerra.
//   - Compras com dinheiro fora do contrato: Preparador particular ($250 mil / 14 dias / fôlego +15)
//       e Jantar com o elenco ($100 mil / 14 dias / vestiário +4).
import type { Player } from '../../types';
import { getTeamNickname, tricodeOf } from '../../constants';
import type { CareerGame, CareerState } from './careerTypes';
import { relationLabel, relationsOf } from './careerLife';
import {
  applyStoryEffects,
  fameOf,
  findDraftRival,
  findVeteranMentor,
  meOf,
  moneyOf,
  myTeamOf,
  promiseTargetFor,
} from './careerStories';

/* ------------------------------------------------------------------ */
/* Types & Constants                                                   */
/* ------------------------------------------------------------------ */

export type FreeTimeChoice = 'family' | 'mentor' | 'rest';

export type SponsorBrandId =
  | 'quadra_viva'
  | 'hidrasul'
  | 'passo_firme'
  | 'linha_brava'
  | 'crono_nove'
  | 'apice_global';

export type SponsorMode = 'guaranteed' | 'performance';

export type OffCourtPurchaseId = 'trainer' | 'dinner';

export interface SponsorBrand {
  id: SponsorBrandId;
  name: string;
  category: string;
  minFame: number;
  baseWeekly: number;
}

export interface ActiveSponsor {
  brandId: SponsorBrandId;
  mode: SponsorMode;
  /** Valor semanal base em dólares, fixado ao assinar. */
  weeklyPay: number;
  /** Meta de pontos por jogo na semana (média da temporada arredondada, mínimo 6), fixada ao assinar. */
  targetPpg: number;
  gamesTotal: number;
  gamesLeft: number;
  daysSincePay: number;
  ptsInPeriod: number;
  gamesInPeriod: number;
  totalPaid: number;
  paymentsCount: number;
  signedSeason: number;
  signedDay: number;
  lastPaidSeason: number;
  lastPaidDay: number;
}

export interface CareerOffCourtState {
  /** Vínculo com a família (0 a 100, começa 60, cai 0,35 por jogo do time). */
  family: number;
  /** Vínculo com o mentor veterano (0 a 100, começa 50, sem queda). */
  mentor: number;
  /** Jogador veterano ao qual o vínculo e a contagem de visitas pertencem. */
  mentorId?: string;
  /** Time em que esse vínculo de mentor estava ativo. */
  mentorTeamId?: string;
  /** Visitas feitas ao mentor atual no ciclo de 4 (0..3). */
  mentorVisits: number;
  /** Temporada (gmLegacy.seasons) do contador de pontos de evolução ganhos com mentor. */
  mentorPointsSeason?: number;
  mentorPointsCount?: number;
  /** Dia e temporada da liga da última escolha de tempo livre. */
  lastFreeTimeDay?: number;
  lastFreeTimeSeason?: number;
  lastFreeTimeChoice?: FreeTimeChoice;
  /** Contratos de patrocínio ativos (máximo 2). */
  activeSponsors: ActiveSponsor[];
  /** Marcas já usadas na temporada atual (voltam na próxima temporada). */
  usedSponsorIds: SponsorBrandId[];
  usedSponsorSeason?: number;
  /** Controle do prazo de 14 dias das compras fora do contrato. */
  lastTrainerDay?: number;
  lastTrainerSeason?: number;
  lastDinnerDay?: number;
  lastDinnerSeason?: number;
}

export const DEFAULT_FAMILY = 60;
export const DEFAULT_MENTOR = 50;
export const FAMILY_GAME_DECAY = 0.35;
export const FAMILY_GOOD_THRESHOLD = 58;
export const FAMILY_BAD_THRESHOLD = 25;
export const FAMILY_GOOD_DROP_MULT = 0.85;
export const FAMILY_BAD_DROP_MULT = 1.1;

export const FREE_TIME_COOLDOWN_DAYS = 7;
export const FREE_TIME_FAMILY_DELTA = 10;
export const FREE_TIME_MENTOR_DELTA = 8;
export const FREE_TIME_REST_STAMINA = 8;
export const MENTOR_VISITS_PER_POINT = 4;
export const MAX_MENTOR_POINTS_PER_SEASON = 3;

export const MAX_ACTIVE_SPONSORS = 2;
export const SPONSOR_GAMES = 41;
export const SPONSOR_PAY_DAYS = 7;
export const SPONSOR_PERF_HIT_MULT = 1.6;
export const SPONSOR_PERF_MISS_MULT = 0.5;
export const SPONSOR_MIN_TARGET_PPG = 6;
export const PURCHASE_COOLDOWN_DAYS = 14;

/** 6 marcas inventadas (sem nomes reais, funcionam em qualquer era). */
export const SPONSOR_BRANDS: readonly SponsorBrand[] = [
  { id: 'quadra_viva', name: 'Quadra Viva', category: 'Acessórios de quadra', minFame: 10, baseWeekly: 24_000 },
  { id: 'hidrasul', name: 'HidraSul', category: 'Bebida esportiva', minFame: 20, baseWeekly: 50_000 },
  { id: 'passo_firme', name: 'Passo Firme', category: 'Tênis de basquete', minFame: 35, baseWeekly: 110_000 },
  { id: 'linha_brava', name: 'Linha Brava', category: 'Agasalhos e roupas', minFame: 50, baseWeekly: 210_000 },
  { id: 'crono_nove', name: 'Crono Nove', category: 'Relógios clássicos', minFame: 65, baseWeekly: 360_000 },
  { id: 'apice_global', name: 'Ápice Global', category: 'Linha assinada', minFame: 80, baseWeekly: 510_000 },
];

export interface OffCourtPurchaseDef {
  id: OffCourtPurchaseId;
  label: string;
  cost: number;
  cooldownDays: number;
  effectLabel: string;
  description: string;
}

export const OFF_COURT_PURCHASES: readonly OffCourtPurchaseDef[] = [
  {
    id: 'trainer',
    label: 'Preparador particular',
    cost: 250_000,
    cooldownDays: PURCHASE_COOLDOWN_DAYS,
    effectLabel: 'Fôlego +15',
    description: 'Sessão extra de recuperação física fora do clube.',
  },
  {
    id: 'dinner',
    label: 'Jantar com o elenco',
    cost: 100_000,
    cooldownDays: PURCHASE_COOLDOWN_DAYS,
    effectLabel: 'Vestiário +4',
    description: 'Reúne os companheiros fora da quadra e melhora o clima.',
  },
];

/* ------------------------------------------------------------------ */
/* Small pure utilities                                                */
/* ------------------------------------------------------------------ */

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const round2 = (v: number) => Math.round(v * 100) / 100;

export const defaultOffCourtState = (season?: number): CareerOffCourtState => ({
  family: DEFAULT_FAMILY,
  mentor: DEFAULT_MENTOR,
  mentorVisits: 0,
  mentorPointsSeason: season,
  mentorPointsCount: 0,
  activeSponsors: [],
  usedSponsorIds: [],
  usedSponsorSeason: season,
});

export const offCourtOf = (s: CareerState): CareerOffCourtState => {
  const oc = s.offCourt;
  if (!oc) return defaultOffCourtState(s.league.gmLegacy.seasons);
  return {
    ...defaultOffCourtState(s.league.gmLegacy.seasons),
    ...oc,
    family: clamp(Number.isFinite(oc.family) ? oc.family : DEFAULT_FAMILY, 0, 100),
    mentor: clamp(Number.isFinite(oc.mentor) ? oc.mentor : DEFAULT_MENTOR, 0, 100),
    mentorVisits: clamp(Math.floor(oc.mentorVisits ?? 0), 0, MENTOR_VISITS_PER_POINT - 1),
    activeSponsors: Array.isArray(oc.activeSponsors) ? oc.activeSponsors : [],
    usedSponsorIds: Array.isArray(oc.usedSponsorIds) ? oc.usedSponsorIds : [],
  };
};

export const sponsorBrandById = (id: SponsorBrandId): SponsorBrand | undefined =>
  SPONSOR_BRANDS.find((b) => b.id === id);

export const purchaseById = (id: OffCourtPurchaseId): OffCourtPurchaseDef | undefined =>
  OFF_COURT_PURCHASES.find((p) => p.id === id);

/** Formatação exata em dólares (pt-BR) para que o valor do feed bata com o saldo real. */
export const formatExactUsd = (usd: number): string => {
  const abs = Math.round(Math.abs(usd));
  if (abs >= 1_000_000 && abs % 10_000 === 0) {
    const decimals = abs % 1_000_000 === 0 ? 0 : abs % 100_000 === 0 ? 1 : 2;
    return `$${(abs / 1_000_000).toFixed(decimals).replace('.', ',')}M`;
  }
  if (abs >= 1_000 && abs < 1_000_000 && abs % 1_000 === 0) {
    return `$${abs / 1_000} mil`;
  }
  return `$${abs.toLocaleString('pt-BR')}`;
};

/* ------------------------------------------------------------------ */
/* Família e Mentor                                                    */
/* ------------------------------------------------------------------ */

export const familyOf = (s: CareerState): number => offCourtOf(s).family;

/**
 * Aplica o efeito real da família sobre a variação de confiança do técnico após um jogo:
 * só atua quando a variação de `afterGame` é negativa.
 *   - família >= 58: queda 15% menor (x0,85)
 *   - família < 25:  queda 10% maior (x1,10)
 *   - entre 25 e 57: idêntico (retorna `trustAfter` direto)
 */
export const applyFamilyTrustEffect = (
  trustBefore: number,
  trustAfter: number,
  family: number,
): number => {
  const delta = trustAfter - trustBefore;
  if (delta >= 0) return trustAfter;
  if (family >= FAMILY_GOOD_THRESHOLD) {
    return clamp(trustBefore + delta * FAMILY_GOOD_DROP_MULT, 0, 100);
  }
  if (family < FAMILY_BAD_THRESHOLD) {
    return clamp(trustBefore + delta * FAMILY_BAD_DROP_MULT, 0, 100);
  }
  return trustAfter;
};

export interface MentorReadout {
  mentor: Player | undefined;
  bond: number;
  visits: number;
  pointsThisSeason: number;
  reset: boolean;
}

/** Estado atual do mentor veterano (zera contagem e volta vínculo para 50 se trocou de mentor ou de time). */
export const mentorStateOf = (s: CareerState): MentorReadout => {
  const oc = offCourtOf(s);
  const season = s.league.gmLegacy.seasons;
  const pointsThisSeason = oc.mentorPointsSeason === season ? (oc.mentorPointsCount ?? 0) : 0;
  const team = myTeamOf(s);
  const mentor = findVeteranMentor(s);
  if (!team || !mentor) {
    return { mentor: undefined, bond: DEFAULT_MENTOR, visits: 0, pointsThisSeason, reset: false };
  }
  const teamChanged = !!oc.mentorTeamId && oc.mentorTeamId !== team.id;
  const mentorChanged = !!oc.mentorId && oc.mentorId !== mentor.id;
  if (teamChanged || mentorChanged) {
    return { mentor, bond: DEFAULT_MENTOR, visits: 0, pointsThisSeason, reset: true };
  }
  return {
    mentor,
    bond: clamp(oc.mentor, 0, 100),
    visits: clamp(oc.mentorVisits, 0, MENTOR_VISITS_PER_POINT - 1),
    pointsThisSeason,
    reset: false,
  };
};

/* ------------------------------------------------------------------ */
/* Resumo das Pessoas e do Rival (tela Vida -> Pessoas)                */
/* ------------------------------------------------------------------ */

export type PersonRowId = 'coach' | 'locker' | 'mentor' | 'family' | 'front';
export type BandTone = 'good' | 'warn' | 'bad' | 'muted';

export interface PersonRowSummary {
  id: PersonRowId;
  title: string;
  phrase: string;
  label: string;
  value: number;
  tone: BandTone;
  available: boolean;
}

const bandTone = (v: number): BandTone =>
  v >= 58 ? 'good' : v >= 42 ? 'warn' : 'bad';

const familyLabel = (v: number): string =>
  v >= 75 ? 'Forte' : v >= 58 ? 'Boa' : v >= 42 ? 'Neutra' : v >= 25 ? 'Longe' : 'Distante';

const mentorLabel = (v: number): string =>
  v >= 75 ? 'Forte' : v >= 58 ? 'Boa' : v >= 42 ? 'Neutra' : v >= 25 ? 'Fria' : 'Distante';

const coachPhrase = (v: number): string => {
  if (v >= 75) return 'Confia em você nos minutos decisivos.';
  if (v >= 58) return 'Te dá espaço firme na rotação.';
  if (v >= 42) return 'Ainda avalia seu espaço nos minutos.';
  if (v >= 25) return 'Pouca confiança, minutos em risco.';
  return 'Te deixou no fim da rotação.';
};

const lockerPhrase = (v: number): string => {
  if (v >= 75) return 'Elenco fechado com você no dia a dia.';
  if (v >= 58) return 'Bom clima com os companheiros.';
  if (v >= 42) return 'Clima neutro, cresce com vitórias e passes.';
  if (v >= 25) return 'Clima frio no vestiário.';
  return 'Vestiário distante, precisa reconstruir.';
};

const mentorPhrase = (v: number, visits: number, capped: boolean): string => {
  const step = capped
    ? 'Limite de 3 pontos na temporada já atingido.'
    : `${visits}/${MENTOR_VISITS_PER_POINT} visitas para +1 ponto de evolução.`;
  if (v >= 75) return `Parceria forte nos treinos. ${step}`;
  if (v >= 58) return `Te acompanha de perto. ${step}`;
  if (v >= 42) return `Trocam ideias no treino. ${step}`;
  if (v >= 25) return `Contato raro no elenco. ${step}`;
  return `Vínculo distante. ${step}`;
};

const familyPhrase = (v: number): string => {
  if (v >= 75) return 'Apoio firme. Quedas com o técnico ficam 15% menores.';
  if (v >= 58) return 'Perto de você. Quedas com o técnico ficam 15% menores.';
  if (v >= 42) return 'Contato normal. Em 58+, reduz em 15% quedas com o técnico.';
  if (v >= 25) return 'Sente sua falta. Abaixo de 25, quedas com o técnico sobem 10%.';
  return 'Distante. Quedas com o técnico ficam 10% maiores.';
};

const frontPhrase = (v: number): string => {
  if (v >= 75) return 'Te vê como peça central na renovação e nas trocas.';
  if (v >= 58) return 'Satisfeita com seu retorno. Ajuda na renovação.';
  if (v >= 42) return 'Avalia custo e entrega para renovar ou trocar.';
  if (v >= 25) return 'Desconfiada. Pesa contra na renovação e na troca.';
  return 'Insatisfeita. Dificulta renovação e pedido de troca.';
};

export const peopleSummaryOf = (s: CareerState): PersonRowSummary[] => {
  const rel = relationsOf(s);
  const fam = familyOf(s);
  const m = mentorStateOf(s);
  const mentorCapped = m.pointsThisSeason >= MAX_MENTOR_POINTS_PER_SEASON;

  return [
    {
      id: 'coach',
      title: 'Técnico',
      phrase: coachPhrase(s.trust),
      label: relationLabel(s.trust),
      value: clamp(s.trust, 0, 100),
      tone: bandTone(s.trust),
      available: true,
    },
    {
      id: 'locker',
      title: 'Vestiário',
      phrase: lockerPhrase(rel.locker),
      label: relationLabel(rel.locker),
      value: clamp(rel.locker, 0, 100),
      tone: bandTone(rel.locker),
      available: true,
    },
    m.mentor
      ? {
          id: 'mentor',
          title: `Mentor · ${m.mentor.name}`,
          phrase: mentorPhrase(m.bond, m.visits, mentorCapped),
          label: mentorLabel(m.bond),
          value: m.bond,
          tone: bandTone(m.bond),
          available: true,
        }
      : {
          id: 'mentor',
          title: 'Mentor',
          phrase: 'Nenhum veterano de 32 anos ou mais no elenco.',
          label: 'Sem mentor',
          value: 0,
          tone: 'muted',
          available: false,
        },
    {
      id: 'family',
      title: 'Família',
      phrase: familyPhrase(fam),
      label: familyLabel(fam),
      value: fam,
      tone: bandTone(fam),
      available: true,
    },
    {
      id: 'front',
      title: 'Diretoria',
      phrase: frontPhrase(rel.front),
      label: relationLabel(rel.front),
      value: clamp(rel.front, 0, 100),
      tone: bandTone(rel.front),
      available: true,
    },
  ];
};

export interface RivalSummary {
  player: Player;
  pick: number;
  teamName: string;
  teamTricode: string;
  myPpg: number;
  rivalPpg: number;
  nextDuel: { days: number; home: boolean } | null;
  duelLine: string;
}

export const rivalSummaryOf = (s: CareerState): RivalSummary | null => {
  const found = findDraftRival(s);
  if (!found) return null;
  const mine = myTeamOf(s);
  const p = meOf(s);
  const teamName = found.team ? getTeamNickname(found.team) : 'Sem time';
  const teamTricode = found.team ? tricodeOf(found.team.id) : '---';
  const myPpg = p?.seasonStats?.ppg ?? 0;
  const rivalPpg = found.player.seasonStats?.ppg ?? 0;

  let nextDuel: { days: number; home: boolean } | null = null;
  let duelLine = 'Sem mais duelos marcados nesta temporada regular.';

  if (mine && found.team && mine.id === found.team.id) {
    duelLine = 'Vocês jogam no mesmo time nesta temporada.';
  } else if (mine && found.team && s.league.status === 'active') {
    let bestDay = Infinity;
    let bestHome = false;
    for (const g of s.league.schedule) {
      if (g.played) continue;
      const match =
        (g.homeTeamId === mine.id && g.awayTeamId === found.team.id)
        || (g.awayTeamId === mine.id && g.homeTeamId === found.team.id);
      if (match && g.day < bestDay) {
        bestDay = g.day;
        bestHome = g.homeTeamId === mine.id;
      }
    }
    if (Number.isFinite(bestDay)) {
      const days = Math.max(0, bestDay - s.league.gamesPlayed);
      nextDuel = { days, home: bestHome };
      duelLine = days === 0
        ? `Duelo hoje, ${bestHome ? 'em casa' : 'fora'}.`
        : `Próximo duelo em ${days} ${days === 1 ? 'dia' : 'dias'}, ${bestHome ? 'em casa' : 'fora'}.`;
    }
  } else if (s.league.status !== 'active') {
    duelLine = 'Agenda de duelos volta na temporada regular.';
  }

  return {
    player: found.player,
    pick: found.pick,
    teamName,
    teamTricode,
    myPpg,
    rivalPpg,
    nextDuel,
    duelLine,
  };
};

/* ------------------------------------------------------------------ */
/* Tempo livre (1 escolha a cada 7 dias, só temporada regular)         */
/* ------------------------------------------------------------------ */

const cooldownDaysLeft = (
  lastDay: number | undefined,
  lastSeason: number | undefined,
  currentDay: number,
  currentSeason: number,
  cooldown: number,
): number => {
  if (lastDay === undefined) return 0;
  if (lastSeason !== undefined && lastSeason !== currentSeason) return 0;
  if (currentDay < lastDay) return 0;
  const elapsed = currentDay - lastDay;
  return elapsed >= cooldown ? 0 : cooldown - elapsed;
};

export const freeTimeCooldownLeft = (s: CareerState): number => {
  const oc = offCourtOf(s);
  return cooldownDaysLeft(
    oc.lastFreeTimeDay,
    oc.lastFreeTimeSeason,
    s.league.gamesPlayed,
    s.league.gmLegacy.seasons,
    FREE_TIME_COOLDOWN_DAYS,
  );
};

export interface FreeTimeOptionView {
  id: FreeTimeChoice;
  label: string;
  effectText: string;
  shortEffect: string;
  canChoose: boolean;
  blockedReason: string | null;
  familyDelta: number;
  mentorDelta: number;
  staminaDelta: number;
  devPointDelta: number;
  visitsBefore: number;
  visitsAfter: number;
}

export const freeTimeOptionsOf = (s: CareerState): FreeTimeOptionView[] => {
  const m = mentorStateOf(s);
  const inRegular = s.phase === 'season' && s.league.status === 'active';
  const daysLeft = freeTimeCooldownLeft(s);
  const globalBlock = s.phase === 'retired'
    ? 'Carreira encerrada.'
    : !inRegular
      ? 'Disponível só na temporada regular.'
      : daysLeft > 0
        ? `Volta em ${daysLeft} ${daysLeft === 1 ? 'dia' : 'dias'}.`
        : null;

  const nextVisits = m.visits + 1;
  const completesCycle = nextVisits >= MENTOR_VISITS_PER_POINT;
  const canAwardMentorPoint = completesCycle && m.pointsThisSeason < MAX_MENTOR_POINTS_PER_SEASON;
  const mentorBlock = globalBlock ?? (!m.mentor ? 'Sem veterano de 32+ anos no elenco.' : null);
  const mentorShort = !m.mentor
    ? 'Sem veterano'
    : canAwardMentorPoint
      ? `+8 · +1 evolução`
      : `+8 · ${completesCycle ? 0 : nextVisits}/${MENTOR_VISITS_PER_POINT}`;
  const mentorEffect = !m.mentor
    ? 'Bloqueado: nenhum veterano de 32 anos ou mais no elenco.'
    : canAwardMentorPoint
      ? `Mentor +${FREE_TIME_MENTOR_DELTA} e +1 ponto de evolução (${MENTOR_VISITS_PER_POINT}/${MENTOR_VISITS_PER_POINT}).`
      : completesCycle
        ? `Mentor +${FREE_TIME_MENTOR_DELTA} (limite de 3 pontos na temporada atingido).`
        : `Mentor +${FREE_TIME_MENTOR_DELTA} (${nextVisits}/${MENTOR_VISITS_PER_POINT} para +1 evolução).`;

  return [
    {
      id: 'family',
      label: 'Família',
      shortEffect: `Família +${FREE_TIME_FAMILY_DELTA}`,
      effectText: `Família +${FREE_TIME_FAMILY_DELTA}.`,
      canChoose: !globalBlock,
      blockedReason: globalBlock,
      familyDelta: FREE_TIME_FAMILY_DELTA,
      mentorDelta: 0,
      staminaDelta: 0,
      devPointDelta: 0,
      visitsBefore: m.visits,
      visitsAfter: m.visits,
    },
    {
      id: 'mentor',
      label: 'Mentor',
      shortEffect: mentorShort,
      effectText: mentorEffect,
      canChoose: !mentorBlock,
      blockedReason: mentorBlock,
      familyDelta: 0,
      mentorDelta: m.mentor ? FREE_TIME_MENTOR_DELTA : 0,
      staminaDelta: 0,
      devPointDelta: m.mentor && canAwardMentorPoint ? 1 : 0,
      visitsBefore: m.visits,
      visitsAfter: m.mentor ? (completesCycle ? 0 : nextVisits) : 0,
    },
    {
      id: 'rest',
      label: 'Descanso',
      shortEffect: `Fôlego +${FREE_TIME_REST_STAMINA}`,
      effectText: `Fôlego +${FREE_TIME_REST_STAMINA}.`,
      canChoose: !globalBlock,
      blockedReason: globalBlock,
      familyDelta: 0,
      mentorDelta: 0,
      staminaDelta: FREE_TIME_REST_STAMINA,
      devPointDelta: 0,
      visitsBefore: m.visits,
      visitsAfter: m.visits,
    },
  ];
};

export const freeTimeConfirmationOf = (s: CareerState): string | null => {
  if (s.phase !== 'season' || s.league.status !== 'active') return null;
  const daysLeft = freeTimeCooldownLeft(s);
  if (daysLeft <= 0) return null;
  const oc = offCourtOf(s);
  const back = `Volta em ${daysLeft} ${daysLeft === 1 ? 'dia' : 'dias'}.`;
  if (oc.lastFreeTimeChoice === 'family') return `Confirmado: Família +${FREE_TIME_FAMILY_DELTA}. ${back}`;
  if (oc.lastFreeTimeChoice === 'rest') return `Confirmado: Fôlego +${FREE_TIME_REST_STAMINA}. ${back}`;
  if (oc.lastFreeTimeChoice === 'mentor') {
    const m = mentorStateOf(s);
    const prog = m.visits === 0
      ? 'ciclo fechado'
      : `${m.visits}/${MENTOR_VISITS_PER_POINT}`;
    return `Confirmado: Mentor +${FREE_TIME_MENTOR_DELTA} (${prog}). ${back}`;
  }
  return back;
};

export const takeFreeTime = (
  s: CareerState,
  choice: FreeTimeChoice,
): { state: CareerState; summary: string; applied: boolean } => {
  const opt = freeTimeOptionsOf(s).find((o) => o.id === choice);
  if (!opt || !opt.canChoose) {
    return { state: s, summary: opt?.blockedReason ?? 'Indisponível.', applied: false };
  }

  const oc = offCourtOf(s);
  const day = s.league.gamesPlayed;
  const season = s.league.gmLegacy.seasons;
  const team = myTeamOf(s);

  if (choice === 'family') {
    const nextFamily = clamp(round2(oc.family + FREE_TIME_FAMILY_DELTA), 0, 100);
    const next: CareerState = {
      ...s,
      offCourt: {
        ...oc,
        family: nextFamily,
        lastFreeTimeDay: day,
        lastFreeTimeSeason: season,
        lastFreeTimeChoice: 'family',
      },
    };
    return {
      state: next,
      summary: `Família +${FREE_TIME_FAMILY_DELTA}. Volta em ${FREE_TIME_COOLDOWN_DAYS} dias.`,
      applied: true,
    };
  }

  if (choice === 'rest') {
    const { state: rested } = applyStoryEffects(s, { stamina: FREE_TIME_REST_STAMINA });
    const next: CareerState = {
      ...rested,
      offCourt: {
        ...oc,
        lastFreeTimeDay: day,
        lastFreeTimeSeason: season,
        lastFreeTimeChoice: 'rest',
      },
    };
    return {
      state: next,
      summary: `Fôlego +${FREE_TIME_REST_STAMINA}. Volta em ${FREE_TIME_COOLDOWN_DAYS} dias.`,
      applied: true,
    };
  }

  // Mentor
  const m = mentorStateOf(s);
  if (!m.mentor || !team) {
    return { state: s, summary: 'Sem veterano de 32+ anos no elenco.', applied: false };
  }
  const nextBond = clamp(round2(m.bond + FREE_TIME_MENTOR_DELTA), 0, 100);
  const rawVisits = m.visits + 1;
  const hitCycle = rawVisits >= MENTOR_VISITS_PER_POINT;
  const nextVisits = hitCycle ? 0 : rawVisits;
  const awardPoint = hitCycle && m.pointsThisSeason < MAX_MENTOR_POINTS_PER_SEASON ? 1 : 0;
  const nextPointsCount = m.pointsThisSeason + awardPoint;

  const next: CareerState = {
    ...s,
    devPoints: s.devPoints + awardPoint,
    offCourt: {
      ...oc,
      mentor: nextBond,
      mentorId: m.mentor.id,
      mentorTeamId: team.id,
      mentorVisits: nextVisits,
      mentorPointsSeason: season,
      mentorPointsCount: nextPointsCount,
      lastFreeTimeDay: day,
      lastFreeTimeSeason: season,
      lastFreeTimeChoice: 'mentor',
    },
  };
  const summary = awardPoint
    ? `Mentor +${FREE_TIME_MENTOR_DELTA} e +1 ponto de evolução! Volta em ${FREE_TIME_COOLDOWN_DAYS} dias.`
    : `Mentor +${FREE_TIME_MENTOR_DELTA} (${nextVisits}/${MENTOR_VISITS_PER_POINT}). Volta em ${FREE_TIME_COOLDOWN_DAYS} dias.`;
  return { state: next, summary, applied: true };
};

/* ------------------------------------------------------------------ */
/* Patrocínios (6 marcas, até 2 ativos, 41 jogos, pago a cada 7 dias)  */
/* ------------------------------------------------------------------ */

/** Valor semanal base de um patrocínio, crescente com a fama (total de 1 contrato ~$0,1M a ~$6M). */
export const sponsorWeeklyPay = (brand: SponsorBrand, fame: number): number => {
  const f = clamp(fame, 0, 100);
  const raw = brand.baseWeekly * (0.75 + f / 80);
  return Math.max(20_000, Math.round(raw / 2_000) * 2_000);
};

/** Semana de um contrato por desempenho, em milhares redondos. */
export const performancePay = (weekly: number, hit: boolean): number =>
  Math.round((weekly * (hit ? SPONSOR_PERF_HIT_MULT : SPONSOR_PERF_MISS_MULT)) / 1_000) * 1_000;

/** Jogos na temporada a partir dos quais a média já serve de meta. */
const TARGET_MIN_GP = 5;

/**
 * Meta semanal de pontos por jogo, gravada ao assinar: a média da temporada
 * (mínimo 6). Com poucos jogos ela ainda não diz nada, então vale a da
 * temporada passada ou, no primeiro ano, o esperado para o seu papel.
 */
export const sponsorTargetPpgFor = (s: CareerState): number => {
  const st = meOf(s)?.seasonStats;
  const last = s.seasons[s.seasons.length - 1];
  const base = st && st.gp >= TARGET_MIN_GP ? st.ppg
    : last && last.gp >= TARGET_MIN_GP ? last.ppg
      : promiseTargetFor(s, 'pts_next');
  return Math.max(SPONSOR_MIN_TARGET_PPG, Math.round(base));
};

/** Contratos de patrocínio ativos (aposentadoria encerra). */
export const activeSponsorsOf = (s: CareerState): ActiveSponsor[] => {
  if (s.phase === 'retired') return [];
  return offCourtOf(s).activeSponsors;
};

/** Marcas já usadas na temporada atual (zeram na temporada seguinte). */
export const usedSponsorIdsOf = (s: CareerState): SponsorBrandId[] => {
  const oc = offCourtOf(s);
  if (oc.usedSponsorSeason !== undefined && oc.usedSponsorSeason !== s.league.gmLegacy.seasons) {
    return [];
  }
  return oc.usedSponsorIds;
};

export interface SponsorBrandStatus {
  brand: SponsorBrand;
  weeklyPay: number;
  perfHitPay: number;
  perfMissPay: number;
  estTotal: number;
  targetPpg: number;
  canSign: boolean;
  blockedReason: string | null;
  isActive: boolean;
  isUsed: boolean;
}

export const sponsorBrandStatus = (s: CareerState, brandId: SponsorBrandId): SponsorBrandStatus => {
  const brand = sponsorBrandById(brandId) ?? SPONSOR_BRANDS[0];
  const fame = fameOf(s);
  const weeklyPay = sponsorWeeklyPay(brand, fame);
  const perfHitPay = performancePay(weeklyPay, true);
  const perfMissPay = performancePay(weeklyPay, false);
  // Cinco semanas cheias e o acerto dos dias que sobram no 41º jogo.
  const estTotal = Math.round((weeklyPay * SPONSOR_GAMES) / SPONSOR_PAY_DAYS / 10_000) * 10_000;
  const targetPpg = sponsorTargetPpgFor(s);
  const active = activeSponsorsOf(s);
  const used = usedSponsorIdsOf(s);
  const isActive = active.some((a) => a.brandId === brand.id);
  const isUsed = used.includes(brand.id);

  let blockedReason: string | null = null;
  if (s.phase === 'retired') blockedReason = 'Carreira encerrada.';
  else if (s.phase !== 'season' || s.league.status !== 'active') blockedReason = 'Disponível só na temporada regular.';
  else if (isActive) blockedReason = 'Contrato já está ativo.';
  else if (isUsed) blockedReason = 'Marca já usada nesta temporada. Volta na próxima.';
  else if (active.length >= MAX_ACTIVE_SPONSORS) blockedReason = `Limite de ${MAX_ACTIVE_SPONSORS} patrocínios ativos atingido.`;
  else if (fame < brand.minFame) blockedReason = `Precisa de fama ${brand.minFame} (você tem ${Math.floor(fame)}).`;

  return {
    brand,
    weeklyPay,
    perfHitPay,
    perfMissPay,
    estTotal,
    targetPpg,
    canSign: !blockedReason,
    blockedReason,
    isActive,
    isUsed,
  };
};

export const signSponsorContract = (
  s: CareerState,
  brandId: SponsorBrandId,
  mode: SponsorMode,
): CareerState => {
  const st = sponsorBrandStatus(s, brandId);
  if (!st.canSign) return s;

  const oc = offCourtOf(s);
  const season = s.league.gmLegacy.seasons;
  const day = s.league.gamesPlayed;
  const prevUsed = usedSponsorIdsOf(s);

  const contract: ActiveSponsor = {
    brandId: st.brand.id,
    mode,
    weeklyPay: st.weeklyPay,
    targetPpg: st.targetPpg,
    gamesTotal: SPONSOR_GAMES,
    gamesLeft: SPONSOR_GAMES,
    daysSincePay: 0,
    ptsInPeriod: 0,
    gamesInPeriod: 0,
    totalPaid: 0,
    paymentsCount: 0,
    signedSeason: season,
    signedDay: day,
    lastPaidSeason: -1,
    lastPaidDay: -1,
  };

  const modeDesc = mode === 'guaranteed'
    ? `garantido, ${formatExactUsd(st.weeklyPay)}/semana`
    : `por desempenho, meta de ${st.targetPpg} pts/jogo`;
  const feedEntry = {
    day,
    text: `Patrocínio assinado com ${st.brand.name} (${modeDesc}, ${SPONSOR_GAMES} jogos).`,
  };

  return {
    ...s,
    offCourt: {
      ...oc,
      activeSponsors: [...activeSponsorsOf(s), contract],
      usedSponsorIds: prevUsed.includes(st.brand.id) ? prevUsed : [...prevUsed, st.brand.id],
      usedSponsorSeason: season,
    },
    feed: [feedEntry, ...s.feed].slice(0, 40),
  };
};

/* ------------------------------------------------------------------ */
/* Compras com dinheiro fora do contrato                               */
/* ------------------------------------------------------------------ */

export interface OffCourtPurchaseStatus {
  item: OffCourtPurchaseDef;
  canBuy: boolean;
  blockedReason: string | null;
  daysLeft: number;
}

export const purchaseStatus = (s: CareerState, itemId: OffCourtPurchaseId): OffCourtPurchaseStatus => {
  const item = purchaseById(itemId) ?? OFF_COURT_PURCHASES[0];
  const oc = offCourtOf(s);
  const lastDay = item.id === 'trainer' ? oc.lastTrainerDay : oc.lastDinnerDay;
  const lastSeason = item.id === 'trainer' ? oc.lastTrainerSeason : oc.lastDinnerSeason;
  const daysLeft = cooldownDaysLeft(
    lastDay,
    lastSeason,
    s.league.gamesPlayed,
    s.league.gmLegacy.seasons,
    item.cooldownDays,
  );
  const availMoney = moneyOf(s);

  let blockedReason: string | null = null;
  if (s.phase === 'retired') blockedReason = 'Carreira encerrada.';
  else if (s.phase !== 'season' || s.league.status !== 'active') blockedReason = 'Disponível só na temporada regular.';
  else if (daysLeft > 0) blockedReason = `Disponível novamente em ${daysLeft} ${daysLeft === 1 ? 'dia' : 'dias'}.`;
  else if (availMoney < item.cost) {
    blockedReason = `Saldo insuficiente: custa ${formatExactUsd(item.cost)} (você tem ${formatExactUsd(availMoney)}).`;
  }

  return {
    item,
    canBuy: !blockedReason,
    blockedReason,
    daysLeft,
  };
};

export const buyOffCourtItem = (s: CareerState, itemId: OffCourtPurchaseId): CareerState => {
  const st = purchaseStatus(s, itemId);
  if (!st.canBuy) return s;

  const oc = offCourtOf(s);
  const day = s.league.gamesPlayed;
  const season = s.league.gmLegacy.seasons;

  if (itemId === 'trainer') {
    const { state: updated } = applyStoryEffects(s, { money: -st.item.cost, stamina: 15 });
    return {
      ...updated,
      offCourt: {
        ...oc,
        lastTrainerDay: day,
        lastTrainerSeason: season,
      },
      feed: [
        { day, text: `Preparador particular contratado: fôlego +15 (-${formatExactUsd(st.item.cost)}).` },
        ...updated.feed,
      ].slice(0, 40),
    };
  }

  const { state: updated } = applyStoryEffects(s, { money: -st.item.cost, locker: 4 });
  return {
    ...updated,
    offCourt: {
      ...oc,
      lastDinnerDay: day,
      lastDinnerSeason: season,
    },
    feed: [
      { day, text: `Jantar com o elenco: vestiário +4 (-${formatExactUsd(st.item.cost)}).` },
      ...updated.feed,
    ].slice(0, 40),
  };
};

/* ------------------------------------------------------------------ */
/* Hooks de simulação, troca, nova temporada e aposentadoria           */
/* ------------------------------------------------------------------ */

/** Troca de time: zera contagem e volta mentor para 50; patrocínios continuam ativos. */
export const onTeamChangedOffCourt = (
  s: CareerState,
  oldTeamId: string,
  newTeamId: string,
): CareerState => {
  if (!oldTeamId || oldTeamId === newTeamId) return s;
  if (!s.offCourt) return s;
  const oc = offCourtOf(s);
  return {
    ...s,
    offCourt: {
      ...oc,
      mentor: DEFAULT_MENTOR,
      mentorVisits: 0,
      mentorId: undefined,
      mentorTeamId: newTeamId,
    },
  };
};

/** Aposentadoria encerra contratos de patrocínio ativos. */
export const closeOffCourtOnRetirement = (s: CareerState): CareerState => {
  if (!s.offCourt?.activeSponsors.length) return s;
  const oc = offCourtOf(s);
  return {
    ...s,
    offCourt: {
      ...oc,
      activeSponsors: [],
    },
  };
};

/**
 * Virada de temporada (runSummer):
 *   - zera contadores por dia (tempo livre e compras) sem travar botão
 *   - libera marcas usadas na temporada anterior
 *   - zera contador anual de pontos do mentor
 *   - mantém família e patrocínios ativos (que seguem pagando na nova temporada)
 *   - sincroniza reset de mentor se o time ou o veterano mudou no verão
 */
export const resetOffCourtForNewSeason = (s: CareerState): CareerState => {
  if (!s.offCourt) return s;
  const oc = offCourtOf(s);
  const nextSeason = s.league.gmLegacy.seasons;
  const m = mentorStateOf(s);
  const team = myTeamOf(s);
  return {
    ...s,
    offCourt: {
      ...oc,
      mentor: m.reset ? DEFAULT_MENTOR : m.bond,
      mentorVisits: m.reset ? 0 : m.visits,
      mentorId: m.mentor ? (m.reset ? undefined : oc.mentorId) : undefined,
      mentorTeamId: team?.id,
      mentorPointsSeason: nextSeason,
      mentorPointsCount: 0,
      lastFreeTimeDay: undefined,
      lastFreeTimeSeason: undefined,
      lastFreeTimeChoice: undefined,
      lastTrainerDay: undefined,
      lastTrainerSeason: undefined,
      lastDinnerDay: undefined,
      lastDinnerSeason: undefined,
      usedSponsorIds: [],
      usedSponsorSeason: nextSeason,
    },
  };
};

/**
 * Roda ao fim de cada dia da temporada regular em `simDay` (sem usar Math.random):
 *   - decai família em 0,35 nos dias em que seu time jogou
 *   - atualiza jogos restantes e paga patrocínios ativos a cada 7 dias da liga
 *   - registra cada pagamento no feed com o valor exato creditado
 */
export const tickOffCourtDay = (
  s: CareerState,
  opts: { dayIdx: number; teamPlayed: boolean; line?: CareerGame['line'] },
): CareerState => {
  if (s.phase === 'retired') return closeOffCourtOnRetirement(s);
  if (s.phase !== 'season') return s;

  const oc = offCourtOf(s);
  const season = s.league.gmLegacy.seasons;
  const m = mentorStateOf(s);
  const team = myTeamOf(s);

  const nextFamily = opts.teamPlayed
    ? clamp(round2(oc.family - FAMILY_GAME_DECAY), 0, 100)
    : oc.family;

  let moneyDelta = 0;
  const feedAdd: { day: number; text: string }[] = [];
  const remainingSponsors: ActiveSponsor[] = [];

  for (const sp of oc.activeSponsors) {
    const gamesLeft = opts.teamPlayed ? Math.max(0, sp.gamesLeft - 1) : sp.gamesLeft;
    let ptsInPeriod = sp.ptsInPeriod;
    let gamesInPeriod = sp.gamesInPeriod;
    if (opts.teamPlayed && opts.line && opts.line.min > 0) {
      ptsInPeriod += opts.line.pts;
      gamesInPeriod += 1;
    }
    let daysSincePay = sp.daysSincePay + 1;
    let totalPaid = sp.totalPaid;
    let paymentsCount = sp.paymentsCount;
    let lastPaidSeason = sp.lastPaidSeason;
    let lastPaidDay = sp.lastPaidDay;

    const alreadyPaidToday = lastPaidSeason === season && lastPaidDay === opts.dayIdx;
    // O contrato fecha no meio de uma semana: o último pagamento é proporcional aos dias.
    if (!alreadyPaidToday && (daysSincePay >= SPONSOR_PAY_DAYS || gamesLeft <= 0)) {
      const share = Math.min(1, daysSincePay / SPONSOR_PAY_DAYS);
      const brand = sponsorBrandById(sp.brandId);
      const brandName = brand?.name ?? sp.brandId;
      let payout = sp.weeklyPay;
      let reason = 'garantido';
      if (sp.mode === 'performance') {
        const weekAvg = gamesInPeriod > 0 ? ptsInPeriod / gamesInPeriod : 0;
        const hit = weekAvg >= sp.targetPpg;
        payout = performancePay(sp.weeklyPay, hit);
        reason = hit
          ? `meta de ${sp.targetPpg} pts batida, 1,6x`
          : `abaixo da meta de ${sp.targetPpg} pts, 0,5x`;
      }
      if (share < 1) {
        payout = Math.round((payout * share) / 1_000) * 1_000;
        reason += `, acerto de ${daysSincePay} ${daysSincePay === 1 ? 'dia' : 'dias'}`;
      }
      moneyDelta += payout;
      totalPaid += payout;
      paymentsCount += 1;
      daysSincePay = 0;
      ptsInPeriod = 0;
      gamesInPeriod = 0;
      lastPaidSeason = season;
      lastPaidDay = opts.dayIdx;
      feedAdd.push({
        day: opts.dayIdx,
        text: `Patrocínio ${brandName}: +${formatExactUsd(payout)} (${reason}).`,
      });
    }

    if (gamesLeft <= 0) {
      const brand = sponsorBrandById(sp.brandId);
      feedAdd.push({
        day: opts.dayIdx,
        text: `Patrocínio ${brand?.name ?? sp.brandId} encerrado após ${sp.gamesTotal} jogos.`,
      });
    } else {
      remainingSponsors.push({
        ...sp,
        gamesLeft,
        daysSincePay,
        ptsInPeriod,
        gamesInPeriod,
        totalPaid,
        paymentsCount,
        lastPaidSeason,
        lastPaidDay,
      });
    }
  }

  const mentorNeedsSync = m.reset || (!!oc.mentorId && !m.mentor);
  if (!opts.teamPlayed && oc.activeSponsors.length === 0 && !mentorNeedsSync) {
    return s;
  }

  const nextOffCourt: CareerOffCourtState = {
    ...oc,
    family: nextFamily,
    mentor: mentorNeedsSync ? DEFAULT_MENTOR : oc.mentor,
    mentorVisits: mentorNeedsSync ? 0 : oc.mentorVisits,
    mentorId: mentorNeedsSync ? undefined : oc.mentorId,
    mentorTeamId: mentorNeedsSync ? team?.id : oc.mentorTeamId,
    activeSponsors: remainingSponsors,
  };

  const nextMoney = moneyDelta > 0 ? moneyOf(s) + moneyDelta : s.money;
  const nextFeed = feedAdd.length > 0
    ? [...feedAdd.reverse(), ...s.feed].slice(0, 40)
    : s.feed;

  return {
    ...s,
    money: nextMoney,
    offCourt: nextOffCourt,
    feed: nextFeed,
  };
};
