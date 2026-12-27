// Minha Carreira, etapa 4: habilidades (motor puro, sem React).
//
// Três colunas em corrente (4 níveis por coluna):
//   - Arremesso (shooting): Pés plantados -> Mão quente -> Da zona morta -> Bola do jogo
//   - Ataque (média de finishing e playmaking): Primeiro passo -> Troca de mão -> No contato -> Enterrada
//   - Defesa (média de perimeterD e interiorD): Mãos rápidas -> Nos pés dele -> Toco de ajuda -> Parede
//
// Um único cálculo de bônus (computeSkillBonus) alimenta a tela de Evolução,
// o cartão de escolha, a largura da zona de execução e o sorteio do lance.
import type { Player, PlayerAttributes } from '../../types';
import { getPlayerAttributes } from '../../constants';
import type { CareerState } from './careerTypes';
import { perfectZoneWidth, type ExecutionGrade } from './momentTiming';

export type SkillColumnId = 'shooting' | 'attack' | 'defense';

export type SkillId =
  | 'feet_set'
  | 'hot_hand'
  | 'corner_specialist'
  | 'clutch_shot'
  | 'first_step'
  | 'crossover'
  | 'through_contact'
  | 'dunk_finisher'
  | 'quick_hands'
  | 'stay_in_front'
  | 'help_block'
  | 'wall';

export interface CareerSkillDef {
  id: SkillId;
  column: SkillColumnId;
  tier: 1 | 2 | 3 | 4;
  name: string;
  /** Descrição curta em pt-BR simples (sem travessão, até ~110 caracteres). */
  description: string;
  /** Habilidade anterior obrigatória na corrente (undefined no nível 1). */
  prev?: SkillId;
  /** Nota mínima da coluna: 65 / 72 / 79 / 85. */
  minRating: number;
  /** Custo em pontos de evolução: 1 / 2 / 4 / 6. */
  cost: number;
  /** Opção usada pela tela de Evolução para mostrar a zona certa real (se muda a zona). */
  previewOption?: {
    id: string;
    mine: keyof PlayerAttributes;
    base: number;
  };
  /** Nota extra quando parte do efeito não muda a zona (ex.: Enterrada em infiltração). */
  extraEffectLines?: string[];
}

export interface SkillColumnMeta {
  id: SkillColumnId;
  label: string;
  skills: SkillId[];
}

/** Teto do bônus somado de habilidades por lance. */
export const SKILL_BONUS_CAP = 0.12;

/** Notas mínimas por nível da corrente. */
export const SKILL_MIN_RATINGS = [65, 72, 79, 85] as const;

/** Custos em devPoints por nível da corrente. */
export const SKILL_COSTS = [1, 2, 4, 6] as const;

/** Opções consideradas lances de arremesso para Mão quente e Bola do jogo. */
export const SHOOTING_OPTION_IDS = new Set(['three', 'pullup', 'corner']);

/** Efeitos numéricos de cada habilidade (uma única fonte de verdade). */
export const SKILL_EFFECTS = {
  feetSet: 0.05,
  hotHand: 0.08,
  cornerSpecialist: 0.07,
  clutchShot: 0.08,
  firstStep: 0.05,
  crossoverNoTiming: 0.04,
  throughContact: 0.06,
  dunkCut: 0.07,
  quickHands: 0.05,
  stayInFront: 0.06,
  helpBlock: 0.07,
  wallMissMult: 0.5,
} as const;

