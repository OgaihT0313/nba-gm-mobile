// Minha Carreira, etapa 4: habilidades (verificação do motor, efeitos,
// privacidade da leitura, ganho pareado por jogo e ritmo da 1ª temporada).
//
// Não entra no bundle do app. Roda com:
//   npm run check -- career_skills
//   SEED=7 npm run check -- career_skills
import './harness';
import { teamsData, playersData } from '../constants';
import type { Player, PlayerAttributes, Team } from '../types';
import {
  CAREER_SKILLS,
  SKILL_BONUS_CAP,
  SKILL_COLUMNS,
  SKILL_COSTS,
  SKILL_EFFECTS,
  SKILL_MIN_RATINGS,
  advanceGameSkillState,
  columnRating,
  computeSkillBonus,
  effectiveMissCost,
  hasAvailableSkill,
  initialGameSkillState,
  openSkill,
  skillById,
  skillStatus,
  skillZonePreview,
  unlockedSkills,
  type CareerGameSkillState,
  type SkillColumnId,
  type SkillId,
} from '../services/career/careerSkills';
import {
  buildMoments,
  cardChanceOf,
  cardSkillTags,
  chanceOf,
  momentTotals,
  resolveMoment,
  stageOf,
  type ExecutionGrade,
  type Moment,
  type MomentOption,
} from '../services/career/careerMoments';
import { perfectZoneWidth } from '../services/career/momentTiming';
import {
  newCareer,
  runSummer,
  simDay,
  simPlayoffs,
} from '../services/career/careerLeague';
import {
  CAREER_STYLES,
  HEIGHT_RANGE,
  defaultWeight,
  finishCombine,
  interviewScore,
  runCombineTest,
} from '../services/career/careerCreate';
import { canSpend, pointCost, spendPoint } from '../services/career/careerTrust';
import { chooseStoryOption } from '../services/career/careerStories';
import { answerPress } from '../services/career/careerLife';
import type { CareerCreation, CareerState } from '../services/career/careerTypes';
import {
  buildFive,
  continuePossession,
  planQuarter,
  possessionAt,
} from '../services/watchDirector';
import { initCoaches } from '../services/coachService';

declare const process: { argv: string[] };
const PAIRED_GAMES = Number(process.argv[2] || 3000);

let failures = 0;
const check = (label: string, ok: boolean, detail = '') => {
  if (!ok) {
    failures++;
    console.log(`  FAIL ${label} ${detail}`);
  }
};
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);
const f = (v: number, d = 2) => v.toFixed(d).replace('.', ',');

