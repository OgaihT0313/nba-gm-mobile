// Verificação da etapa 5 de Minha Carreira (vida fora da quadra: família,
// mentor, tempo livre, patrocínios, compras e encerramento na aposentadoria):
//   1. Save antigo sem `offCourt` abre com valores padrão e simula sem erro.
//   2. Caso neutro (sem tempo livre, sem patrocínio, família entre 25 e 57):
//      mesma semente produz resultado idêntico em `simDay`.
//   3. Tempo livre: 1 escolha a cada 7 dias, sem acumular, só na temporada
//      regular, efeito mostrado = efeito aplicado.
//   4. Mentor: 4 visitas = +1 ponto de evolução, sem queda, bloqueado sem
//      veterano de 32+ anos, zera contagem e volta vínculo para 50 ao trocar
//      de time ou de mentor.
//   5. Família: cai 0,35 por jogo do time; altera só quedas de confiança do
//      técnico nas proporções certas (-15% com 58+, +10% abaixo de 25).
//   6. Valores ficam sempre entre 0 e 100.
//   7. Patrocínio: 6 marcas (fama 10/20/35/50/65/80), 41 jogos, máximo 2,
//      valor e meta fixados ao assinar (meta >= 6), 1,6x / 0,5x, soma do feed
//      bate com o dinheiro creditado, não paga em dobro, continua na troca de
//      time, atravessa a virada de temporada sem travar, aposentadoria encerra.
//   8. Compras: saldo e prazo de 14 dias (Preparador $250 mil / +15 fôlego e
//      Jantar $100 mil / +4 vestiário).
//   9. Total ganho numa temporada com fama 20, 50 e 80.
//  10. Ganho de pontos de evolução por temporada com mentor sempre <= 3.
//
// Rodar via: npm run check -- career_life
import { SEED } from './harness';
import type { Player } from '../types';
import {
  CAREER_STYLES,
  HEIGHT_RANGE,
  defaultWeight,
  finishCombine,
  interviewScore,
  runCombineTest,
} from '../services/career/careerCreate';
import { DEFAULT_CAREER_LOOK } from '../services/career/careerLook';
import {
  me,
  myTeam,
  newCareer,
  runSummer,
  seasonLineFor,
  simDay,
  simPlayoffs,
} from '../services/career/careerLeague';
import { relationsOf } from '../services/career/careerLife';
import { retire } from '../services/career/careerLegacy';
import { afterGame } from '../services/career/careerTrust';
import {
  fameOf,
  findVeteranMentor,
  moneyOf,
  promiseTargetFor,
  resolveStoryFallback,
  staminaOf,
} from '../services/career/careerStories';
import {
  DEFAULT_FAMILY,
  DEFAULT_MENTOR,
  FAMILY_GAME_DECAY,
  MAX_ACTIVE_SPONSORS,
  MAX_MENTOR_POINTS_PER_SEASON,
  SPONSOR_BRANDS,
  SPONSOR_GAMES,
  SPONSOR_PAY_DAYS,
  activeSponsorsOf,
  applyFamilyTrustEffect,
  buyOffCourtItem,
  closeOffCourtOnRetirement,
  defaultOffCourtState,
  familyOf,
  formatExactUsd,
  freeTimeCooldownLeft,
  freeTimeOptionsOf,
  mentorStateOf,
  onTeamChangedOffCourt,
  peopleSummaryOf,
  purchaseStatus,
  rivalSummaryOf,
  signSponsorContract,
  sponsorBrandStatus,
  sponsorTargetPpgFor,
  sponsorWeeklyPay,
  takeFreeTime,
  tickOffCourtDay,
} from '../services/career/careerOffCourt';
import type { CareerCreation, CareerState } from '../services/career/careerTypes';

/* ------------------------------------------------------------------ */
/* PRNG controlável derivado do SEED do harness                        */
/* ------------------------------------------------------------------ */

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

const gameRng = makePrng(SEED);
const getRngState = () => gameRng.getState();
const setRngState = (s: number) => gameRng.setState(s);
Math.random = () => gameRng.next();

const cloneState = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

let failures = 0;
const check = (label: string, ok: boolean, detail = '') => {
  if (!ok) {
    failures++;
    console.log(`  FAIL ${label}${detail ? `: ${detail}` : ''}`);
  }
};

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
    origin: 'street',
    look: DEFAULT_CAREER_LOOK,
  };
};

let cachedPreDraftLeague: string | null = null;
const getFinishedPreDraftLeague = (): CareerState['league'] => {
  if (!cachedPreDraftLeague) {
    const prev = getRngState();
    setRngState(mixSeed(SEED, 1, 0x13579bdf));
    let s = newCareer(makeCreation(0));
    while (s.league.status === 'active') s = simDay(s);
    s = simPlayoffs(s);
    cachedPreDraftLeague = JSON.stringify(s.league);
    setRngState(prev);
  }
  return JSON.parse(cachedPreDraftLeague) as CareerState['league'];
};