export const CAREER_SKILLS: readonly CareerSkillDef[] = [
  // Arremesso
  {
    id: 'feet_set',
    column: 'shooting',
    tier: 1,
    name: 'Pés plantados',
    description: 'Três ou zona morta quando a leitura aponta esse chute: chance +5.',
    minRating: 65,
    cost: 1,
    previewOption: { id: 'three', mine: 'shooting', base: 0.43 },
  },
  {
    id: 'hot_hand',
    column: 'shooting',
    tier: 2,
    name: 'Mão quente',
    description: 'Dois arremessos certos seguidos no jogo dão chance +8 nos chutes seguintes até errar um.',
    prev: 'feet_set',
    minRating: 72,
    cost: 2,
    previewOption: { id: 'three', mine: 'shooting', base: 0.43 },
  },
  {
    id: 'corner_specialist',
    column: 'shooting',
    tier: 3,
    name: 'Da zona morta',
    description: 'Arremesso da zona morta ganha chance +7 e uma zona certa mais larga.',
    prev: 'hot_hand',
    minRating: 79,
    cost: 4,
    previewOption: { id: 'corner', mine: 'shooting', base: 0.41 },
  },
  {
    id: 'clutch_shot',
    column: 'shooting',
    tier: 4,
    name: 'Bola do jogo',
    description: 'Nos últimos 3 minutos do 4º quarto, seus arremessos ganham chance +8.',
    prev: 'corner_specialist',
    minRating: 85,
    cost: 6,
    previewOption: { id: 'three', mine: 'shooting', base: 0.43 },
  },

  // Ataque
  {
    id: 'first_step',
    column: 'attack',
    tier: 1,
    name: 'Primeiro passo',
    description: 'Infiltração ganha chance +5 e uma janela maior para cortar o marcador.',
    minRating: 65,
    cost: 1,
    previewOption: { id: 'drive', mine: 'finishing', base: 0.59 },
  },
  {
    id: 'crossover',
    column: 'attack',
    tier: 2,
    name: 'Troca de mão',
    description: '1 vez por jogo, erro de tempo na infiltração vira quase. Sem Toque, chance +4 na 1ª infiltração.',
    prev: 'first_step',
    minRating: 72,
    cost: 2,
    extraEffectLines: [
      'Com Toque: 1 erro de tempo na infiltração vale como Quase.',
      'Sem Toque: chance +4 na 1ª infiltração do jogo.',
    ],
  },
  {
    id: 'through_contact',
    column: 'attack',
    tier: 3,
    name: 'No contato',
    description: 'Jogar de costas e atacar o rebote ganham chance +6 no lance.',
    prev: 'crossover',
    minRating: 79,
    cost: 4,
    previewOption: { id: 'post', mine: 'finishing', base: 0.55 },
  },
  {
    id: 'dunk_finisher',
    column: 'attack',
    tier: 4,
    name: 'Enterrada',
    description: 'Corte para a cesta ganha chance +7. Corte ou infiltração certos terminam em enterrada.',
    prev: 'through_contact',
    minRating: 85,
    cost: 6,
    previewOption: { id: 'cut', mine: 'athleticism', base: 0.53 },
    extraEffectLines: ['Infiltração certa: termina em enterrada (zona igual).'],
  },

  // Defesa
  {
    id: 'quick_hands',
    column: 'defense',
    tier: 1,
    name: 'Mãos rápidas',
    description: 'Antecipar o passe ganha chance +5 para roubar a bola.',
    minRating: 65,
    cost: 1,
    previewOption: { id: 'deny', mine: 'perimeterD', base: 0.33 },
  },
  {
    id: 'stay_in_front',
    column: 'defense',
    tier: 2,
    name: 'Nos pés dele',
    description: 'Ficar no seu homem e contestar o arremesso ganham chance +6 na defesa.',
    prev: 'quick_hands',
    minRating: 72,
    cost: 2,
    previewOption: { id: 'contest', mine: 'perimeterD', base: 0.45 },
  },
  {
    id: 'help_block',
    column: 'defense',
    tier: 3,
    name: 'Toco de ajuda',
    description: 'Fechar o garrafão ganha chance +7 para parar o pivô adversário.',
    prev: 'stay_in_front',
    minRating: 79,
    cost: 4,
    previewOption: { id: 'help', mine: 'interiorD', base: 0.45 },
  },
  {
    id: 'wall',
    column: 'defense',
    tier: 4,
    name: 'Parede',
    description: 'Quando você arrisca na defesa e erra, o custo da aposta cai pela metade.',
    prev: 'help_block',
    minRating: 85,
    cost: 6,
    extraEffectLines: [
      'Antecipar passe errado: custo cai de 2 para 1 ponto.',
      'Fechar garrafão errado: custo cai de 1 para 0,5 ponto.',
    ],
  },
] as const;

