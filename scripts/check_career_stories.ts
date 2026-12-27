// Verificação da etapa 3 de Minha Carreira (histórias, promessas, objetivos):
//   1. Catálogo: tamanho dos textos (<= 210), sem travessão, escolhas <= 28
//      caracteres começando por verbo, 1 fallback, nenhuma escolha dominada,
//      zero anacronismo em era antiga.
//   2. Efeito aplicado = efeito mostrado (inclusive x1,25 imprensa para legacy);
//      determinismo (simDay com estado do PRNG restaurado + tickStory direto);
//      promessa cumprida, cobrada e pausada por lesão; troca de time limpa
//      pendente ligada ao time; save antigo e JSON ida/volta; objetivos.
//   3. 20 carreiras pareadas x 4 políticas = 80 carreiras (240 temporadas),
//      distribuídas em até 4 processos filhos (child_process.fork):
//      9 a 13 histórias/temporada, nenhum arco repetido, sem história nos 2
//      últimos jogos, objetivos entre 35% e 65%, diferença de geral <= 2,5,
//      confiança média entre 30 e 80, fôlego do titular e todas as histórias
//      alcançáveis (forçando estado para as raras).
//
// Rodar via: npm run check -- career_stories
import { SEED } from './harness';
import type { PlayerAttributes } from '../types';
import { ERAS } from '../data/eras';
import {
  CAREER_STYLES,
  HEIGHT_RANGE,
  defaultWeight,
  finishCombine,
  interviewScore,
  runCombineTest,
} from '../services/career/careerCreate';
import { CAREER_ORIGINS, type CareerOriginId } from '../services/career/careerOrigin';
import { DEFAULT_CAREER_LOOK } from '../services/career/careerLook';
import {
  me,
  myTeam,
  newCareer,
  nextGame,
  runSummer,
  simDay,
  simPlayoffs,
} from '../services/career/careerLeague';
import { answerPress, pressFor, relationsOf, requestTrade, type CareerPress } from '../services/career/careerLife';
import { canSpend, favorFor, roleOf, spendPoint, staminaInfo } from '../services/career/careerTrust';
import { buildMoments, chanceOf, staminaMomentDelta } from '../services/career/careerMoments';
import { seasonGamesOf } from '../services/scheduleService';
import type { CareerCreation, CareerGame, CareerState } from '../services/career/careerTypes';
import {
  STORY_CATALOG,
  checkPromisesAfterGame,
  chooseStoryOption,
  effectBadgesOf,
  fameOf,
  instantiateStory,
  moneyOf,
  onTeamChanged,
  resolveStoryFallback,
  staminaOf,
  storyMemoryOf,
  tickStory,
  type ResolvedStoryChoice,
  type StoryEffects,
  type StoryPromise,
} from '../services/career/careerStories';
import {
  buildSeasonGoals,
  ensureSeasonGoals,
  evaluateSeasonGoals,
  settleSeasonGoals,
} from '../services/career/careerGoals';
import { tradeDeadlineGame } from '../services/tradeService';

/* ------------------------------------------------------------------ */
/* Node bindings (sem depender de @types/node) + PRNG controlável      */
/* ------------------------------------------------------------------ */

interface ChildProcessLike {
  on(event: 'message', listener: (msg: WorkerResult) => void): void;
  on(event: 'exit', listener: (code: number | null, signal: string | null) => void): void;
  on(event: 'error', listener: (err: Error) => void): void;
  disconnect?: () => void;
}

declare const require: (id: string) => unknown;
declare const process: {
  argv: string[];
  env: { [k: string]: string | undefined };
  exitCode?: number;
  send?: (msg: unknown, cb?: () => void) => void;
  disconnect?: () => void;
  on: (ev: string, fn: (...args: unknown[]) => void) => void;
};

const makePrng = (initialSeed: number) => {
  let state = initialSeed >>> 0;
  return {
    next(): number {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
    getState(): number {
      return state;
    },
    setState(s: number): void {
      state = s >>> 0;
    },
  };
};

const mixSeed = (base: number, a: number, b: number): number => {
  let h = (base ^ 2166136261) >>> 0;
  h = Math.imul(h ^ (a >>> 0), 16777619) >>> 0;
  h = Math.imul(h ^ (b >>> 0), 16777619) >>> 0;
  return h >>> 0;
};

// Substitui Math.random por um gerador semeado com get/set de estado para
// replay exato na checagem de determinismo e pareamento entre políticas.
const gameRng = makePrng(SEED);
const getRngState = () => gameRng.getState();
const setRngState = (s: number) => gameRng.setState(s);
Math.random = () => gameRng.next();

type Policy = 'first' | 'last' | 'random' | 'fallback';
const POLICIES: Policy[] = ['first', 'last', 'random', 'fallback'];
const SEASONS = 3;
const MAX_WORKERS = 4;

interface PolicyAccum {
  ovrs: number[];
  trusts: number[];
  counts: number[];
}

interface BandAccum {
  cansado: number;
  normal: number;
  inteiro: number;
  total: number;
}

interface WorkerResult {
  part: number;
  policyStats: Record<Policy, PolicyAccum>;
  goalRates: Record<'individual' | 'position' | 'team', { met: number; total: number }>;
  staminaBands: { starter: BandAccum; bench: BandAccum };
  seenStories: string[];
  outOfBandSeasons: number;
  lateSeasonStories: number;
  repeatedArcErrors: number;
  pressCollisionErrors: number;
  playoffPendingErrors: number;
}

const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);
const round1 = (v: number) => Math.round(v * 10) / 10;

const makeCreation = (idx: number, origin?: CareerOriginId): CareerCreation => {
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
    origin,
    look: DEFAULT_CAREER_LOOK,
  };
};

const spendAll = (s: CareerState): CareerState => {
  const style = CAREER_STYLES.find((x) => x.id === s.creation.style)!;
  let next = s;
  for (let guard = 0; guard < 200; guard++) {
    const p = next.league.players[next.meId];
    const key = [...style.strengths].sort((a, b) => p.attributes![a] - p.attributes![b])[0] as keyof PlayerAttributes;
    if (!canSpend(next, key).ok) break;
    next = spendPoint(next, key);
  }
  return next;
};

// Pré-draft determinístico gerado uma única vez por processo com a mesma semente
// derivada de SEED, garantindo igualdade entre pai e processos filhos.
let cachedPreDraftLeague: string | null = null;
const getFinishedPreDraftLeague = (): CareerState['league'] => {
  if (!cachedPreDraftLeague) {
    const prevRng = getRngState();
    setRngState(mixSeed(SEED, 0, 0x13579bdf));
    let s = newCareer(makeCreation(99, 'street'));
    while (s.league.status === 'active') s = simDay(s);
    s = simPlayoffs(s);
    cachedPreDraftLeague = JSON.stringify(s.league);
    setRngState(prevRng);
  }
  return JSON.parse(cachedPreDraftLeague) as CareerState['league'];
};

