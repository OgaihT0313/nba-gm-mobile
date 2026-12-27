// The moments of a game you play (docs/PLANO-CARREIRA.md, fase 2): the possessions
// where the ball -- or the decision -- is yours. The rest of the game is the
// watched game as the GM sees it; these few stop the clock and ask.
//
// A moment is a READ (what the defense is giving you) and three or four
// options. Every option has a chance from your attribute against the man
// guarding you (a real player on the other team), and the one the read points
// to gets a bonus: choosing well is visible, not a coin flip. What it is worth
// is measured against the average choice, so the team's score only moves by
// how much better (or worse) than average you decided -- the engine's expected
// points already contain a player of your rating making average decisions.
// check_career measures it: the good robot against the random one, +1 to +2
// points a game.
import type { Player, PlayerAttributes, Team } from '../../types';
import { getPlayerAttributes } from '../../constants';
import { getRotationWeights } from '../simulationService';
import {
  courtStateAt,
  prepareMomentPossession,
  type CourtSide,
  type Possession,
  type QuarterPlan,
} from '../watchDirector';
import type { ExecutionGrade } from './momentTiming';
import {
  computeSkillBonus,
  effectiveMissCost,
  type CareerGameSkillState,
} from './careerSkills';

export type { ExecutionGrade };

type AttrKey = keyof PlayerAttributes;
type Rng = () => number;

export type MomentKind = 'ball' | 'offball' | 'defense';

export interface MomentOption {
  id: string;
  label: string;
  detail: string;
  /** Your attribute this lives on, and the defender's it runs into. */
  mine: AttrKey;
  theirs: AttrKey;
  /** Chance at even attributes, before the read's bonus. */
  base: number;
  /** Points if it works (for a defensive option: points it takes off them). */
  pts: number;
  /** Your points (a pass scores for a teammate) and whether it's your assist. */
  mePts: boolean;
  assist?: boolean;
  steal?: boolean;
  /** On defense, a gamble that misses gives them an easy two. */
  missCost?: number;
}

export interface Moment {
  id: string;
  quarter: number;
  /** Seconds into the quarter the moment comes up. */
  at: number;
  kind: MomentKind;
  read: string;
  /** The option the read points to. */
  best: string;
  /** The option the read argues against hardest. */
  worst: string;
  defenderId: string;
  defenderName: string;
  options: MomentOption[];
  /** Index into SITUATIONS so scheduling can re-render `read` for the actual on-court defender. */
  situationIdx?: number;
  /** Explicit shot clock override shown above the backboard when the read specifies one (e.g. 5 s). */
  shotClock?: number;
  /** Minha Carreira only: player stamina (0-100) entering the game. Undefined in neutral checks. */
  stamina?: number;
  /** Minha Carreira only: unlocked skills entering the game. Undefined when none / in neutral checks. */
  skills?: string[];
}

