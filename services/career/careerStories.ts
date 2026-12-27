// Minha Carreira, etapa 3: motor das histórias com decisão, fama, dinheiro
// fora do contrato e promessas conferidas em jogo real (puro, sem React).
//
// Regras centrais:
//   - Tudo é dado: títulos, textos (função do estado), condições e escolhas.
//   - O que a tela mostra (effectBadgesOf) sai estritamente dos `effects`,
//     `risk` e `promise` já ajustados (incluindo x1,25 de imprensa para
//     filho de ex-jogador) — nunca texto paralelo desconectado do estado.
//   - Sorteio 100% determinístico a partir do estado (meId + temporada + dia):
//     recarregar o save produz exatamente a mesma história e o mesmo risco.
//   - Cadência: 1 história pendente por vez, a cada 6 a 9 jogos do time
//     (9 a 13 por temporada), nunca no mesmo dia de uma coletiva nova.
//   - Promessas conferidas em simDay contra a linha real; lesão não cobra.
import type { Player, Team } from '../../types';
import { getPlayerAttributes, getTeamNickname, playerLastName } from '../../constants';
import { getRotationWeights } from '../simulationService';
import { seasonGamesOf, sortStandings } from '../scheduleService';
import type { CareerGame, CareerState } from './careerTypes';
import { initialFameForOrigin, pressLossMultiplier } from './careerOrigin';
import { relationsOf } from './careerLife';
import { roleOf } from './careerTrust';
import { createStoryCatalog } from './careerStoryCatalog';

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

export interface StoryEffects {
  trust?: number;
  locker?: number;
  front?: number;
  /** Fôlego delta (+10 recupera desgaste, -10 aumenta load em 10). */
  stamina?: number;
  devPoints?: number;
  fame?: number;
  /** Dólares fora do contrato (+ ganha, - gasta). */
  money?: number;
}

export type PromiseKind =
  | 'pts_next'
  | 'ast_next'
  | 'reb_next'
  | 'win_next'
  | 'pts_streak'
  | 'ast_streak';

export interface StoryPromiseSpec {
  kind: PromiseKind;
  label: string;
  target: number;
  gamesNeeded: number;
  opponentId?: string;
  reward: StoryEffects;
  penalty: StoryEffects;
}

export interface StoryPromise extends StoryPromiseSpec {
  id: string;
  gamesDone: number;
  createdDay: number;
  teamId: string;
}

export interface StoryRisk {
  /** Chance real em (0, 1). */
  chance: number;
  /** Rótulo curto exibido em "Risco (XX%): ...". */
  label: string;
  effects: StoryEffects;
  outcome: string;
  flag?: { key: string; value: string | number | boolean };
  /** Se verdadeiro e o risco bater, cancela o capítulo seguinte desta escolha. */
  cancelNext?: boolean;
}

export interface StoryNext {
  storyId: string;
  waitDays: number;
  teamBound?: boolean;
}

export interface StoryChoiceDraft {
  id: string;
  label: string;
  effects: StoryEffects;
  outcome: string;
  fallback?: boolean;
  next?: StoryNext;
  flag?: { key: string; value: string | number | boolean };
  promise?: StoryPromiseSpec;
  risk?: StoryRisk;
  /** Nota factual sobre consequência de arco (quando ligada a flag/next). */
  arcNote?: { text: string; tone: 'good' | 'bad' | 'warn' };
}

export interface ResolvedStoryChoice extends StoryChoiceDraft {
  /** Efeitos já com multiplicador de imprensa aplicado (se isPress). */
  effects: StoryEffects;
}

export interface StoryTemplate {
  id: string;
  arc?: string;
  chapter?: number;
  /** Histórias de imprensa aplicam perda x1,25 para filho de ex-jogador. */
  isPress?: boolean;
  /** Histórias ligadas ao time atual somem se o jogador for trocado. */
  teamBound?: boolean;
  eyebrow?: (s: CareerState) => string;
  title: string | ((s: CareerState) => string);
  text: (s: CareerState) => string;
  when: (s: CareerState) => boolean;
  choices: (s: CareerState) => StoryChoiceDraft[];
}

export interface ActiveStory {
  id: string;
  arc?: string;
  chapter?: number;
  isPress?: boolean;
  teamBound?: boolean;
  teamId?: string;
  day: number;
  eyebrow: string;
  title: string;
  text: string;
  choices: ResolvedStoryChoice[];
  fallbackId: string;
}

export interface QueuedChapter {
  storyId: string;
  arc: string;
  dueDay: number;
  teamBound?: boolean;
  teamId?: string;
}

