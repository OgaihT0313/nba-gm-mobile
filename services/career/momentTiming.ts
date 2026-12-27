// Pure timing & execution logic for Minha Carreira's moments (etapa 1).
// Zero React or RN imports so check_moments.ts can test every edge in Node.

import type { MomentAnchorKind } from './momentCamera';

export type ExecutionGrade = 'perfect' | 'close' | 'early' | 'late';
export type ActionKind = 'meter' | 'side' | 'ring';
export type LeanSide = 'left' | 'right';
export type DifficultyTier = 'easy' | 'medium' | 'hard';

/** Render-pipeline delay allowance in the player's favor, ms. */
export const RENDER_SLOP_MS = 25;
/** Preparation pause for ring/side actions before the timing clock starts, ms. */
export const ACTION_PREP_MS = 700;
/** Hold-and-release travel from start (0%) to top (100%), ms. */
export const METER_DURATION_MS = 1000;
/** Closing-ring travel from open to past target, ms. */
export const RING_DURATION_MS = 1200;
/** Delay range before the defender's lean window opens (after prep), ms. */
export const SIDE_OPEN_MIN_MS = 500;
export const SIDE_OPEN_MAX_MS = 1100;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

const METER_OPTIONS = new Set(['three', 'pullup', 'post', 'corner', 'crash']);
const SIDE_OPTIONS = new Set(['drive', 'cut', 'hold']);

const RING_LABELS: Record<string, string> = {
  pass: 'Passar',
  screen: 'Bloquear',
  deny: 'Roubar',
  stay: 'Ficar',
  help: 'Ajudar',
  contest: 'Contestar',
};

/** Which execution mechanic a moment option uses. */
export const actionKindFor = (optionId: string): ActionKind => {
  if (METER_OPTIONS.has(optionId)) return 'meter';
  if (SIDE_OPTIONS.has(optionId)) return 'side';
  return 'ring';
};

/** Action button label for ring-timing options. */
export const ringButtonLabel = (optionId: string): string => RING_LABELS[optionId] ?? 'Agir';

/** Which 3D court target the execution ring or lean cue locks onto. */
export const anchorForOption = (optionId: string): MomentAnchorKind => {
  switch (optionId) {
    case 'deny': return 'ball';
    case 'pass': return 'teammate';
    case 'screen': return 'screen';
    case 'help': return 'pivot';
    default: return 'defender';
  }
};

/**
 * Perfect-zone width as a fraction of the travel (0.08..0.40), mapped linearly
 * from chanceOf (0.08..0.88) so easier reads visibly give a wider green band.
 */
export const perfectZoneWidth = (chance: number): number => {
  const t = clamp((chance - 0.08) / (0.88 - 0.08), 0, 1);
  return 0.08 + t * (0.40 - 0.08);
};

/** Difficulty label and real zone width shown on each option card. */
export const difficultyOf = (chance: number): { tier: DifficultyTier; label: string; width: number } => {
  const width = perfectZoneWidth(chance);
  if (chance >= 0.56) return { tier: 'easy', label: 'Fácil', width };
  if (chance >= 0.38) return { tier: 'medium', label: 'Médio', width };
  return { tier: 'hard', label: 'Difícil', width };
};

export interface TimingSpec {
  kind: ActionKind;
  optionId: string;
  /** Full travel duration of the visual indicator, ms. */
  durationMs: number;
  /** Elapsed time after which an uncompleted running attempt resolves as late, ms. */
  timeoutMs: number;
  slopMs: number;
  zoneWidth: number;
  perfectStartMs: number;
  perfectEndMs: number;
  perfectCenterMs: number;
  closeStartMs: number;
  closeEndMs: number;
  perfectStartFrac: number;
  perfectEndFrac: number;
  perfectCenterFrac: number;
  closeStartFrac: number;
  closeEndFrac: number;
  /** Side the defender leans toward ('side' only). */
  lean?: LeanSide;
  /** Side the player should tap to beat the lean ('side' only). */
  correctSide?: LeanSide;
  /** When the defender visibly begins leaning toward `lean` ('side' only), ms. */
  telegraphAtMs?: number;
}