const makeRng = (seed: number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const teams = teamsData as Team[];
const players = playersData as { [id: string]: Player };
const pool = Object.values(players).filter((p) => p.ovr >= 70 && teams.some((t) => t.roster.includes(p.id)));

const makeTestPlayer = (attrs: PlayerAttributes, id = 'test_me'): Player => ({
  id,
  name: 'Jogador Teste',
  pos: 'SG',
  positions: ['SG'],
  ovr: 78,
  off: 78,
  def: 76,
  attributes: attrs,
  espnId: null,
  nbaId: null,
  age: 21,
  number: 7,
  potential: 'B',
  salary: 2_000_000,
  contractYears: 3,
} as Player);

const makeOption = (
  id: string,
  mine: keyof PlayerAttributes,
  theirs: keyof PlayerAttributes,
  base: number,
  pts: number,
  mePts: boolean,
  missCost?: number,
): MomentOption => ({
  id,
  label: id,
  detail: id,
  mine,
  theirs,
  base,
  pts,
  mePts,
  ...(missCost !== undefined ? { missCost } : {}),
});

const OPT = {
  three: makeOption('three', 'shooting', 'perimeterD', 0.43, 3, true),
  pullup: makeOption('pullup', 'shooting', 'perimeterD', 0.51, 2, true),
  corner: makeOption('corner', 'shooting', 'perimeterD', 0.41, 3, true),
  drive: makeOption('drive', 'finishing', 'interiorD', 0.59, 2, true),
  pass: makeOption('pass', 'playmaking', 'perimeterD', 0.57, 2, false),
  post: makeOption('post', 'finishing', 'interiorD', 0.55, 2, true),
  cut: makeOption('cut', 'athleticism', 'perimeterD', 0.53, 2, true),
  crash: makeOption('crash', 'rebounding', 'rebounding', 0.37, 2, true),
  deny: makeOption('deny', 'perimeterD', 'playmaking', 0.33, 2, false, 2),
  stay: makeOption('stay', 'perimeterD', 'shooting', 0.53, 1, false),
  help: makeOption('help', 'interiorD', 'finishing', 0.45, 2, false, 1),
  contest: makeOption('contest', 'perimeterD', 'shooting', 0.45, 2, false),
};

const makeMoment = (
  opts: MomentOption[],
  best: string,
  worst: string,
  kind: Moment['kind'],
  quarter: number,
  at: number,
  defenderId: string,
  skills?: string[],
): Moment => ({
  id: 'm_test',
  quarter,
  at,
  kind,
  read: 'Leitura teste',
  best,
  worst,
  defenderId,
  defenderName: 'Marcador Teste',
  options: opts,
  ...(skills !== undefined ? { skills } : {}),
});

const t0 = Date.now();

/* ------------------------------------------------------------------ */
/* 1. Corrente, notas mínimas, custo, save antigo e textos            */
/* ------------------------------------------------------------------ */
{
  const attrs: PlayerAttributes = {
    shooting: 78,
    finishing: 74,
    playmaking: 70, // média Ataque = 72
    perimeterD: 69,
    interiorD: 63, // média Defesa = 66
    rebounding: 65,
    athleticism: 75,
  };
  const p = makeTestPlayer(attrs);
  const oldSave = {
    version: 1 as const,
    mode: 'live' as const,
    phase: 'season' as const,
    league: {
      teams: [],
      players: { [p.id]: p },
      coaches: {},
      schedule: [],
      gamesPlayed: 10,
      status: 'active' as const,
      awardHistory: [],
      gmLegacy: { seasons: 0, titles: 0 },
    },
    meId: p.id,
    creation: {
      firstName: 'Teste',
      lastName: 'Skills',
      number: 7,
      position: 'SG' as const,
      style: 'shooter' as const,
      heightCm: 196,
      weightKg: 94,
      skinTone: '#8a5a3c',
      personality: 'guerreiro',
    },
    ceiling: 86,
    trust: 55,
    training: 'shooting' as const,
    devPoints: 3,
    spent: {},
    ratingCarry: 0,
    games: [],
    seasons: [],
    lastTrainingDay: 0,
    feed: [],
    // skills ausente propositalmente (save antigo)
  } as unknown as CareerState;

  check('save antigo sem skills começa com 0 habilidades', unlockedSkills(oldSave).length === 0);
  check('12 habilidades em 3 colunas x 4 níveis',
    CAREER_SKILLS.length === 12
    && SKILL_COLUMNS.length === 3
    && SKILL_COLUMNS.every((c) => c.skills.length === 4));
  check('notas mínimas 65/72/79/85 e custos 1/2/4/6 em todas as colunas',
    SKILL_COLUMNS.every((c) => c.skills.every((id, idx) => {
      const def = skillById(id)!;
      return def.minRating === SKILL_MIN_RATINGS[idx] && def.cost === SKILL_COSTS[idx];
    })));
  check('nota das colunas bate com a regra (Arremesso=shooting, Ataque=média, Defesa=média)',
    columnRating(p, 'shooting') === 78
    && columnRating(p, 'attack') === 72
    && columnRating(p, 'defense') === 66);

  // Corrente bloqueia nível 2 antes do nível 1
  const stHotLocked = skillStatus(oldSave, 'hot_hand');
  check('corrente exige habilidade anterior aberta com motivo concreto',
    stHotLocked.state === 'locked' && stHotLocked.reason === 'Abra Pés plantados antes',
    JSON.stringify(stHotLocked));
  const afterBlocked = openSkill(oldSave, 'hot_hand');
  check('openSkill recusa abrir fora da corrente',
    afterBlocked.devPoints === oldSave.devPoints && unlockedSkills(afterBlocked).length === 0);

  // Abre nível 1 (custo 1 -> sobram 2 pontos) e nível 2 (custo 2 -> sobram 0 pontos)
  check('hasAvailableSkill liga quando há habilidade abrível', hasAvailableSkill(oldSave));
  let cur = openSkill(oldSave, 'feet_set');
  check('abrir nível 1 desconta 1 ponto e grava em skills',
    cur.devPoints === 2 && unlockedSkills(cur).includes('feet_set'));
  check('abrir novamente a mesma habilidade é inócuo',
    openSkill(cur, 'feet_set').devPoints === 2 && unlockedSkills(openSkill(cur, 'feet_set')).length === 1);

  cur = openSkill(cur, 'hot_hand');
  check('abrir nível 2 desconta 2 pontos',
    cur.devPoints === 0 && unlockedSkills(cur).length === 2);
  check('hasAvailableSkill desliga com 0 pontos', !hasAvailableSkill(cur));

  // Nota mínima: shooting=78, Da zona morta pede 79
  const withPts = { ...cur, devPoints: 10 };
  const stCornerLow = skillStatus(withPts, 'corner_specialist');
  check('nota mínima bloqueia com motivo concreto (Arremesso 79 / você tem 78)',
    stCornerLow.state === 'locked' && stCornerLow.reason === 'Arremesso 79 (você tem 78)',
    JSON.stringify(stCornerLow));

  // Sobe shooting para 79, testa faltam pontos vs disponível
  const p79 = makeTestPlayer({ ...attrs, shooting: 79 });
  const cur79LowPts: CareerState = {
    ...cur,
    devPoints: 3,
    league: { ...cur.league, players: { [p.id]: p79 } },
  };
  const stNoPts = skillStatus(cur79LowPts, 'corner_specialist');
  check('faltam pontos reporta estado no_points e motivo',
    stNoPts.state === 'no_points' && !!stNoPts.reason && stNoPts.reason.includes('1'),
    JSON.stringify(stNoPts));

  const cur79Ok = openSkill({ ...cur79LowPts, devPoints: 4 }, 'corner_specialist');
  check('nível 3 abre com nota 79 e custo 4',
    cur79Ok.devPoints === 0 && unlockedSkills(cur79Ok).includes('corner_specialist'));

  // Textos das 12 habilidades: sem travessão, <= 110 chars, sem "+N% na chance"
  const copyOk = CAREER_SKILLS.every((s) =>
    !s.description.includes('—')
    && !s.description.includes('–')
    && s.description.length <= 110
    && !/\+\d+%/.test(s.description));
  check('descrições em pt-BR simples, sem travessão, até 110 caracteres e sem "+N%" ambíguo', copyOk);
}

/* ------------------------------------------------------------------ */
/* 2. Efeito mostrado = aplicado nas 12 + Teto +0,12 + Enterrada 3D   */
/* ------------------------------------------------------------------ */
{
  const neutralAttrs: PlayerAttributes = {
    shooting: 75,
    finishing: 75,
    playmaking: 75,
    perimeterD: 75,
    interiorD: 75,
    rebounding: 75,
    athleticism: 75,
  };
  const me75 = makeTestPlayer(neutralAttrs, 'me_75');
  const def75 = makeTestPlayer(neutralAttrs, 'def_75');
  const map75 = { [me75.id]: me75, [def75.id]: def75 };

  console.log('\nTabela das 12 habilidades (mostrado vs aplicado):');
  console.log('Coluna      Habilidade       Nota  Custo  Mostrado         Aplicado');

  let all12Match = true;
  const colNames: Record<SkillColumnId, string> = { shooting: 'Arremesso', attack: 'Ataque', defense: 'Defesa' };

  for (const s of CAREER_SKILLS) {
    const prev = skillZonePreview(s.id, me75);
    let shown = '';
    let applied = '';
    let ok = true;

    if (s.previewOption) {
      const opt = OPT[s.previewOption.id as keyof typeof OPT];
      const kind: Moment['kind'] = opt.id === 'deny' || opt.id === 'stay' || opt.id === 'help' || opt.id === 'contest'
        ? 'defense'
        : opt.id === 'corner' || opt.id === 'cut' || opt.id === 'crash'
          ? 'offball'
          : 'ball';
      const bestId = s.id === 'feet_set' ? opt.id : 'pass';
      const q = s.id === 'clutch_shot' ? 4 : 2;
      const at = s.id === 'clutch_shot' ? 600 : 250;
      const gs: CareerGameSkillState = s.id === 'hot_hand'
        ? { shotStreak: 2, crossoverUsed: false }
        : initialGameSkillState();
      const mBase = makeMoment([opt, OPT.pass], bestId, 'pass', kind, q, at, def75.id);
      const mSkill = makeMoment([opt, OPT.pass], bestId, 'pass', kind, q, at, def75.id, [s.id]);
      const pBase = chanceOf(mBase, opt, me75, def75);
      const pSkill = chanceOf(mSkill, opt, me75, def75, undefined, undefined, { gameState: gs, timingEnabled: true });
      const appliedDelta = pSkill - pBase;
      const widthOk = Math.abs(prev.beforeWidth - perfectZoneWidth(prev.beforeChance)) < 1e-9
        && Math.abs(prev.afterWidth - perfectZoneWidth(prev.afterChance)) < 1e-9;
      ok = prev.changesZone && widthOk && Math.abs(appliedDelta - prev.bonus) < 1e-9;
      shown = `+${f(prev.bonus, 2)} (zona ${f(prev.beforeWidth * 100, 0)}%->${f(prev.afterWidth * 100, 0)}%)`;
      applied = `+${f(appliedDelta, 2)}`;
    } else if (s.id === 'crossover') {
      const mBase = makeMoment([OPT.drive, OPT.pass], 'drive', 'pass', 'ball', 2, 200, def75.id);
      const mSkill = makeMoment([OPT.drive, OPT.pass], 'drive', 'pass', 'ball', 2, 200, def75.id, ['crossover']);
      const pNoTimingBase = chanceOf(mBase, OPT.drive, me75, def75);
      const pNoTimingSkill = chanceOf(mSkill, OPT.drive, me75, def75, undefined, undefined, { timingEnabled: false, gameState: initialGameSkillState() });
      const rEarly = resolveMoment(mSkill, 'drive', me75, map75, () => 0.1, 'early', undefined, initialGameSkillState());
      const noTimingDelta = pNoTimingSkill - pNoTimingBase;
      ok = !prev.changesZone
        && Math.abs(noTimingDelta - SKILL_EFFECTS.crossoverNoTiming) < 1e-9
        && rEarly.execution === 'close';
      shown = 'cedo/tarde->quase; sem Toque +0,04';
      applied = `exec=${rEarly.execution}, +${f(noTimingDelta, 2)}`;
    } else if (s.id === 'wall') {
      const mBase = makeMoment([OPT.deny, OPT.stay], 'deny', 'stay', 'defense', 2, 200, def75.id);
      const mSkill = makeMoment([OPT.deny, OPT.stay], 'deny', 'stay', 'defense', 2, 200, def75.id, ['wall']);
      const rBase = resolveMoment(mBase, 'deny', me75, map75, () => 0.999);
      const rSkill = resolveMoment(mSkill, 'deny', me75, map75, () => 0.999);
      // oppDelta são pontos do adversário: menos é melhor para você.
      const savedDeny = rBase.oppDelta - rSkill.oppDelta;
      const mHelpBase = makeMoment([OPT.help, OPT.stay], 'help', 'stay', 'defense', 2, 200, def75.id);
      const mHelpSkill = makeMoment([OPT.help, OPT.stay], 'help', 'stay', 'defense', 2, 200, def75.id, ['wall']);
      const savedHelp = resolveMoment(mHelpBase, 'help', me75, map75, () => 0.999).oppDelta
        - resolveMoment(mHelpSkill, 'help', me75, map75, () => 0.999).oppDelta;
      ok = !prev.changesZone
        && effectiveMissCost(2, ['wall']) === 1
        && effectiveMissCost(1, ['wall']) === 0.5
        && Math.abs(savedDeny - 1.0) < 1e-9
        && Math.abs(savedHelp - 0.5) < 1e-9;
      shown = 'missCost x0,5 (2->1, 1->0,5)';
      applied = `deny +${f(savedDeny, 1)}, help +${f(savedHelp, 1)}`;
    }

    if (!ok) all12Match = false;
    console.log(`${colNames[s.column].padEnd(11)} ${s.name.padEnd(16)} ${String(s.minRating).padStart(4)}  ${String(s.cost).padStart(5)}  ${shown.padEnd(28)} ${applied}`);
  }
  check('efeito mostrado = efeito aplicado em todas as 12 habilidades', all12Match);

  // Secundárias multi-opção: No contato (crash), Nos pés dele (stay), Pés plantados (corner)
  const mCrash = makeMoment([OPT.crash, OPT.cut], 'cut', 'crash', 'offball', 2, 200, def75.id, ['through_contact']);
  const mCrash0 = makeMoment([OPT.crash, OPT.cut], 'cut', 'crash', 'offball', 2, 200, def75.id);
  check('No contato soma +0,06 em crash além de post',
    Math.abs((chanceOf(mCrash, OPT.crash, me75, def75) - chanceOf(mCrash0, OPT.crash, me75, def75)) - 0.06) < 1e-9);

  const mStay = makeMoment([OPT.stay, OPT.deny], 'deny', 'stay', 'defense', 2, 200, def75.id, ['stay_in_front']);
  const mStay0 = makeMoment([OPT.stay, OPT.deny], 'deny', 'stay', 'defense', 2, 200, def75.id);
  check('Nos pés dele soma +0,06 em stay além de contest',
    Math.abs((chanceOf(mStay, OPT.stay, me75, def75) - chanceOf(mStay0, OPT.stay, me75, def75)) - 0.06) < 1e-9);

  const mFeetCorner = makeMoment([OPT.corner, OPT.cut], 'corner', 'cut', 'offball', 2, 200, def75.id, ['feet_set']);
  const mFeetCorner0 = makeMoment([OPT.corner, OPT.cut], 'corner', 'cut', 'offball', 2, 200, def75.id);
  const mFeetWrong = makeMoment([OPT.corner, OPT.cut], 'cut', 'corner', 'offball', 2, 200, def75.id, ['feet_set']);
  const mFeetWrong0 = makeMoment([OPT.corner, OPT.cut], 'cut', 'corner', 'offball', 2, 200, def75.id);
  check('Pés plantados soma +0,05 na zona morta só quando a leitura aponta para ela',
    Math.abs((chanceOf(mFeetCorner, OPT.corner, me75, def75) - chanceOf(mFeetCorner0, OPT.corner, me75, def75)) - 0.05) < 1e-9
    && Math.abs(chanceOf(mFeetWrong, OPT.corner, me75, def75) - chanceOf(mFeetWrong0, OPT.corner, me75, def75)) < 1e-9);

  // Teto +0,12 e limites globais [0,08..0,88] / [0,05..0,95]
  const stacked = computeSkillBonus({
    skills: ['feet_set', 'hot_hand', 'corner_specialist', 'clutch_shot'],
    optionId: 'corner',
    quarter: 4,
    at: 640,
    isBestRead: true,
    revealRead: true,
    gameState: { shotStreak: 2, crossoverUsed: false },
    timingEnabled: true,
  });
  check('teto do bônus somado por lance trava exatamente em +0,12',
    Math.abs(stacked.rawBonus - 0.28) < 1e-9 && Math.abs(stacked.bonus - SKILL_BONUS_CAP) < 1e-9,
    `raw=${f(stacked.rawBonus)} bonus=${f(stacked.bonus)}`);

  const me99 = makeTestPlayer({ shooting: 99, finishing: 99, playmaking: 99, perimeterD: 99, interiorD: 99, rebounding: 99, athleticism: 99 }, 'me_99');
  const def60 = makeTestPlayer({ shooting: 60, finishing: 60, playmaking: 60, perimeterD: 60, interiorD: 60, rebounding: 60, athleticism: 60 }, 'def_60');
  const mMax = makeMoment([OPT.corner, OPT.cut], 'corner', 'cut', 'offball', 4, 650, def60.id, ['feet_set', 'hot_hand', 'corner_specialist', 'clutch_shot']);
  const pMaxNoExec = chanceOf(mMax, OPT.corner, me99, def60, undefined, 100, { gameState: { shotStreak: 3, crossoverUsed: false } });
  const pMaxPerf = chanceOf(mMax, OPT.corner, me99, def60, 'perfect', 100, { gameState: { shotStreak: 3, crossoverUsed: false } });
  const pMinEarly = chanceOf(mMax, OPT.cut, def60, me99, 'early', 0);
  check('limites globais de chance (0,08..0,88 e 0,05..0,95) preservados com habilidades',
    pMaxNoExec <= 0.88 + 1e-9 && pMaxPerf <= 0.95 + 1e-9 && pMinEarly >= 0.05 - 1e-9,
    `${f(pMaxNoExec)} / ${f(pMaxPerf)} / ${f(pMinEarly)}`);

  // Enterrada: cut e drive certos pedem dunk e continuePossession encena dunk quando cabe no aro
  const mCut = makeMoment([OPT.cut, OPT.corner], 'cut', 'corner', 'offball', 2, 200, def75.id, ['dunk_finisher']);
  const mDrive = makeMoment([OPT.drive, OPT.three], 'drive', 'three', 'ball', 2, 200, def75.id, ['dunk_finisher']);
  const rCutMake = resolveMoment(mCut, 'cut', me75, map75, () => 0.01);
  const rCutMiss = resolveMoment(mCut, 'cut', me75, map75, () => 0.99);
  const rDriveMake = resolveMoment(mDrive, 'drive', me75, map75, () => 0.01);
  check('Enterrada marca dunk em corte e infiltração certos, nunca no erro',
    rCutMake.dunk === true && stageOf(mCut, rCutMake).dunk === true
    && rDriveMake.dunk === true && stageOf(mDrive, rDriveMake).dunk === true
    && rCutMiss.dunk === undefined && stageOf(mCut, rCutMiss).dunk === undefined);

  const { coaches } = initCoaches(teams.map((t) => ({ ...t })));
  const hTeam = teams[0];
  const aTeam = teams[1];
  const fh = buildFive(hTeam, players, 'home');
  const fa = buildFive(aTeam, players, 'away');
  const shooterId = fh.players[1].playerId;
  const plan = planQuarter({
    home: hTeam, away: aTeam, players, coaches, fiveHome: fh, fiveAway: fa,
    userSide: 'home', play: 'iso', timeout: false, quarter: 1, from: 0, coached: false,
  });
  let dunkStaged = false;
  let dunkRimChecked = 0;
  let dunkRimOk = 0;
  for (const trip of plan.possessions) {
    if (trip.side !== 'home' || trip.freeThrow || trip.end - trip.start < 6) continue;
    if (!trip.fiveHome?.players.some((pl) => pl.playerId === shooterId)) continue;
    const freezeAt = trip.start + (trip.end - trip.start) * 0.5;
    const out = continuePossession(plan, players, {
      at: freezeAt,
      side: 'home',
      mustHave: shooterId,
      shooterId,
      play: 'iso',
      made: true,
      points: 2,
      shotKind: 2,
      rim: true,
      preferDunk: true,
    });
    const after = out ? possessionAt(out.plan, freezeAt) : null;
    if (!after || after.finish === 'shot') continue;
    dunkRimChecked++;
    if (after.finish === 'dunk') {
      dunkRimOk++;
      dunkStaged = true;
    }
  }
  check('Enterrada usa animação de enterrada existente quando encenação chega ao aro',
    dunkStaged && dunkRimOk === dunkRimChecked, `${dunkRimOk}/${dunkRimChecked}`);
}

/* ------------------------------------------------------------------ */
/* 3. Regras dinâmicas: Mão quente, Troca de mão, Bola do jogo,       */
/*    Pés plantados não vaza no cartão                                */
/* ------------------------------------------------------------------ */
{
  const skillsHot = ['hot_hand'];
  let gs = initialGameSkillState();
  check('Mão quente começa desligada em jogo novo',
    computeSkillBonus({ skills: skillsHot, optionId: 'three', gameState: gs }).bonus === 0);

  gs = advanceGameSkillState(gs, skillsHot, 'three', true);
  check('Mão quente ainda desligada após 1º acerto',
    gs.shotStreak === 1 && computeSkillBonus({ skills: skillsHot, optionId: 'pullup', gameState: gs }).bonus === 0);

  gs = advanceGameSkillState(gs, skillsHot, 'pullup', true);
  check('Mão quente liga no 2º acerto seguido (+0,08 nos arremessos, 0 fora deles)',
    gs.shotStreak === 2
    && Math.abs(computeSkillBonus({ skills: skillsHot, optionId: 'three', gameState: gs }).bonus - 0.08) < 1e-9
    && Math.abs(computeSkillBonus({ skills: skillsHot, optionId: 'pullup', gameState: gs }).bonus - 0.08) < 1e-9
    && Math.abs(computeSkillBonus({ skills: skillsHot, optionId: 'corner', gameState: gs }).bonus - 0.08) < 1e-9
    && computeSkillBonus({ skills: skillsHot, optionId: 'drive', gameState: gs }).bonus === 0);

  gs = advanceGameSkillState(gs, skillsHot, 'drive', false);
  check('lance que não é arremesso não derruba a sequência da Mão quente',
    gs.shotStreak === 2 && Math.abs(computeSkillBonus({ skills: skillsHot, optionId: 'corner', gameState: gs }).bonus - 0.08) < 1e-9);

  gs = advanceGameSkillState(gs, skillsHot, 'corner', false);
  check('Mão quente desliga no primeiro erro de arremesso',
    gs.shotStreak === 0 && computeSkillBonus({ skills: skillsHot, optionId: 'three', gameState: gs }).bonus === 0);

  gs = initialGameSkillState();
  check('Mão quente zera ao iniciar jogo novo', gs.shotStreak === 0 && !gs.crossoverUsed);

  // Troca de mão: 1 vez por jogo (Toque ligado e Toque desligado)
  const skillsCross = ['crossover'];
  let gsCross = initialGameSkillState();
  // Infiltração perfeita não consome Troca de mão
  gsCross = advanceGameSkillState(gsCross, skillsCross, 'drive', true, 'perfect');
  check('Troca de mão não gasta quando o jogador acerta o tempo', !gsCross.crossoverUsed);
  const firstErr = computeSkillBonus({ skills: skillsCross, optionId: 'drive', gameState: gsCross, timingEnabled: true, execution: 'early' });
  gsCross = advanceGameSkillState(gsCross, skillsCross, 'drive', true, 'early');
  const secondErr = computeSkillBonus({ skills: skillsCross, optionId: 'drive', gameState: gsCross, timingEnabled: true, execution: 'late' });
  check('Troca de mão salva 1 erro de tempo por jogo (cedo/tarde -> quase) e não salva o 2º',
    firstErr.effectiveExecution === 'close'
    && firstErr.crossoverSaved
    && gsCross.crossoverUsed
    && secondErr.effectiveExecution === 'late'
    && !secondErr.crossoverSaved);

  // Troca de mão com Toque desligado: +0,04 só na 1ª infiltração do jogo
  let gsNoTouch = initialGameSkillState();
  const drive1 = computeSkillBonus({ skills: skillsCross, optionId: 'drive', gameState: gsNoTouch, timingEnabled: false });
  gsNoTouch = advanceGameSkillState(gsNoTouch, skillsCross, 'drive', true, undefined);
  const drive2 = computeSkillBonus({ skills: skillsCross, optionId: 'drive', gameState: gsNoTouch, timingEnabled: false });
  check('Troca de mão sem Toque dá +0,04 só na 1ª infiltração do jogo',
    Math.abs(drive1.bonus - 0.04) < 1e-9 && drive2.bonus === 0);

  // Bola do jogo só nos últimos 3 min do 4º quarto
  const skillsClutch = ['clutch_shot'];
  check('Bola do jogo não ativa nos 3 primeiros quartos nem antes dos 3 min finais do 4º',
    computeSkillBonus({ skills: skillsClutch, optionId: 'three', quarter: 1, at: 680 }).bonus === 0
    && computeSkillBonus({ skills: skillsClutch, optionId: 'three', quarter: 3, at: 700 }).bonus === 0
    && computeSkillBonus({ skills: skillsClutch, optionId: 'three', quarter: 4, at: 539 }).bonus === 0);
  check('Bola do jogo ativa +0,08 nos últimos 3 min do 4º quarto só em arremessos',
    Math.abs(computeSkillBonus({ skills: skillsClutch, optionId: 'three', quarter: 4, at: 540 }).bonus - 0.08) < 1e-9
    && Math.abs(computeSkillBonus({ skills: skillsClutch, optionId: 'pullup', quarter: 4, at: 690 }).bonus - 0.08) < 1e-9
    && Math.abs(computeSkillBonus({ skills: skillsClutch, optionId: 'corner', quarter: 4, at: 650 }).bonus - 0.08) < 1e-9
    && computeSkillBonus({ skills: skillsClutch, optionId: 'drive', quarter: 4, at: 650 }).bonus === 0);

  // Pés plantados não vaza no cartão nem na barra de dificuldade
  const meP = pool[0];
  const defP = pool[1];
  const mBest3 = makeMoment([OPT.three, OPT.drive, OPT.pullup, OPT.pass], 'three', 'pass', 'ball', 2, 200, defP.id, ['feet_set']);
  const mBestDrive = makeMoment([OPT.three, OPT.drive, OPT.pullup, OPT.pass], 'drive', 'three', 'ball', 2, 200, defP.id, ['feet_set']);
  const mBestCorner = makeMoment([OPT.corner, OPT.cut, OPT.crash], 'corner', 'cut', 'offball', 2, 200, defP.id, ['feet_set']);
  const mBestCut = makeMoment([OPT.corner, OPT.cut, OPT.crash], 'cut', 'corner', 'offball', 2, 200, defP.id, ['feet_set']);
  const resBest3 = resolveMoment(mBest3, 'three', meP, players, () => 0.1);
  check('Pés plantados não vaza na barra nem no rótulo do cartão, só no resultado',
    Math.abs(cardChanceOf(mBest3, OPT.three, meP, defP) - cardChanceOf(mBestDrive, OPT.three, meP, defP)) < 1e-9
    && Math.abs(cardChanceOf(mBestCorner, OPT.corner, meP, defP) - cardChanceOf(mBestCut, OPT.corner, meP, defP)) < 1e-9
    && !cardSkillTags(mBest3, OPT.three).includes('Pés plantados')
    && !cardSkillTags(mBestCorner, OPT.corner).includes('Pés plantados')
    && !!resBest3.skillsUsed?.includes('Pés plantados'));
}

/* ------------------------------------------------------------------ */
/* 4. Sem habilidades = resultado idêntico com a mesma semente        */
/* ------------------------------------------------------------------ */
{
  let identical = true;
  for (let g = 0; g < 200; g++) {
    const meP = pool[g % pool.length];
    const myTeam = teams.find((t) => t.roster.includes(meP.id))!;
    const opp = teams[(g + 3) % teams.length].id === myTeam.id ? teams[(g + 4) % teams.length] : teams[(g + 3) % teams.length];
    const rank = g % 5;
    const msA = buildMoments(meP, opp, players, rank, makeRng(5000 + g), 60);
    const msB = buildMoments(meP, opp, players, rank, makeRng(5000 + g), 60, undefined);
    const msC = buildMoments(meP, opp, players, rank, makeRng(5000 + g), 60, []);
    if (msA.length !== msB.length || msA.length !== msC.length) { identical = false; break; }
    for (let i = 0; i < msA.length; i++) {
      const rA = resolveMoment(msA[i], msA[i].best, meP, players, makeRng(9000 + g * 10 + i), 'close');
      const rB = resolveMoment(msB[i], msB[i].best, meP, players, makeRng(9000 + g * 10 + i), 'close');
      const rC = resolveMoment(msC[i], msC[i].best, meP, players, makeRng(9000 + g * 10 + i), 'close', undefined, initialGameSkillState());
      if (
        rA.success !== rB.success || rA.success !== rC.success
        || rA.teamDelta !== rB.teamDelta || rA.teamDelta !== rC.teamDelta
        || rA.oppDelta !== rB.oppDelta || rA.oppDelta !== rC.oppDelta
        || rA.meDelta !== rB.meDelta || rA.meDelta !== rC.meDelta
        || rA.skillsUsed !== undefined || rC.skillsUsed !== undefined
      ) {
        identical = false;
        break;
      }
    }
    if (!identical) break;
  }
  check('sem habilidades (undefined ou []) produz resultado idêntico com a mesma semente', identical);
}

/* ------------------------------------------------------------------ */
/* 5. Ganho por jogo (amostra grande pareada, jogador mediano)        */
/* ------------------------------------------------------------------ */
{
  const CONFIGS: { label: string; skills: SkillId[] | undefined }[] = [
    { label: 'Nenhuma', skills: undefined },
    { label: 'Arremesso (4)', skills: ['feet_set', 'hot_hand', 'corner_specialist', 'clutch_shot'] },
    { label: 'Ataque (4)', skills: ['first_step', 'crossover', 'through_contact', 'dunk_finisher'] },
    { label: 'Defesa (4)', skills: ['quick_hands', 'stay_in_front', 'help_block', 'wall'] },
    { label: 'Todas (12)', skills: CAREER_SKILLS.map((s) => s.id) },
  ];

  const drawMedianGrade = (): ExecutionGrade => {
    const u = Math.random();
    if (u < 0.35) return 'perfect';
    if (u < 0.70) return 'close';
    return u < 0.85 ? 'early' : 'late';
  };

  const nets: number[][] = CONFIGS.map(() => []);
  const mePts: number[][] = CONFIGS.map(() => []);

  for (let g = 0; g < PAIRED_GAMES; g++) {
    const meP = pool[Math.floor(Math.random() * pool.length)];
    const myTeam = teams.find((t) => t.roster.includes(meP.id))!;
    const opps = teams.filter((t) => t.id !== myTeam.id);
    const opp = opps[Math.floor(Math.random() * opps.length)];
    const rank = Math.floor(Math.random() * 5);
    const baseMoments = buildMoments(meP, opp, players, rank);
    // Mesmas entradas aleatórias para todas as configurações (amostra pareada).
    const rolls = baseMoments.map(() => Math.random());
    const grades = baseMoments.map(() => drawMedianGrade());

    CONFIGS.forEach((cfg, ci) => {
      let gs = initialGameSkillState();
      const results = baseMoments.map((m, i) => {
        const mWithSkills = cfg.skills ? { ...m, skills: cfg.skills } : m;
        const origGrade = grades[i];
        const r = resolveMoment(mWithSkills, m.best, meP, players, () => rolls[i], origGrade, undefined, gs);
        gs = advanceGameSkillState(gs, cfg.skills, m.best, r.success, origGrade);
        return r;
      });
      nets[ci].push(results.reduce((s, r) => s + r.teamDelta - r.oppDelta, 0));
      mePts[ci].push(momentTotals(results).pts);
    });
  }

  const baseNet = mean(nets[0]);
  const baseMe = mean(mePts[0]);
  const gains = CONFIGS.map((_, ci) => mean(nets[ci]) - baseNet);

  console.log(`\nGanho por jogo pareado (${PAIRED_GAMES} jogos, jogador mediano 35/35/30):`);
  console.log('Configuração     Saldo time   Ganho/jogo   Seus pts   Ganho pts');
  CONFIGS.forEach((cfg, ci) => {
    const netAvg = mean(nets[ci]);
    const meAvg = mean(mePts[ci]);
    const gNet = gains[ci];
    const gMe = meAvg - baseMe;
    const sign = (v: number) => `${v >= 0 ? '+' : ''}${f(v, 2)}`;
    console.log(
      `${cfg.label.padEnd(16)} ${sign(netAvg).padStart(10)}   ${sign(gNet).padStart(10)}   ${sign(meAvg).padStart(8)}   ${sign(gMe).padStart(9)}`,
    );
  });

  check('coluna Arremesso aberta sozinha soma > 0 pts/jogo', gains[1] > 0, f(gains[1], 3));
  check('coluna Ataque aberta sozinha soma > 0 pts/jogo', gains[2] > 0, f(gains[2], 3));
  check('coluna Defesa aberta sozinha soma > 0 pts/jogo', gains[3] > 0, f(gains[3], 3));
  check('todas as 12 juntas somam entre +0,5 e +2,0 pts/jogo',
    gains[4] >= 0.5 && gains[4] <= 2.0, `${f(gains[4], 3)} pts/jogo`);
}

/* ------------------------------------------------------------------ */
/* 6. Ritmo da 1ª temporada (novato gasta metade em habilidades)      */
/* ------------------------------------------------------------------ */
{
  const makeCreation = (i: number): CareerCreation => {
    const style = CAREER_STYLES[i % CAREER_STYLES.length];
    const position = style.positions[0];
    const [lo, hi] = HEIGHT_RANGE[position];
    const heightCm = Math.round((lo + hi) / 2);
    return {
      firstName: 'Novato',
      lastName: `Ritmo${i}`,
      number: 7 + i,
      position,
      style: style.id,
      heightCm,
      weightKg: defaultWeight(heightCm),
      skinTone: '#8a5a3c',
      personality: 'guerreiro',
    };
  };

  console.log('\nRitmo na 1ª temporada (metade dos pontos em habilidades, metade em atributos):');
  console.log('Estilo           Pick  Ganhos  Pts Hab  Pts Atr  Abertas  Colunas (Arr/Ata/Def)');

  const openedCounts: number[] = [];

  for (let i = 0; i < CAREER_STYLES.length; i++) {
    let s = newCareer(makeCreation(i));
    while (s.league.status === 'active') s = simDay(s);
    s = simPlayoffs(s);
    const p0 = s.prospect!;
    const combine = finishCombine(
      runCombineTest(p0.attributes!.shooting, 'safe'),
      runCombineTest(p0.attributes!.athleticism, 'safe'),
      interviewScore('humble'),
    );
    const prospect = { ...p0, ovr: p0.ovr + combine.ovrDelta, off: p0.off + combine.ovrDelta, def: p0.def + combine.ovrDelta };
    s = { ...runSummer({ ...s, combine }, { player: prospect, combine }), phase: 'season' };

    const style = CAREER_STYLES[i];
    let earnedTotal = s.devPoints;
    let prevPts = s.devPoints;
    let spentSkills = 0;
    let spentAttrs = 0;

    const spendBalanced = (cur: CareerState): CareerState => {
      let next = cur;
      const skillBudget = Math.floor(earnedTotal / 2);

      // 1. Gasta metade em habilidades, aprofundando primeiro a coluna mais forte do jogador.
      for (let guard = 0; guard < 12; guard++) {
        const player = next.league.players[next.meId];
        const colsByStrength = [...SKILL_COLUMNS].sort(
          (a, b) => columnRating(player, b.id) - columnRating(player, a.id),
        );
        let picked: SkillId | null = null;
        for (const col of colsByStrength) {
          for (const id of col.skills) {
            const def = skillById(id)!;
            if (skillStatus(next, id).state === 'available' && spentSkills + def.cost <= skillBudget) {
              picked = id;
              break;
            }
          }
          if (picked) break;
        }
        if (!picked) break;
        const cost = skillById(picked)!.cost;
        next = openSkill(next, picked);
        spentSkills += cost;
      }

      // 2. Gasta a outra metade nos atributos da coluna principal e forças do estilo.
      const attrBudget = earnedTotal - skillBudget;
      const colAttrs: Record<SkillColumnId, (keyof PlayerAttributes)[]> = {
        shooting: ['shooting'],
        attack: ['finishing', 'playmaking'],
        defense: ['perimeterD', 'interiorD'],
      };
      for (let guard = 0; guard < 30; guard++) {
        const player = next.league.players[next.meId];
        if (!player?.attributes) break;
        const topCol = [...SKILL_COLUMNS].sort(
          (a, b) => columnRating(player, b.id) - columnRating(player, a.id),
        )[0];
        const targetKeys = [...new Set([...colAttrs[topCol.id], ...style.strengths])];
        const key = targetKeys.sort((a, b) => player.attributes![a] - player.attributes![b])[0];
        if (!canSpend(next, key).ok) break;
        const cost = pointCost(player.attributes[key]);
        if (spentAttrs + cost > attrBudget) break;
        next = spendPoint(next, key);
        spentAttrs += cost;
      }
      return next;
    };

    while (s.league.status === 'active') {
      s = simDay(s);
      if (s.story) s = chooseStoryOption(s, s.story.choices[0].id).state;
      if (s.press) s = answerPress(s, s.press.answers[0].id);
      if (s.devPoints > prevPts) earnedTotal += s.devPoints - prevPts;
      s = spendBalanced(s);
      prevPts = s.devPoints;
    }

    const meEnd = s.league.players[s.meId];
    const opened = unlockedSkills(s).length;
    openedCounts.push(opened);
    const pickStr = s.draft?.pick ? `#${s.draft.pick}` : 'ND';
    console.log(
      `${style.label.padEnd(16)} ${pickStr.padStart(4)}  ${String(earnedTotal).padStart(6)}  ${String(spentSkills).padStart(7)}  ${String(spentAttrs).padStart(7)}  ${String(opened).padStart(7)}  ${columnRating(meEnd, 'shooting')}/${columnRating(meEnd, 'attack')}/${columnRating(meEnd, 'defense')}`,
    );
  }

  const avgOpened = mean(openedCounts);
  const allInRange = openedCounts.every((n) => n >= 3 && n <= 6);
  console.log(`Média de habilidades abertas no 1º ano: ${f(avgOpened, 2)} (faixa ${Math.min(...openedCounts)}..${Math.max(...openedCounts)})`);
  check('novato que gasta metade dos pontos abre de 3 a 6 habilidades na 1ª temporada',
    avgOpened >= 3 && avgOpened <= 6 && allInRange,
    `média ${f(avgOpened, 2)}, faixa ${Math.min(...openedCounts)}..${Math.max(...openedCounts)}`);
}

console.log(`\nConcluído em ${f((Date.now() - t0) / 1000, 1)} s`);
console.log(failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECK(S) FAILED`);