export interface StoryMemory {
  /** Próximo jogo do time (s.games.length) em que pode surgir história. */
  nextDueGame: number;
  lastStoryDay: number;
  /** Jogo do time em que nasceu a última história nesta temporada. */
  lastStoryGame?: number;
  /** Arcos já iniciados/concluídos (não repetem na carreira). */
  completedArcs: string[];
  /** Última temporada (s.seasons.length) em que cada avulsa apareceu. */
  usedOneShots: { [storyId: string]: number };
  /** Bandeiras deixadas por escolhas anteriores. */
  flags: { [key: string]: string | number | boolean };
  /** Capítulos seguintes na fila. */
  queued: QueuedChapter[];
  /** Quantas histórias já nasceram nesta temporada. */
  seenThisSeason: number;
}

export interface StoryEffectBadge {
  text: string;
  tone: 'good' | 'bad' | 'warn' | 'gold';
}

export interface StatChange {
  key: keyof StoryEffects;
  label: string;
  before: number;
  after: number;
  delta: number;
  unit: 'plain' | 'pct' | 'usd';
}

export interface StoryResolution {
  storyId: string;
  title: string;
  choiceId: string;
  choiceLabel: string;
  outcome: string;
  riskTriggered: boolean;
  riskOutcome?: string;
  changes: StatChange[];
  promiseCreated?: StoryPromise;
}

/* ------------------------------------------------------------------ */
/* Core pure helpers                                                   */
/* ------------------------------------------------------------------ */

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const round1 = (v: number) => Math.round(v * 10) / 10;

export const myTeamOf = (s: CareerState): Team | undefined =>
  s.league.teams.find((t) => t.roster.includes(s.meId));

export const meOf = (s: CareerState): Player | undefined =>
  s.league.players[s.meId] ?? s.prospect;

export const fameOf = (s: CareerState): number =>
  clamp(s.fame ?? initialFameForOrigin(s.creation.origin), 0, 100);

export const moneyOf = (s: CareerState): number =>
  Math.max(0, Math.round(s.money ?? 0));

/** Fôlego (0-100) = 100 - player.load. */
export const staminaOf = (s: CareerState): number =>
  clamp(Math.round(100 - (s.league.players[s.meId]?.load ?? 0)), 0, 100);

/** Ano-calendário do início da temporada atual (ex.: 2026 em 2026-27; 1985 em 1985-86). */
export const currentYearOf = (s: CareerState): number =>
  (s.startYear ?? 2025) + s.league.gmLegacy.seasons;

/** Valor de patrocínio escalado pela fama (fama 15 = 1,0x; fama 30 = 1,3x; fama 65 = 2,0x). */
export const sponsorPay = (s: CareerState, base: number): number =>
  Math.max(10_000, Math.round((base * (0.7 + fameOf(s) / 50)) / 10_000) * 10_000);

/** Formata valor em dólares de forma curta e legível em pt-BR. */
export const formatUsdShort = (usd: number): string => {
  const abs = Math.abs(usd);
  if (abs >= 1_000_000) {
    const m = abs / 1_000_000;
    const txt = m % 1 === 0 ? `${m.toFixed(0)}M` : `${m.toFixed(1).replace('.', ',')}M`;
    return `$${txt}`;
  }
  if (abs >= 1_000) return `$${Math.round(abs / 1_000)} mil`;
  return `$${Math.round(abs)}`;
};

/** Semente determinística baseada no estado: jogador + temporada + dia. */
export const storySeed = (s: CareerState, salt = ''): number => {
  const key = `${s.meId}|${s.league.gmLegacy.seasons}|${s.league.gamesPlayed}|${salt}`;
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return h >>> 0;
};