export const SKILL_COLUMNS: readonly SkillColumnMeta[] = [
  { id: 'shooting', label: 'Arremesso', skills: ['feet_set', 'hot_hand', 'corner_specialist', 'clutch_shot'] },
  { id: 'attack', label: 'Ataque', skills: ['first_step', 'crossover', 'through_contact', 'dunk_finisher'] },
  { id: 'defense', label: 'Defesa', skills: ['quick_hands', 'stay_in_front', 'help_block', 'wall'] },
] as const;

const SKILL_MAP: Record<SkillId, CareerSkillDef> = Object.fromEntries(
  CAREER_SKILLS.map((s) => [s.id, s]),
) as Record<SkillId, CareerSkillDef>;

const COLUMN_LABEL: Record<SkillColumnId, string> = {
  shooting: 'Arremesso',
  attack: 'Ataque',
  defense: 'Defesa',
};

export const skillById = (id: string): CareerSkillDef | undefined =>
  SKILL_MAP[id as SkillId];

export const unlockedSkills = (career: Pick<CareerState, 'skills'>): string[] =>
  career.skills ?? [];

export const hasSkill = (skills: readonly string[] | undefined, id: SkillId): boolean =>
  !!skills && skills.includes(id);

/** Nota da coluna: Arremesso = shooting; Ataque = média(finishing, playmaking); Defesa = média(perimeterD, interiorD). */
export const columnRating = (player: Player | undefined, column: SkillColumnId): number => {
  if (!player) return 0;
  const a = getPlayerAttributes(player);
  if (column === 'shooting') return Math.round(a.shooting);
  if (column === 'attack') return Math.round((a.finishing + a.playmaking) / 2);
  return Math.round((a.perimeterD + a.interiorD) / 2);
};

/* ------------------------------------------------------------------ */
/* Status e abertura                                                   */
/* ------------------------------------------------------------------ */

export type SkillAvailability = 'open' | 'available' | 'no_points' | 'locked';

export interface SkillStatusResult {
  state: SkillAvailability;
  /** Motivo curto e concreto quando bloqueada ou sem pontos. */
  reason: string | null;
}

export const skillStatus = (career: CareerState, id: SkillId): SkillStatusResult => {
  const def = SKILL_MAP[id];
  const owned = unlockedSkills(career);
  if (owned.includes(id)) return { state: 'open', reason: null };

  if (def.prev && !owned.includes(def.prev)) {
    const prevName = SKILL_MAP[def.prev].name;
    return { state: 'locked', reason: `Abra ${prevName} antes` };
  }

  const player = career.league.players[career.meId] ?? career.prospect;
  const rating = columnRating(player, def.column);
  if (rating < def.minRating) {
    return { state: 'locked', reason: `${COLUMN_LABEL[def.column]} ${def.minRating} (você tem ${rating})` };
  }

  if (career.devPoints < def.cost) {
    const missing = def.cost - career.devPoints;
    return {
      state: 'no_points',
      reason: `Falta${missing === 1 ? '' : 'm'} ${missing} ${missing === 1 ? 'ponto' : 'pontos'} (você tem ${career.devPoints})`,
    };
  }

  return { state: 'available', reason: null };
};

/** Há pelo menos uma habilidade que pode ser aberta agora (bolinha de aviso no menu). */
export const hasAvailableSkill = (career: CareerState): boolean =>
  CAREER_SKILLS.some((s) => skillStatus(career, s.id).state === 'available');