/**
 * Builds the timing windows for one execution attempt. Position varies slightly
 * per draw so players read the visual instead of memorizing a single rhythm.
 */
export const createTimingSpec = (
  optionId: string,
  chance: number,
  rng: () => number = Math.random,
): TimingSpec => {
  const kind = actionKindFor(optionId);
  const zoneWidth = perfectZoneWidth(chance);

  if (kind === 'side') {
    const lean: LeanSide = rng() < 0.5 ? 'left' : 'right';
    const correctSide: LeanSide = lean === 'left' ? 'right' : 'left';
    const openAtMs = Math.round(SIDE_OPEN_MIN_MS + rng() * (SIDE_OPEN_MAX_MS - SIDE_OPEN_MIN_MS));
    // Telegraph the lean briefly before the foot plants so narrow windows remain humanly readable.
    const telegraphAtMs = Math.max(180, openAtMs - 340);
    const perfectDurMs = Math.round(zoneWidth * 1100);
    const closePadMs = Math.round(clamp(0.09 + zoneWidth * 0.15, 0.10, 0.15) * 1100);
    const perfectStartMs = openAtMs;
    const perfectEndMs = openAtMs + perfectDurMs;
    const perfectCenterMs = Math.round((perfectStartMs + perfectEndMs) / 2);
    const closeStartMs = Math.max(telegraphAtMs + 40, perfectStartMs - closePadMs);
    const closeEndMs = perfectEndMs + closePadMs;
    const durationMs = closeEndMs + 180;
    const timeoutMs = Math.max(durationMs, closeEndMs + RENDER_SLOP_MS + 140);
    return {
      kind,
      optionId,
      durationMs,
      timeoutMs,
      slopMs: RENDER_SLOP_MS,
      zoneWidth,
      perfectStartMs,
      perfectEndMs,
      perfectCenterMs,
      closeStartMs,
      closeEndMs,
      perfectStartFrac: perfectStartMs / durationMs,
      perfectEndFrac: perfectEndMs / durationMs,
      perfectCenterFrac: perfectCenterMs / durationMs,
      closeStartFrac: closeStartMs / durationMs,
      closeEndFrac: closeEndMs / durationMs,
      lean,
      correctSide,
      telegraphAtMs,
    };
  }

  const durationMs = kind === 'meter' ? METER_DURATION_MS : RING_DURATION_MS;
  const closePad = clamp(0.07 + zoneWidth * 0.15, 0.08, 0.12);
  const halfTotal = zoneWidth / 2 + closePad;
  const minCenter = Math.max(kind === 'meter' ? 0.54 : 0.56, 0.18 + halfTotal);
  const maxCenter = Math.min(0.78, 0.96 - halfTotal);
  const perfectCenterFrac = minCenter < maxCenter
    ? minCenter + rng() * (maxCenter - minCenter)
    : (minCenter + maxCenter) / 2;
  const perfectStartFrac = perfectCenterFrac - zoneWidth / 2;
  const perfectEndFrac = perfectCenterFrac + zoneWidth / 2;
  const closeStartFrac = Math.max(0.05, perfectStartFrac - closePad);
  const closeEndFrac = Math.min(0.96, perfectEndFrac + closePad);

  const perfectStartMs = Math.round(perfectStartFrac * durationMs);
  const perfectEndMs = Math.round(perfectEndFrac * durationMs);
  const perfectCenterMs = Math.round(perfectCenterFrac * durationMs);
  const closeStartMs = Math.round(closeStartFrac * durationMs);
  const closeEndMs = Math.round(closeEndFrac * durationMs);
  const timeoutMs = durationMs + RENDER_SLOP_MS + (kind === 'meter' ? 40 : 60);

  return {
    kind,
    optionId,
    durationMs,
    timeoutMs,
    slopMs: RENDER_SLOP_MS,
    zoneWidth,
    perfectStartMs,
    perfectEndMs,
    perfectCenterMs,
    closeStartMs,
    closeEndMs,
    perfectStartFrac,
    perfectEndFrac,
    perfectCenterFrac,
    closeStartFrac,
    closeEndFrac,
  };
};

export interface JudgeInput {
  elapsedMs: number;
  side?: LeanSide;
  timedOut?: boolean;
}