/** PRNG determinístico (mulberry32) sem tocar em Math.random. */
export const storyRng = (s: CareerState, salt = ''): (() => number) => {
  let a = storySeed(s, salt);
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

export const nextGameOf = (s: CareerState) => {
  const t = myTeamOf(s);
  if (!t || s.league.status !== 'active') return null;
  const g = s.league.schedule.find((x) => !x.played && (x.homeTeamId === t.id || x.awayTeamId === t.id));
  if (!g) return null;
  const home = g.homeTeamId === t.id;
  return { day: g.day, home, opponentId: home ? g.awayTeamId : g.homeTeamId };
};

export const nextOpponentOf = (s: CareerState): Team | undefined => {
  const ng = nextGameOf(s);
  return ng ? s.league.teams.find((t) => t.id === ng.opponentId) : undefined;
};

export const standingOf = (s: CareerState): number => {
  const t = myTeamOf(s);
  if (!t) return 0;
  const conf = s.league.teams.filter((x) => x.conference === t.conference);
  return sortStandings(conf, s.league.schedule).findIndex((x) => x.id === t.id) + 1;
};

/** Veterano real do elenco com 32+ anos (mantém o mesmo se já escolhido no arco). */
export const findVeteranMentor = (s: CareerState): Player | undefined => {
  const t = myTeamOf(s);
  if (!t) return undefined;
  const savedId = s.stories?.flags?.mentor_id;
  if (typeof savedId === 'string' && t.roster.includes(savedId)) {
    const saved = s.league.players[savedId];
    if (saved && saved.age >= 32) return saved;
  }
  return t.roster
    .filter((id) => id !== s.meId)
    .map((id) => s.league.players[id])
    .filter((p): p is Player => !!p && !p.retired && p.age >= 32)
    .sort((a, b) => b.ovr - a.ovr || b.age - a.age)[0];
};

/** Rival de draft real: escolha próxima da sua na mesma classe (ou salvo na flag). */
export const findDraftRival = (
  s: CareerState,
): { player: Player; pick: number; team?: Team } | undefined => {
  const savedId = s.stories?.flags?.rival_id;
  if (typeof savedId === 'string') {
    const p = s.league.players[savedId];
    const dn = s.draftNight?.find((x) => x.playerId === savedId);
    if (p && !p.retired && dn) {
      const team = s.league.teams.find((t) => t.roster.includes(p.id));
      return { player: p, pick: dn.pick, team };
    }
  }
  const picks = s.draftNight;
  if (!picks?.length) return undefined;
  const myPick = s.draft?.pick ?? 30;
  const candidates = picks
    .filter((x) => x.playerId !== s.meId)
    .map((x) => ({ x, p: s.league.players[x.playerId], dist: Math.abs(x.pick - myPick) }))
    .filter((c): c is { x: NonNullable<CareerState['draftNight']>[number]; p: Player; dist: number } =>
      !!c.p && !c.p.retired && c.dist <= 6)
    .sort((a, b) => a.dist - b.dist || b.p.ovr - a.p.ovr);
  const best = candidates[0];
  if (!best) return undefined;
  const team = s.league.teams.find((t) => t.roster.includes(best.p.id));
  return { player: best.p, pick: best.x.pick, team };
};

/** Ex-time real (via troca, agência livre ou temporada anterior). */
export const formerTeamIdOf = (s: CareerState): string | undefined => {
  const cur = myTeamOf(s)?.id;
  const cand = s.formerTeamId ?? s.league.players[s.meId]?.formerTeam?.teamId;
  if (cand && cand !== cur) return cand;
  const prevSeason = [...s.seasons].reverse().find((x) => x.teamId !== cur);
  return prevSeason?.teamId;
};

/** Meta realista de promessa (perto de 45% a 60% de chance, baseada na média real). */
export const promiseTargetFor = (s: CareerState, kind: PromiseKind): number => {
  const p = meOf(s);
  const st = p?.seasonStats;
  const rank = roleOf(s).rank;
  const hasReal = !!st && st.gp >= 3;
  const estPts = hasReal ? st.ppg : [21, 15, 11, 8, 6][clamp(rank, 0, 4)];
  const estAst = hasReal ? st.apg : [5.5, 3.8, 2.8, 2.0, 1.5][clamp(rank, 0, 4)];
  const estReb = hasReal ? st.rpg : [6.5, 5.0, 4.0, 3.2, 2.5][clamp(rank, 0, 4)];

  switch (kind) {
    case 'pts_next':
      return Math.max(6, Math.round(estPts * 1.04));
    case 'ast_next':
      return Math.max(3, Math.round(estAst * 1.05));
    case 'reb_next':
      return Math.max(4, Math.round(estReb * 1.05));
    case 'pts_streak':
      return Math.max(5, Math.floor(estPts * 0.82));
    case 'ast_streak':
      return Math.max(2, Math.floor(estAst * 0.74));
    case 'win_next':
      return 1;
  }
};

export interface StoryHelpers {
  myTeamOf: typeof myTeamOf;
  meOf: typeof meOf;
  fameOf: typeof fameOf;
  moneyOf: typeof moneyOf;
  staminaOf: typeof staminaOf;
  currentYearOf: typeof currentYearOf;
  sponsorPay: typeof sponsorPay;
  formatUsdShort: typeof formatUsdShort;
  nextGameOf: typeof nextGameOf;
  nextOpponentOf: typeof nextOpponentOf;
  standingOf: typeof standingOf;
  findVeteranMentor: typeof findVeteranMentor;
  findDraftRival: typeof findDraftRival;
  formerTeamIdOf: typeof formerTeamIdOf;
  promiseTargetFor: typeof promiseTargetFor;
}

const HELPERS: StoryHelpers = {
  myTeamOf,
  meOf,
  fameOf,
  moneyOf,
  staminaOf,
  currentYearOf,
  sponsorPay,
  formatUsdShort,
  nextGameOf,
  nextOpponentOf,
  standingOf,
  findVeteranMentor,
  findDraftRival,
  formerTeamIdOf,
  promiseTargetFor,
};

/** Catálogo completo de histórias (~38: 4 arcos de origem, 4 universais, 14 avulsas). */
export const STORY_CATALOG: readonly StoryTemplate[] = createStoryCatalog(HELPERS);

export const storyTemplateById = (id: string): StoryTemplate | undefined =>
  STORY_CATALOG.find((t) => t.id === id);

/* ------------------------------------------------------------------ */
/* Resolving & formatting effects (single source of truth)             */
/* ------------------------------------------------------------------ */

const scalePressEffects = (eff: StoryEffects, mult: number): StoryEffects => {
  if (mult === 1) return { ...eff };
  const scale = (v: number | undefined) => (v !== undefined && v < 0 ? round1(v * mult) : v);
  return {
    ...eff,
    trust: scale(eff.trust),
    locker: scale(eff.locker),
    front: scale(eff.front),
    fame: scale(eff.fame),
  };
};

const sanitizeMoneyEffect = (eff: StoryEffects, availableMoney: number): StoryEffects => {
  if (eff.money !== undefined && eff.money < 0 && availableMoney < -eff.money) {
    // Nunca mostra um gasto maior que o saldo real.
    return { ...eff, money: availableMoney > 0 ? -availableMoney : undefined };
  }
  return eff;
};

/** Instancia um template para o estado atual, já com multiplicador de imprensa aplicado. */
export const instantiateStory = (tpl: StoryTemplate, s: CareerState): ActiveStory => {
  const lossMult = tpl.isPress ? pressLossMultiplier(s.creation.origin) : 1;
  const availMoney = moneyOf(s);
  const rawChoices = tpl.choices(s);
  const choices: ResolvedStoryChoice[] = rawChoices.map((c) => {
    const effects = sanitizeMoneyEffect(scalePressEffects(c.effects, lossMult), availMoney);
    const risk = c.risk
      ? { ...c.risk, effects: sanitizeMoneyEffect(scalePressEffects(c.risk.effects, lossMult), Math.max(0, availMoney + (effects.money ?? 0))) }
      : undefined;
    const promise = c.promise
      ? { ...c.promise, penalty: scalePressEffects(c.promise.penalty, lossMult) }
      : undefined;
    return { ...c, effects, risk, promise };
  });
  const fb = choices.find((c) => c.fallback) ?? choices[choices.length - 1];
  const title = typeof tpl.title === 'function' ? tpl.title(s) : tpl.title;
  const eyebrow = tpl.eyebrow
    ? tpl.eyebrow(s)
    : tpl.chapter
      ? `Capítulo ${tpl.chapter}`
      : 'História da temporada';
  return {
    id: tpl.id,
    arc: tpl.arc,
    chapter: tpl.chapter,
    isPress: tpl.isPress,
    teamBound: tpl.teamBound,
    teamId: myTeamOf(s)?.id,
    day: s.league.gamesPlayed,
    eyebrow,
    title,
    text: tpl.text(s),
    choices,
    fallbackId: fb.id,
  };
};

const fmtDeltaNum = (v: number) => (Number.isInteger(v) ? `${Math.abs(v)}` : Math.abs(v).toFixed(1).replace('.', ','));

/** Rótulos de efeito exibidos na tela: gerados APENAS a partir dos efeitos reais. */
export const effectBadgesOf = (choice: ResolvedStoryChoice): StoryEffectBadge[] => {
  const out: StoryEffectBadge[] = [];
  const e = choice.effects;
  const pushNum = (val: number | undefined, label: string, isUsd = false) => {
    if (!val) return;
    const pos = val > 0;
    const sign = pos ? '+' : '−';
    const text = isUsd ? `${sign} ${formatUsdShort(val)}` : `${sign}${fmtDeltaNum(val)} ${label}`;
    out.push({ text, tone: pos ? 'good' : 'bad' });
  };
  pushNum(e.money, '', true);
  pushNum(e.devPoints, 'Evolução');
  pushNum(e.fame, 'Fama');
  pushNum(e.trust, 'Técnico');
  pushNum(e.locker, 'Vestiário');
  pushNum(e.front, 'Diretoria');
  pushNum(e.stamina, 'Fôlego');
  if (choice.promise) {
    out.push({ text: `Promessa: ${choice.promise.label}`, tone: 'gold' });
  }
  if (choice.risk) {
    const pct = Math.round(choice.risk.chance * 100);
    out.push({ text: `Risco (${pct}%): ${choice.risk.label}`, tone: 'warn' });
  }
  if (choice.arcNote) {
    out.push({ text: choice.arcNote.text, tone: choice.arcNote.tone });
  }
  return out;
};

const STAT_META: { key: keyof StoryEffects; label: string; unit: StatChange['unit'] }[] = [
  { key: 'trust', label: 'Técnico', unit: 'plain' },
  { key: 'locker', label: 'Vestiário', unit: 'plain' },
  { key: 'front', label: 'Diretoria', unit: 'plain' },
  { key: 'stamina', label: 'Fôlego', unit: 'pct' },
  { key: 'devPoints', label: 'Evolução', unit: 'plain' },
  { key: 'fame', label: 'Fama', unit: 'plain' },
  { key: 'money', label: 'Fora da quadra', unit: 'usd' },
];

const snapshotStats = (s: CareerState): Record<keyof StoryEffects, number> => {
  const r = relationsOf(s);
  return {
    trust: round1(s.trust),
    locker: round1(r.locker),
    front: round1(r.front),
    stamina: staminaOf(s),
    devPoints: s.devPoints,
    fame: round1(fameOf(s)),
    money: moneyOf(s),
  };
};

/** Aplica efeitos reais no estado (nunca cria lesão). */
export const applyStoryEffects = (
  s: CareerState,
  eff: StoryEffects,
): { state: CareerState; changes: StatChange[] } => {
  const before = snapshotStats(s);
  const r = relationsOf(s);
  const p = s.league.players[s.meId];

  const nextTrust = eff.trust ? clamp(round1(s.trust + eff.trust), 0, 100) : s.trust;
  const nextLocker = eff.locker ? clamp(round1(r.locker + eff.locker), 0, 100) : r.locker;
  const nextFront = eff.front ? clamp(round1(r.front + eff.front), 0, 100) : r.front;
  const nextDev = eff.devPoints ? Math.max(0, s.devPoints + eff.devPoints) : s.devPoints;
  const nextFame = eff.fame ? clamp(round1(fameOf(s) + eff.fame), 0, 100) : fameOf(s);
  const nextMoney = eff.money ? Math.max(0, Math.round(moneyOf(s) + eff.money)) : moneyOf(s);

  let league = s.league;
  if (eff.stamina && p) {
    const nextLoad = clamp(Math.round((p.load ?? 0) - eff.stamina), 0, 100);
    league = {
      ...league,
      players: { ...league.players, [s.meId]: { ...p, load: nextLoad } },
    };
  }

  const next: CareerState = {
    ...s,
    league,
    trust: nextTrust,
    relations: { locker: nextLocker, front: nextFront },
    devPoints: nextDev,
    fame: nextFame,
    money: nextMoney,
  };

  const after = snapshotStats(next);
  const changes: StatChange[] = [];
  for (const m of STAT_META) {
    const d = round1(after[m.key] - before[m.key]);
    if (d !== 0) {
      changes.push({ key: m.key, label: m.label, before: before[m.key], after: after[m.key], delta: d, unit: m.unit });
    }
  }
  return { state: next, changes };
};

/* ------------------------------------------------------------------ */
/* Story memory & cadence (9-13 per season, gap 6-9 games)             */
/* ------------------------------------------------------------------ */

export const emptyStoryMemory = (startGame = 0, rng?: () => number): StoryMemory => {
  const r = rng ? rng() : 0.4;
  return {
    nextDueGame: startGame + 6 + Math.floor(r * 2), // 6 or 7 games in
    lastStoryDay: 0,
    lastStoryGame: startGame,
    completedArcs: [],
    usedOneShots: {},
    flags: {},
    queued: [],
    seenThisSeason: 0,
  };
};

export const storyMemoryOf = (s: CareerState): StoryMemory =>
  s.stories ?? emptyStoryMemory(s.games.length, storyRng(s, 'init_mem'));

/** Reseta contagem da temporada ao começar um novo ano, mantendo arcos e histórico. */
export const resetStoriesForNewSeason = (s: CareerState): CareerState => {
  const prev = s.stories;
  const rng = storyRng(s, 'new_season');
  const firstGap = 6 + Math.floor(rng() * 2); // 6 or 7
  const mem: StoryMemory = prev
    ? {
        ...prev,
        nextDueGame: firstGap,
        lastStoryDay: 0,
        lastStoryGame: 0,
        seenThisSeason: 0,
        // Capítulos na fila que atravessam o verão viram elegíveis logo no começo.
        queued: prev.queued
          .filter((q) => !q.teamBound || q.teamId === myTeamOf(s)?.id)
          .map((q) => ({ ...q, dueDay: Math.min(q.dueDay, 8) })),
      }
    : emptyStoryMemory(0, rng);
  return { ...s, story: undefined, stories: mem, promises: [] };
};

/** Avulsas genéricas que servem em qualquer elenco (válvula de segurança após 9 jogos sem história). */
const ALWAYS_READY_ONESHOTS = ['os_extra_workout', 'os_rumor', 'os_road_trip', 'os_home_crowd', 'os_film_night'] as const;

/**
 * Chamado em simDay após um jogo do time (e depois de tickPress).
 * Nunca nasce em pré-draft, draft, playoffs, verão, nos últimos 2 jogos da
 * temporada regular nem no mesmo dia de uma coletiva nova.
 */
export const tickStory = (s: CareerState): CareerState => {
  if (s.phase !== 'season' || s.league.status !== 'active') return s;
  if (s.story) return s;
  const day = s.league.gamesPlayed;
  // Nunca no mesmo dia de uma coletiva nova.
  if (s.press && s.press.day === day) return s;

  const teamGames = s.games.length;
  const totalGames = seasonGamesOf(s.league.schedule);
  // Sem história nos últimos 2 jogos da temporada regular.
  if (teamGames > totalGames - 2) return s;

  const rng = storyRng(s, 'tick');
  // Save antigo no meio da temporada: inicializa a partir de agora, sem retroativo.
  if (!s.stories) {
    const gap = 6 + Math.floor(rng() * 3);
    return { ...s, stories: emptyStoryMemory(teamGames - 6 + gap, rng) };
  }

  const mem = s.stories;
  if (mem.seenThisSeason >= 13) return s;
  if (teamGames < mem.nextDueGame) return s;

  let picked = pickNextStoryTemplate(s, mem, rng);
  // Se passaram 9 jogos sem história elegível, usa uma avulsa que sirva sempre para garantir o mínimo de 9.
  if (!picked && teamGames - (mem.lastStoryGame ?? 0) >= 9) {
    const candidates = ALWAYS_READY_ONESHOTS
      .map((id) => storyTemplateById(id))
      .filter((t): t is StoryTemplate => !!t && t.when(s))
      .sort((a, b) => (mem.usedOneShots[a.id] ?? -99) - (mem.usedOneShots[b.id] ?? -99));
    if (candidates.length) picked = { tpl: candidates[0], fromQueue: false };
  }
  if (!picked) {
    return { ...s, stories: { ...mem, nextDueGame: teamGames + 1 } };
  }

  const active = instantiateStory(picked.tpl, s);
  // Próxima em 6 a 9 jogos do time, respeitando a janela útil (até jogo totalGames - 2).
  const windowLeft = Math.max(0, (totalGames - 2) - teamGames);
  const needMore = Math.max(0, 9 - (mem.seenThisSeason + 1));
  let step = 6 + Math.floor(rng() * 4); // 6, 7, 8, ou 9
  // Protege o piso de 9 por temporada dentro da janela útil (com folga de 1 jogo para coletiva).
  if (needMore > 0 && windowLeft > 0 && step * needMore > windowLeft - 1) {
    step = Math.max(6, Math.min(step, Math.floor(Math.max(6, windowLeft - 1) / needMore)));
  }

  const completedArcs = picked.tpl.arc && !mem.completedArcs.includes(picked.tpl.arc)
    ? [...mem.completedArcs, picked.tpl.arc]
    : mem.completedArcs;
  const usedOneShots = !picked.tpl.arc
    ? { ...mem.usedOneShots, [picked.tpl.id]: s.seasons.length }
    : mem.usedOneShots;
  const queued = picked.fromQueue
    ? mem.queued.filter((q) => q.storyId !== picked.tpl.id)
    : mem.queued;

  // Persiste mentor/rival escolhidos no capítulo 1 para os capítulos seguintes.
  const flags = { ...mem.flags };
  if (picked.tpl.arc === 'mentor' && picked.tpl.chapter === 1) {
    const v = findVeteranMentor(s);
    if (v) flags.mentor_id = v.id;
  }
  if (picked.tpl.arc === 'rival' && picked.tpl.chapter === 1) {
    const r = findDraftRival(s);
    if (r) flags.rival_id = r.player.id;
  }

  return {
    ...s,
    story: active,
    stories: {
      ...mem,
      nextDueGame: teamGames + step,
      lastStoryDay: day,
      lastStoryGame: teamGames,
      completedArcs,
      usedOneShots,
      flags,
      queued,
      seenThisSeason: mem.seenThisSeason + 1,
    },
  };
};

const pickNextStoryTemplate = (
  s: CareerState,
  mem: StoryMemory,
  rng: () => number,
): { tpl: StoryTemplate; fromQueue: boolean } | null => {
  const day = s.league.gamesPlayed;
  const seasonIdx = s.seasons.length;

  // 1. Capítulos na fila cujo tempo de espera já passou têm prioridade.
  const dueQueue = mem.queued.filter((q) => day >= q.dueDay);
  for (const q of dueQueue) {
    const tpl = storyTemplateById(q.storyId);
    if (tpl && tpl.when(s)) return { tpl, fromQueue: true };
  }

  // 2. Candidatas novas: capítulos 1 de arcos ainda não vividos + avulsas fora do cooldown de 2 temporadas.
  const newArcs: StoryTemplate[] = [];
  const oneShots: StoryTemplate[] = [];
  for (const tpl of STORY_CATALOG) {
    if (tpl.arc) {
      if (tpl.chapter !== 1) continue;
      if (mem.completedArcs.includes(tpl.arc)) continue;
      if (tpl.when(s)) newArcs.push(tpl);
    } else {
      const last = mem.usedOneShots[tpl.id];
      if (last !== undefined && seasonIdx - last < 2) continue;
      if (tpl.when(s)) oneShots.push(tpl);
    }
  }

  // Equilibra arcos e avulsas: dá leve preferência ao arco da origem se ainda não começou,
  // e espalha os demais arcos ao longo das temporadas.
  const originArc = newArcs.find((t) => t.arc === s.creation.origin);
  if (originArc && mem.seenThisSeason >= 1 && rng() < 0.6) {
    return { tpl: originArc, fromQueue: false };
  }

  // Limita novos arcos iniciados por temporada para espalhar arcos nos 3 anos (salvo se não houver avulsas).
  const arcsStartedTarget = Math.min(5, (seasonIdx + 1) * 2 + 1);
  const allowNewArc = mem.completedArcs.length < arcsStartedTarget || oneShots.length === 0;
  const pickArc = allowNewArc && newArcs.length > 0 && (oneShots.length === 0 || rng() < 0.42);
  const pool = pickArc ? newArcs : oneShots.length > 0 ? oneShots : newArcs;
  if (!pool.length) return null;
  return { tpl: pool[Math.floor(rng() * pool.length)], fromQueue: false };
};

/* ------------------------------------------------------------------ */
/* Resolving a choice & fallback                                       */
/* ------------------------------------------------------------------ */

export const chooseStoryOption = (
  s: CareerState,
  choiceId: string,
  rng?: () => number,
): { state: CareerState; result: StoryResolution } => {
  const story = s.story;
  if (!story) {
    return {
      state: s,
      result: { storyId: '', title: '', choiceId, choiceLabel: '', outcome: '', riskTriggered: false, changes: [] },
    };
  }
  const choice = story.choices.find((c) => c.id === choiceId)
    ?? story.choices.find((c) => c.id === story.fallbackId)
    ?? story.choices[0];

  const before = snapshotStats(s);
  let next = applyStoryEffects(s, choice.effects).state;
  const mem = storyMemoryOf(next);
  const flags = { ...mem.flags };
  if (choice.flag) flags[choice.flag.key] = choice.flag.value;

  let riskTriggered = false;
  let riskOutcome: string | undefined;
  let cancelNext = false;
  if (choice.risk) {
    const roll = (rng ?? storyRng(s, `risk:${story.id}:${choice.id}`))();
    if (roll < choice.risk.chance) {
      riskTriggered = true;
      riskOutcome = choice.risk.outcome;
      next = applyStoryEffects(next, choice.risk.effects).state;
      if (choice.risk.flag) flags[choice.risk.flag.key] = choice.risk.flag.value;
      if (choice.risk.cancelNext) cancelNext = true;
    }
  }

  let queued = [...mem.queued];
  if (choice.next && !cancelNext && story.arc) {
    queued = [
      ...queued.filter((q) => q.storyId !== choice.next!.storyId),
      {
        storyId: choice.next.storyId,
        arc: story.arc,
        dueDay: s.league.gamesPlayed + choice.next.waitDays,
        teamBound: choice.next.teamBound,
        teamId: myTeamOf(next)?.id,
      },
    ];
  }

  let promiseCreated: StoryPromise | undefined;
  let promises = [...(next.promises ?? [])];
  if (choice.promise) {
    promiseCreated = {
      ...choice.promise,
      id: `${story.id}_${choice.id}_${s.league.gamesPlayed}`,
      gamesDone: 0,
      createdDay: s.league.gamesPlayed,
      teamId: myTeamOf(next)?.id ?? '',
    };
    promises = [...promises, promiseCreated];
  }

  const after = snapshotStats(next);
  const changes: StatChange[] = [];
  for (const m of STAT_META) {
    const d = round1(after[m.key] - before[m.key]);
    if (d !== 0) {
      changes.push({ key: m.key, label: m.label, before: before[m.key], after: after[m.key], delta: d, unit: m.unit });
    }
  }

  const feedText = riskTriggered && riskOutcome
    ? `${story.title}: ${choice.outcome} ${riskOutcome}`
    : `${story.title}: ${choice.outcome}`;

  next = {
    ...next,
    story: undefined,
    stories: { ...mem, flags, queued },
    promises,
    feed: [{ day: s.league.gamesPlayed, text: feedText }, ...next.feed].slice(0, 40),
  };

  return {
    state: next,
    result: {
      storyId: story.id,
      title: story.title,
      choiceId: choice.id,
      choiceLabel: choice.label,
      outcome: choice.outcome,
      riskTriggered,
      riskOutcome,
      changes,
      promiseCreated,
    },
  };
};

/** Resolve uma história pendente pela escolha mais segura (`fallback`), registrando no feed. */
export const resolveStoryFallback = (s: CareerState, rng?: () => number): CareerState => {
  if (!s.story) return s;
  return chooseStoryOption(s, s.story.fallbackId, rng).state;
};

/* ------------------------------------------------------------------ */
/* Trade & team change handling                                        */
/* ------------------------------------------------------------------ */

/**
 * Chamado quando o jogador muda de time (troca em simDay, requestTrade ou
 * agência livre): limpa história pendente ligada ao time anterior e mantém
 * capítulos na fila apenas se ainda fizerem sentido.
 */
export const onTeamChanged = (s: CareerState, oldTeamId: string, newTeamId: string): CareerState => {
  if (!oldTeamId || oldTeamId === newTeamId) return s;
  const story = s.story?.teamBound ? undefined : s.story;
  const stories = s.stories
    ? {
        ...s.stories,
        queued: s.stories.queued.filter((q) => !q.teamBound || q.teamId === newTeamId),
      }
    : s.stories;
  // Promessas de vitória do time antigo deixam de valer com a troca.
  const promises = (s.promises ?? []).filter((pr) => !(pr.kind === 'win_next' && pr.teamId === oldTeamId));
  return {
    ...s,
    story,
    stories,
    promises,
    formerTeamId: oldTeamId,
  };
};

/* ------------------------------------------------------------------ */
/* Promises checked against real game results                          */
/* ------------------------------------------------------------------ */

/**
 * Confere promessas ativas após um jogo real do seu time.
 * Quem não jogou por lesão NÃO é cobrado: a promessa espera.
 */
export const checkPromisesAfterGame = (
  s: CareerState,
  g: CareerGame,
  injured: boolean,
): CareerState => {
  const list = s.promises;
  if (!list?.length) return s;
  // Lesionado e não entrou em quadra: nenhuma promessa é cobrada.
  if (injured && (!g.line || g.line.min === 0)) return s;

  let next = s;
  const remaining: StoryPromise[] = [];
  const feed = [...s.feed];

  for (const pr of list) {
    // Promessa contra adversário específico espera esse jogo (ou expira sem cobrar se já passou lesionado).
    if (pr.opponentId && pr.opponentId !== g.opponentId) {
      remaining.push(pr);
      continue;
    }

    const line = g.line;
    const won = g.teamScore > g.oppScore;
    let hit = false;
    switch (pr.kind) {
      case 'pts_next':
      case 'pts_streak':
        hit = (line?.pts ?? 0) >= pr.target;
        break;
      case 'ast_next':
      case 'ast_streak':
        hit = (line?.ast ?? 0) >= pr.target;
        break;
      case 'reb_next':
        hit = (line?.reb ?? 0) >= pr.target;
        break;
      case 'win_next':
        hit = won;
        break;
    }

    if (hit) {
      const done = pr.gamesDone + 1;
      if (done >= pr.gamesNeeded) {
        next = applyStoryEffects(next, pr.reward).state;
        feed.unshift({ day: g.day, text: `Promessa cumprida: ${pr.label}.` });
      } else {
        remaining.push({ ...pr, gamesDone: done });
      }
    } else {
      next = applyStoryEffects(next, pr.penalty).state;
      feed.unshift({ day: g.day, text: `Promessa não cumprida: ${pr.label}.` });
    }
  }

  return { ...next, promises: remaining, feed: feed.slice(0, 40) };
};

/* ------------------------------------------------------------------ */
/* Real matchup scouting for the "Hoje" screen                         */
/* ------------------------------------------------------------------ */

const POS_SHORT: Record<string, string> = {
  PG: 'armador',
  SG: 'ala-armador',
  SF: 'ala',
  PF: 'ala-pivô',
  C: 'pivô',
};

const ATTR_GOOD: Record<keyof ReturnType<typeof getPlayerAttributes>, string> = {
  shooting: 'chuta bem',
  finishing: 'ataca bem o aro',
  playmaking: 'cria bem para o time',
  perimeterD: 'marca forte no perímetro',
  interiorD: 'protege bem o garrafão',
  rebounding: 'briga forte no rebote',
  athleticism: 'corre e salta bem',
};

const ATTR_WEAK: Record<keyof ReturnType<typeof getPlayerAttributes>, string> = {
  shooting: 'sofre no chute de fora',
  finishing: 'finaliza mal no contato',
  playmaking: 'erra quando pressionado',
  perimeterD: 'defende mal o drible',
  interiorD: 'sofre perto da cesta',
  rebounding: 'cede espaço no rebote',
  athleticism: 'perde na velocidade',
};

/** Resumo real do seu marcador no próximo jogo, direto dos atributos dele. */
export const nextMatchupLine = (s: CareerState): string | null => {
  const p = meOf(s);
  const opp = nextOpponentOf(s);
  if (!p || !opp) return null;
  const rot = getRotationWeights(opp, s.league.players).ids
    .map((id) => s.league.players[id])
    .filter((x): x is Player => !!x);
  const def = rot.find((x) => x.pos === p.pos)
    ?? rot.find((x) => (x.positions ?? []).includes(p.pos))
    ?? rot[0];
  if (!def) return null;
  const attrs = getPlayerAttributes(def);
  const keys = Object.keys(attrs) as (keyof typeof attrs)[];
  const best = [...keys].sort((a, b) => attrs[b] - attrs[a])[0];
  const worst = [...keys].sort((a, b) => attrs[a] - attrs[b])[0];
  const posWord = POS_SHORT[def.pos] ?? 'marcador';
  const lastName = playerLastName(def.name);
  return `Seu duelo: ${lastName} (${posWord}) ${ATTR_GOOD[best]} e ${ATTR_WEAK[worst]}.`;
};

/** Próximo adversário formatado para a tela Hoje. */
export const nextOpponentNickname = (s: CareerState): string => {
  const opp = nextOpponentOf(s);
  return opp ? getTeamNickname(opp) : 'o adversário';
};