/** Abre uma habilidade se disponível, descontando devPoints. Save antigo cria o array. */
export const openSkill = (career: CareerState, id: SkillId): CareerState => {
  if (skillStatus(career, id).state !== 'available') return career;
  const def = SKILL_MAP[id];
  const owned = unlockedSkills(career);
  return {
    ...career,
    devPoints: career.devPoints - def.cost,
    skills: [...owned, id],
  };
};

/* ------------------------------------------------------------------ */
/* Estado por partida (Mão quente e Troca de mão)                      */
/* ------------------------------------------------------------------ */

export interface CareerGameSkillState {
  /** Lances de arremesso (three, pullup, corner) certos seguidos neste jogo. */
  shotStreak: number;
  /** Se Troca de mão já foi usada neste jogo. */
  crossoverUsed: boolean;
}

export const initialGameSkillState = (): CareerGameSkillState => ({
  shotStreak: 0,
  crossoverUsed: false,
});

/** Últimos 3 minutos do 4º quarto (ou da prorrogação, se um lance for carregado). */
export const isClutchMoment = (quarter: number, at: number): boolean =>
  (quarter === 4 && at >= 540) || (quarter > 4 && at >= 120);

/**
 * Atualiza o estado das habilidades na partida após um lance resolvido.
 * Começa do zero a cada partida via initialGameSkillState().
 */
export const advanceGameSkillState = (
  state: CareerGameSkillState,
  skills: readonly string[] | undefined,
  optionId: string,
  success: boolean,
  execution?: ExecutionGrade,
): CareerGameSkillState => {
  let shotStreak = state.shotStreak;
  if (SHOOTING_OPTION_IDS.has(optionId)) {
    shotStreak = success ? shotStreak + 1 : 0;
  }

  let crossoverUsed = state.crossoverUsed;
  if (!crossoverUsed && optionId === 'drive' && hasSkill(skills, 'crossover')) {
    if (execution === undefined) {
      // Toque desligado: a primeira infiltração do jogo consome o +0,04.
      crossoverUsed = true;
    } else if (execution === 'early' || execution === 'late') {
      // Toque ligado: consome apenas quando salva um erro de tempo ("cedo"/"tarde").
      crossoverUsed = true;
    }
  }

  if (shotStreak === state.shotStreak && crossoverUsed === state.crossoverUsed) return state;
  return { shotStreak, crossoverUsed };
};

/* ------------------------------------------------------------------ */
/* Único cálculo de bônus (tela, cartão, largura da zona e sorteio)    */
/* ------------------------------------------------------------------ */

export interface SkillBonusContext {
  skills?: readonly string[];
  optionId: string;
  quarter?: number;
  at?: number;
  /** True quando a leitura aponta para esta opção (m.best === optionId). */
  isBestRead?: boolean;
  /** False no cartão antes da escolha (nunca revela Pés plantados). Default: true. */
  revealRead?: boolean;
  /** Estado desta partida (Mão quente e Troca de mão). */
  gameState?: CareerGameSkillState;
  /** True quando o modo Toque no tempo certo está ligado (ou quando há execution). */
  timingEnabled?: boolean;
  /** Nota de execução bruta (quando o Toque está ligado). */
  execution?: ExecutionGrade;
  /** Custo de aposta errada da opção (para identificar Parede). */
  missCost?: number;
}

export interface SkillBonusOutput {
  /** Bônus total aplicado na chance, já limitado ao teto +0,12. */
  bonus: number;
  /** Bônus somado antes do teto +0,12. */
  rawBonus: number;
  /** Nota de execução efetiva (Troca de mão pode promover cedo/tarde -> quase). */
  effectiveExecution?: ExecutionGrade;
  /** True quando Troca de mão salvou um erro de tempo neste lance. */
  crossoverSaved: boolean;
  /** Multiplicador aplicado ao missCost (0,5 com Parede, senão 1). */
  missCostMult: number;
  /** True quando Enterrada se aplica a esta opção (cut ou drive). */
  canDunk: boolean;
  /** Rótulos curtos das habilidades ativas neste contexto (sem Pés plantados se revealRead=false). */
  activeLabels: string[];
  /** IDs das habilidades que contribuíram neste contexto. */
  activeIds: SkillId[];
}