/**
 * Pure wall-clock judgment (always fed performance.now() delta, never animated values).
 * Applies `spec.slopMs` in the player's favor to absorb display/input latency.
 */
export const judgeExecution = (spec: TimingSpec, input: JudgeInput): ExecutionGrade => {
  if (input.timedOut) return 'late';
  if (spec.kind === 'side') {
    if (!input.side) return 'late';
    if (input.side !== spec.correctSide) return 'early';
  }
  const { elapsedMs } = input;
  const slop = spec.slopMs;
  if (spec.kind === 'meter' && elapsedMs > spec.durationMs + slop) return 'late';
  if (elapsedMs >= spec.perfectStartMs - slop && elapsedMs <= spec.perfectEndMs + slop) return 'perfect';
  if (elapsedMs >= spec.closeStartMs - slop && elapsedMs <= spec.closeEndMs + slop) return 'close';
  return elapsedMs < spec.closeStartMs - slop ? 'early' : 'late';
};

export const executionGradeLabel = (grade: ExecutionGrade): string => {
  switch (grade) {
    case 'perfect': return 'No ponto';
    case 'close': return 'Quase lá';
    case 'early': return 'Cedo demais';
    case 'late': return 'Tarde demais';
  }
};

/** Immediate touch-grade toast label shown right on release/tap (never spoils make/miss). */
export const touchFeedbackLabel = (grade: ExecutionGrade): string =>
  (grade === 'perfect' ? 'No ponto!' : executionGradeLabel(grade));

export const executionInstruction = (optionId: string, desktop: boolean): string => {
  const kind = actionKindFor(optionId);
  if (kind === 'meter') {
    return desktop
      ? 'Segure o botão ou Espaço e solte quando a linha chegar ao verde.'
      : 'Segure para subir e solte quando a linha chegar ao verde.';
  }
  if (kind === 'side') {
    const suffix = desktop ? ' (← ou →)' : '';
    if (optionId === 'cut') return `Veja para que lado ele vira e corte pelo outro na hora certa.${suffix}`;
    if (optionId === 'hold') return `Veja por qual lado ele pressiona e proteja girando para o outro.${suffix}`;
    return `Veja para que lado ele pende e corte para o outro, na hora em que o pé dele pesar.${suffix}`;
  }
  const suffix = desktop ? ' (ou Espaço)' : '';
  switch (optionId) {
    case 'deny': return `Toque quando o anel fechar no verde. Cedo demais, ele te deixa para trás.${suffix}`;
    case 'pass': return `Toque quando o anel fechar no verde para achar o companheiro livre.${suffix}`;
    case 'screen': return `Toque quando o anel fechar no verde para travar o marcador no bloqueio.${suffix}`;
    case 'stay': return `Toque quando o anel fechar no verde para manter a frente dele.${suffix}`;
    case 'help': return `Toque quando o anel fechar no verde para fechar o garrafão.${suffix}`;
    case 'contest': return `Toque quando o anel fechar no verde para subir na hora do arremesso.${suffix}`;
    default: return `Toque quando o anel fechar no verde.${suffix}`;
  }
};

export interface ResultCardCopy {
  eyebrow: string;
  headline: string;
  body: string;
  tone: 'good' | 'warn' | 'bad';
}

const pickLine = (seed: string, lines: readonly string[]): string => {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0;
  return lines[Math.abs(h) % lines.length];
};