export interface MomentResult {
  momentId: string;
  optionId: string;
  success: boolean;
  /** Chose what the read pointed to / against. */
  good: boolean;
  bad: boolean;
  /** Your box score from it. */
  pts: number;
  ast: number;
  stl: number;
  /** Points over the average choice for your team, and taken off theirs. */
  teamDelta: number;
  oppDelta: number;
  /** Your points over what the average choice would have given you. */
  meDelta: number;
  text: string;
  /** Manual timing grade when execution was played; omitted when resolved by attribute only. */
  execution?: ExecutionGrade;
  /** True when Enterrada turns a made cut/drive into a dunk on court. */
  dunk?: boolean;
  /** Short names of skills that applied to this moment (including Pés plantados, shown only after resolution). */
  skillsUsed?: string[];
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** How much the read adds to the option it points to. */
export const READ_BONUS = 0.17;
/** Chance per attribute point over the defender's. */
const PER_POINT = 0.011;
/**
 * Timing modifier applied on top of chanceOf when manual execution is active.
 * Calibrated so a median player (35% perfect, 35% close, 30% early/late) stays
 * within +-0.3 pts/game of baseline, all-perfect lifts +1.0..+3.0 pts/game,
 * and best read + close still beats worst read + perfect.
 */
export const EXECUTION_DELTA: Record<ExecutionGrade, number> = {
  perfect: 0.19,
  close: 0,
  early: -0.21,
  late: -0.21,
};

/* ------------------------------------------------------------------ */
/* The options                                                          */
/* ------------------------------------------------------------------ */

// Uniform +0.07 offense / +0.03 defense lift aligns random+median moment PPP with
// planQuarter's half-court non-FT possessions while keeping every read's best option unchanged.
const O = {
  three: { id: 'three', label: 'Arremessar de três', detail: 'Pega e chuta.', mine: 'shooting', theirs: 'perimeterD', base: 0.43, pts: 3, mePts: true },
  pullup: { id: 'pullup', label: 'Arremesso de meia distância', detail: 'Um drible e sobe.', mine: 'shooting', theirs: 'perimeterD', base: 0.51, pts: 2, mePts: true },
  drive: { id: 'drive', label: 'Infiltrar', detail: 'Ataca a cesta.', mine: 'finishing', theirs: 'interiorD', base: 0.59, pts: 2, mePts: true },
  pass: { id: 'pass', label: 'Passar para o livre', detail: 'Acha quem sobrou.', mine: 'playmaking', theirs: 'perimeterD', base: 0.57, pts: 2, mePts: false, assist: true },
  post: { id: 'post', label: 'Jogar de costas', detail: 'Posiciona e gira.', mine: 'finishing', theirs: 'interiorD', base: 0.55, pts: 2, mePts: true },
  hold: { id: 'hold', label: 'Segurar e reiniciar', detail: 'Gasta o relógio e arma de novo.', mine: 'playmaking', theirs: 'perimeterD', base: 0.45, pts: 2, mePts: false },
  cut: { id: 'cut', label: 'Cortar para a cesta', detail: 'Pelas costas do marcador.', mine: 'athleticism', theirs: 'perimeterD', base: 0.53, pts: 2, mePts: true },
  corner: { id: 'corner', label: 'Abrir na zona morta', detail: 'Espaça e espera o passe.', mine: 'shooting', theirs: 'perimeterD', base: 0.41, pts: 3, mePts: true },
  screen: { id: 'screen', label: 'Bloquear para o companheiro', detail: 'Abre o caminho do seu armador.', mine: 'athleticism', theirs: 'interiorD', base: 0.54, pts: 2, mePts: false },
  crash: { id: 'crash', label: 'Atacar o rebote', detail: 'Entra no garrafão no arremesso.', mine: 'rebounding', theirs: 'rebounding', base: 0.37, pts: 2, mePts: true },
  deny: { id: 'deny', label: 'Antecipar o passe', detail: 'Arrisca o roubo.', mine: 'perimeterD', theirs: 'playmaking', base: 0.33, pts: 2, mePts: false, steal: true, missCost: 2 },
  stay: { id: 'stay', label: 'Ficar no seu homem', detail: 'Defesa sólida, sem aposta.', mine: 'perimeterD', theirs: 'shooting', base: 0.53, pts: 1, mePts: false },
  help: { id: 'help', label: 'Fechar o garrafão', detail: 'Ajuda no pivô deles.', mine: 'interiorD', theirs: 'finishing', base: 0.45, pts: 2, mePts: false, missCost: 1 },
  contest: { id: 'contest', label: 'Contestar o arremesso', detail: 'Mão na cara do chutador.', mine: 'perimeterD', theirs: 'shooting', base: 0.45, pts: 2, mePts: false },
} satisfies Record<string, MomentOption>;

interface Situation {
  kind: MomentKind;
  read: (def: string) => string;
  options: MomentOption[];
  best: string;
  worst: string;
  /** Who gets this read more: a style that lives on these attributes. */
  leans?: AttrKey[];
  /** Shot clock seconds to display when the read calls out a clock situation. */
  shotClock?: number;
}

const SITUATIONS: Situation[] = [
  { kind: 'ball', read: (d) => `${d} passa por baixo do corta-luz e te dá espaço atrás da linha.`, options: [O.three, O.drive, O.pass, O.hold], best: 'three', worst: 'hold', leans: ['shooting'] },
  { kind: 'ball', read: (d) => `${d} cola em você na linha de três. O caminho para a cesta está aberto.`, options: [O.three, O.drive, O.pullup, O.pass], best: 'drive', worst: 'three', leans: ['finishing', 'athleticism'] },
  { kind: 'ball', read: () => 'A ajuda fecha o garrafão quando você ataca. Um companheiro sobra na ponta.', options: [O.drive, O.pass, O.pullup, O.hold], best: 'pass', worst: 'drive', leans: ['playmaking'] },
  { kind: 'ball', read: (d) => `Troca na marcação: ${d} fica com você na meia distância, lento para sair.`, options: [O.pullup, O.three, O.drive, O.pass], best: 'pullup', worst: 'pass', leans: ['shooting', 'finishing'] },
  { kind: 'ball', read: (d) => `Você recebe no poste baixo com ${d} nas costas, menor que você.`, options: [O.post, O.pass, O.pullup, O.hold], best: 'post', worst: 'hold', leans: ['finishing', 'rebounding'] },
  { kind: 'ball', read: () => 'Fim do relógio de posse: 5 segundos e a defesa bem posicionada.', options: [O.pullup, O.three, O.drive, O.pass], best: 'drive', worst: 'pass', shotClock: 5 },
  { kind: 'offball', read: (d) => `${d} vira a cabeça para acompanhar a bola. As costas dele ficam livres.`, options: [O.cut, O.corner, O.screen, O.crash], best: 'cut', worst: 'crash', leans: ['athleticism'] },
  { kind: 'offball', read: () => 'O armador ataca pelo meio e a defesa afunila. A zona morta esvazia.', options: [O.corner, O.cut, O.screen, O.crash], best: 'corner', worst: 'cut', leans: ['shooting'] },
  { kind: 'offball', read: (d) => `${d} pressiona alto o seu armador. Um bloqueio solta ele.`, options: [O.screen, O.cut, O.corner, O.crash], best: 'screen', worst: 'corner' },
  { kind: 'offball', read: () => 'Arremesso longo do companheiro, e o pivô deles saiu para contestar.', options: [O.crash, O.corner, O.cut, O.screen], best: 'crash', worst: 'corner', leans: ['rebounding'] },
  { kind: 'defense', read: (d) => `${d} vai receber de costas, e o passe vem lento.`, options: [O.deny, O.stay, O.help], best: 'deny', worst: 'help', leans: ['perimeterD'] },
  { kind: 'defense', read: () => 'O pivô deles domina o garrafão. O seu homem é um mau arremessador.', options: [O.help, O.stay, O.deny], best: 'help', worst: 'deny', leans: ['interiorD'] },
  { kind: 'defense', read: (d) => `${d} é o melhor chutador deles e sai do bloqueio para arremessar.`, options: [O.contest, O.help, O.deny], best: 'contest', worst: 'help' },
];

/* ------------------------------------------------------------------ */
/* Building a game's moments                                            */
/* ------------------------------------------------------------------ */

/** How many moments a game asks of you, by your role (0 = star ... 4 = out of it). */
export const momentsForRole = (rank: number): number => [7, 6, 5, 4, 2][clamp(rank, 0, 4)];

/** The man guarding you: their player at your position, the best of them. */
const defenderFor = (me: Player, opp: Team, players: { [id: string]: Player }): Player | undefined => {
  const rotation = getRotationWeights(opp, players).ids.map((id) => players[id]).filter(Boolean);
  return rotation.find((p) => p.pos === me.pos) ?? rotation.find((p) => (p.positions ?? []).includes(me.pos)) ?? rotation[0];
};

const firstName = (name: string) => name.split(' ')[0];

/**
 * Efeito linear do fôlego (0-100) na chance dos lances em Minha Carreira,
 * centrado no titular normal (34-37 min -> fôlego estabiliza em ~50-60):
 *   - abaixo de 42: reduz linearmente até -0,05 em 0;
 *   - entre 42 e 72: neutro (0);
 *   - acima de 72: aumenta linearmente até +0,05 em 100.
 * Ausente (undefined): neutro (preserva check_moments).
 */
export const staminaMomentDelta = (stamina?: number): number => {
  if (stamina === undefined || !Number.isFinite(stamina)) return 0;
  const s = clamp(stamina, 0, 100);
  if (s > 72) return 0.05 * ((s - 72) / 28);
  if (s < 42) return -0.05 * ((42 - s) / 42);
  return 0;
};

/**
 * Tonight's moments. Spread over the four quarters at times when you are
 * likely to be on the floor (the screen skips one that comes while you sit).
 */
export const buildMoments = (
  me: Player, opp: Team, players: { [id: string]: Player }, roleRank: number, rng: Rng = Math.random, stamina?: number, skills?: string[],
): Moment[] => {
  const n = momentsForRole(roleRank);
  const def = defenderFor(me, opp, players);
  const a = getPlayerAttributes(me);
  const out: Moment[] = [];
  // Situations weighted toward what you are: a shooter is left open more, a
  // big gets the post. Defense comes up about one time in four.
  const pick = (): number => {
    const weights = SITUATIONS.map((s) => {
      let w = s.kind === 'defense' ? 0.55 : s.kind === 'offball' ? 0.8 : 1;
      (s.leans ?? []).forEach((k) => { w *= 1 + Math.max(0, a[k] - 72) / 25; });
      return w;
    });
    let r = rng() * weights.reduce((x, y) => x + y, 0);
    for (let i = 0; i < SITUATIONS.length; i++) { r -= weights[i]; if (r <= 0) return i; }
    return 0;
  };
  for (let i = 0; i < n; i++) {
    // Even across the game, the last one late in the fourth.
    const quarter = Math.min(4, 1 + Math.floor((i * 4) / n));
    const at = 90 + rng() * 540;
    const situationIdx = pick();
    const s = SITUATIONS[situationIdx];
    out.push({
      id: `m${i}`,
      quarter,
      at: i === n - 1 && n > 2 ? 560 + rng() * 120 : at,
      kind: s.kind,
      read: s.read(def ? firstName(def.name) : 'O marcador'),
      best: s.best,
      worst: s.worst,
      defenderId: def?.id ?? '',
      defenderName: def?.name ?? 'o marcador',
      options: s.options,
      situationIdx,
      ...(s.shotClock !== undefined ? { shotClock: s.shotClock } : {}),
      ...(stamina !== undefined ? { stamina } : {}),
      ...(skills && skills.length > 0 ? { skills: [...skills] } : {}),
    });
  }
  return out.sort((x, y) => x.quarter - y.quarter || x.at - y.at);
};

/* ------------------------------------------------------------------ */
/* Resolving one                                                        */
/* ------------------------------------------------------------------ */

/**
 * Attribute-only matchup chance (without read bonus/penalty), shown on choice
 * cards so the difficulty bar reflects your matchup without spoiling the read.
 */
export const attributeChanceOf = (
  o: MomentOption, me: Player, def: Player | undefined,
): number => {
  const mine = getPlayerAttributes(me)[o.mine];
  const theirs = def ? getPlayerAttributes(def)[o.theirs] : 75;
  return clamp(o.base + (mine - theirs) * PER_POINT, 0.08, 0.88);
};

/**
 * Choice-card chance including active non-read skills (e.g. Mão quente, Bola do jogo,
 * Da zona morta) while strictly hiding Pés plantados so the bar never spoils the read.
 */
export const cardChanceOf = (
  m: Moment,
  o: MomentOption,
  me: Player,
  def: Player | undefined,
  timingEnabled = true,
  gameState?: CareerGameSkillState,
): number => {
  const mine = getPlayerAttributes(me)[o.mine];
  const theirs = def ? getPlayerAttributes(def)[o.theirs] : 75;
  const skillBonus = m.skills?.length
    ? computeSkillBonus({
        skills: m.skills,
        optionId: o.id,
        quarter: m.quarter,
        at: m.at,
        isBestRead: o.id === m.best,
        revealRead: false,
        gameState,
        timingEnabled,
        missCost: o.missCost,
      }).bonus
    : 0;
  return clamp(o.base + (mine - theirs) * PER_POINT + skillBonus, 0.08, 0.88);
};

/**
 * Short skill tags shown on an option card before choosing (never leaks Pés plantados).
 */
export const cardSkillTags = (
  m: Moment,
  o: MomentOption,
  timingEnabled = true,
  gameState?: CareerGameSkillState,
): string[] => {
  if (!m.skills?.length) return [];
  return computeSkillBonus({
    skills: m.skills,
    optionId: o.id,
    quarter: m.quarter,
    at: m.at,
    isBestRead: o.id === m.best,
    revealRead: false,
    gameState,
    timingEnabled,
    missCost: o.missCost,
  }).activeLabels;
};

export interface ChanceSkillOptions {
  gameState?: CareerGameSkillState;
  timingEnabled?: boolean;
  /** Used by averageValue/averageMine so skills remain pure gain above baseline. */
  ignoreSkills?: boolean;
}

/** The chance this option works for you, against this defender, on this read. */
export const chanceOf = (
  m: Moment,
  o: MomentOption,
  me: Player,
  def: Player | undefined,
  execution?: ExecutionGrade,
  stamina?: number,
  skillOpts?: ChanceSkillOptions,
): number => {
  const mine = getPlayerAttributes(me)[o.mine];
  const theirs = def ? getPlayerAttributes(def)[o.theirs] : 75;
  const read = o.id === m.best ? READ_BONUS : o.id === m.worst ? -READ_BONUS * 0.6 : 0;
  const stDelta = staminaMomentDelta(stamina ?? m.stamina);
  const skillOut = !skillOpts?.ignoreSkills && m.skills?.length
    ? computeSkillBonus({
        skills: m.skills,
        optionId: o.id,
        quarter: m.quarter,
        at: m.at,
        isBestRead: o.id === m.best,
        revealRead: true,
        gameState: skillOpts?.gameState,
        timingEnabled: skillOpts?.timingEnabled,
        execution,
        missCost: o.missCost,
      })
    : null;
  const skillDelta = skillOut?.bonus ?? 0;
  const effExecution = skillOut?.effectiveExecution ?? execution;
  const baseChance = clamp(o.base + (mine - theirs) * PER_POINT + read + stDelta + skillDelta, 0.08, 0.88);
  if (!effExecution) return baseChance;
  return clamp(baseChance + EXECUTION_DELTA[effExecution], 0.05, 0.95);
};

/** What an option is worth to your team on average (defense: points saved). */
const valueOf = (m: Moment, o: MomentOption, me: Player, def: Player | undefined) => {
  const p = chanceOf(m, o, me, def, undefined, 75, { ignoreSkills: true });
  return p * o.pts - (1 - p) * (o.missCost ?? 0);
};

/** The average choice's worth: what the engine already counts a player for. */
export const averageValue = (m: Moment, me: Player, def: Player | undefined) =>
  m.options.reduce((s, o) => s + valueOf(m, o, me, def), 0) / m.options.length;

const averageMine = (m: Moment, me: Player, def: Player | undefined) =>
  m.options.reduce((s, o) => s + (o.mePts ? chanceOf(m, o, me, def, undefined, 75, { ignoreSkills: true }) * o.pts : 0), 0) / m.options.length;

export const resolveMoment = (
  m: Moment,
  optionId: string,
  me: Player,
  players: { [id: string]: Player },
  rng: Rng = Math.random,
  execution?: ExecutionGrade,
  stamina?: number,
  gameState?: CareerGameSkillState,
): MomentResult => {
  const o = m.options.find((x) => x.id === optionId) ?? m.options[0];
  const def = players[m.defenderId];
  const skillOut = m.skills?.length
    ? computeSkillBonus({
        skills: m.skills,
        optionId: o.id,
        quarter: m.quarter,
        at: m.at,
        isBestRead: o.id === m.best,
        revealRead: true,
        gameState,
        timingEnabled: execution !== undefined,
        execution,
        missCost: o.missCost,
      })
    : null;
  const effExecution = skillOut?.effectiveExecution ?? execution;
  const success = rng() < chanceOf(m, o, me, def, execution, stamina, { gameState, timingEnabled: execution !== undefined });
  const avg = averageValue(m, me, def);
  const isDef = m.kind === 'defense';
  const missCost = effectiveMissCost(o.missCost ?? 0, m.skills);
  const value = success ? o.pts : -missCost;
  const pts = success && o.mePts ? o.pts : 0;
  const ast = success && o.assist ? 1 : 0;
  const stl = success && o.steal ? 1 : 0;
  const teamDelta = isDef ? 0 : value - avg;
  const oppDelta = isDef ? -(value - avg) : 0;
  const meDelta = pts - averageMine(m, me, def);
  const dunk = !!(skillOut?.canDunk && success);

  const skillsUsed: string[] = skillOut ? [...skillOut.activeLabels] : [];
  if (!success && (o.missCost ?? 0) > 0 && skillOut && skillOut.missCostMult < 1 && !skillsUsed.includes('Parede')) {
    skillsUsed.push('Parede');
  }
  if (dunk && !skillsUsed.includes('Enterrada')) {
    skillsUsed.push('Enterrada');
  }

  const defName = firstName(m.defenderName);
  let text: string;
  if (isDef) {
    text = success
      ? (o.steal ? 'Roubo! Você leu o passe.' : 'Parada. Eles saem sem nada.')
      : (o.missCost ? `${defName} castiga a aposta: cesta fácil deles.` : 'Eles pontuam mesmo assim.');
  } else if (success) {
    text = o.assist ? 'Passe certo, cesta do companheiro.' : o.mePts ? `Cesta de ${o.pts}!` : 'O bloqueio funciona: cesta do time.';
  } else {
    text = o.mePts ? `${defName} contesta e a bola não cai.` : 'Não sai nada da jogada.';
  }
  return {
    momentId: m.id, optionId: o.id, success,
    good: o.id === m.best, bad: o.id === m.worst,
    pts, ast, stl, teamDelta, oppDelta, meDelta, text,
    ...(effExecution ? { execution: effExecution } : {}),
    ...(dunk ? { dunk: true } : {}),
    ...(skillsUsed.length > 0 ? { skillsUsed } : {}),
  };
};

/**
 * How the court plays a decided moment out (WatchGameScreen continues the
 * frozen trip with it): which set, who shoots, from where, and whether it falls.
 * On defense it is THEIR trip, their man shooting, falling when you failed.
 */
export interface MomentStage {
  onDefense: boolean;
  shooter: 'me' | 'mate' | 'their';
  play: 'pick_roll' | 'pindown' | 'post_up' | 'iso';
  shotKind: 2 | 3;
  /** True for rim attacks (drive/cut/post/crash), false for mid-range jumpers (pullup). */
  rim?: boolean;
  /** True when Enterrada skill asks for the existing dunk finish (only if geometry allows). */
  dunk?: boolean;
  made: boolean;
  points: number;
  /** You get the assist when it falls. */
  assist: boolean;
}

export const stageOf = (m: Moment, r: MomentResult): MomentStage => {
  if (m.kind === 'defense') {
    return { onDefense: true, shooter: 'their', play: 'iso', shotKind: 2, made: !r.success, points: 2, assist: false };
  }
  switch (r.optionId) {
    case 'three':
    case 'corner':
      return { onDefense: false, shooter: 'me', play: 'pindown', shotKind: 3, made: r.success, points: 3, assist: false };
    case 'post':
      return { onDefense: false, shooter: 'me', play: 'post_up', shotKind: 2, rim: true, made: r.success, points: 2, assist: false };
    case 'pullup':
      return { onDefense: false, shooter: 'me', play: 'iso', shotKind: 2, rim: false, made: r.success, points: 2, assist: false };
    case 'drive':
    case 'cut':
      return { onDefense: false, shooter: 'me', play: 'iso', shotKind: 2, rim: true, ...(r.dunk ? { dunk: true } : {}), made: r.success, points: 2, assist: false };
    case 'crash':
      return { onDefense: false, shooter: 'me', play: 'iso', shotKind: 2, rim: true, made: r.success, points: 2, assist: false };
    case 'pass':
      return { onDefense: false, shooter: 'mate', play: 'pick_roll', shotKind: 2, made: r.success, points: 2, assist: true };
    default: // screen, hold: a teammate finishes the trip you set up
      return { onDefense: false, shooter: 'mate', play: 'pick_roll', shotKind: 2, made: r.success, points: 2, assist: false };
  }
};

/* ------------------------------------------------------------------ */
/* Scheduling moments onto actual on-court half-court possessions      */
/* ------------------------------------------------------------------ */

/** Minimum separation between moments within the same quarter, game-seconds. */
export const MOMENT_MIN_GAP = 40;

/**
 * Finds a half-court pre-shot timestamp in `p` whose frozen frame matches `kind`:
 *   - `ball`: user's offense, `meId` holding the ball;
 *   - `offball`: user's offense, a teammate holding the ball;
 *   - `defense`: opponent's offense, `defenderId` (or user's slot matchup) holding the ball.
 * Returns null if `p` cannot show a matching half-court freeze frame.
 */
export const findSceneTime = (
  p: Possession,
  kind: MomentKind,
  meId: string,
  userSide: CourtSide,
  defenderId: string,
): number | null => {
  if (p.freeThrow || p.fastBreak) return null;
  const oppSide: CourtSide = userSide === 'home' ? 'away' : 'home';
  const expectedSide = kind === 'defense' ? oppSide : userSide;
  if (p.side !== expectedSide) return null;

  const myFive = userSide === 'home' ? p.fiveHome : p.fiveAway;
  const myIdx = myFive?.players.findIndex((pl) => pl.playerId === meId) ?? -1;
  if (myIdx < 0) return null;

  const releaseIdx = p.beats.findIndex((bt) => bt.release);
  if (releaseIdx < 2) return null;

  // After advanceClock's cut-in (0.30 own / 0.42 theirs) and strictly before gather/shot.
  const minCut = p.start + (p.end - p.start) * (p.side === userSide ? 0.34 : 0.44);
  const gatherT = p.beats[releaseIdx - 1].t;
  const maxT = Math.min(gatherT - 0.05, p.end - 2.4);

  for (let i = 1; i <= releaseIdx - 2; i++) {
    // Alley-oop lobs leave holder === null from beat -2 onward in courtStateAt.
    if (p.style === 'alley_oop' && i >= releaseIdx - 2) continue;
    const a = p.beats[i];
    const b = p.beats[i + 1];
    if (a.pass || a.handler === null) continue;
    const lo = Math.max(a.t, minCut);
    const hi = Math.min(b.t - 0.05, maxT);
    if (lo >= hi) continue;

    if (kind === 'ball' && a.handler !== myIdx) continue;
    if (kind === 'offball' && a.handler === myIdx) continue;
    if (kind === 'defense') {
      // On defense, watchDirector matches def[myIdx] against off[myIdx], so your direct man holds the ball.
      const wantIdx = myIdx;
      if (a.handler !== wantIdx) continue;
    }
    return lo + (hi - lo) * 0.4;
  }
  return null;
};

const prestageShooterFor = (
  p: Possession,
  kind: MomentKind,
  meId: string,
  userSide: CourtSide,
  _defenderId: string,
  players: { [id: string]: Player },
): string | null => {
  const myFive = userSide === 'home' ? p.fiveHome : p.fiveAway;
  const oppFive = userSide === 'home' ? p.fiveAway : p.fiveHome;
  if (!myFive || !oppFive) return null;
  const myIdx = myFive.players.findIndex((pl) => pl.playerId === meId);
  if (myIdx < 0) return null;

  if (kind === 'ball') return meId;
  if (kind === 'offball') {
    const mate = myFive.players
      .filter((pl) => pl.playerId !== meId)
      .sort((a, b) => (players[b.playerId]?.ovr ?? 0) - (players[a.playerId]?.ovr ?? 0))[0];
    return mate?.playerId ?? null;
  }
  // Pre-stage the opponent at your slot so you are directly guarding the ball handler on screen.
  return oppFive.players[myIdx]?.playerId ?? oppFive.players[0]?.playerId ?? null;
};

/**
 * Syncs `defenderId`, `defenderName`, and `read` with the actual opposing player
 * guarding `meId` in the frozen frame at `at` (nearest opponent on ball/offball,
 * or the opponent you guard with the ball on defense).
 */
const syncMomentDefender = (
  m: Moment,
  plan: QuarterPlan,
  possIdx: number,
  at: number,
  meId: string,
  userSide: CourtSide,
  players: { [id: string]: Player },
): Moment => {
  const poss = plan.possessions[possIdx];
  if (!poss?.fiveHome || !poss.fiveAway) return m;
  const court = courtStateAt(plan, at, poss.fiveHome, poss.fiveAway);
  if (!court) return m;
  const meState = court.players.find((pl) => pl.playerId === meId);
  if (!meState) return m;
  const opps = court.players.filter((pl) => pl.side !== userSide);
  if (!opps.length) return m;

  let actual = opps[0];
  if (m.kind === 'defense') {
    const holder = opps.find((pl) => pl.hasBall);
    actual = holder
      ?? [...opps].sort((a, b) => Math.hypot(a.x - meState.x, a.z - meState.z) - Math.hypot(b.x - meState.x, b.z - meState.z))[0];
  } else {
    // Closest opponent to you in the frozen frame is literally the man guarding you on screen.
    actual = [...opps].sort((a, b) => Math.hypot(a.x - meState.x, a.z - meState.z) - Math.hypot(b.x - meState.x, b.z - meState.z))[0];
  }

  const defPlayer = players[actual.playerId];
  const defName = defPlayer?.name ?? actual.name;
  const sit = m.situationIdx !== undefined ? SITUATIONS[m.situationIdx] : undefined;
  const nextRead = sit
    ? sit.read(firstName(defName))
    : (m.defenderName && firstName(m.defenderName) !== firstName(defName)
      ? m.read.replace(firstName(m.defenderName), firstName(defName))
      : m.read);

  return {
    ...m,
    defenderId: actual.playerId,
    defenderName: defName,
    read: nextRead,
  };
};

export interface ScheduleMomentsArgs {
  plan: QuarterPlan;
  moments: Moment[];
  meId: string;
  userSide: CourtSide;
  players: { [id: string]: Player };
  /** Earliest quarter-second eligible (defaults to plan.from). */
  from?: number;
  /** Minimum seconds between moments in the same quarter (defaults to 40). */
  minGap?: number;
}

/**
 * Repositions this quarter's pending moments onto real on-court half-court
 * possessions spread at least `minGap` seconds apart. If the player sits out
 * the quarter (or cannot fit all due moments), remaining moments carry over
 * into the next quarter instead of being dropped. Pre-stages a possession's
 * choreography (without changing its outcome) when none naturally matches the
 * moment's read.
 */
export const scheduleMomentsForQuarter = (
  args: ScheduleMomentsArgs,
): { plan: QuarterPlan; moments: Moment[] } => {
  const { meId, userSide, players } = args;
  const q = args.plan.quarter;
  const from = args.from ?? args.plan.from;
  const minGap = args.minGap ?? MOMENT_MIN_GAP;
  const oppSide: CourtSide = userSide === 'home' ? 'away' : 'home';

  const due = args.moments.filter((m) => m.quarter <= q);
  const later = args.moments.filter((m) => m.quarter > q);
  if (due.length === 0) return { plan: args.plan, moments: [...args.moments] };

  let curPlan = args.plan;
  const onCourtIdx: number[] = [];
  curPlan.possessions.forEach((p, idx) => {
    if (p.start < from || p.freeThrow) return;
    const myFive = userSide === 'home' ? p.fiveHome : p.fiveAway;
    if (myFive?.players.some((pl) => pl.playerId === meId)) onCourtIdx.push(idx);
  });

  if (onCourtIdx.length === 0) {
    const carried = due.map((m) => ({ ...m, quarter: q + 1 }));
    return {
      plan: curPlan,
      moments: [...carried, ...later].sort((a, b) => a.quarter - b.quarter || a.at - b.at),
    };
  }

  const usedPoss = new Set<number>();
  const placedTimes: number[] = [];
  const respectsGap = (t: number) => placedTimes.every((pt) => Math.abs(pt - t) >= minGap);

  const scheduled: Moment[] = [];
  const carried: Moment[] = [];

  due.forEach((m, j) => {
    const expectedSide = m.kind === 'defense' ? oppSide : userSide;
    const slotPos = Math.min(onCourtIdx.length - 1, Math.floor(((j + 0.5) / due.length) * onCourtIdx.length));
    const anchor = curPlan.possessions[onCourtIdx[slotPos]];
    const targetT = anchor.start + (anchor.end - anchor.start) * 0.5;

    // Pass 1: find an unused possession that already shows the right half-court scene.
    let bestNat: { idx: number; at: number; cost: number } | null = null;
    for (const idx of onCourtIdx) {
      if (usedPoss.has(idx)) continue;
      const p = curPlan.possessions[idx];
      if (p.side !== expectedSide) continue;
      const t = findSceneTime(p, m.kind, meId, userSide, m.defenderId);
      if (t === null || t < from || !respectsGap(t)) continue;
      const oppFive = userSide === 'home' ? p.fiveAway : p.fiveHome;
      const defPenalty = m.kind === 'defense' && !oppFive?.players.some((pl) => pl.playerId === m.defenderId) ? 500 : 0;
      const cost = Math.abs(t - targetT) + defPenalty;
      if (!bestNat || cost < bestNat.cost) bestNat = { idx, at: t, cost };
    }

    if (bestNat) {
      usedPoss.add(bestNat.idx);
      placedTimes.push(bestNat.at);
      scheduled.push(syncMomentDefender({ ...m, quarter: q, at: bestNat.at }, curPlan, bestNat.idx, bestNat.at, meId, userSide, players));
      return;
    }

    // Pass 2: pre-stage an unused same-side possession into a matching half-court iso
    // while keeping its pre-decision score/result untouched.
    const candidates: { idx: number; cost: number }[] = [];
    for (const idx of onCourtIdx) {
      if (usedPoss.has(idx)) continue;
      const p = curPlan.possessions[idx];
      if (p.side !== expectedSide || p.end - p.start < 6) continue;
      const estT = p.start + (p.end - p.start) * 0.61;
      if (estT < from || p.end - estT < 2.4) continue;
      if (!placedTimes.every((pt) => Math.abs(pt - estT) >= minGap - 1)) continue;
      const oppFive = userSide === 'home' ? p.fiveAway : p.fiveHome;
      const defPenalty = m.kind === 'defense' && !oppFive?.players.some((pl) => pl.playerId === m.defenderId) ? 500 : 0;
      candidates.push({ idx, cost: Math.abs(estT - targetT) + defPenalty });
    }
    candidates.sort((a, b) => a.cost - b.cost);

    let placed = false;
    for (const cand of candidates) {
      const shooterId = prestageShooterFor(curPlan.possessions[cand.idx], m.kind, meId, userSide, m.defenderId, players);
      if (!shooterId) continue;
      const nextPlan = prepareMomentPossession(curPlan, players, cand.idx, shooterId);
      const t = findSceneTime(nextPlan.possessions[cand.idx], m.kind, meId, userSide, m.defenderId);
      if (t !== null && t >= from && respectsGap(t)) {
        curPlan = nextPlan;
        usedPoss.add(cand.idx);
        placedTimes.push(t);
        scheduled.push(syncMomentDefender({ ...m, quarter: q, at: t }, curPlan, cand.idx, t, meId, userSide, players));
        placed = true;
        break;
      }
    }

    if (!placed) {
      carried.push({ ...m, quarter: q + 1 });
    }
  });

  return {
    plan: curPlan,
    moments: [...scheduled, ...carried, ...later].sort((a, b) => a.quarter - b.quarter || a.at - b.at),
  };
};

/** The coach notices how you decide, more than whether it fell. */
export const trustFromMoments = (results: MomentResult[]): number =>
  results.reduce((t, r) => t + (r.good ? 0.45 : r.bad ? -0.4 : 0) + (r.success ? 0.12 : -0.05), 0);

/** Tonight's moments, summed into what the season box score adds to you. */
export const momentTotals = (results: MomentResult[]) => ({
  pts: results.reduce((s, r) => s + r.meDelta, 0),
  ast: results.reduce((s, r) => s + r.ast, 0) * 0.5,
  stl: results.reduce((s, r) => s + r.stl, 0),
});