const draftReadyCareer = (creation: CareerCreation, eraId?: string): CareerState => {
  let s = newCareer(creation, eraId);
  if (!eraId) {
    s = { ...s, league: getFinishedPreDraftLeague() };
  } else {
    while (s.league.status === 'active') s = simDay(s);
    s = simPlayoffs(s);
  }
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
  return { ...runSummer({ ...s, combine }, { player: prospect, combine }), phase: 'season' };
};

/** Executa carreiras pareadas [startC, endC) nas 4 políticas com semente pareada. */
const runPairedSlice = (part: number, startC: number, endC: number): WorkerResult => {
  const policyStats: Record<Policy, PolicyAccum> = {
    first: { ovrs: [], trusts: [], counts: [] },
    last: { ovrs: [], trusts: [], counts: [] },
    random: { ovrs: [], trusts: [], counts: [] },
    fallback: { ovrs: [], trusts: [], counts: [] },
  };
  const goalRates: Record<'individual' | 'position' | 'team', { met: number; total: number }> = {
    individual: { met: 0, total: 0 },
    position: { met: 0, total: 0 },
    team: { met: 0, total: 0 },
  };
  const staminaBands = {
    starter: { cansado: 0, normal: 0, inteiro: 0, total: 0 },
    bench: { cansado: 0, normal: 0, inteiro: 0, total: 0 },
  };
  const seenStories = new Set<string>();
  let outOfBandSeasons = 0;
  let lateSeasonStories = 0;
  let repeatedArcErrors = 0;
  let pressCollisionErrors = 0;
  let playoffPendingErrors = 0;

  for (let c = startC; c < endC; c++) {
    const origin = CAREER_ORIGINS[c % CAREER_ORIGINS.length].id as CareerOriginId;
    const creation = makeCreation(c, origin);
    // Pareamento: mesma criação, origem, draft e semente inicial para as 4 políticas.
    setRngState(mixSeed(SEED, c, 0x517cc1b7));
    const drafted = draftReadyCareer(creation);
    const draftedJson = JSON.stringify(drafted);
    const postDraftRng = getRngState();

    for (const policy of POLICIES) {
      let s = JSON.parse(draftedJson) as CareerState;
      setRngState(postDraftRng);
      // Gerador exclusivo da política 'random': nunca consome o PRNG do jogo.
      const policyRng = makePrng(mixSeed(SEED, c, 0x9e3779b9));
      const startedArcs = new Set<string>();

      for (let y = 0; y < SEASONS; y++) {
        let seasonStories = 0;
        const trustsThisSeason: number[] = [];
        const totalSeasonGames = seasonGamesOf(s.league.schedule);

        while (s.league.status === 'active') {
          s = simDay(s);
          s = spendAll(s);
          trustsThisSeason.push(s.trust);

          const r = roleOf(s);
          if (s.games.length >= 6 && r.label !== 'Lesionado') {
            const st = staminaOf(s);
            const bucket = r.rank <= 1 ? staminaBands.starter : staminaBands.bench;
            bucket.total++;
            if (st < 42) bucket.cansado++;
            else if (st <= 72) bucket.normal++;
            else bucket.inteiro++;
          }

          if (s.story) {
            seasonStories++;
            if (s.games.length > totalSeasonGames - 2) lateSeasonStories++;
            seenStories.add(s.story.id);
            if (s.press && s.press.day === s.story.day) pressCollisionErrors++;
            if (s.story.arc && s.story.chapter === 1) {
              if (startedArcs.has(s.story.arc)) repeatedArcErrors++;
              startedArcs.add(s.story.arc);
            }

            if (policy === 'first') {
              s = chooseStoryOption(s, s.story.choices[0].id).state;
            } else if (policy === 'last') {
              s = chooseStoryOption(s, s.story.choices[s.story.choices.length - 1].id).state;
            } else if (policy === 'random') {
              const pick = s.story.choices[Math.floor(policyRng.next() * s.story.choices.length)];
              s = chooseStoryOption(s, pick.id).state;
            } else {
              s = resolveStoryFallback(s);
            }
          }

          if (s.press) s = answerPress(s, s.press.answers[0].id);
        }

        for (const gp of evaluateSeasonGoals(s)) {
          goalRates[gp.goal.slot].total++;
          if (gp.met) goalRates[gp.goal.slot].met++;
        }

        if (seasonStories < 9 || seasonStories > 13) outOfBandSeasons++;
        policyStats[policy].counts.push(seasonStories);
        policyStats[policy].trusts.push(avg(trustsThisSeason));

        s = simPlayoffs(s);
        if (s.story !== undefined) playoffPendingErrors++;
        if (y < SEASONS - 1) s = runSummer(s);
      }

      policyStats[policy].ovrs.push(me(s)?.ovr ?? 0);
    }
  }

  return {
    part,
    policyStats,
    goalRates,
    staminaBands,
    seenStories: [...seenStories],
    outOfBandSeasons,
    lateSeasonStories,
    repeatedArcErrors,
    pressCollisionErrors,
    playoffPendingErrors,
  };
};

/* ------------------------------------------------------------------ */
/* Modo filho: executa só a fatia de carreiras e devolve por IPC       */
/* ------------------------------------------------------------------ */