const resultNarrative = (
  optionId: string,
  success: boolean,
  execution: ExecutionGrade | undefined,
  seed: string,
): string => {
  const perf = execution === 'perfect';
  const missTiming = execution === 'early' || execution === 'late';
  switch (optionId) {
    case 'three':
    case 'corner':
      if (success) {
        return pickLine(seed, perf
          ? [
              'Ele contestou, e você soltou na hora certa.',
              'Bola limpa no aro, sem chance para a defesa.',
              'Soltou no tempo exato e puniu o espaço.',
            ]
          : [
              'A bola bateu no aro e caiu mesmo assim.',
              'Você forçou um pouco, mas o chute entrou.',
              'Entrou na raça de trás da linha.',
            ]);
      }
      return pickLine(seed, missTiming
        ? [
            'O arremesso saiu fora do ritmo e ficou no aro.',
            'Faltou capricho no tempo, a bola escapou.',
          ]
        : [
            'Boa mecânica, mas a bola rodou o aro e saiu.',
            'O marcador fechou bem e o chute não caiu.',
          ]);

    case 'pullup':
      if (success) {
        return pickLine(seed, perf
          ? [
              'Ele contestou, e você soltou na hora certa.',
              'Parou no drible e cravou da meia distância.',
              'Subiu equilibrado e matou na cara dele.',
            ]
          : [
              'Ficou curto no salto, mas a tabela ajudou.',
              'Chute difícil na meia distância que acabou caindo.',
            ]);
      }
      return pickLine(seed, missTiming
        ? [
            'Soltou fora do tempo e o arremesso saiu curto.',
            'Fora do ritmo na subida, a bola bateu no ferro.',
          ]
        : [
            'A mão dele subiu junto e o chute não entrou.',
            'Subiu bem, mas a bola escapou do aro.',
          ]);

    case 'drive':
      if (success) {
        return pickLine(seed, perf
          ? [
              'Você venceu no primeiro passo e deixou ele para trás.',
              'Cortou no tempo exato e finalizou limpo no aro.',
              'O pé dele pesou e você passou direto para a cesta.',
            ]
          : [
              'Entrou no contato e conseguiu terminar no vidro.',
              'Mesmo apertado na chegada, você achou o ângulo.',
            ]);
      }
      return pickLine(seed, missTiming
        ? [
            'O marcador leu o corte e fechou a linha do garrafão.',
            'Perdeu o tempo da arrancada e a bandeja não caiu.',
          ]
        : [
            'A ajuda chegou no aro e tirou o seu espaço.',
            'Chegou forte, mas a bola escapou na tabela.',
          ]);

    case 'post':
      if (success) {
        return pickLine(seed, perf
          ? [
              'Giro limpo de costas e finalização certeira.',
              'Usou bem o corpo e soltou no ponto certo.',
            ]
          : [
              'Briga dura no poste baixo, mas a bola caiu.',
              'Empurrou até o aro e arrancou os dois pontos.',
            ]);
      }
      return pickLine(seed, missTiming
        ? [
            'Soltou fora do tempo no giro e a bola não caiu.',
            'Perdeu o equilíbrio na virada de costas.',
          ]
        : [
            'O pivô segurou firme e contestou a virada.',
            'A bola bateu no aro depois do contato.',
          ]);

    case 'cut':
      if (success) {
        return pickLine(seed, perf
          ? [
              'Cortou pelas costas no tempo exato e recebeu livre.',
              'O marcador perdeu você de vista no corte.',
            ]
          : [
              'Recebeu apertado embaixo do aro, mas converteu.',
              'Achou a brecha no garrafão e finalizou.',
            ]);
      }
      return pickLine(seed, missTiming
        ? [
            'O corte saiu fora do tempo e a defesa fechou.',
            'Ele acompanhou o passo e travou a chegada.',
          ]
        : [
            'Recebeu bem, mas a ajuda atrapalhou o arremesso.',
            'Chegou no aro, mas a bola não quis cair.',
          ]);

    case 'crash':
      if (success) {
        return pickLine(seed, perf
          ? [
              'Subiu na hora certa e completou o rebote no aro.',
              'Antecipou o pivô e mandou a sobra para dentro.',
            ]
          : [
              'Brigou pela sobra no garrafão e aproveitou.',
              'Garantiu a segunda chance e colocou no cesto.',
            ]);
      }
      return pickLine(seed, [
        'O pivô fechou o corpo e ficou com o rebote.',
        'Você saltou no rebote, mas a bola escapou.',
      ]);

    case 'pass':
      if (success) {
        return pickLine(seed, perf
          ? [
              'Passe na medida exata, seu companheiro só completou.',
              'Achou a janela aberta na hora certa para a cesta.',
            ]
          : [
              'O passe chegou um pouco alto, mas o companheiro converteu.',
              'A bola girou bem e saiu a cesta do time.',
            ]);
      }
      return pickLine(seed, missTiming
        ? [
            'O passe saiu fora do tempo e a defesa se recuperou.',
            'A janela fechou antes da bola chegar.',
          ]
        : [
            'O passe entrou, mas o companheiro desperdiçou o chute.',
            'A defesa chegou a tempo de contestar o chute.',
          ]);

    case 'screen':
      if (success) {
        return pickLine(seed, perf
          ? [
              'Bloqueio firme no tempo certo, abriu o corredor para o time.',
              'Travou o marcador e o companheiro aproveitou o espaço.',
            ]
          : [
              'O bloqueio segurou o bastante para sair a cesta.',
              'Mesmo sem folga, o ataque conseguiu converter.',
            ]);
      }
      return pickLine(seed, [
        'A defesa trocou bem e o ataque travou.',
        'Não sobrou espaço limpo e o chute não caiu.',
      ]);

    case 'hold':
      if (success) {
        return pickLine(seed, perf
          ? [
              'Segurou com calma e armou a cesta do ataque.',
              'Controlou o relógio e o ataque achou o arremesso.',
            ]
          : [
              'O lance se acertou no fim e o time pontuou.',
              'Com paciência, a bola acabou encontrando o cesto.',
            ]);
      }
      return pickLine(seed, [
        'O relógio apertou e o ataque saiu sem pontos.',
        'A defesa manteve a postura e impediu a cesta.',
      ]);

    case 'deny':
      if (success) {
        return pickLine(seed, perf
          ? [
              'Mão rápida na linha de passe, roubo limpo.',
              'Leu a intenção dele e cortou o passe na hora certa.',
            ]
          : [
              'Desviou a bola na chegada e matou o ataque deles.',
              'Atrapalhou o passe e recuperou a posse.',
            ]);
      }
      return pickLine(seed, missTiming
        ? [
            'Saiu fora do tempo e ele passou livre nas suas costas.',
            'Aposta errada no passe, abriu caminho para a cesta.',
          ]
        : [
            'Ele protegeu o passe e puniu a sua tentativa.',
            'Não alcançou a bola e eles acharam dois pontos fáceis.',
          ]);

    case 'stay':
    case 'help':
    case 'contest':
    default:
      if (success) {
        return pickLine(seed, perf
          ? [
              'Chegou no tempo exato e fechou o ângulo do arremesso.',
              'Subiu limpo na contestação e forçou o erro.',
              'Ficou firme na frente dele e travou a jogada.',
            ]
          : [
              'Boa presença na defesa, o arremesso saiu torto.',
              'Você segurou o ataque e eles saíram zerados.',
            ]);
      }
      return pickLine(seed, missTiming
        ? [
            'Subiu fora do tempo e ele aproveitou a brecha.',
            'Chegou atrasado na cobertura e a bola caiu.',
          ]
        : [
            'Você contestou bem, mas ele acertou um chute difícil.',
            'Mesmo pressionado, o ataque deles converteu.',
          ]);
  }
};

