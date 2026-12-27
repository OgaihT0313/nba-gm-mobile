// Player origin for Minha Carreira (pure module).
//
// Each origin trades a clear upside for a real drawback, and every line shown
// on the selection card maps directly to a concrete mechanic in careerCreate,
// careerLeague or careerLife. An absent origin (old saves) resolves to neutral.
import type { PlayerAttributes } from '../../types';

export type CareerOriginId = 'street' | 'legacy' | 'college' | 'abroad';

export interface CareerOrigin {
  id: CareerOriginId | 'neutral';
  title: string;
  blurb: string;
  pro: string;
  con: string;
  /** Starting age when entering the draft. */
  startAge: number;
  /** Added to STARTING_OVR before the combine. */
  ovrDelta: number;
  /** Added to hidden ceiling (ceiling is never below current OVR). */
  ceilingDelta: number;
  /** Added to starting attributes (still clamped to normal creation bounds). */
  attrDeltas: Partial<PlayerAttributes>;
  /** Shift on starting coach trust (50 neutral -> 44 for street). */
  trustDelta: number;
  /** Shift on starting locker room relation (50 neutral -> 38 for abroad). */
  lockerDelta: number;
  /** Shift on starting front office relation (50 neutral -> 62 for legacy). */
  frontDelta: number;
  /** Multiplier on negative relation/trust hits from press answers (1.25 for legacy). */
  pressLossMult: number;
}

export const NEUTRAL_ORIGIN: CareerOrigin = {
  id: 'neutral',
  title: 'Padrão',
  blurb: '',
  pro: '',
  con: '',
  startAge: 19,
  ovrDelta: 0,
  ceilingDelta: 0,
  attrDeltas: {},
  trustDelta: 0,
  lockerDelta: 0,
  frontDelta: 0,
  pressLossMult: 1,
};

export const CAREER_ORIGINS: readonly CareerOrigin[] = [
  {
    id: 'street',
    title: 'Quadra de rua',
    blurb: 'Cresceu jogando no asfalto, sem técnico.',
    pro: '+ Drible e infiltração',
    con: '− Disciplina tática',
    startAge: 19,
    ovrDelta: 0,
    ceilingDelta: 0,
    attrDeltas: { playmaking: 3, finishing: 3 },
    trustDelta: -6,
    lockerDelta: 0,
    frontDelta: 0,
    pressLossMult: 1,
  },
  {
    id: 'legacy',
    title: 'Filho de ex-jogador',
    blurb: 'O sobrenome abre portas e cobra caro.',
    pro: '+ Contatos',
    con: '− Pressão da imprensa',
    startAge: 19,
    ovrDelta: 0,
    ceilingDelta: 0,
    attrDeltas: {},
    trustDelta: 0,
    lockerDelta: 0,
    frontDelta: 12,
    pressLossMult: 1.25,
  },
  {
    id: 'college',
    title: 'Estrela da universidade',
    blurb: 'Quatro anos de sistema e jogo grande.',
    pro: '+ Pronto para jogar já',
    con: '− Menos espaço para crescer',
    startAge: 22,
    ovrDelta: 2,
    ceilingDelta: -2,
    attrDeltas: {},
    trustDelta: 0,
    lockerDelta: 0,
    frontDelta: 0,
    pressLossMult: 1,
  },
  {
    id: 'abroad',
    title: 'Veio de fora',
    blurb: 'Trocou de país para tentar a sorte.',
    pro: '+ Leitura de jogo e passe',
    con: '− Vestiário demora a abrir',
    startAge: 19,
    ovrDelta: 0,
    ceilingDelta: 0,
    attrDeltas: { playmaking: 4, perimeterD: 2 },
    trustDelta: 0,
    lockerDelta: -12,
    frontDelta: 0,
    pressLossMult: 1,
  },
];

export const originById = (id: CareerOriginId | undefined): CareerOrigin => {
  if (!id) return NEUTRAL_ORIGIN;
  return CAREER_ORIGINS.find((o) => o.id === id) ?? NEUTRAL_ORIGIN;
};

/** Initial locker-room and front-office relations for an origin (50/50 when absent). */
export const initialRelationsForOrigin = (id: CareerOriginId | undefined): { locker: number; front: number } => {
  const o = originById(id);
  return {
    locker: Math.max(0, Math.min(100, 50 + o.lockerDelta)),
    front: Math.max(0, Math.min(100, 50 + o.frontDelta)),
  };
};

/** Initial fame (0-100) for an origin: 30 for legacy, 15 for everyone else. */
export const initialFameForOrigin = (id: CareerOriginId | undefined): number =>
  id === 'legacy' ? 30 : 15;

/** Multiplier applied to negative deltas on press conference answers. */
export const pressLossMultiplier = (id: CareerOriginId | undefined): number =>
  originById(id).pressLossMult;