const workerIdx = process.argv.indexOf('--worker');
if (workerIdx >= 0) {
  const part = Number(process.argv[workerIdx + 1] ?? 0);
  const startC = Number(process.argv[workerIdx + 2] ?? 0);
  const endC = Number(process.argv[workerIdx + 3] ?? 0);
  const out = runPairedSlice(part, startC, endC);
  if (typeof process.send === 'function') {
    process.send(out, () => {
      process.disconnect?.();
    });
  } else {
    throw new Error('Processo filho sem canal IPC (process.send ausente).');
  }
} else {
  /* ------------------------------------------------------------------ */
  /* Modo pai: seções 1..7 + coordenação dos filhos + agregação         */
  /* ------------------------------------------------------------------ */
  const PER_POLICY = Math.max(1, Number(process.argv[2] ?? 20));

  let failures = 0;
  const check = (label: string, ok: boolean, detail = '') => {
    if (!ok) {
      failures++;
      console.log(`  FAIL ${label}${detail ? `: ${detail}` : ''}`);
    }
  };

  const t0 = Date.now();
  setRngState(mixSeed(SEED, 0, 0x2468ace0));
  const baseSample = draftReadyCareer(makeCreation(0, 'street'));
  let sampleMid = baseSample;
  for (let d = 0; d < 12 && sampleMid.league.status === 'active'; d++) {
    sampleMid = simDay(sampleMid);
    if (sampleMid.story) sampleMid = resolveStoryFallback(sampleMid);
  }

  /* ------------------------------------------------------------------ */
  /* 1. Verificação estática do catálogo: textos, escolhas e dominação   */
  /* ------------------------------------------------------------------ */

  const STAT_KEYS: (keyof StoryEffects)[] = ['trust', 'locker', 'front', 'stamina', 'devPoints', 'fame', 'money'];
  const DASH_RE = /[—–]/;
  const MODERN_RE = /\b(internet|redes?\s+sociais?|nas\s+redes|celular|smartphone|vídeo|video|podcast|live|viral|app|online|digital|stories)\b/i;
  const VERB_START_RE = /^(Ir|[A-ZÁÉÍÓÚÂÊÔÃÕÇ][a-záéíóúâêôãõç]*(ar|er|ir|or|ôr))$/;

  const isDominated = (a: ResolvedStoryChoice, b: ResolvedStoryChoice): boolean => {
    if (a.promise && !b.promise) return false;
    if (a.next?.storyId !== b.next?.storyId) return false;
    if (a.flag?.key !== b.flag?.key || a.flag?.value !== b.flag?.value) return false;
    if (!a.risk && b.risk) return false;
    let strictlyWorseInSome = false;
    for (const k of STAT_KEYS) {
      const va = a.effects[k] ?? 0;
      const vb = b.effects[k] ?? 0;
      if (va > vb) return false;
      if (va < vb) strictlyWorseInSome = true;
    }
    return strictlyWorseInSome || JSON.stringify(a.effects) === JSON.stringify(b.effects);
  };

  check('catálogo tem pelo menos 38 histórias', STORY_CATALOG.length >= 38, `count=${STORY_CATALOG.length}`);

  for (const moneyAmount of [0, 100_000]) {
    const probe: CareerState = { ...sampleMid, money: moneyAmount, fame: 40 };
    for (const tpl of STORY_CATALOG) {
      const inst = instantiateStory(tpl, probe);
      check(`${tpl.id} ($${moneyAmount}): texto <= 210 chars`, inst.text.length <= 210, `len=${inst.text.length}`);
      check(`${tpl.id} ($${moneyAmount}): sem travessão`, !DASH_RE.test(inst.title) && !DASH_RE.test(inst.text));
      check(`${tpl.id} ($${moneyAmount}): 2 ou 3 escolhas`, inst.choices.length >= 2 && inst.choices.length <= 3, `n=${inst.choices.length}`);
      const fbCount = inst.choices.filter((c) => c.fallback).length;
      check(`${tpl.id} ($${moneyAmount}): exatamente 1 fallback`, fbCount === 1, `fb=${fbCount}`);

      for (const ch of inst.choices) {
        check(`${tpl.id}.${ch.id}: escolha <= 28 chars`, ch.label.length <= 28, `len=${ch.label.length} "${ch.label}"`);
        const firstWord = ch.label.trim().split(/\s+/)[0] ?? '';
        check(`${tpl.id}.${ch.id}: começa por verbo`, VERB_START_RE.test(firstWord), `"${ch.label}"`);
        check(`${tpl.id}.${ch.id}: sem travessão em label/outcome`, !DASH_RE.test(ch.label) && !DASH_RE.test(ch.outcome));
        check(
          `${tpl.id}.${ch.id}: não promete gastar mais dinheiro do que existe`,
          (ch.effects.money ?? 0) >= -moneyOf(probe),
          `money=${ch.effects.money} avail=${moneyOf(probe)}`,
        );
      }

      for (let i = 0; i < inst.choices.length; i++) {
        for (let j = 0; j < inst.choices.length; j++) {
          if (i === j) continue;
          const a = inst.choices[i];
          const b = inst.choices[j];
          const dom = isDominated({ ...a, flag: undefined }, { ...b, flag: undefined });
          check(`${tpl.id} ($${moneyAmount}): "${a.id}" não dominada por "${b.id}"`, !dom);
        }
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /* 2. Era antiga sem nada moderno                                      */
  /* ------------------------------------------------------------------ */

  {
    const oldEra = ERAS[0];
    const oldState: CareerState = {
      ...sampleMid,
      mode: 'era',
      startYear: parseInt(oldEra.seasonLabel, 10),
      money: 100_000,
      fame: 40,
    };
    for (const tpl of STORY_CATALOG) {
      const inst = instantiateStory(tpl, oldState);
      const bag = [
        inst.eyebrow,
        inst.title,
        inst.text,
        ...inst.choices.flatMap((c) => [c.label, c.outcome, c.risk?.label ?? '', c.risk?.outcome ?? '']),
      ].join(' | ');
      check(`era antiga (${oldEra.seasonLabel}) sem termo moderno em ${tpl.id}`, !MODERN_RE.test(bag), bag);
    }
  }

  /* ------------------------------------------------------------------ */
  /* 3. Efeito aplicado = efeito mostrado + legacy x1,25 + fôlego        */
  /* ------------------------------------------------------------------ */

  {
    const midNeutral: CareerState = {
      ...sampleMid,
      creation: { ...sampleMid.creation, origin: 'legacy' },
      trust: 50,
      relations: { locker: 50, front: 50 },
      devPoints: 3,
      fame: 50,
      money: 100_000,
      league: {
        ...sampleMid.league,
        players: {
          ...sampleMid.league.players,
          [sampleMid.meId]: { ...sampleMid.league.players[sampleMid.meId], load: 40 },
        },
      },
    };

    for (const tpl of STORY_CATALOG) {
      const inst = instantiateStory(tpl, midNeutral);
      for (const ch of inst.choices) {
        const badges = effectBadgesOf(ch);
        const withStory: CareerState = { ...midNeutral, story: inst };
        const { state: after, result } = chooseStoryOption(withStory, ch.id, () => 0.99);
        const expectedDeltas: Partial<Record<keyof StoryEffects, number>> = {
          trust: ch.effects.trust ?? 0,
          locker: ch.effects.locker ?? 0,
          front: ch.effects.front ?? 0,
          stamina: ch.effects.stamina ?? 0,
          devPoints: ch.effects.devPoints ?? 0,
          fame: ch.effects.fame ?? 0,
          money: ch.effects.money ?? 0,
        };
        const actualDeltas: Record<keyof StoryEffects, number> = {
          trust: round1(after.trust - midNeutral.trust),
          locker: round1(relationsOf(after).locker - relationsOf(midNeutral).locker),
          front: round1(relationsOf(after).front - relationsOf(midNeutral).front),
          stamina: staminaOf(after) - staminaOf(midNeutral),
          devPoints: after.devPoints - midNeutral.devPoints,
          fame: round1(fameOf(after) - fameOf(midNeutral)),
          money: moneyOf(after) - moneyOf(midNeutral),
        };
        for (const k of STAT_KEYS) {
          check(
            `efeito aplicado == efeito declarado (${tpl.id}.${ch.id}.${k})`,
            Math.abs(actualDeltas[k] - (expectedDeltas[k] ?? 0)) < 0.01,
            `actual=${actualDeltas[k]} expected=${expectedDeltas[k]}`,
          );
        }
        const nonZeroCount = STAT_KEYS.filter((k) => (ch.effects[k] ?? 0) !== 0).length;
        const statBadges = badges.filter((b) => b.tone === 'good' || b.tone === 'bad').length;
        check(
          `badges refletem todos os efeitos (${tpl.id}.${ch.id})`,
          statBadges >= nonZeroCount,
          `badges=${statBadges} nonZero=${nonZeroCount}`,
        );
        check(`resultado traz o mesmo número de mudanças (${tpl.id}.${ch.id})`, result.changes.length === nonZeroCount);
      }
    }

    const pressTpl = STORY_CATALOG.find((t) => t.id === 'legacy_1')!;
    const legacyInst = instantiateStory(pressTpl, midNeutral);
    const defiant = legacyInst.choices.find((c) => c.id === 'defiant')!;
    check('legacy em história de imprensa aplica perda x1,25 (-4 -> -5)', defiant.effects.trust === -5 && defiant.effects.front === -5);
    const nonLegacyInst = instantiateStory(pressTpl, { ...midNeutral, creation: { ...midNeutral.creation, origin: 'street' } });
    const defiantStreet = nonLegacyInst.choices.find((c) => c.id === 'defiant')!;
    check('outra origem em história de imprensa mantém perda 1,0x (-4)', defiantStreet.effects.trust === -4 && defiantStreet.effects.front === -4);

    const sp1 = instantiateStory(STORY_CATALOG.find((t) => t.id === 'sponsor_1')!, midNeutral);
    const pushChoice = sp1.choices.find((c) => c.id === 'push')!;
    check('sponsor_1 push exibe ganho de contrato maior depois', effectBadgesOf(pushChoice).some((b) => b.text.includes('Contrato maior depois')));
    const sp2Tpl = STORY_CATALOG.find((t) => t.id === 'sponsor_2')!;
    const baseMem = storyMemoryOf(midNeutral);
    const sp2Base = instantiateStory(sp2Tpl, { ...midNeutral, stories: { ...baseMem, flags: { sponsor_1: 'warm' } } });
    const sp2Hard = instantiateStory(sp2Tpl, { ...midNeutral, stories: { ...baseMem, flags: { sponsor_1: 'hard' } } });
    const payBase = sp2Base.choices.find((c) => c.id === 'go_event')!.effects.money ?? 0;
    const payHard = sp2Hard.choices.find((c) => c.id === 'go_event')!.effects.money ?? 0;
    check('sponsor_1 push aumenta de fato o pagamento em sponsor_2', payHard > payBase, `base=${payBase} hard=${payHard}`);

    check('fôlego neutro em 42..72, +0,05 em 100 e -0,05 em 0',
      Math.abs(staminaMomentDelta(100) - 0.05) < 1e-9
      && staminaMomentDelta(72) === 0
      && staminaMomentDelta(42) === 0
      && Math.abs(staminaMomentDelta(0) + 0.05) < 1e-9
      && Math.abs(staminaMomentDelta(21) + 0.025) < 1e-9
      && staminaMomentDelta(undefined) === 0);
    check('rótulos de fôlego (Inteiro / Normal / Cansado)',
      staminaInfo(80).word === 'Inteiro' && staminaInfo(55).word === 'Normal' && staminaInfo(35).word === 'Cansado');
    check('favorFor reflete fôlego alto e baixo', favorFor(50, 90) > favorFor(50, 55) && favorFor(50, 20) < favorFor(50, 55));
    const oppT = midNeutral.league.teams.find((t) => t.id !== myTeam(midNeutral)!.id)!;
    const meP = midNeutral.league.players[midNeutral.meId];
    const mFresh = buildMoments(meP, oppT, midNeutral.league.players, 1, () => 0.4, 95)[0];
    const mNorm = buildMoments(meP, oppT, midNeutral.league.players, 1, () => 0.4, 55)[0];
    const mTired = buildMoments(meP, oppT, midNeutral.league.players, 1, () => 0.4, 15)[0];
    const defP = midNeutral.league.players[mNorm.defenderId];
    const opt0 = mNorm.options[0];
    check('chanceOf aumenta com fôlego alto e reduz com cansaço',
      chanceOf(mFresh, opt0, meP, defP) > chanceOf(mNorm, opt0, meP, defP)
      && chanceOf(mTired, opt0, meP, defP) < chanceOf(mNorm, opt0, meP, defP));

    // Coletivas de imprensa: nenhuma resposta dominada e lesionado não recebe pergunta de papel/fase.
    const tPress = myTeam(midNeutral)!;
    const pPress = midNeutral.league.players[midNeutral.meId];
    const cleanPressBase: CareerState = {
      ...midNeutral,
      press: undefined,
      lastPressDay: -20,
      league: {
        ...midNeutral.league,
        gamesPlayed: 35,
        teams: midNeutral.league.teams.map((tm) => (tm.id === tPress.id ? { ...tm, wins: 18, losses: 17, playerAbsences: undefined } : tm)),
      },
    };
    const mkLine = (pts: number, min = 30) => ({ min, pts, reb: 5, ast: 4, stl: 1, blk: 0, tov: 1 });
    const pressCases: { topic: CareerPress['topic']; state: CareerState }[] = [
      {
        topic: 'role',
        state: {
          ...cleanPressBase,
          trust: 0,
          league: { ...cleanPressBase.league, players: { ...cleanPressBase.league.players, [midNeutral.meId]: { ...pPress, ovr: 55, contractYears: 3 } } },
        },
      },
      {
        topic: 'slump',
        state: {
          ...cleanPressBase,
          trust: 80,
          league: { ...cleanPressBase.league, players: { ...cleanPressBase.league.players, [midNeutral.meId]: { ...pPress, ovr: 90, contractYears: 3 } } },
          games: cleanPressBase.games.slice(-5).map((g) => ({ ...g, line: mkLine(2, 34) })),
        },
      },
      {
        topic: 'hot',
        state: {
          ...cleanPressBase,
          trust: 80,
          league: { ...cleanPressBase.league, players: { ...cleanPressBase.league.players, [midNeutral.meId]: { ...pPress, ovr: 84, contractYears: 3 } } },
          games: cleanPressBase.games.slice(-5).map((g) => ({ ...g, line: mkLine(45, 30) })),
        },
      },
      {
        topic: 'contract',
        state: {
          ...cleanPressBase,
          trust: 80,
          league: { ...cleanPressBase.league, players: { ...cleanPressBase.league.players, [midNeutral.meId]: { ...pPress, ovr: 82, contractYears: 1, nextSalary: undefined } } },
          games: cleanPressBase.games.slice(-5).map((g) => ({ ...g, line: mkLine(14, 28) })),
        },
      },
      {
        topic: 'losing',
        state: {
          ...cleanPressBase,
          trust: 80,
          league: {
            ...cleanPressBase.league,
            teams: cleanPressBase.league.teams.map((tm) => (tm.id === tPress.id ? { ...tm, wins: 5, losses: 30, playerAbsences: undefined } : tm)),
            players: { ...cleanPressBase.league.players, [midNeutral.meId]: { ...pPress, ovr: 82, contractYears: 3 } },
          },
          games: cleanPressBase.games.slice(-5).map((g) => ({ ...g, line: mkLine(14, 28) })),
        },
      },
    ];
    for (const pc of pressCases) {
      let got: CareerPress | null = null;
      for (let attempt = 0; attempt < 25 && !got; attempt++) got = pressFor(pc.state);
      check(`coletiva ${pc.topic} dispara no estado esperado`, got?.topic === pc.topic, `got=${got?.topic ?? 'null'}`);
      if (got) {
        for (let i = 0; i < got.answers.length; i++) {
          for (let j = 0; j < got.answers.length; j++) {
            if (i === j) continue;
            const a = got.answers[i];
            const b = got.answers[j];
            const dom = a.trust <= b.trust && a.locker <= b.locker && a.front <= b.front;
            check(`coletiva ${pc.topic}: "${a.id}" não dominada por "${b.id}"`, !dom);
          }
        }
      }
    }
    // Titular lesionado não recebe coletiva de papel, fase ruim ou fase boa.
    for (const pc of pressCases.slice(0, 3)) {
      const injState: CareerState = {
        ...pc.state,
        league: {
          ...pc.state.league,
          teams: pc.state.league.teams.map((tm) => (
            tm.id === tPress.id ? { ...tm, playerAbsences: { [midNeutral.meId]: { reason: 'injury', duration: 4 } } } : tm
          )),
        },
      };
      let wrong: CareerPress | null = null;
      for (let attempt = 0; attempt < 15 && !wrong; attempt++) {
        const q = pressFor(injState);
        if (q && (q.topic === 'role' || q.topic === 'slump' || q.topic === 'hot')) wrong = q;
      }
      check(`lesionado não recebe coletiva de ${pc.topic}`, wrong === null, `got=${wrong?.topic ?? 'null'}`);
    }
  }

  /* ------------------------------------------------------------------ */
  /* 4. Promessas: paga certo, cobra certo e lesão não cobra             */
  /* ------------------------------------------------------------------ */

  {
    const oppId = nextGame(sampleMid)?.opponentId ?? 'bos';
    const mkPromise = (id: string, kind: StoryPromise['kind'], target: number): StoryPromise => ({
      id,
      kind,
      label: `Meta ${target}`,
      target,
      gamesNeeded: 1,
      gamesDone: 0,
      createdDay: sampleMid.league.gamesPlayed,
      teamId: myTeam(sampleMid)!.id,
      reward: { trust: 5, fame: 4 },
      penalty: { trust: -4, fame: -3 },
    });

    const baseP: CareerState = { ...sampleMid, trust: 50, fame: 30, promises: [mkPromise('p1', 'pts_next', 18)] };
    const goodGame: CareerGame = {
      day: 20, opponentId: oppId, home: true, teamScore: 110, oppScore: 102,
      line: { min: 30, pts: 22, reb: 5, ast: 4, stl: 1, blk: 0, tov: 2 }, trust: 50,
    };
    const kept = checkPromisesAfterGame(baseP, goodGame, false);
    check('promessa cumprida paga recompensa', kept.trust === 55 && fameOf(kept) === 34 && (kept.promises?.length ?? 0) === 0);
    check('promessa cumprida registra no feed', kept.feed[0]?.text.includes('Promessa cumprida'));

    const badGame: CareerGame = {
      day: 20, opponentId: oppId, home: true, teamScore: 95, oppScore: 108,
      line: { min: 28, pts: 9, reb: 3, ast: 2, stl: 0, blk: 0, tov: 3 }, trust: 50,
    };
    const broken = checkPromisesAfterGame(baseP, badGame, false);
    check('promessa não cumprida cobra penalidade', broken.trust === 46 && fameOf(broken) === 27 && (broken.promises?.length ?? 0) === 0);
    check('promessa não cumprida registra no feed', broken.feed[0]?.text.includes('Promessa não cumprida'));

    const injuredGame: CareerGame = {
      day: 20, opponentId: oppId, home: true, teamScore: 95, oppScore: 108, line: undefined, trust: 50,
    };
    const waited = checkPromisesAfterGame(baseP, injuredGame, true);
    check('lesão não cobra promessa (espera intacta)', waited.trust === 50 && fameOf(waited) === 30 && waited.promises?.length === 1);
  }

  /* ------------------------------------------------------------------ */
  /* 5. Determinismo: replay com estado do PRNG + tickStory direto       */
  /* ------------------------------------------------------------------ */

  {
    let s = baseSample;
    let beforeSpawn: CareerState | null = null;
    for (let d = 0; d < 25 && s.league.status === 'active'; d++) {
      const savedRng = getRngState();
      const next = simDay(s);
      if (next.story) {
        beforeSpawn = s;
        const afterRng = getRngState();
        setRngState(savedRng);
        const replay = simDay(JSON.parse(JSON.stringify(beforeSpawn)) as CareerState);
        setRngState(afterRng);
        check('mesmo estado gera exatamente a mesma história', replay.story?.id === next.story.id && replay.story?.text === next.story.text);
        check('mesmo estado gera exatamente as mesmas escolhas', JSON.stringify(replay.story?.choices) === JSON.stringify(next.story.choices));
        break;
      }
      s = next;
    }
    check('história nasceu nos primeiros 25 dias', beforeSpawn !== null);

    // Checagem direta: tickStory duas vezes sobre o mesmo estado clonado (sem restaurar Math.random).
    const tickReady: CareerState = {
      ...sampleMid,
      story: undefined,
      press: undefined,
      stories: { ...storyMemoryOf(sampleMid), nextDueGame: sampleMid.games.length },
    };
    const tickA = tickStory(JSON.parse(JSON.stringify(tickReady)) as CareerState);
    const tickB = tickStory(JSON.parse(JSON.stringify(tickReady)) as CareerState);
    check('tickStory direto em estado clonado gera a mesma história',
      !!tickA.story && tickA.story.id === tickB.story?.id && tickA.story.text === tickB.story?.text);
    check('tickStory direto em estado clonado gera as mesmas escolhas',
      !!tickA.story && JSON.stringify(tickA.story.choices) === JSON.stringify(tickB.story?.choices));
  }

  /* ------------------------------------------------------------------ */
  /* 6. Troca de time limpa pendente ligada ao time                      */
  /* ------------------------------------------------------------------ */

  {
    const teamNow = myTeam(sampleMid)!;
    const otherTeam = sampleMid.league.teams.find((t) => t.id !== teamNow.id)!;
    const teamBoundTpl = STORY_CATALOG.find((t) => t.id === 'os_bench')!;
    const stateWithPending: CareerState = {
      ...sampleMid,
      story: instantiateStory(teamBoundTpl, sampleMid),
      stories: {
        nextDueGame: 20,
        lastStoryDay: 12,
        completedArcs: ['mentor', 'family'],
        usedOneShots: {},
        flags: {},
        queued: [
          { storyId: 'mentor_2', arc: 'mentor', dueDay: 22, teamBound: true, teamId: teamNow.id },
          { storyId: 'family_2', arc: 'family', dueDay: 24, teamBound: false, teamId: teamNow.id },
        ],
        seenThisSeason: 2,
      },
    };
    const moved = onTeamChanged(stateWithPending, teamNow.id, otherTeam.id);
    check('troca de time limpa história pendente ligada ao time', moved.story === undefined);
    check('troca de time limpa capítulo na fila ligado ao time', !moved.stories?.queued.some((q) => q.storyId === 'mentor_2'));
    check('troca de time mantém capítulo na fila que ainda faz sentido', !!moved.stories?.queued.some((q) => q.storyId === 'family_2'));

    let sTrade = baseSample;
    for (let d = 0; d < 18 && sTrade.league.status === 'active'; d++) {
      sTrade = simDay(sTrade);
      if (sTrade.story) sTrade = resolveStoryFallback(sTrade);
    }
    const pendingTrade: CareerState = { ...sTrade, trust: 20, story: instantiateStory(teamBoundTpl, sTrade) };
    const afterReq = requestTrade(pendingTrade, () => 0.01);
    if (myTeam(afterReq)?.id !== myTeam(pendingTrade)?.id) {
      check('requestTrade limpa pendente ligada ao time', afterReq.story === undefined);
    }
  }

  /* ------------------------------------------------------------------ */
  /* 7. Save antigo, JSON ida e volta e objetivos da temporada           */
  /* ------------------------------------------------------------------ */

  {
    const stripped = JSON.parse(JSON.stringify(sampleMid)) as CareerState;
    delete stripped.fame;
    delete stripped.money;
    delete stripped.story;
    delete stripped.stories;
    delete stripped.promises;
    delete stripped.goals;
    delete stripped.goalsSeason;
    delete stripped.formerTeamId;

    check('save antigo abre com fama/dinheiro padrão', fameOf(stripped) === 15 && moneyOf(stripped) === 0);
    const initialGoals = buildSeasonGoals(baseSample);
    check('início da temporada gera 3 objetivos', initialGoals.length === 3);
    check('nenhum objetivo promete prêmio inexistente ("Time do ano dos novatos")', initialGoals.every((g) => !g.label.includes('Time do ano')));

    const midWithGoals = ensureSeasonGoals(stripped);
    check('save antigo gera 3 objetivos de meio de temporada', midWithGoals.goals?.length === 3);
    const midProgress = evaluateSeasonGoals(midWithGoals);
    check('save antigo não dá objetivos já cumpridos de graça', midProgress.every((g) => !g.met), midProgress.map((g) => `${g.goal.label}:${g.met}`).join(', '));
    const afterOneDay = simDay(stripped);
    check('save antigo não dispara história retroativa no 1º dia', afterOneDay.story === undefined);

    const tpl = STORY_CATALOG.find((t) => t.id === 'sponsor_2')!;
    const rich: CareerState = {
      ...ensureSeasonGoals(sampleMid),
      fame: 42,
      money: 150_000,
      story: instantiateStory(tpl, sampleMid),
    };
    const rt = JSON.parse(JSON.stringify(rich)) as CareerState;
    check('JSON ida e volta preserva história, fama, dinheiro e objetivos',
      rt.story?.id === 'sponsor_2' && fameOf(rt) === 42 && moneyOf(rt) === 150_000 && rt.goals?.length === 3);
    const resolved = chooseStoryOption(rt, rt.story!.choices[0].id).state;
    check('história restaurada do JSON resolve normalmente', resolved.story === undefined && moneyOf(resolved) > 150_000);

    const sampleWithStats: CareerState = {
      ...sampleMid,
      league: {
        ...sampleMid.league,
        players: {
          ...sampleMid.league.players,
          [sampleMid.meId]: {
            ...sampleMid.league.players[sampleMid.meId],
            seasonStats: { gp: 10, mpg: 22, ppg: 12, rpg: 4, apg: 3, spg: 1, bpg: 0.4, tpg: 1.5 },
          },
        },
      },
    };
    const activeGoalState: CareerState = {
      ...sampleWithStats,
      goals: [
        { id: 'ga1', slot: 'individual', kind: 'ind_ppg', label: '1 ponto', target: 0.1, season: sampleMid.league.gmLegacy.seasons },
        { id: 'ga2', slot: 'position', kind: 'pos_mpg', label: '1 minuto', target: 0.1, season: sampleMid.league.gmLegacy.seasons },
        { id: 'ga3', slot: 'team', kind: 'team_wins', label: '1 vitória', target: 1, season: sampleMid.league.gmLegacy.seasons },
      ],
    };
    const midStatus = evaluateSeasonGoals(activeGoalState);
    check('durante a temporada, média batida aparece "no caminho" (on_track), nunca ✓ (done)',
      midStatus[0].status === 'on_track' && midStatus[1].status === 'on_track',
      `${midStatus[0].status} / ${midStatus[1].status}`);
    if ((myTeam(activeGoalState)?.wins ?? 0) >= 1) {
      check('meta de vitórias já batida vira done imediatamente', midStatus[2].status === 'done');
    }

    const goalState: CareerState = {
      ...sampleWithStats,
      devPoints: 1,
      relations: { locker: 50, front: 50 },
      goals: [
        { id: 'g1', slot: 'individual', kind: 'ind_ppg', label: '1 ponto', target: 0.1, season: sampleMid.league.gmLegacy.seasons },
        { id: 'g2', slot: 'position', kind: 'pos_mpg', label: '1 minuto', target: 0.1, season: sampleMid.league.gmLegacy.seasons },
        { id: 'g3', slot: 'team', kind: 'team_wins', label: '82 vitórias', target: 82, season: sampleMid.league.gmLegacy.seasons },
      ],
    };
    const settled1 = settleSeasonGoals(goalState);
    const metCount = evaluateSeasonGoals(goalState).filter((g) => g.met).length;
    check('objetivos dão +2 evolução e +3 diretoria por cumprido',
      settled1.devPoints === 1 + metCount * 2 && relationsOf(settled1).front === 50 + metCount * 3);
    const settled2 = settleSeasonGoals(settled1);
    check('liquidação de objetivos é idempotente', settled2.devPoints === settled1.devPoints && relationsOf(settled2).front === relationsOf(settled1).front);
    const settledProgress = evaluateSeasonGoals(settled1);
    check('após liquidação, objetivos cumpridos viram done (✓)', settledProgress.filter((g) => g.met).every((g) => g.status === 'done'));
  }

  /* ------------------------------------------------------------------ */
  /* 8 & 9. 20 carreiras pareadas x 4 políticas em até 4 filhos          */
  /* ------------------------------------------------------------------ */

  const forceStateFor = (id: string, base: CareerState): CareerState => {
    const t = myTeam(base)!;
    const p = base.league.players[base.meId];
    const ng = nextGame(base);
    const opp = ng ? base.league.teams.find((x) => x.id === ng.opponentId) : base.league.teams.find((x) => x.id !== t.id);
    const clearAbsence = (s: CareerState): CareerState => ({
      ...s,
      league: {
        ...s.league,
        teams: s.league.teams.map((tm) => {
          if (tm.id !== t.id || !tm.playerAbsences?.[s.meId]) return tm;
          const nextAbs = { ...tm.playerAbsences };
          delete nextAbs[s.meId];
          return { ...tm, playerAbsences: nextAbs };
        }),
      },
    });

    if (id.startsWith('street_')) return { ...base, creation: { ...base.creation, origin: 'street' } };
    if (id.startsWith('legacy_')) return { ...base, creation: { ...base.creation, origin: 'legacy' } };
    if (id.startsWith('college_')) return { ...base, creation: { ...base.creation, origin: 'college' } };
    if (id.startsWith('abroad_')) return { ...base, creation: { ...base.creation, origin: 'abroad' } };
    if (id.startsWith('mentor_')) {
      const mateId = t.roster.find((rid) => rid !== base.meId)!;
      return {
        ...base,
        league: { ...base.league, players: { ...base.league.players, [mateId]: { ...base.league.players[mateId], age: 35 } } },
      };
    }
    if (id === 'os_bench') {
      const clean = clearAbsence(base);
      return {
        ...clean,
        trust: 0,
        league: { ...clean.league, players: { ...clean.league.players, [base.meId]: { ...p, ovr: 55 } } },
      };
    }
    if (id === 'os_slump') {
      const losses = base.games.slice(-4).map((g) => ({ ...g, teamScore: 90, oppScore: 112 }));
      return { ...base, games: [...base.games.slice(0, -4), ...losses] };
    }
    if (id === 'os_hot') {
      const wins = base.games.slice(-4).map((g) => ({ ...g, teamScore: 115, oppScore: 95 }));
      return { ...base, games: [...base.games.slice(0, -4), ...wins] };
    }
    if (id === 'os_injury_return') {
      const clean = clearAbsence(base);
      const games = [...clean.games];
      if (games.length >= 2) {
        games[games.length - 2] = { ...games[games.length - 2], line: undefined };
        games[games.length - 1] = {
          ...games[games.length - 1],
          line: { min: 22, pts: 12, reb: 4, ast: 3, stl: 1, blk: 0, tov: 1 },
        };
      }
      return { ...clean, games };
    }
    if (id === 'os_fatigue') {
      return {
        ...base,
        league: { ...base.league, players: { ...base.league.players, [base.meId]: { ...p, load: 65 } } },
      };
    }
    if (id === 'os_tough_opp' && opp) {
      return {
        ...base,
        league: {
          ...base.league,
          teams: base.league.teams.map((tm) => (tm.id === opp.id ? { ...tm, wins: 20, losses: 5 } : tm)),
        },
      };
    }
    if (id === 'os_contract_end') {
      return {
        ...base,
        league: {
          ...base.league,
          players: { ...base.league.players, [base.meId]: { ...p, contractYears: 1, nextSalary: undefined } },
        },
      };
    }
    if (id === 'os_trade_deadline') {
      return { ...base, league: { ...base.league, gamesPlayed: tradeDeadlineGame() - 3 } };
    }
    if (id === 'os_last_place') {
      return {
        ...base,
        league: {
          ...base.league,
          teams: base.league.teams.map((tm) => (tm.id === t.id ? { ...tm, wins: 0, losses: 30 } : { ...tm, wins: 25, losses: 5 })),
        },
      };
    }
    if (id === 'os_rookie_starter') {
      // Garante titular em qualquer semente: remove ausência e sobe geral/confiança até rank <= 1.
      let cand = clearAbsence({ ...base, seasons: [], trust: 100 });
      for (let ovr = Math.max(p.ovr, 88); ovr <= 99; ovr += 2) {
        cand = {
          ...cand,
          league: {
            ...cand.league,
            players: { ...cand.league.players, [base.meId]: { ...p, ovr, off: Math.max(p.off, ovr), def: Math.max(p.def, ovr) } },
          },
        };
        if (roleOf(cand).rank <= 1) return cand;
      }
      return {
        ...cand,
        league: {
          ...cand.league,
          players: { ...cand.league.players, [base.meId]: { ...p, ovr: 99, off: 99, def: 99 } },
        },
      };
    }
    if (id === 'os_former_team' && opp) {
      return { ...base, formerTeamId: opp.id };
    }
    if (id === 'os_playoff_race') {
      const conf = base.league.teams.filter((tm) => tm.conference === t.conference);
      return {
        ...base,
        league: {
          ...base.league,
          gamesPlayed: 45,
          teams: base.league.teams.map((tm) => {
            const ci = conf.findIndex((c) => c.id === tm.id);
            if (ci < 0) return tm;
            if (tm.id === t.id) return { ...tm, wins: 22, losses: 23 };
            return ci < 6 ? { ...tm, wins: 30, losses: 15 } : { ...tm, wins: 10, losses: 35 };
          }),
        },
      };
    }
    if (id === 'os_midseason') {
      return { ...base, league: { ...base.league, gamesPlayed: 42 } };
    }
    if (id === 'os_road_trip' && ng) {
      return {
        ...base,
        league: {
          ...base.league,
          schedule: base.league.schedule.map((g) => (
            g.day === ng.day && (g.homeTeamId === t.id || g.awayTeamId === t.id)
              ? { ...g, homeTeamId: ng.opponentId, awayTeamId: t.id }
              : g
          )),
        },
      };
    }
    if (id === 'os_home_crowd' && ng) {
      return {
        ...base,
        league: {
          ...base.league,
          schedule: base.league.schedule.map((g) => (
            g.day === ng.day && (g.homeTeamId === t.id || g.awayTeamId === t.id)
              ? { ...g, homeTeamId: t.id, awayTeamId: ng.opponentId }
              : g
          )),
        },
      };
    }
    return base;
  };

  const childProcess = require('child_process') as {
    fork: (
      modulePath: string,
      args?: string[],
      options?: {
        env?: { [k: string]: string | undefined };
        stdio?: ('ignore' | 'inherit' | 'ipc')[];
      },
    ) => ChildProcessLike;
  };

  const spawnWorker = (part: number, startC: number, endC: number): Promise<WorkerResult | null> =>
    new Promise((resolve) => {
      let payload: WorkerResult | null = null;
      let done = false;
      const finish = (res: WorkerResult | null) => {
        if (done) return;
        done = true;
        resolve(res);
      };
      const child = childProcess.fork(
        process.argv[1],
        ['--worker', String(part), String(startC), String(endC)],
        {
          env: { ...process.env, SEED: String(SEED) },
          stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
        },
      );
      child.on('message', (msg: WorkerResult) => {
        payload = msg;
        child.disconnect?.();
      });
      child.on('error', (err: Error) => {
        check(`processo filho ${part} executou sem erro`, false, err.message);
        finish(null);
      });
      child.on('exit', (code: number | null, signal: string | null) => {
        const ok = code === 0 && !signal && payload !== null;
        check(
          `processo filho ${part} concluiu e respondeu`,
          ok,
          `code=${code} signal=${signal ?? 'none'} payload=${payload ? 'ok' : 'ausente'}`,
        );
        finish(ok ? payload : null);
      });
    });

  const runAll = async () => {
    const workerCount = Math.min(MAX_WORKERS, PER_POLICY);
    const promises: Promise<WorkerResult | null>[] = [];
    for (let w = 0; w < workerCount; w++) {
      const startC = Math.floor((w * PER_POLICY) / workerCount);
      const endC = Math.floor(((w + 1) * PER_POLICY) / workerCount);
      if (endC > startC) promises.push(spawnWorker(w, startC, endC));
    }

    const parts = (await Promise.all(promises)).filter((x): x is WorkerResult => x !== null);
    check('todos os processos filhos responderam', parts.length === promises.length, `${parts.length}/${promises.length}`);

    const policyStats: Record<Policy, PolicyAccum> = {
      first: { ovrs: [], trusts: [], counts: [] },
      last: { ovrs: [], trusts: [], counts: [] },
      random: { ovrs: [], trusts: [], counts: [] },
      fallback: { ovrs: [], trusts: [], counts: [] },
    };
    const goalRates: Record<'individual' | 'position' | 'team', { met: number; total: number }> = {
      individual: { met: 0, total: 0 },
      position: { met: 0, total: 0 },
      team: { met: 0, total: 0 },
    };
    const staminaBands = {
      starter: { cansado: 0, normal: 0, inteiro: 0, total: 0 },
      bench: { cansado: 0, normal: 0, inteiro: 0, total: 0 },
    };
    const seenStories = new Set<string>();
    let outOfBandSeasons = 0;
    let lateSeasonStories = 0;
    let repeatedArcErrors = 0;
    let pressCollisionErrors = 0;
    let playoffPendingErrors = 0;

    for (const part of parts) {
      for (const pol of POLICIES) {
        policyStats[pol].ovrs.push(...part.policyStats[pol].ovrs);
        policyStats[pol].trusts.push(...part.policyStats[pol].trusts);
        policyStats[pol].counts.push(...part.policyStats[pol].counts);
      }
      for (const slot of ['individual', 'position', 'team'] as const) {
        goalRates[slot].met += part.goalRates[slot].met;
        goalRates[slot].total += part.goalRates[slot].total;
      }
      for (const role of ['starter', 'bench'] as const) {
        staminaBands[role].cansado += part.staminaBands[role].cansado;
        staminaBands[role].normal += part.staminaBands[role].normal;
        staminaBands[role].inteiro += part.staminaBands[role].inteiro;
        staminaBands[role].total += part.staminaBands[role].total;
      }
      for (const id of part.seenStories) seenStories.add(id);
      outOfBandSeasons += part.outOfBandSeasons;
      lateSeasonStories += part.lateSeasonStories;
      repeatedArcErrors += part.repeatedArcErrors;
      pressCollisionErrors += part.pressCollisionErrors;
      playoffPendingErrors += part.playoffPendingErrors;
    }

    check('todas as temporadas tiveram 9 a 13 histórias', outOfBandSeasons === 0, `${outOfBandSeasons} fora da faixa`);
    check('nenhuma história nos últimos 2 jogos da temporada regular', lateSeasonStories === 0, `${lateSeasonStories} no fim`);
    check('nenhum arco repetido na mesma carreira', repeatedArcErrors === 0, `${repeatedArcErrors} repetições`);
    check('nenhuma história no mesmo dia de coletiva nova', pressCollisionErrors === 0, `${pressCollisionErrors} colisões`);
    check('nenhuma história pendente nos playoffs', playoffPendingErrors === 0, `${playoffPendingErrors} pendentes`);

    const fmtBand = (b: BandAccum) => {
      const pct = (n: number) => `${((100 * n) / Math.max(1, b.total)).toFixed(1)}%`;
      return `Cansado ${pct(b.cansado)} | Normal ${pct(b.normal)} | Inteiro ${pct(b.inteiro)} (${b.total} amostras)`;
    };
    console.log('\nFôlego por papel (Cansado <42 | Normal 42..72 | Inteiro >72):');
    console.log(`  Titular  ${fmtBand(staminaBands.starter)}`);
    console.log(`  Reserva  ${fmtBand(staminaBands.bench)}`);
    if (staminaBands.starter.total > 0) {
      const starterNormalPct = (100 * staminaBands.starter.normal) / staminaBands.starter.total;
      check('titular passa >= 65% dos jogos em Normal (42..72)', starterNormalPct >= 65, `${starterNormalPct.toFixed(1)}%`);
    }

    const goalSlotNames: { slot: 'individual' | 'position' | 'team'; label: string }[] = [
      { slot: 'individual', label: 'Individual' },
      { slot: 'position', label: 'Posição/espaço' },
      { slot: 'team', label: 'Time' },
    ];
    console.log('\nObjetivos da temporada (taxa de cumprimento):');
    for (const { slot, label } of goalSlotNames) {
      const { met, total } = goalRates[slot];
      const pct = (100 * met) / Math.max(1, total);
      console.log(`  ${label.padEnd(16)} ${met}/${total} (${pct.toFixed(1)}%) [faixa 35%..65%]`);
      check(`objetivo ${label} cumprido entre 35% e 65%`, pct >= 35 && pct <= 65, `${pct.toFixed(1)}%`);
    }

    const policyOvrAvgs = POLICIES.map((pol) => avg(policyStats[pol].ovrs));
    const ovrSpread = Math.max(...policyOvrAvgs) - Math.min(...policyOvrAvgs);
    check('geral médio entre políticas com diferença <= 2,5', ovrSpread <= 2.5, `spread=${ovrSpread.toFixed(2)}`);

    for (const pol of POLICIES) {
      const meanTrust = avg(policyStats[pol].trusts);
      check(`confiança média (${pol}) entre 30 e 80`, meanTrust >= 30 && meanTrust <= 80, `trust=${meanTrust.toFixed(1)}`);
    }

    let forcedHits = 0;
    for (const tpl of STORY_CATALOG) {
      if (seenStories.has(tpl.id)) continue;
      const forced = forceStateFor(tpl.id, { ...sampleMid, games: [...sampleMid.games, ...sampleMid.games].slice(0, 16) });
      const ok = tpl.when(forced);
      if (ok) {
        const inst = instantiateStory(tpl, forced);
        const res = chooseStoryOption({ ...forced, story: inst }, inst.choices[0].id);
        if (res.state.story === undefined) {
          seenStories.add(tpl.id);
          forcedHits++;
        }
      }
    }

    check(
      'todas as histórias do catálogo aparecem (natural ou forçando estado)',
      seenStories.size === STORY_CATALOG.length,
      `${seenStories.size}/${STORY_CATALOG.length} (faltando: ${STORY_CATALOG.filter((t) => !seenStories.has(t.id)).map((t) => t.id).join(', ')})`,
    );

    console.log(`\nHistórias: ${STORY_CATALOG.length} no catálogo, ${seenStories.size} exercitadas (${forcedHits} por estado forçado) · ${PER_POLICY * POLICIES.length} carreiras (${PER_POLICY * POLICIES.length * SEASONS} temporadas, ${workerCount} filhos)`);
    for (const pol of POLICIES) {
      const ps = policyStats[pol];
      console.log(
        `  ${pol.padEnd(9)} geral ${avg(ps.ovrs).toFixed(2)} | conf. ${avg(ps.trusts).toFixed(1)} | histórias/temp ${avg(ps.counts).toFixed(1)} [${Math.min(...ps.counts)}..${Math.max(...ps.counts)}]`,
      );
    }
    console.log(`  Diferença de geral entre políticas: ${ovrSpread.toFixed(2)} (limite <= 2.50) · tempo ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
  };

  runAll().catch((err: unknown) => {
    console.log(`  FAIL erro inesperado no teste: ${String(err)}`);
  });
}