export const resultCardCopy = (
  kind: 'ball' | 'offball' | 'defense',
  r: {
    momentId?: string;
    optionId?: string;
    good: boolean;
    bad: boolean;
    success: boolean;
    pts: number;
    ast: number;
    stl: number;
    text: string;
    execution?: ExecutionGrade;
  },
): ResultCardCopy => {
  const readPart = r.good ? 'Boa leitura' : r.bad ? 'Leitura ruim' : 'Leitura razoável';
  const eyebrow = r.execution ? `${readPart} · ${executionGradeLabel(r.execution)}` : readPart;

  let headline: string;
  if (kind === 'defense') {
    headline = r.success ? (r.stl > 0 ? 'Roubo de bola' : 'Boa defesa') : 'Cesta deles';
  } else if (r.success) {
    headline = r.pts === 3 ? 'Cesta de 3' : r.pts === 2 ? 'Cesta de 2' : r.ast > 0 ? 'Assistência' : 'Cesta do time';
  } else {
    headline = 'Não caiu';
  }

  const tone: 'good' | 'warn' | 'bad' = r.success ? 'good' : r.bad ? 'bad' : 'warn';
  const body = r.optionId
    ? resultNarrative(r.optionId, r.success, r.execution, `${r.momentId ?? ''}|${r.optionId}|${r.execution ?? 'none'}`)
    : r.text;
  return { eyebrow, headline, body, tone };
};