const draftReadyCareer = (idx = 0): CareerState => {
  let s = newCareer(makeCreation(idx));
  s = { ...s, league: getFinishedPreDraftLeague() };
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

/** Garante ao menos um veterano de 32+ anos no elenco do jogador para testes de mentor. */
const ensureVeteranOnTeam = (s: CareerState): CareerState => {
  if (findVeteranMentor(s)) return s;
  const team = myTeam(s);
  if (!team) return s;
  const mateId = team.roster.find((id) => id !== s.meId);
  if (!mateId) return s;
  const mate = s.league.players[mateId];
  return {
    ...s,
    league: {
      ...s.league,
      players: {
        ...s.league.players,
        [mateId]: { ...mate, age: 34 },
      },
    },
  };
};

/** Move o jogador para outro time (simulando troca/agência livre). */
const moveToAnotherTeam = (s: CareerState, callOffCourtHook: boolean): CareerState => {
  const mine = myTeam(s);
  const other = s.league.teams.find((t) => mine && t.id !== mine.id);
  if (!mine || !other) return s;
  const teams = s.league.teams.map((t) => {
    if (t.id === mine.id) return { ...t, roster: t.roster.filter((id) => id !== s.meId) };
    if (t.id === other.id) return { ...t, roster: [...t.roster, s.meId] };
    return t;
  });
  const moved: CareerState = { ...s, league: { ...s.league, teams } };
  return callOffCourtHook ? onTeamChangedOffCourt(moved, mine.id, other.id) : moved;
};

/** Extrai o valor exato em dólares de uma linha de pagamento de patrocínio no feed. */
const parseSponsorFeedUsd = (text: string): number | null => {
  const m = text.match(/^Patrocínio [^:]+: \+\$([0-9.,]+)(M| mil)?\s*\(/);
  if (!m) return null;
  const numStr = m[1];
  const suffix = m[2];
  if (suffix === 'M') return Math.round(parseFloat(numStr.replace(',', '.')) * 1_000_000);
  if (suffix === ' mil') return Math.round(parseFloat(numStr.replace(/\./g, '').replace(',', '.')) * 1_000);
  return parseInt(numStr.replace(/\./g, ''), 10);
};

/** Avança N dias resolvendo histórias com fallback para não acumular dinheiro de história. */
const simDaysClean = (start: CareerState, days: number): CareerState => {
  let s = start;
  for (let i = 0; i < days && s.league.status === 'active'; i++) {
    if (s.story) s = resolveStoryFallback(s);
    s = simDay(s);
  }
  return s;
};

const t0 = Date.now();
setRngState(mixSeed(SEED, 2, 0x2468ace0));
const draftedBase = draftReadyCareer(0);

/* ------------------------------------------------------------------ */
/* 1. Save antigo                                                      */
/* ------------------------------------------------------------------ */
{
  const old = cloneState(draftedBase);
  delete old.offCourt;
  delete old.fame;
  delete old.money;
  delete old.relations;
  delete old.stories;
  delete old.promises;
  delete old.goals;
  const reloaded = cloneState(old);

  check('save antigo: família padrão = 60', familyOf(reloaded) === DEFAULT_FAMILY, `${familyOf(reloaded)}`);
  check('save antigo: mentor padrão = 50 e 0 visitas', mentorStateOf(reloaded).bond === DEFAULT_MENTOR && mentorStateOf(reloaded).visits === 0);
  check('save antigo: sem patrocínios ativos', activeSponsorsOf(reloaded).length === 0);
  check('save antigo: 5 pessoas montadas sem erro', peopleSummaryOf(reloaded).length === 5);
  check('save antigo: 3 opções de tempo livre', freeTimeOptionsOf(reloaded).length === 3);
  const rival = rivalSummaryOf(reloaded);
  check('save antigo: rivalSummaryOf funciona', rival === null || typeof rival.duelLine === 'string');
  const next = simDay(reloaded);
  check('save antigo: simDay roda sem erro', next.league.gamesPlayed === reloaded.league.gamesPlayed + 1);
}

/* ------------------------------------------------------------------ */
/* 2. Mesma semente idêntica no caso neutro                            */
/* ------------------------------------------------------------------ */
{
  const mkNeutral = (family: number): CareerState => ({
    ...cloneState(draftedBase),
    offCourt: { ...defaultOffCourtState(draftedBase.league.gmLegacy.seasons), family },
  });

  const savedRng = getRngState();
  let a = mkNeutral(50);
  for (let d = 0; d < 20 && a.league.status === 'active'; d++) a = simDay(a);
  const rngA = getRngState();

  setRngState(savedRng);
  let b = mkNeutral(50);
  for (let d = 0; d < 20 && b.league.status === 'active'; d++) b = simDay(b);
  const rngB = getRngState();

  setRngState(savedRng);
  let c = mkNeutral(42); // Também fica em [25, 57] durante todos os 20 jogos (42 -> 35).
  for (let d = 0; d < 20 && c.league.status === 'active'; d++) c = simDay(c);
  const rngC = getRngState();

  check('caso neutro: mesma semente gera estado idêntico (A == B)', JSON.stringify(a) === JSON.stringify(b) && rngA === rngB);
  check(
    'caso neutro: família 50 vs 42 (ambas em 25..57) dá simulação idêntica',
    a.trust === c.trust
      && JSON.stringify(a.games) === JSON.stringify(c.games)
      && JSON.stringify(a.relations) === JSON.stringify(c.relations)
      && JSON.stringify(a.feed) === JSON.stringify(c.feed)
      && JSON.stringify(a.story) === JSON.stringify(c.story)
      && JSON.stringify(a.press) === JSON.stringify(c.press)
      && rngA === rngC,
  );
}

/* ------------------------------------------------------------------ */
/* 3. Tempo livre: 1x a cada 7 dias, sem acumular, efeito = mostrado   */
/* ------------------------------------------------------------------ */
{
  let s = ensureVeteranOnTeam(cloneState(draftedBase));
  const opts0 = freeTimeOptionsOf(s);
  const famOpt = opts0.find((o) => o.id === 'family')!;
  const restOpt = opts0.find((o) => o.id === 'rest')!;
  check('tempo livre disponível no dia 0', famOpt.canChoose && restOpt.canChoose && freeTimeCooldownLeft(s) === 0);

  // Família: efeito mostrado = aplicado (+10)
  const famBefore = familyOf(s);
  const resFam = takeFreeTime(s, 'family');
  s = resFam.state;
  check(
    'tempo livre Família aplica exatamente o delta mostrado (+10)',
    resFam.applied && Math.abs((familyOf(s) - famBefore) - famOpt.familyDelta) < 1e-6,
    `delta=${familyOf(s) - famBefore} expected=${famOpt.familyDelta}`,
  );
  check('tempo livre entra em espera de 7 dias', freeTimeCooldownLeft(s) === 7);
  check('tempo livre bloqueia segunda escolha no mesmo dia', !takeFreeTime(s, 'rest').applied);

  // 6 dias depois ainda bloqueado; no 7º dia libera
  s = simDaysClean(s, 6);
  check('tempo livre após 6 dias ainda falta 1 dia', freeTimeCooldownLeft(s) === 1 && !freeTimeOptionsOf(s)[0].canChoose);
  s = simDaysClean(s, 1);
  check('tempo livre após 7 dias volta a liberar', freeTimeCooldownLeft(s) === 0 && freeTimeOptionsOf(s)[0].canChoose);

  // Descanso: aplica fôlego +8 via applyStoryEffects
  const pMe = me(s)!;
  s = {
    ...s,
    league: {
      ...s.league,
      players: { ...s.league.players, [s.meId]: { ...pMe, load: 40 } },
    },
  };
  const restPreview = freeTimeOptionsOf(s).find((o) => o.id === 'rest')!;
  const stamBefore = staminaOf(s);
  const resRest = takeFreeTime(s, 'rest');
  s = resRest.state;
  check(
    'tempo livre Descanso aplica exatamente o delta mostrado (+8 fôlego)',
    resRest.applied && (staminaOf(s) - stamBefore) === restPreview.staminaDelta,
    `before=${stamBefore} after=${staminaOf(s)} expected=+${restPreview.staminaDelta}`,
  );

  // Não acumula: esperar 21 dias ainda dá apenas 1 escolha
  s = simDaysClean(s, 21);
  check('tempo livre após 21 dias está liberado', freeTimeCooldownLeft(s) === 0);
  const afterOne = takeFreeTime(s, 'family');
  check('tempo livre não acumula escolhas', afterOne.applied && freeTimeCooldownLeft(afterOne.state) === 7 && !takeFreeTime(afterOne.state, 'family').applied);

  // Fora da temporada regular fica bloqueado
  const offSeasonS: CareerState = { ...afterOne.state, league: { ...afterOne.state.league, status: 'offseason' } };
  check('tempo livre bloqueado fora da temporada regular', freeTimeOptionsOf(offSeasonS).every((o) => !o.canChoose));
}

/* ------------------------------------------------------------------ */
/* 4. Mentor: 4 visitas = +1 evolução, sem queda, zera ao trocar       */
/* ------------------------------------------------------------------ */
{
  let s = ensureVeteranOnTeam(cloneState(draftedBase));
  const initialPts = s.devPoints;

  // Ciclo completo de 4 visitas (avançando 7 dias no relógio entre visitas para ser imune a trocas aleatórias da CPU)
  for (let visit = 1; visit <= 4; visit++) {
    const prevBond = mentorStateOf(s).bond;
    const opt = freeTimeOptionsOf(s).find((o) => o.id === 'mentor')!;
    const ptsBefore = s.devPoints;
    const res = takeFreeTime(s, 'mentor');
    s = res.state;
    const m = mentorStateOf(s);
    check(
      `mentor visita ${visit}/4: vínculo +8 e efeito mostrado = aplicado`,
      res.applied && Math.abs((m.bond - prevBond) - opt.mentorDelta) < 1e-6 && (s.devPoints - ptsBefore) === opt.devPointDelta,
      `bond=${prevBond}->${m.bond} pts=${ptsBefore}->${s.devPoints}`,
    );
    if (visit < 4) {
      check(`mentor visita ${visit}/4: contagem = ${visit}`, m.visits === visit && s.devPoints === initialPts);
      s = { ...s, league: { ...s.league, gamesPlayed: s.league.gamesPlayed + 7 } };
    } else {
      check('mentor na 4ª visita dá +1 ponto de evolução e zera contagem', m.visits === 0 && s.devPoints === initialPts + 1);
    }
  }

  // Confirma que mentor não cai após dias simulados (quando não houve troca de time/mentor)
  {
    let sNoDecay = ensureVeteranOnTeam(cloneState(draftedBase));
    sNoDecay = takeFreeTime(sNoDecay, 'mentor').state;
    const bondAfterVisit = mentorStateOf(sNoDecay).bond;
    const mentorIdBefore = mentorStateOf(sNoDecay).mentor?.id;
    const teamIdBefore = myTeam(sNoDecay)?.id;
    sNoDecay = simDaysClean(sNoDecay, 7);
    if (myTeam(sNoDecay)?.id === teamIdBefore && mentorStateOf(sNoDecay).mentor?.id === mentorIdBefore) {
      check('mentor não sofre queda após jogos simulados', mentorStateOf(sNoDecay).bond === bondAfterVisit);
    }
  }

  // Faz 2 visitas e depois troca de time -> zera contagem e volta vínculo para 50
  s = { ...s, league: { ...s.league, gamesPlayed: s.league.gamesPlayed + 7 } };
  s = takeFreeTime(s, 'mentor').state;
  s = { ...s, league: { ...s.league, gamesPlayed: s.league.gamesPlayed + 7 } };
  s = takeFreeTime(s, 'mentor').state;
  check('antes da troca: mentor tem 2 visitas e vínculo > 50', mentorStateOf(s).visits === 2 && mentorStateOf(s).bond > 50);

  // Troca de time com hook explícito
  const tradedWithHook = ensureVeteranOnTeam(moveToAnotherTeam(s, true));
  check(
    'trocar de time (com hook) zera contagem do mentor e volta vínculo para 50',
    mentorStateOf(tradedWithHook).visits === 0 && mentorStateOf(tradedWithHook).bond === DEFAULT_MENTOR,
  );
  // Troca de time mesmo sem hook (ex.: requestTrade / signOffer direto)
  const tradedDirect = ensureVeteranOnTeam(moveToAnotherTeam(s, false));
  check(
    'trocar de time (leitura direta) zera contagem do mentor e volta vínculo para 50',
    mentorStateOf(tradedDirect).visits === 0 && mentorStateOf(tradedDirect).bond === DEFAULT_MENTOR,
  );

  // Trocar de mentor no mesmo time também zera contagem e volta vínculo para 50
  const curMentor = mentorStateOf(s).mentor!;
  const teamNow = myTeam(s)!;
  const otherMateId = teamNow.roster.find((id) => id !== s.meId && id !== curMentor.id)!;
  const swappedMentor: CareerState = {
    ...s,
    stories: s.stories ? { ...s.stories, flags: { ...s.stories.flags, mentor_id: otherMateId } } : undefined,
    league: {
      ...s.league,
      players: {
        ...s.league.players,
        [curMentor.id]: { ...curMentor, age: 25 },
        [otherMateId]: { ...s.league.players[otherMateId], age: 35, ovr: 99 },
      },
    },
  };
  check(
    'trocar de mentor zera contagem e volta vínculo para 50',
    mentorStateOf(swappedMentor).mentor?.id === otherMateId
      && mentorStateOf(swappedMentor).visits === 0
      && mentorStateOf(swappedMentor).bond === DEFAULT_MENTOR,
  );

  // Sem veterano de 32+ anos no elenco: bloqueado e mensagem exata
  const youngPlayers: { [id: string]: Player } = { ...s.league.players };
  for (const id of teamNow.roster) {
    if (id !== s.meId && youngPlayers[id]) youngPlayers[id] = { ...youngPlayers[id], age: 24 };
  }
  const noVetState: CareerState = { ...s, league: { ...s.league, players: youngPlayers } };
  const noVetMentorRow = peopleSummaryOf(noVetState).find((r) => r.id === 'mentor')!;
  const noVetFreeOpt = freeTimeOptionsOf(noVetState).find((o) => o.id === 'mentor')!;
  check(
    'sem veterano 32+: mostra texto pedido e bloqueia tempo livre Mentor',
    noVetMentorRow.phrase === 'Nenhum veterano de 32 anos ou mais no elenco.' && !noVetFreeOpt.canChoose,
  );
}

/* ------------------------------------------------------------------ */
/* 5. Família: cai 0,35 por jogo e altera só quedas nas proporções     */
/* ------------------------------------------------------------------ */
{
  // Queda de 0,35 por jogo do time
  let s = cloneState(draftedBase);
  const famStart = familyOf(s);
  const gamesStart = s.games.length;
  for (let d = 0; d < 20 && s.games.length < gamesStart + 10 && s.league.status === 'active'; d++) {
    s = simDay(s);
  }
  const gamesPlayedCount = s.games.length - gamesStart;
  const expectedFam = Math.max(0, Math.round((famStart - gamesPlayedCount * FAMILY_GAME_DECAY) * 100) / 100);
  check(
    'família cai exatamente 0,35 por jogo do time',
    gamesPlayedCount === 10 && Math.abs(familyOf(s) - expectedFam) < 1e-6,
    `games=${gamesPlayedCount} got=${familyOf(s)} expected=${expectedFam}`,
  );

  // Fórmula direta: altera só quedas, nunca ganhos
  check('família não altera ganho (80/40/10)',
    applyFamilyTrustEffect(50, 52, 80) === 52
    && applyFamilyTrustEffect(50, 52, 40) === 52
    && applyFamilyTrustEffect(50, 52, 10) === 52);
  check('família >= 58 reduz queda em 15%',
    Math.abs(applyFamilyTrustEffect(50, 48, 58) - 48.3) < 1e-9
    && Math.abs(applyFamilyTrustEffect(50, 48, 90) - 48.3) < 1e-9);
  check('família entre 25 e 57 não altera queda',
    applyFamilyTrustEffect(50, 48, 57) === 48
    && applyFamilyTrustEffect(50, 48, 25) === 48);
  check('família < 25 aumenta queda em 10%',
    Math.abs(applyFamilyTrustEffect(50, 48, 24) - 47.8) < 1e-9
    && Math.abs(applyFamilyTrustEffect(50, 48, 5) - 47.8) < 1e-9);

  // Verificação em simDay real com mesma semente: encontra um jogo de queda e um de ganho
  let foundDrop = false;
  let foundGain = false;
  let probe = cloneState(draftedBase);
  for (let step = 0; step < 30 && (!foundDrop || !foundGain) && probe.league.status === 'active'; step++) {
    if (probe.story) probe = resolveStoryFallback(probe);
    const snapRng = getRngState();

    // Testa queda com trust alto (88)
    if (!foundDrop) {
      const mkHigh = (fam: number): CareerState => ({
        ...cloneState(probe),
        trust: 88,
        offCourt: { ...defaultOffCourtState(probe.league.gmLegacy.seasons), family: fam },
      });
      setRngState(snapRng);
      const rMid = simDay(mkHigh(40));
      setRngState(snapRng);
      const rGood = simDay(mkHigh(70));
      setRngState(snapRng);
      const rBad = simDay(mkHigh(15));
      if (rMid.games.length > probe.games.length) {
        const dMid = rMid.trust - 88;
        if (dMid < -0.05) {
          const dGood = rGood.trust - 88;
          const dBad = rBad.trust - 88;
          const ratioGood = dGood / dMid;
          const ratioBad = dBad / dMid;
          check(
            'simDay real: família 70 reduz queda em 15% e família 15 aumenta em 10%',
            Math.abs(ratioGood - 0.85) < 1e-5 && Math.abs(ratioBad - 1.1) < 1e-5,
            `ratioGood=${ratioGood.toFixed(4)} ratioBad=${ratioBad.toFixed(4)}`,
          );
          foundDrop = true;
        }
      }
    }

    // Testa ganho com trust baixo (18)
    if (!foundGain) {
      const mkLow = (fam: number): CareerState => ({
        ...cloneState(probe),
        trust: 18,
        offCourt: { ...defaultOffCourtState(probe.league.gmLegacy.seasons), family: fam },
      });
      setRngState(snapRng);
      const rMid = simDay(mkLow(40));
      setRngState(snapRng);
      const rGood = simDay(mkLow(70));
      setRngState(snapRng);
      const rBad = simDay(mkLow(15));
      if (rMid.games.length > probe.games.length) {
        const gMid = rMid.trust - 18;
        if (gMid > 0.05) {
          check(
            'simDay real: família não altera variação positiva de confiança',
            Math.abs(rGood.trust - rMid.trust) < 1e-9 && Math.abs(rBad.trust - rMid.trust) < 1e-9,
            `mid=${rMid.trust} good=${rGood.trust} bad=${rBad.trust}`,
          );
          foundGain = true;
        }
      }
    }

    setRngState(snapRng);
    probe = simDay(probe);
  }
  check('encontrou jogo real de queda e de ganho para testar família em simDay', foundDrop && foundGain, `drop=${foundDrop} gain=${foundGain}`);
  // Confirma que afterGame em si não mudou de assinatura
  check('afterGame disponível e retorna número entre 0 e 100', afterGame(probe, undefined, true) >= 0 && afterGame(probe, undefined, true) <= 100);
}

/* ------------------------------------------------------------------ */
/* 6. Valores sempre entre 0 e 100                                     */
/* ------------------------------------------------------------------ */
{
  let s = ensureVeteranOnTeam(cloneState(draftedBase));
  s = {
    ...s,
    offCourt: { ...defaultOffCourtState(s.league.gmLegacy.seasons), family: 98, mentor: 97 },
  };
  const fHi = takeFreeTime(s, 'family').state;
  const mHi = takeFreeTime(s, 'mentor').state;
  const fLo = tickOffCourtDay(
    { ...s, offCourt: { ...defaultOffCourtState(s.league.gmLegacy.seasons), family: 0.1 } },
    { dayIdx: 1, teamPlayed: true },
  );
  const rel = relationsOf(fHi);
  check('família não passa de 100 nem cai abaixo de 0', familyOf(fHi) === 100 && familyOf(fLo) === 0);
  check('mentor não passa de 100', mentorStateOf(mHi).bond === 100);
  check(
    'todos os medidores entre 0 e 100',
    fHi.trust >= 0 && fHi.trust <= 100
      && rel.locker >= 0 && rel.locker <= 100
      && rel.front >= 0 && rel.front <= 100
      && fameOf(fHi) >= 0 && fameOf(fHi) <= 100
      && staminaOf(fHi) >= 0 && staminaOf(fHi) <= 100,
  );
}

/* ------------------------------------------------------------------ */
/* 7. Patrocínio: 6 marcas, 41 jogos, max 2, valor/meta fixos,         */
/*    feed == dinheiro, sem pagamento em dobro, troca, virada, retire  */
/* ------------------------------------------------------------------ */
{
  // 6 marcas com fama mínima 10, 20, 35, 50, 65 e 80
  check(
    '6 marcas com fama mínima 10, 20, 35, 50, 65 e 80',
    SPONSOR_BRANDS.length === 6
      && SPONSOR_BRANDS.map((b) => b.minFame).join(',') === '10,20,35,50,65,80',
  );
  // Valor semanal cresce com a fama e total de 1 contrato fica entre ~$0,1M e ~$6M
  for (const b of SPONSOR_BRANDS) {
    const wLo = sponsorWeeklyPay(b, b.minFame);
    const wHi = sponsorWeeklyPay(b, 100);
    check(`marca ${b.id}: valor cresce com a fama`, wHi > wLo, `lo=${wLo} hi=${wHi}`);
  }
  const minContractTotal = sponsorWeeklyPay(SPONSOR_BRANDS[0], 10) * 5;
  const maxContractTotal = sponsorWeeklyPay(SPONSOR_BRANDS[SPONSOR_BRANDS.length - 1], 100) * 5;
  check(
    'total de um contrato entre ~$0,1M e ~$6M',
    minContractTotal >= 90_000 && minContractTotal <= 150_000 && maxContractTotal >= 5_000_000 && maxContractTotal <= 6_200_000,
    `min=${formatExactUsd(minContractTotal)} max=${formatExactUsd(maxContractTotal)}`,
  );

  // Máximo 2 contratos, valor fixo e meta gravada ao assinar (mínimo 6)
  let s: CareerState = { ...cloneState(draftedBase), fame: 85, money: 0 };
  const pLow = me(s)!;
  const sLowPpg: CareerState = {
    ...s,
    league: {
      ...s.league,
      players: {
        ...s.league.players,
        [s.meId]: { ...pLow, seasonStats: { gp: 5, mpg: 10, ppg: 2.4, rpg: 1, apg: 1, spg: 0, bpg: 0, tpg: 0 } },
      },
    },
  };
  check('meta de desempenho tem mínimo 6', sponsorTargetPpgFor(sLowPpg) === 6, `${sponsorTargetPpgFor(sLowPpg)}`);

  const sRealPpg: CareerState = {
    ...s,
    league: {
      ...s.league,
      players: {
        ...s.league.players,
        [s.meId]: { ...pLow, seasonStats: { gp: 10, mpg: 30, ppg: 17.6, rpg: 4, apg: 4, spg: 1, bpg: 0, tpg: 2 } },
      },
    },
  };
  check('meta de desempenho arredonda a média da temporada', sponsorTargetPpgFor(sRealPpg) === 18);
  // Um jogo ruim na estreia não pode virar meta fácil o contrato inteiro.
  const opener = sRealPpg.league.players[s.meId];
  const sOpener: CareerState = { ...sRealPpg, seasons: [], league: { ...sRealPpg.league, players: { ...sRealPpg.league.players, [s.meId]: { ...opener, seasonStats: { ...opener.seasonStats!, gp: 1, ppg: 2 } } } } };
  check('com menos de 5 jogos a meta usa o papel, não a média', sponsorTargetPpgFor(sOpener) === promiseTargetFor(sOpener, 'pts_next'), `${sponsorTargetPpgFor(sOpener)}`);

  const expectedWeekly1 = sponsorWeeklyPay(SPONSOR_BRANDS[2], 85);
  s = signSponsorContract(sRealPpg, 'passo_firme', 'guaranteed');
  s = signSponsorContract(s, 'hidrasul', 'performance');
  check('permite até 2 patrocínios ativos', activeSponsorsOf(s).length === MAX_ACTIVE_SPONSORS);
  const thirdBlocked = sponsorBrandStatus(s, 'quadra_viva');
  check('3º patrocínio fica bloqueado', !thirdBlocked.canSign && !!thirdBlocked.blockedReason);

  // Mudar fama e média depois de assinar NÃO muda valor nem meta do contrato ativo
  const sMutated: CareerState = {
    ...s,
    fame: 15,
    league: {
      ...s.league,
      players: {
        ...s.league.players,
        [s.meId]: { ...me(s)!, seasonStats: { gp: 20, mpg: 32, ppg: 30.0, rpg: 5, apg: 5, spg: 1, bpg: 0, tpg: 2 } },
      },
    },
  };
  const act1 = activeSponsorsOf(sMutated).find((a) => a.brandId === 'passo_firme')!;
  const act2 = activeSponsorsOf(sMutated).find((a) => a.brandId === 'hidrasul')!;
  check('valor semanal é fixado ao assinar', act1.weeklyPay === expectedWeekly1);
  check('meta de desempenho é fixada ao assinar', act2.targetPpg === 18);

  // Teste direto de pagamento por desempenho: bateu (1,6x) vs não bateu (0,5x) e não paga em dobro
  const perfBase = signSponsorContract({ ...cloneState(draftedBase), fame: 50, money: 0 }, 'hidrasul', 'performance');
  const spPerf = activeSponsorsOf(perfBase)[0];
  const readyHit: CareerState = {
    ...perfBase,
    offCourt: {
      ...perfBase.offCourt!,
      activeSponsors: [{ ...spPerf, daysSincePay: SPONSOR_PAY_DAYS - 1, ptsInPeriod: 20, gamesInPeriod: 2 }],
    },
  };
  const afterHit = tickOffCourtDay(readyHit, { dayIdx: 7, teamPlayed: true, line: { min: 25, pts: 10, reb: 2, ast: 2, stl: 0, blk: 0, tov: 1 } });
  const expectedHit = Math.round((spPerf.weeklyPay * 1.6) / 1_000) * 1_000;
  check('por desempenho paga 1,6x quando média da semana bate a meta', moneyOf(afterHit) === expectedHit, `got=${moneyOf(afterHit)} expected=${expectedHit}`);
  // Chamar novamente no mesmo dia NÃO paga em dobro
  const afterDup = tickOffCourtDay(
    {
      ...afterHit,
      offCourt: {
        ...afterHit.offCourt!,
        activeSponsors: [{ ...activeSponsorsOf(afterHit)[0], daysSincePay: SPONSOR_PAY_DAYS }],
      },
    },
    { dayIdx: 7, teamPlayed: false },
  );
  check('não paga em dobro no mesmo dia', moneyOf(afterDup) === moneyOf(afterHit));

  const readyMiss: CareerState = {
    ...perfBase,
    offCourt: {
      ...perfBase.offCourt!,
      activeSponsors: [{ ...spPerf, daysSincePay: SPONSOR_PAY_DAYS - 1, ptsInPeriod: 4, gamesInPeriod: 2 }],
    },
  };
  const afterMiss = tickOffCourtDay(readyMiss, { dayIdx: 7, teamPlayed: true, line: { min: 20, pts: 2, reb: 1, ast: 1, stl: 0, blk: 0, tov: 1 } });
  const expectedMiss = Math.round((spPerf.weeklyPay * 0.5) / 1_000) * 1_000;
  check('por desempenho paga 0,5x quando média da semana fica abaixo da meta', moneyOf(afterMiss) === expectedMiss, `got=${moneyOf(afterMiss)} expected=${expectedMiss}`);

  // Simulação real de 41 jogos: dinheiro creditado confere somando o feed dia a dia
  let sRun: CareerState = { ...cloneState(draftedBase), fame: 55, money: 0 };
  sRun = signSponsorContract(sRun, 'linha_brava', 'guaranteed');
  sRun = signSponsorContract(sRun, 'passo_firme', 'performance');
  let feedTotalUsd = 0;
  let sponsorMoneyTotal = 0;
  let feedMismatch = 0;
  let gamesWithSponsor = 0;
  let sawEndedBefore41 = false;

  for (let d = 0; d < 50 && sRun.league.status === 'active'; d++) {
    if (sRun.story) sRun = resolveStoryFallback(sRun);
    if (sRun.promises?.length) sRun = { ...sRun, promises: [] };
    const hadActive = activeSponsorsOf(sRun).length;
    const prevMoney = moneyOf(sRun);
    const prevGames = sRun.games.length;
    const prevTopFeed = sRun.feed[0]?.text ?? '';
    sRun = simDay(sRun);
    const dayMoney = moneyOf(sRun) - prevMoney;
    if (sRun.games.length > prevGames && hadActive > 0) gamesWithSponsor++;
    if (gamesWithSponsor < SPONSOR_GAMES && activeSponsorsOf(sRun).length < 2) sawEndedBefore41 = true;

    // Coleta as novas entradas de feed adicionadas neste dia
    const newEntries: string[] = [];
    for (const f of sRun.feed) {
      if (f.text === prevTopFeed && f.day !== sRun.league.gamesPlayed) break;
      if (f.day === sRun.league.gamesPlayed) newEntries.push(f.text);
      else break;
    }
    const dayFeedUsd = newEntries.reduce((acc, txt) => acc + (parseSponsorFeedUsd(txt) ?? 0), 0);
    if (dayMoney !== dayFeedUsd) feedMismatch++;
    feedTotalUsd += dayFeedUsd;
    sponsorMoneyTotal += dayMoney;
    if (activeSponsorsOf(sRun).length === 0) break;
  }

  check('patrocínio dura exatamente 41 jogos do time', gamesWithSponsor === SPONSOR_GAMES && !sawEndedBefore41 && activeSponsorsOf(sRun).length === 0, `games=${gamesWithSponsor}`);
  check('pagamento do dinheiro confere somando o feed (0 divergências)', feedMismatch === 0 && feedTotalUsd === sponsorMoneyTotal && sponsorMoneyTotal > 0, `feed=${feedTotalUsd} money=${sponsorMoneyTotal} mismatches=${feedMismatch}`);
  check('marca usada continua bloqueada na mesma temporada', !sponsorBrandStatus(sRun, 'linha_brava').canSign && sponsorBrandStatus(sRun, 'linha_brava').isUsed);

  // Contrato continua se você troca de time
  let sTrade: CareerState = { ...cloneState(draftedBase), fame: 40, money: 0 };
  sTrade = signSponsorContract(sTrade, 'passo_firme', 'guaranteed');
  sTrade = moveToAnotherTeam(sTrade, true);
  check('patrocínio continua ativo após troca de time', activeSponsorsOf(sTrade).length === 1);
  sTrade = simDaysClean(sTrade, 8);
  check('patrocínio segue pagando após troca de time', moneyOf(sTrade) > 0);

  // Virada de temporada: contrato ativo atravessa o verão, marcas usadas voltam, botões não travam
  let sRoll: CareerState = { ...cloneState(draftedBase), fame: 60, money: 0 };
  sRoll = signSponsorContract(sRoll, 'quadra_viva', 'guaranteed');
  sRoll = simDaysClean(sRoll, 60);
  check('marca usada no começo da temporada segue bloqueada até o verão', sponsorBrandStatus(sRoll, 'quadra_viva').isUsed);
  sRoll = { ...sRoll, fame: 60, money: 500_000 };
  sRoll = signSponsorContract(sRoll, 'linha_brava', 'guaranteed');
  sRoll = takeFreeTime(sRoll, 'family').state;
  sRoll = buyOffCourtItem(sRoll, 'trainer');
  const leftBeforeSummer = activeSponsorsOf(sRoll)[0].gamesLeft;
  while (sRoll.league.status === 'active') {
    if (sRoll.story) sRoll = resolveStoryFallback(sRoll);
    sRoll = simDay(sRoll);
  }
  const leftAtEndS1 = activeSponsorsOf(sRoll)[0]?.gamesLeft ?? 0;
  sRoll = simPlayoffs(sRoll);
  sRoll = runSummer(sRoll);
  check('virada de temporada: contrato inacabado continua ativo na nova temporada', activeSponsorsOf(sRoll).length === 1 && activeSponsorsOf(sRoll)[0].gamesLeft === leftAtEndS1 && leftAtEndS1 < leftBeforeSummer);
  check('virada de temporada: marca usada na temporada anterior volta na próxima', !sponsorBrandStatus(sRoll, 'quadra_viva').isUsed && sponsorBrandStatus(sRoll, 'quadra_viva').canSign);
  check('virada de temporada: contadores por dia zeram sem travar tempo livre nem compras', freeTimeCooldownLeft(sRoll) === 0 && purchaseStatus(sRoll, 'trainer').daysLeft === 0);
  const moneyStartS2 = moneyOf(sRoll);
  sRoll = simDaysClean(sRoll, 10);
  check('virada de temporada: contrato atravessado volta a pagar normalmente', moneyOf(sRoll) > moneyStartS2);

  // Aposentadoria encerra patrocínios
  let sRet: CareerState = { ...cloneState(draftedBase), fame: 60, money: 0 };
  sRet = signSponsorContract(sRet, 'linha_brava', 'guaranteed');
  while (sRet.league.status === 'active') {
    if (sRet.story) sRet = resolveStoryFallback(sRet);
    sRet = simDay(sRet);
  }
  sRet = simPlayoffs(sRet);
  // Injeta contrato ativo no fim da temporada para testar encerramento na aposentadoria
  const sWithSponsorEnd: CareerState = {
    ...sRet,
    offCourt: {
      ...defaultOffCourtState(sRet.league.gmLegacy.seasons),
      activeSponsors: activeSponsorsOf(signSponsorContract({ ...cloneState(draftedBase), fame: 60 }, 'linha_brava', 'guaranteed')),
    },
  };
  const retiredDirect = retire(sWithSponsorEnd, seasonLineFor(sWithSponsorEnd));
  const retiredClosed = closeOffCourtOnRetirement(retiredDirect);
  check(
    'aposentadoria encerra patrocínios (leitura e fechamento)',
    activeSponsorsOf(retiredDirect).length === 0
      && (retiredClosed.offCourt?.activeSponsors.length ?? 0) === 0
      && !sponsorBrandStatus(retiredDirect, 'quadra_viva').canSign
      && !purchaseStatus(retiredDirect, 'dinner').canBuy,
  );
}

/* ------------------------------------------------------------------ */
/* 8. Compras com saldo e prazo de 14 dias                             */
/* ------------------------------------------------------------------ */
{
  let s: CareerState = { ...cloneState(draftedBase), money: 0, relations: { locker: 50, front: 50 } };
  s = {
    ...s,
    league: {
      ...s.league,
      players: { ...s.league.players, [s.meId]: { ...me(s)!, load: 40 } },
    },
  };
  check('compra sem saldo bloqueia Preparador e explica saldo', !purchaseStatus(s, 'trainer').canBuy && (purchaseStatus(s, 'trainer').blockedReason ?? '').includes('Saldo'));
  check('compra sem saldo bloqueia Jantar e explica saldo', !purchaseStatus(s, 'dinner').canBuy && (purchaseStatus(s, 'dinner').blockedReason ?? '').includes('Saldo'));

  s = { ...s, money: 350_000 };
  const stamBefore = staminaOf(s);
  s = buyOffCourtItem(s, 'trainer');
  check('Preparador cobra $250 mil, soma +15 fôlego e entra em prazo de 14 dias', moneyOf(s) === 100_000 && staminaOf(s) === stamBefore + 15 && purchaseStatus(s, 'trainer').daysLeft === 14);

  const lockerBefore = relationsOf(s).locker;
  s = buyOffCourtItem(s, 'dinner');
  check('Jantar cobra $100 mil, soma +4 vestiário e entra em prazo de 14 dias', moneyOf(s) === 0 && relationsOf(s).locker === lockerBefore + 4 && purchaseStatus(s, 'dinner').daysLeft === 14);

  s = { ...s, money: 500_000 };
  s = simDaysClean(s, 13);
  check('compras após 13 dias ainda bloqueadas (falta 1 dia)', purchaseStatus(s, 'trainer').daysLeft === 1 && purchaseStatus(s, 'dinner').daysLeft === 1);
  s = simDaysClean(s, 1);
  check('compras após 14 dias liberam novamente', purchaseStatus(s, 'trainer').canBuy && purchaseStatus(s, 'dinner').canBuy);
}

/* ------------------------------------------------------------------ */
/* 9. Total ganho numa temporada com fama 20, 50 e 80                  */
/* ------------------------------------------------------------------ */
{
  const runSponsorSeason = (fixedFame: number): number => {
    let s: CareerState = { ...cloneState(draftedBase), fame: fixedFame, money: 0 };
    let totalSponsorUsd = 0;
    while (s.league.status === 'active') {
      s = { ...s, fame: fixedFame };
      // Assina sempre as marcas de maior valor disponíveis (até 2)
      const avail = [...SPONSOR_BRANDS]
        .reverse()
        .filter((b) => sponsorBrandStatus(s, b.id).canSign);
      for (const b of avail) {
        if (activeSponsorsOf(s).length >= MAX_ACTIVE_SPONSORS) break;
        s = signSponsorContract(s, b.id, 'guaranteed');
      }
      if (s.story) s = resolveStoryFallback(s);
      if (s.promises?.length) s = { ...s, promises: [] };
      const beforeMoney = moneyOf(s);
      s = simDay(s);
      totalSponsorUsd += Math.max(0, moneyOf(s) - beforeMoney);
    }
    return totalSponsorUsd;
  };

  const savedRng = getRngState();
  setRngState(mixSeed(SEED, 9, 20));
  const total20 = runSponsorSeason(20);
  setRngState(mixSeed(SEED, 9, 50));
  const total50 = runSponsorSeason(50);
  setRngState(mixSeed(SEED, 9, 80));
  const total80 = runSponsorSeason(80);
  setRngState(savedRng);

  console.log(`patrocínios na temporada (garantido): fama 20 = ${formatExactUsd(total20)}, fama 50 = ${formatExactUsd(total50)}, fama 80 = ${formatExactUsd(total80)}`);
  check(
    'total ganho numa temporada cresce com fama (20 < 50 < 80) em faixas saudáveis',
    total20 >= 250_000 && total20 < total50 && total50 < total80 && total80 >= 6_000_000 && total80 <= 16_000_000,
    `f20=${total20} f50=${total50} f80=${total80}`,
  );
}

/* ------------------------------------------------------------------ */
/* 10. Ganho de pontos de evolução por temporada com mentor sempre <=3 */
/* ------------------------------------------------------------------ */
{
  let s = ensureVeteranOnTeam(cloneState(draftedBase));
  const perSeasonPts: number[] = [];

  for (let seasonIdx = 0; seasonIdx < 2; seasonIdx++) {
    s = ensureVeteranOnTeam(s);
    // Na 2ª temporada, testa também carregando 3/4 visitas do ano anterior
    if (seasonIdx === 1) {
      const m = mentorStateOf(s);
      const tm = myTeam(s)!;
      s = {
        ...s,
        offCourt: {
          ...defaultOffCourtState(s.league.gmLegacy.seasons),
          ...(s.offCourt ?? {}),
          mentor: 70,
          mentorVisits: 3,
          mentorId: m.mentor?.id,
          mentorTeamId: tm.id,
          mentorPointsSeason: s.league.gmLegacy.seasons,
          mentorPointsCount: 0,
        },
      };
    }

    let gainedByMentor = 0;
    while (s.league.status === 'active') {
      s = ensureVeteranOnTeam(s);
      const mOpt = freeTimeOptionsOf(s).find((o) => o.id === 'mentor');
      if (mOpt?.canChoose) {
        const beforePts = s.devPoints;
        s = takeFreeTime(s, 'mentor').state;
        gainedByMentor += s.devPoints - beforePts;
      }
      if (s.story) s = resolveStoryFallback(s);
      s = simDay(s);
    }
    perSeasonPts.push(gainedByMentor);
    check(
      `temporada ${seasonIdx + 1}: pontos de evolução do mentor <= ${MAX_MENTOR_POINTS_PER_SEASON}`,
      gainedByMentor >= 2 && gainedByMentor <= MAX_MENTOR_POINTS_PER_SEASON,
      `gained=${gainedByMentor}`,
    );

    if (seasonIdx === 0) {
      s = simPlayoffs(s);
      s = runSummer(s);
    }
  }
  console.log(`pontos de evolução por temporada com mentor: ${perSeasonPts.join(', ')}`);
}

console.log(`concluído em ${((Date.now() - t0) / 1000).toFixed(1)} s`);
console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