export const computeSkillBonus = (ctx: SkillBonusContext): SkillBonusOutput => {
  const skills = ctx.skills;
  if (!skills || skills.length === 0) {
    return {
      bonus: 0,
      rawBonus: 0,
      effectiveExecution: ctx.execution,
      crossoverSaved: false,
      missCostMult: 1,
      canDunk: false,
      activeLabels: [],
      activeIds: [],
    };
  }

  const revealRead = ctx.revealRead ?? true;
  const timingOn = ctx.timingEnabled ?? (ctx.execution !== undefined);
  const opt = ctx.optionId;
  const isShot = SHOOTING_OPTION_IDS.has(opt);
  const gs = ctx.gameState;

  let rawBonus = 0;
  const activeIds: SkillId[] = [];
  const activeLabels: string[] = [];
  const mark = (id: SkillId) => {
    if (!activeIds.includes(id)) {
      activeIds.push(id);
      activeLabels.push(SKILL_MAP[id].name);
    }
  };

  // --- Arremesso ---
  if (revealRead && ctx.isBestRead && (opt === 'three' || opt === 'corner') && hasSkill(skills, 'feet_set')) {
    rawBonus += SKILL_EFFECTS.feetSet;
    mark('feet_set');
  }
  if (isShot && (gs?.shotStreak ?? 0) >= 2 && hasSkill(skills, 'hot_hand')) {
    rawBonus += SKILL_EFFECTS.hotHand;
    mark('hot_hand');
  }
  if (opt === 'corner' && hasSkill(skills, 'corner_specialist')) {
    rawBonus += SKILL_EFFECTS.cornerSpecialist;
    mark('corner_specialist');
  }
  if (isShot && ctx.quarter !== undefined && ctx.at !== undefined && isClutchMoment(ctx.quarter, ctx.at) && hasSkill(skills, 'clutch_shot')) {
    rawBonus += SKILL_EFFECTS.clutchShot;
    mark('clutch_shot');
  }

  // --- Ataque ---
  if (opt === 'drive' && hasSkill(skills, 'first_step')) {
    rawBonus += SKILL_EFFECTS.firstStep;
    mark('first_step');
  }

  let effectiveExecution = ctx.execution;
  let crossoverSaved = false;
  if (opt === 'drive' && hasSkill(skills, 'crossover') && !(gs?.crossoverUsed)) {
    if (!timingOn) {
      rawBonus += SKILL_EFFECTS.crossoverNoTiming;
      mark('crossover');
    } else if (ctx.execution === 'early' || ctx.execution === 'late') {
      effectiveExecution = 'close';
      crossoverSaved = true;
      mark('crossover');
    } else if (ctx.execution === undefined && !revealRead) {
      // No cartão de escolha com Toque ligado, avisa que a proteção está pronta (sem mudar a barra).
      mark('crossover');
    }
  }

  if ((opt === 'post' || opt === 'crash') && hasSkill(skills, 'through_contact')) {
    rawBonus += SKILL_EFFECTS.throughContact;
    mark('through_contact');
  }

  const canDunk = (opt === 'cut' || opt === 'drive') && hasSkill(skills, 'dunk_finisher');
  if (opt === 'cut' && hasSkill(skills, 'dunk_finisher')) {
    rawBonus += SKILL_EFFECTS.dunkCut;
    mark('dunk_finisher');
  } else if (opt === 'drive' && canDunk && !revealRead) {
    // No cartão de infiltração, informa que Enterrada está ativa (sem alterar a barra).
    mark('dunk_finisher');
  }

  // --- Defesa ---
  if (opt === 'deny' && hasSkill(skills, 'quick_hands')) {
    rawBonus += SKILL_EFFECTS.quickHands;
    mark('quick_hands');
  }
  if ((opt === 'stay' || opt === 'contest') && hasSkill(skills, 'stay_in_front')) {
    rawBonus += SKILL_EFFECTS.stayInFront;
    mark('stay_in_front');
  }
  if (opt === 'help' && hasSkill(skills, 'help_block')) {
    rawBonus += SKILL_EFFECTS.helpBlock;
    mark('help_block');
  }

  const hasWall = (ctx.missCost ?? 0) > 0 && hasSkill(skills, 'wall');
  const missCostMult = hasWall ? SKILL_EFFECTS.wallMissMult : 1;
  if (hasWall && !revealRead) {
    mark('wall');
  }

  const bonus = Math.min(SKILL_BONUS_CAP, rawBonus);
  return {
    bonus,
    rawBonus,
    effectiveExecution,
    crossoverSaved,
    missCostMult,
    canDunk,
    activeLabels,
    activeIds,
  };
};

/** Custo efetivo de aposta errada (Parede reduz à metade). */
export const effectiveMissCost = (missCost: number, skills?: readonly string[]): number =>
  (missCost > 0 && hasSkill(skills, 'wall') ? missCost * SKILL_EFFECTS.wallMissMult : missCost);

/* ------------------------------------------------------------------ */
/* Prévia real para a tela Evolução (mesmo cálculo de bônus e zona)    */
/* ------------------------------------------------------------------ */

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const PREVIEW_PER_POINT = 0.011;
const PREVIEW_DEFENDER_ATTR = 75;

export interface SkillZonePreview {
  /** True quando a habilidade altera a largura da zona certa (exibe Antes/Depois). */
  changesZone: boolean;
  /** Bônus de chance real calculado por computeSkillBonus. */
  bonus: number;
  /** Chance antes/depois contra marcador 75, sem leitura. */
  beforeChance: number;
  afterChance: number;
  /** Largura real da zona certa (perfectZoneWidth), 0.08..0.40. */
  beforeWidth: number;
  afterWidth: number;
  /** Linhas descritivas extras (quando a zona não muda ou há efeito adicional). */
  extraLines: string[];
}

/**
 * Calcula a prévia Antes/Depois da tela Evolução usando EXATAMENTE
 * computeSkillBonus e perfectZoneWidth contra um marcador de atributo 75, sem leitura.
 */
export const skillZonePreview = (id: SkillId, player: Player | undefined): SkillZonePreview => {
  const def = SKILL_MAP[id];
  const opt = def.previewOption;
  if (!opt) {
    return {
      changesZone: false,
      bonus: id === 'crossover' ? SKILL_EFFECTS.crossoverNoTiming : 0,
      beforeChance: 0,
      afterChance: 0,
      beforeWidth: 0,
      afterWidth: 0,
      extraLines: def.extraEffectLines ?? [],
    };
  }

  const mine = player ? getPlayerAttributes(player)[opt.mine] : 75;
  const beforeChance = clamp(opt.base + (mine - PREVIEW_DEFENDER_ATTR) * PREVIEW_PER_POINT, 0.08, 0.88);
  // Aciona exatamente a condição desta habilidade isolada pelo mesmo computeSkillBonus.
  const out = computeSkillBonus({
    skills: [id],
    optionId: opt.id,
    quarter: id === 'clutch_shot' ? 4 : 2,
    at: id === 'clutch_shot' ? 600 : 300,
    isBestRead: id === 'feet_set',
    revealRead: true,
    gameState: id === 'hot_hand' ? { shotStreak: 2, crossoverUsed: false } : initialGameSkillState(),
    timingEnabled: true,
  });
  const afterChance = clamp(opt.base + (mine - PREVIEW_DEFENDER_ATTR) * PREVIEW_PER_POINT + out.bonus, 0.08, 0.88);

  return {
    changesZone: out.bonus > 0,
    bonus: out.bonus,
    beforeChance,
    afterChance,
    beforeWidth: perfectZoneWidth(beforeChance),
    afterWidth: perfectZoneWidth(afterChance),
    extraLines: def.extraEffectLines ?? [],
  };
};
