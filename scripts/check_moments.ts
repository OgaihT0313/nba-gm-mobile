// Minha Carreira's moments, measured (docs/PLANO-CARREIRA.md, fase 2): real players
// of the 2025-26 league stand in for "you", against the real man guarding them,
// and three robots decide every moment of many games -- by the read, at random,
// and against the read. Targets:
//   - reading well is worth +1 to +2 points a game over a random choice;
//   - a random choice is worth ~0 (the engine already counts average decisions);
//   - the coach's trust moves more with how you decide than with luck.
//
// Not wired into the app bundle. To run (like check_staff):
//   npx tsc scripts/check_moments.ts --ignoreConfig --ignoreDeprecations 6.0 \
//     --outDir .check --module commonjs --target es2020 --moduleResolution node \
//     --esModuleInterop --resolveJsonModule --skipLibCheck
//   cp -r data .check/data && node .check/scripts/check_moments.js [games]
import './harness';
import { teamsData, playersData } from '../constants';
import type { Player, Team } from '../types';
import {
  buildMoments,
  resolveMoment,
  trustFromMoments,
  momentTotals,
  attributeChanceOf,
  chanceOf,
  stageOf,
  momentsForRole,
  scheduleMomentsForQuarter,
  MOMENT_MIN_GAP,
  type ExecutionGrade,
  type Moment,
} from '../services/career/careerMoments';
import {
  actionKindFor,
  anchorForOption,
  createTimingSpec,
  judgeExecution,
  perfectZoneWidth,
  resultCardCopy,
  ringButtonLabel,
  ACTION_PREP_MS,
  METER_DURATION_MS,
  RENDER_SLOP_MS,
  SIDE_OPEN_MIN_MS,
  SIDE_OPEN_MAX_MS,
} from '../services/career/momentTiming';
import {
  arenaGroundUnder,
  computeMomentCamera,
  defenderVisibleFraction,
  isInsideHoopStructure,
  isPassLaneClear,
  momentAnchorWorld,
  projectMomentPoint,
  selectPassTarget,
  targetScreenVisibility,
} from '../services/career/momentCamera';
import {
  buildFive,
  planQuarter,
  restagePossession,
  continuePossession,
  courtStateAt,
  possessionAt,
  initialEnergy,
  breakRecovery,
  type CourtState,
} from '../services/watchDirector';
import { getRotationWeights } from '../services/simulationService';
import { initCoaches } from '../services/coachService';

declare const process: { argv: string[] };
const GAMES = Number(process.argv[2] || 3000);

let failures = 0;
const check = (label: string, ok: boolean, detail = '') => {
  if (!ok) { failures++; console.log(`  FAIL ${label} ${detail}`); }
};
const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / (a.length || 1);
const f = (v: number, d = 2) => v.toFixed(d);

const teams = teamsData as Team[];
const players = playersData as { [id: string]: Player };
// "You": rotation players across the OVR range.
const pool = Object.values(players).filter((p) => p.ovr >= 70 && teams.some((t) => t.roster.includes(p.id)));

type Bot = 'read' | 'random' | 'against';
const choose = (bot: Bot, m: Moment): string => {
  if (bot === 'read') return m.best;
  if (bot === 'against') return m.worst;
  return m.options[Math.floor(Math.random() * m.options.length)].id;
};

const res: Record<Bot, { team: number[]; me: number[]; trust: number[]; made: number[] }> = {
  read: { team: [], me: [], trust: [], made: [] },
  random: { team: [], me: [], trust: [], made: [] },
  against: { team: [], me: [], trust: [], made: [] },
};
const byRank: number[][] = [[], [], [], [], []];
let bestIsBest = 0;
let momentsSeen = 0;

for (let g = 0; g < GAMES; g++) {
  const me = pool[Math.floor(Math.random() * pool.length)];
  const myTeam = teams.find((t) => t.roster.includes(me.id))!;
  const opps = teams.filter((t) => t.id !== myTeam.id);
  const opp = opps[Math.floor(Math.random() * opps.length)];
  const rank = Math.floor(Math.random() * 5);
  const moments = buildMoments(me, opp, players, rank);
  byRank[rank].push(moments.length);
  moments.forEach((m) => {
    momentsSeen++;
    const def = players[m.defenderId];
    const top = [...m.options].sort((a, b) => chanceOf(m, b, me, def) * b.pts - chanceOf(m, a, me, def) * a.pts)[0];
    if (top.id === m.best) bestIsBest++;
  });
  (['read', 'random', 'against'] as Bot[]).forEach((bot) => {
    const results = moments.map((m) => resolveMoment(m, choose(bot, m), me, players));
    res[bot].team.push(results.reduce((s, r) => s + r.teamDelta + r.oppDelta, 0));
    res[bot].me.push(momentTotals(results).pts);
    res[bot].trust.push(trustFromMoments(results));
    res[bot].made.push(results.filter((r) => r.success).length / Math.max(1, results.length));
  });
}

console.log(`${GAMES} jogos, ${pool.length} jogadores reais como "você"`);
console.log(`Momentos por jogo por papel (estrela..fora): ${byRank.map((r) => f(mean(r), 1)).join(' / ')}`);
(['read', 'random', 'against'] as Bot[]).forEach((bot) => {
  const r = res[bot];
  console.log(`  ${bot.padEnd(8)} saldo do time ${f(mean(r.team))} pts/jogo · seus pontos ${f(mean(r.me))} · confiança ${f(mean(r.trust))} · acerto ${f(100 * mean(r.made), 0)}%`);
});
console.log(`  A opção da leitura é a de maior valor esperado em ${f((100 * bestIsBest) / momentsSeen, 0)}% dos momentos`);

const edge = mean(res.read.team) - mean(res.random.team);
check('ler bem rende +1 a +2 pts por jogo sobre o aleatório', edge >= 1 && edge <= 2.2, f(edge));
check('a escolha aleatória fica perto de zero', Math.abs(mean(res.random.team)) < 0.5, f(mean(res.random.team)));
check('ir contra a leitura custa pontos', mean(res.against.team) < -0.5, f(mean(res.against.team)));
check('a confiança premia ler bem', mean(res.read.trust) > 1.5 && mean(res.against.trust) < -1, `${f(mean(res.read.trust))} / ${f(mean(res.against.trust))}`);
// --- The court plays the decided moment out (restagePossession) ---
// Real quarters with a real starter as "you": every kind of option staged on
// the next trip, then read back -- who shoots, whether it falls, the assist.
{
  const { coaches } = initCoaches(teams.map((t) => ({ ...t })));
  let staged = 0, tried = 0, shooterOk = 0, resultOk = 0, assistOk = 0, assistTried = 0;
  for (let g = 0; g < 300; g++) {
    const home = teams[g % teams.length];
    const away = teams[(g + 7) % teams.length];
    const fh = buildFive(home, players, 'home');
    const fa = buildFive(away, players, 'away');
    const me = players[fh.players[g % 5].playerId];
    if (!me) continue;
    const plan = planQuarter({ home, away, players, coaches, fiveHome: fh, fiveAway: fa, userSide: 'home', play: 'pick_roll', timeout: false, quarter: 1, from: 0, coached: false });
    const moment = buildMoments(me, away, players, 0)[0];
    const option = moment.options[g % moment.options.length];
    const r = resolveMoment(moment, option.id, me, players);
    const st = stageOf(moment, r);
    const side = st.onDefense ? 'away' : 'home';
    const mate = fh.players.find((pl) => pl.playerId !== me.id)!.playerId;
    const wantId = st.shooter === 'me' ? me.id : st.shooter === 'mate' ? mate : moment.defenderId;
    const after = 60;
    tried++;
    const out = restagePossession(plan, players, {
      side, mustHave: me.id, shooterId: wantId,
      play: st.play, made: st.made, points: st.points, shotKind: st.shotKind, assistId: st.assist ? me.id : undefined, after,
    });
    if (!out) continue;
    staged++;
    const poss = out.plan.possessions.find((x) => x.start >= after && x.side === side && !x.freeThrow
      && [x.fiveHome, x.fiveAway].some((f) => f?.players.some((pl) => pl.playerId === me.id)))!;
    const five = side === 'away' ? poss.fiveAway! : poss.fiveHome!;
    if (five.players[poss.shooter]?.playerId === wantId || !five.players.some((pl) => pl.playerId === wantId)) shooterOk++;
    if (poss.made === st.made && (!st.made || poss.points === st.points)) resultOk++;
    if (st.assist && st.made) { assistTried++; if (poss.assistName === me.name) assistOk++; }
  }
  console.log(`\nEncenação: ${staged}/${tried} lances encenados (o resto: você fora de quadra no resto do quarto)`);
  console.log(`  arremessador certo ${shooterOk}/${staged} · resultado certo ${resultOk}/${staged} · assistência sua ${assistOk}/${assistTried}`);
  check('a maioria dos lances é encenada', staged >= tried * 0.8, `${staged}/${tried}`);
  check('a quadra mostra quem a escolha manda arremessar', shooterOk === staged, `${shooterOk}/${staged}`);
  check('a quadra mostra o resultado sorteado', resultOk === staged, `${resultOk}/${staged}`);
  check('o passe certo vira assistência sua', assistOk === assistTried, `${assistOk}/${assistTried}`);
}

// --- Timing execution mechanics & boundary judgment (momentTiming.ts) ---
{
  const meterIds = ['three', 'pullup', 'post', 'corner', 'crash'];
  const sideIds = ['drive', 'cut', 'hold'];
  const ringExpected: [string, string][] = [
    ['pass', 'Passar'], ['screen', 'Bloquear'], ['deny', 'Roubar'],
    ['stay', 'Ficar'], ['help', 'Ajudar'], ['contest', 'Contestar'],
  ];
  check('tipos de execução mapeiam todas as jogadas',
    meterIds.every((id) => actionKindFor(id) === 'meter')
    && sideIds.every((id) => actionKindFor(id) === 'side')
    && ringExpected.every(([id, label]) => actionKindFor(id) === 'ring' && ringButtonLabel(id) === label));

  check('largura da zona certa escala entre 8% e 40%',
    Math.abs(perfectZoneWidth(0.08) - 0.08) < 1e-9
    && Math.abs(perfectZoneWidth(0.88) - 0.40) < 1e-9
    && perfectZoneWidth(0.68) > perfectZoneWidth(0.45)
    && perfectZoneWidth(0.45) > perfectZoneWidth(0.22));

  const specM = createTimingSpec('pullup', 0.44, () => 0.5);
  const specMLo = createTimingSpec('pullup', 0.44, () => 0.05);
  const specMHi = createTimingSpec('pullup', 0.44, () => 0.95);
  check('medidor tem 1000 ms e posição da zona varia entre lances',
    specM.durationMs === METER_DURATION_MS
    && specM.closeStartMs < specM.perfectStartMs
    && specM.perfectStartMs < specM.perfectEndMs
    && specM.perfectEndMs < specM.closeEndMs
    && specM.closeEndMs <= METER_DURATION_MS
    && specMLo.perfectCenterMs !== specMHi.perfectCenterMs);

  // Meter judgment: exact borders, render slop (+25ms), close edges, early, late, past top, timeout.
  check('medidor: bordas exatas da zona verde são perfect',
    judgeExecution(specM, { elapsedMs: specM.perfectStartMs }) === 'perfect'
    && judgeExecution(specM, { elapsedMs: specM.perfectEndMs }) === 'perfect');
  check('medidor: folga de 25 ms favorece o jogador nas duas bordas',
    judgeExecution(specM, { elapsedMs: specM.perfectStartMs - RENDER_SLOP_MS }) === 'perfect'
    && judgeExecution(specM, { elapsedMs: specM.perfectEndMs + RENDER_SLOP_MS }) === 'perfect'
    && judgeExecution(specM, { elapsedMs: specM.perfectStartMs - RENDER_SLOP_MS - 1 }) === 'close'
    && judgeExecution(specM, { elapsedMs: specM.perfectEndMs + RENDER_SLOP_MS + 1 }) === 'close');
  check('medidor: bordas de close, cedo, tarde e estouro do topo',
    judgeExecution(specM, { elapsedMs: specM.closeStartMs - RENDER_SLOP_MS }) === 'close'
    && judgeExecution(specM, { elapsedMs: specM.closeEndMs + RENDER_SLOP_MS }) === 'close'
    && judgeExecution(specM, { elapsedMs: specM.closeStartMs - RENDER_SLOP_MS - 1 }) === 'early'
    && judgeExecution(specM, { elapsedMs: specM.closeEndMs + RENDER_SLOP_MS + 1 }) === 'late'
    && judgeExecution(specM, { elapsedMs: METER_DURATION_MS + RENDER_SLOP_MS + 1 }) === 'late'
    && judgeExecution(specM, { elapsedMs: specM.perfectCenterMs, timedOut: true }) === 'late');

  // Side judgment: window 500..1100 ms, wrong side = early, right side timing, timeout = late.
  const specS = createTimingSpec('drive', 0.65, () => 0.25);
  check('lado certo: janela abre entre 500 e 1100 ms e lado certo opõe o pendor',
    specS.perfectStartMs >= SIDE_OPEN_MIN_MS && specS.perfectStartMs <= SIDE_OPEN_MAX_MS
    && (specS.lean === 'left' || specS.lean === 'right')
    && specS.correctSide !== specS.lean);
  check('lado certo: lado errado é early, certo na janela é perfect, fora por pouco é close, demorou é late',
    judgeExecution(specS, { elapsedMs: specS.perfectCenterMs, side: specS.lean }) === 'early'
    && judgeExecution(specS, { elapsedMs: specS.perfectCenterMs, side: specS.correctSide }) === 'perfect'
    && judgeExecution(specS, { elapsedMs: specS.perfectEndMs + RENDER_SLOP_MS, side: specS.correctSide }) === 'perfect'
    && judgeExecution(specS, { elapsedMs: specS.perfectEndMs + RENDER_SLOP_MS + 10, side: specS.correctSide }) === 'close'
    && judgeExecution(specS, { elapsedMs: specS.perfectStartMs - RENDER_SLOP_MS - 10, side: specS.correctSide }) === 'close'
    && judgeExecution(specS, { elapsedMs: 50, side: specS.correctSide }) === 'early'
    && judgeExecution(specS, { elapsedMs: specS.closeEndMs + RENDER_SLOP_MS + 10, side: specS.correctSide }) === 'late'
    && judgeExecution(specS, { elapsedMs: specS.timeoutMs, timedOut: true }) === 'late');

  // Ring judgment & prep/anchor/copy checks.
  const specR = createTimingSpec('deny', 0.47, () => 0.5);
  check('anel: centro/folga perfect, faixa close, cedo, tarde e timeout',
    judgeExecution(specR, { elapsedMs: specR.perfectCenterMs }) === 'perfect'
    && judgeExecution(specR, { elapsedMs: specR.perfectEndMs + RENDER_SLOP_MS }) === 'perfect'
    && judgeExecution(specR, { elapsedMs: specR.perfectEndMs + RENDER_SLOP_MS + 1 }) === 'close'
    && judgeExecution(specR, { elapsedMs: specR.closeStartMs - RENDER_SLOP_MS - 1 }) === 'early'
    && judgeExecution(specR, { elapsedMs: specR.closeEndMs + RENDER_SLOP_MS + 1 }) === 'late'
    && judgeExecution(specR, { elapsedMs: specR.timeoutMs, timedOut: true }) === 'late');
  check('preparo de anel/infiltração em torno de 700 ms e âncoras mapeadas',
    ACTION_PREP_MS >= 600 && ACTION_PREP_MS <= 800
    && anchorForOption('deny') === 'ball'
    && anchorForOption('pass') === 'teammate'
    && anchorForOption('screen') === 'screen'
    && anchorForOption('help') === 'pivot'
    && anchorForOption('stay') === 'defender'
    && anchorForOption('contest') === 'defender'
    && anchorForOption('drive') === 'defender');

  const neutralCopy = resultCardCopy('ball', {
    momentId: 'm0', optionId: 'pullup', good: false, bad: false, success: true,
    pts: 2, ast: 0, stl: 0, text: 'Cesta de 2!', execution: 'perfect',
  });
  check('cartão de resultado usa Leitura razoável e frase sem repetir o título',
    neutralCopy.eyebrow.startsWith('Leitura razoável')
    && !neutralCopy.body.includes('—')
    && neutralCopy.body.toLowerCase() !== neutralCopy.headline.toLowerCase()
    && !neutralCopy.body.toLowerCase().startsWith('cesta de 2'));
}

// --- Attribute-only card difficulty must not spoil the read ---
{
  let total = 0;
  let apparentMatchesBest = 0;
  let readWidensBest = 0;
  let readNarrowsWorst = 0;
  for (let g = 0; g < GAMES; g++) {
    const me = pool[g % pool.length];
    const myTeam = teams.find((t) => t.roster.includes(me.id))!;
    const opp = teams[(g + 5) % teams.length].id === myTeam.id ? teams[(g + 6) % teams.length] : teams[(g + 5) % teams.length];
    const moments = buildMoments(me, opp, players, 1);
    for (const m of moments) {
      total++;
      const def = players[m.defenderId];
      const easiestCard = [...m.options].sort((a, b) => attributeChanceOf(b, me, def) - attributeChanceOf(a, me, def))[0];
      if (easiestCard.id === m.best) apparentMatchesBest++;
      const bestOpt = m.options.find((o) => o.id === m.best)!;
      const worstOpt = m.options.find((o) => o.id === m.worst)!;
      if (chanceOf(m, bestOpt, me, def) >= attributeChanceOf(bestOpt, me, def)) readWidensBest++;
      if (chanceOf(m, worstOpt, me, def) <= attributeChanceOf(worstOpt, me, def)) readNarrowsWorst++;
    }
  }
  const matchRate = apparentMatchesBest / Math.max(1, total);
  console.log(`\nCartões só por atributo: a opção mais fácil no cartão coincide com a leitura em ${f(100 * matchRate, 1)}% dos lances`);
  check('dificuldade aparente no cartão não entrega sempre a leitura', matchRate < 0.7, `${f(100 * matchRate, 1)}%`);
  check('ler certo alarga a zona na execução e ler errado estreita',
    readWidensBest === total && readNarrowsWorst === total, `${readWidensBest}/${total} · ${readNarrowsWorst}/${total}`);
}

// --- Pure over-the-shoulder moment camera & 3D anchor safety ---
{
  const makeCourt = (mePos: [number, number], defPos: [number, number], extraPos?: [number, number]): CourtState => ({
    possession: 'home',
    handlerName: 'Me',
    play: 'iso',
    ball: { x: mePos[0], y: 3.4, z: mePos[1], inFlight: false },
    players: [
      { playerId: 'me', name: 'Me', slot: 'SG', side: 'home', x: mePos[0], z: mePos[1], rotY: 0, hasBall: true },
      { playerId: 'pg', name: 'PG', slot: 'PG', side: 'home', x: 16, z: -12, rotY: 0, hasBall: false },
      { playerId: 'sf', name: 'SF', slot: 'SF', side: 'home', x: 26, z: 18, rotY: 0, hasBall: false },
      { playerId: 'pf', name: 'PF', slot: 'PF', side: 'home', x: extraPos ? extraPos[0] : 31, z: extraPos ? extraPos[1] : -8, rotY: 0, hasBall: false },
      { playerId: 'c', name: 'C', slot: 'C', side: 'home', x: 35, z: 6, rotY: 0, hasBall: false },
      { playerId: 'opp-pg', name: 'OPG', slot: 'PG', side: 'away', x: 19, z: -10, rotY: 0, hasBall: false },
      { playerId: 'def', name: 'Def', slot: 'SG', side: 'away', x: defPos[0], z: defPos[1], rotY: 0, hasBall: false },
      { playerId: 'opp-sf', name: 'OSF', slot: 'SF', side: 'away', x: 29, z: 15, rotY: 0, hasBall: false },
      { playerId: 'opp-pf', name: 'OPF', slot: 'PF', side: 'away', x: 34, z: -5, rotY: 0, hasBall: false },
      { playerId: 'opp-c', name: 'OC', slot: 'C', side: 'away', x: 37, z: 2, rotY: 0, hasBall: false },
    ],
  });

  const openCourt = makeCourt([18, 0], [21.5, 0]);
  const landAspect = 832 / 384;
  const portAspect = 384 / 832;
  const choosePose = computeMomentCamera(openCourt, { playerId: 'me', hoopSide: 1, kind: 'ball', tight: false, defenderId: 'def' }, landAspect);
  const tightPose = computeMomentCamera(openCourt, { playerId: 'me', hoopSide: 1, kind: 'ball', tight: true, defenderId: 'def' }, landAspect);
  const tightPortPose = computeMomentCamera(openCourt, { playerId: 'me', hoopSide: 1, kind: 'ball', tight: true, defenderId: 'def' }, portAspect);
  const chooseDist = choosePose ? Math.hypot(choosePose.pos.x - 18, choosePose.pos.z) : 0;
  const tightDist = tightPose ? Math.hypot(tightPose.pos.x - 18, tightPose.pos.z) : 0;
  // Tight framing sits in 9..14 ft (pulled slightly past 12 ft to keep knees-to-head
  // visible above the bottom strip while separating you from the defender), and must
  // still step noticeably closer than the choose camera (>= 1.5 ft closer).
  check('câmera de escolha fica atrás do jogador (~14-17 pés) e aproxima no tight (9-14 pés, >= 1,5 pé mais perto)',
    !!choosePose && !!tightPose
    && choosePose.pos.x < 18 && tightPose.pos.x < 18
    && chooseDist >= 13.5 && chooseDist <= 18.0
    && tightDist >= 9.0 && tightDist <= 14.0
    && chooseDist - tightDist >= 1.5
    && choosePose.fov >= 40 && choosePose.fov <= 45
    && tightPose.fov >= 40 && tightPose.fov <= 45,
    `choose=${f(chooseDist)} tight=${f(tightDist)}`);

  // Defender angular visibility (>= 60%), rim in frame, and knees-to-head framing on landscape & portrait.
  const meSt = openCourt.players[0];
  const defSt = openCourt.players[6];
  const visChoose = choosePose ? defenderVisibleFraction(meSt, defSt, choosePose, landAspect) : 0;
  const visTight = tightPose ? defenderVisibleFraction(meSt, defSt, tightPose, landAspect) : 0;
  const rimTight = tightPose ? projectMomentPoint({ x: 41.75, y: 10, z: 0 }, tightPose, landAspect) : { x: 2, y: 2, depth: 0 };
  const kneesLand = tightPose ? projectMomentPoint({ x: 18, y: 1.6, z: 0 }, tightPose, landAspect) : { x: 0, y: -2, depth: 0 };
  const headLand = tightPose ? projectMomentPoint({ x: 18, y: 6.6, z: 0 }, tightPose, landAspect) : { x: 0, y: 2, depth: 0 };
  const kneesPort = tightPortPose ? projectMomentPoint({ x: 18, y: 1.6, z: 0 }, tightPortPose, portAspect) : { x: 0, y: -2, depth: 0 };
  check('câmera separa você do marcador (>= 60% visível), mantém cesta e corpo até o joelho no quadro',
    visChoose >= 0.60 && visTight >= 0.60
    && rimTight.depth > 2 && Math.abs(rimTight.x) <= 0.9 && rimTight.y >= -0.75 && rimTight.y <= 0.92
    && kneesLand.y >= -0.82 && headLand.y <= 0.88 && kneesPort.y >= -0.82,
    `vis=${f(visChoose)}/${f(visTight)} rim=${f(rimTight.x)},${f(rimTight.y)} knees=${f(kneesLand.y)}/${f(kneesPort.y)}`);

  // Portrait pass execution must keep the chosen open teammate inside the visible frame.
  const passShot = { playerId: 'me', hoopSide: 1 as const, kind: 'ball' as const, tight: true, anchor: 'teammate' as const, defenderId: 'def' };
  const passPortPose = computeMomentCamera(openCourt, passShot, portAspect);
  const passPortAnchor = passPortPose ? momentAnchorWorld(openCourt, passShot, passPortPose, portAspect) : null;
  const passPortProj = passPortPose && passPortAnchor ? projectMomentPoint(passPortAnchor, passPortPose, portAspect) : null;
  check('anel no Passar em pé mantém o companheiro alvo dentro do quadro',
    !!passPortProj && passPortProj.depth > 1.5 && Math.abs(passPortProj.x) <= 0.85 && Math.abs(passPortProj.y) <= 0.85,
    passPortProj ? `${f(passPortProj.x)},${f(passPortProj.y)}` : 'null');

  // Pass target selection: a teammate directly ahead behind two defenders must lose to an open wing with a clear lane.
  const crowdedPassCourt: CourtState = {
    possession: 'home',
    handlerName: 'Me',
    play: 'iso',
    ball: { x: 18, y: 3.4, z: 0, inFlight: false },
    players: [
      { playerId: 'me', name: 'Me', slot: 'SG', side: 'home', x: 18, z: 0, rotY: 0, hasBall: true },
      { playerId: 'pg', name: 'PG', slot: 'PG', side: 'home', x: 14, z: -15, rotY: 0, hasBall: false },
      { playerId: 'open-wing', name: 'Open', slot: 'SF', side: 'home', x: 24, z: 17, rotY: 0, hasBall: false },
      { playerId: 'covered-mid', name: 'Covered', slot: 'PF', side: 'home', x: 31, z: 0, rotY: 0, hasBall: false },
      { playerId: 'c', name: 'C', slot: 'C', side: 'home', x: 35, z: -8, rotY: 0, hasBall: false },
      { playerId: 'opp-pg', name: 'OPG', slot: 'PG', side: 'away', x: 16, z: -13, rotY: 0, hasBall: false },
      { playerId: 'def', name: 'Def', slot: 'SG', side: 'away', x: 22.5, z: 0.4, rotY: 0, hasBall: false },
      { playerId: 'opp-sf', name: 'OSF', slot: 'SF', side: 'away', x: 31, z: 13, rotY: 0, hasBall: false },
      { playerId: 'opp-pf', name: 'OPF', slot: 'PF', side: 'away', x: 26.5, z: -0.5, rotY: 0, hasBall: false },
      { playerId: 'opp-c', name: 'OC', slot: 'C', side: 'away', x: 33, z: -7, rotY: 0, hasBall: false },
    ],
  };
  const chosenPassMate = selectPassTarget(crowdedPassCourt, passShot, null, landAspect);
  const chosenPassPose = computeMomentCamera(crowdedPassCourt, passShot, landAspect);
  const chosenPassOpps = crowdedPassCourt.players.filter((p) => p.side === 'away');
  const chosenPassVis = chosenPassMate && chosenPassPose
    ? targetScreenVisibility(chosenPassMate, crowdedPassCourt.players, chosenPassPose, landAspect)
    : 0;
  const chosenPassProj = chosenPassMate && chosenPassPose
    ? projectMomentPoint({ x: chosenPassMate.x, y: 4.3, z: chosenPassMate.z }, chosenPassPose, landAspect)
    : null;
  check('anel do Passar ignora companheiro coberto atrás de marcadores e gira para o aberto',
    chosenPassMate?.playerId === 'open-wing'
    && isPassLaneClear(crowdedPassCourt.players[0], chosenPassMate, chosenPassOpps)
    && chosenPassVis >= 0.65
    && !!chosenPassProj && chosenPassProj.depth > 1.5 && Math.abs(chosenPassProj.x) <= 0.85 && Math.abs(chosenPassProj.y) <= 0.85,
    `target=${chosenPassMate?.playerId ?? 'null'} vis=${f(chosenPassVis)}`);

  // Edge positions: baseline corners, sideline, directly under rim, defense near own rim, and occluded sightline.
  const edgeCases: { label: string; court: CourtState; shot: Parameters<typeof computeMomentCamera>[1] }[] = [
    { label: 'canto fundo +z', court: makeCourt([44, 22], [41, 20]), shot: { playerId: 'me', hoopSide: 1, kind: 'ball', tight: false, defenderId: 'def' } },
    { label: 'canto fundo -z', court: makeCourt([44, -22], [41, -20]), shot: { playerId: 'me', hoopSide: 1, kind: 'ball', tight: true, defenderId: 'def' } },
    { label: 'lateral', court: makeCourt([24, 24], [27, 21]), shot: { playerId: 'me', hoopSide: 1, kind: 'offball', tight: false, defenderId: 'def' } },
    { label: 'embaixo da cesta', court: makeCourt([41, 0.5], [38, 1]), shot: { playerId: 'me', hoopSide: 1, kind: 'ball', tight: true, defenderId: 'def' } },
    { label: 'defesa perto do aro', court: makeCourt([-41, 2], [-34, 4]), shot: { playerId: 'me', hoopSide: -1, kind: 'defense', tight: false, defenderId: 'def' } },
    { label: 'jogador obstruindo', court: makeCourt([18, 0], [21.5, 0], [11, 2.2]), shot: { playerId: 'me', hoopSide: 1, kind: 'ball', tight: false, defenderId: 'def' } },
  ];
  let camSafeOk = true;
  let camSafeDetail = '';
  for (const tc of edgeCases) {
    const pose = computeMomentCamera(tc.court, tc.shot);
    const ok = !!pose
      && Math.abs(pose.pos.x) <= 56 && Math.abs(pose.pos.z) <= 32
      && pose.pos.y >= arenaGroundUnder(pose.pos.x, pose.pos.z) + 4 - 1e-6
      && !isInsideHoopStructure(pose.pos);
    if (!ok) { camSafeOk = false; camSafeDetail = `${tc.label}: ${JSON.stringify(pose?.pos)}`; }
  }
  // Verify occlusion avoidance shifts off the blocked side or lifts higher.
  const occPose = computeMomentCamera(edgeCases[5].court, edgeCases[5].shot)!;
  const clearOfOccluder = Math.hypot(occPose.pos.x - 11, occPose.pos.z - 2.2) >= 3.5 || occPose.pos.y >= 10;
  check('câmera do lance nunca entra na arquibancada, tabela/suporte ou outro jogador',
    camSafeOk && clearOfOccluder, camSafeDetail || `occ=${f(occPose.pos.x)},${f(occPose.pos.y)},${f(occPose.pos.z)}`);

  // 3D anchor targets resolve to the intended court entity for each ring/lean option.
  const offballCourt = makeCourt([22, 16], [24, 14]);
  offballCourt.players[0].hasBall = false;
  offballCourt.players[1].hasBall = true;
  offballCourt.ball = { x: 16, y: 3.4, z: -12, inFlight: false };
  const aBall = momentAnchorWorld(offballCourt, { playerId: 'me', hoopSide: 1, kind: 'defense', tight: true, anchor: 'ball', defenderId: 'def' });
  const aMate = momentAnchorWorld(openCourt, { playerId: 'me', hoopSide: 1, kind: 'ball', tight: true, anchor: 'teammate', defenderId: 'def' });
  const aScreen = momentAnchorWorld(offballCourt, { playerId: 'me', hoopSide: 1, kind: 'offball', tight: true, anchor: 'screen', defenderId: 'def' });
  const aDef = momentAnchorWorld(openCourt, { playerId: 'me', hoopSide: 1, kind: 'ball', tight: true, anchor: 'defender', defenderId: 'def' });
  const aPivot = momentAnchorWorld(openCourt, { playerId: 'me', hoopSide: 1, kind: 'defense', tight: true, anchor: 'pivot', defenderId: 'def' });
  check('âncoras 3D apontam para bola, companheiro livre, marcador do bloqueio, seu homem e pivô',
    !!aBall && aBall.x === 16 && aBall.z === -12
    && !!aMate && aMate.x !== 18
    && !!aScreen && aScreen.x === 19 && aScreen.z === -10
    && !!aDef && aDef.x === 21.5 && aDef.z === 0
    && !!aPivot && aPivot.x === 37 && aPivot.z === 2);
}

// --- Execution calibration & read-over-timing invariant ---
// Median player distribution: 35% perfect, 35% close, 15% early, 15% late.
{
  const drawMedianGrade = (): ExecutionGrade => {
    const u = Math.random();
    if (u < 0.35) return 'perfect';
    if (u < 0.70) return 'close';
    return u < 0.85 ? 'early' : 'late';
  };
  const teamDeltaOf = (rs: ReturnType<typeof resolveMoment>[]) =>
    rs.reduce((s, r) => s + r.teamDelta + r.oppDelta, 0);

  const readBase: number[] = [];
  const readMed: number[] = [];
  const randBase: number[] = [];
  const randMed: number[] = [];
  const readPerf: number[] = [];
  const readClose: number[] = [];
  const againstPerf: number[] = [];
  const readMedTrust: number[] = [];
  const againstPerfTrust: number[] = [];
  let gradeSavedOk = true;
  let boundsOk = true;

  for (let g = 0; g < GAMES; g++) {
    const me = pool[Math.floor(Math.random() * pool.length)];
    const myTeam = teams.find((t) => t.roster.includes(me.id))!;
    const opps = teams.filter((t) => t.id !== myTeam.id);
    const opp = opps[Math.floor(Math.random() * opps.length)];
    const rank = Math.floor(Math.random() * 5);
    const moments = buildMoments(me, opp, players, rank);

    if (g < 50 && moments.length > 0) {
      const m0 = moments[0];
      const def = players[m0.defenderId];
      for (const o of m0.options) {
        for (const grade of ['perfect', 'close', 'early', 'late'] as ExecutionGrade[]) {
          const p = chanceOf(m0, o, me, def, grade);
          if (p < 0.05 || p > 0.95) boundsOk = false;
        }
      }
      const noExec = resolveMoment(m0, m0.best, me, players, () => 0.4);
      const withExec = resolveMoment(m0, m0.best, me, players, () => 0.4, 'perfect');
      if (noExec.execution !== undefined || withExec.execution !== 'perfect') gradeSavedOk = false;
    }

    const rReadBase = moments.map((m) => resolveMoment(m, m.best, me, players));
    const rReadMed = moments.map((m) => resolveMoment(m, m.best, me, players, Math.random, drawMedianGrade()));
    const randChoices = moments.map((m) => choose('random', m));
    const rRandBase = moments.map((m, i) => resolveMoment(m, randChoices[i], me, players));
    const rRandMed = moments.map((m, i) => resolveMoment(m, randChoices[i], me, players, Math.random, drawMedianGrade()));
    const rReadPerf = moments.map((m) => resolveMoment(m, m.best, me, players, Math.random, 'perfect'));
    const rReadClose = moments.map((m) => resolveMoment(m, m.best, me, players, Math.random, 'close'));
    const rAgainstPerf = moments.map((m) => resolveMoment(m, m.worst, me, players, Math.random, 'perfect'));

    readBase.push(teamDeltaOf(rReadBase));
    readMed.push(teamDeltaOf(rReadMed));
    randBase.push(teamDeltaOf(rRandBase));
    randMed.push(teamDeltaOf(rRandMed));
    readPerf.push(teamDeltaOf(rReadPerf));
    readClose.push(teamDeltaOf(rReadClose));
    againstPerf.push(teamDeltaOf(rAgainstPerf));
    readMedTrust.push(trustFromMoments(rReadMed));
    againstPerfTrust.push(trustFromMoments(rAgainstPerf));
  }

  const medDiffRead = mean(readMed) - mean(readBase);
  const medDiffRand = mean(randMed) - mean(randBase);
  const perfLift = mean(readPerf) - mean(readMed);
  console.log(`\nExecução (mediano 35/35/30): leitura+mediano ${f(mean(readMed))} (base ${f(mean(readBase))}, diff ${f(medDiffRead)}) · perfeito ${f(mean(readPerf))} (+${f(perfLift)} sobre mediano)`);
  console.log(`  melhor leitura + close: ${f(mean(readClose))} vs pior leitura + perfect: ${f(mean(againstPerf))}`);
  check('execução respeita limites 0,05 a 0,95', boundsOk);
  check('nota de execução é gravada no MomentResult só quando informada', gradeSavedOk);
  check('jogador mediano mantém rendimento da leitura (±0,3 pts/jogo)', Math.abs(medDiffRead) <= 0.3, f(medDiffRead));
  check('jogador mediano mantém rendimento no aleatório (±0,3 pts/jogo)', Math.abs(medDiffRand) <= 0.3, f(medDiffRand));
  check('perfeito em tudo soma entre +1,0 e +3,0 pts/jogo sobre o mediano', perfLift >= 1.0 && perfLift <= 3.0, f(perfLift));
  check('melhor leitura + close vence pior leitura + perfect', mean(readClose) > mean(againstPerf), `${f(mean(readClose))} vs ${f(mean(againstPerf))}`);
  check('confiança continua coerente com execução', mean(readMedTrust) > 1.5 && mean(againstPerfTrust) < -1, `${f(mean(readMedTrust))} / ${f(mean(againstPerfTrust))}`);
}

// --- On-court scheduling, real defender sync, pass targets, score truth, and 600-game margin balance ---
{
  const { coaches } = initCoaches(teams.map((t) => ({ ...t })));
  const SIM_GAMES = 120;
  const MARGIN_GAMES = 600;
  let totalScheduled = 0;
  let onCourtOk = 0;
  let halfCourtOk = 0;
  let sceneMatchOk = 0;
  let ballMoments = 0;
  let ballDefMatch = 0;
  let passLaneChecked = 0;
  let passLaneClear = 0;
  let passReceiverTried = 0;
  let passReceiverMatch = 0;
  let gapOk = 0;
  let gapPairs = 0;
  let scoreInvarianceOk = 0;
  let quartersChecked = 0;
  let playedGames = 0;
  let playedGotMoment = 0;
  let countCapOk = 0;
  let contTried = 0;
  let contOk = 0;
  let contPoseOk = 0;
  let contResultOk = 0;
  let scoreBeforeOk = 0;
  let scoreAfterOk = 0;
  let scoreMomentsChecked = 0;
  let monotonicGamesOk = 0;
  const marginShifts: number[] = [];
  const offShifts: number[] = [];
  const defShifts: number[] = [];
  let offMomentsTotal = 0;
  let defMomentsTotal = 0;

  const drawMedianGrade = (): ExecutionGrade => {
    const u = Math.random();
    if (u < 0.35) return 'perfect';
    if (u < 0.70) return 'close';
    return u < 0.85 ? 'early' : 'late';
  };

  const planScoreAt = (plan: ReturnType<typeof planQuarter>, until: number) => {
    let h = 0, a = 0;
    for (const p of plan.possessions) {
      if (!p.made || p.shotAt > until) continue;
      if (p.side === 'home') h += p.points; else a += p.points;
    }
    return { h, a };
  };
  const planScore = (plan: ReturnType<typeof planQuarter>) => planScoreAt(plan, Infinity);

  for (let g = 0; g < MARGIN_GAMES; g++) {
    const detailed = g < SIM_GAMES;
    const home = teams[g % teams.length];
    const away = teams[(g + 11) % teams.length];
    const rotIds = getRotationWeights(home, players).ids;
    // Mix starters (0..4) and bench reserves (5..8) so carry-over across bench quarters is exercised.
    const rotIdx = g % 2 === 0 ? (g / 2) % 5 : Math.min(rotIds.length - 1, 5 + (Math.floor(g / 2) % 4));
    const me = players[rotIds[rotIdx]];
    if (!me) continue;
    const rank = rotIdx < 2 ? 0 : rotIdx < 5 ? 1 : rotIdx < 7 ? 3 : 4;

    let fh = buildFive(home, players, 'home');
    let fa = buildFive(away, players, 'away');
    let energy = initialEnergy([home, away], players);
    let pending = buildMoments(me, away, players, rank);
    let gameScheduled = 0;
    let meMinutes = 0;
    let origHome = 0, origAway = 0;
    let finalHome = 0, finalAway = 0;
    let gameOffShift = 0;
    let gameDefShift = 0;
    let gameMonotonic = true;
    let runH = 0, runA = 0;

    for (let q = 1; q <= 4; q++) {
      const rawPlan = planQuarter({
        home, away, players, coaches, fiveHome: fh, fiveAway: fa, energy,
        userSide: 'home', play: 'pick_roll', timeout: false, quarter: q, from: 0, coached: false,
      });
      const beforeScore = planScore(rawPlan);
      origHome += beforeScore.h;
      origAway += beforeScore.a;
      if (detailed) {
        for (const p of rawPlan.possessions) {
          if (p.fiveHome?.players.some((pl) => pl.playerId === me.id)) {
            meMinutes += (p.end - p.start) / 60;
          }
        }
      }

      const { plan, moments: nextPending } = scheduleMomentsForQuarter({
        plan: rawPlan, moments: pending, meId: me.id, userSide: 'home', players,
      });
      if (detailed) {
        const afterScore = planScore(plan);
        quartersChecked++;
        if (beforeScore.h === afterScore.h && beforeScore.a === afterScore.a) scoreInvarianceOk++;
      }

      const inQuarter = nextPending.filter((m) => m.quarter === q);
      if (detailed) {
        for (let i = 0; i < inQuarter.length; i++) {
          for (let k = i + 1; k < inQuarter.length; k++) {
            gapPairs++;
            if (Math.abs(inQuarter[i].at - inQuarter[k].at) >= MOMENT_MIN_GAP - 0.1) gapOk++;
          }
        }
      }

      // Verify every scheduled moment on the pre-decision plan, then play them out sequentially.
      let livePlan = plan;
      const quarterBaseH = finalHome;
      const quarterBaseA = finalAway;

      for (const m of inQuarter) {
        const poss = possessionAt(livePlan, m.at);
        const court = courtStateAt(livePlan, m.at, fh, fa);
        const meState = court?.players.find((pl) => pl.playerId === me.id);
        let ringPassTargetId: string | undefined;

        if (detailed) {
          totalScheduled++;
          gameScheduled++;
          const isMeOnCourt = !!poss?.fiveHome?.players.some((pl) => pl.playerId === me.id);
          if (isMeOnCourt) onCourtOk++;
          const relIdx = poss ? poss.beats.findIndex((bt) => bt.release) : -1;
          const isHalfCourt = !!poss && !poss.freeThrow && !poss.fastBreak
            && relIdx >= 2 && m.at >= poss.beats[1].t - 0.01 && m.at < poss.beats[relIdx - 1].t;
          if (isHalfCourt) halfCourtOk++;

          const sceneMatches = !!court && (
            m.kind === 'ball'
              ? (court.possession === 'home' && !!meState?.hasBall)
              : m.kind === 'offball'
                ? (court.possession === 'home' && !meState?.hasBall && court.players.some((pl) => pl.side === 'home' && pl.hasBall))
                : (court.possession === 'away' && court.players.some((pl) => pl.side === 'away' && pl.hasBall))
          );
          if (sceneMatches) sceneMatchOk++;

          if (m.kind === 'ball' && court && meState) {
            ballMoments++;
            const opps = court.players.filter((pl) => pl.side === 'away');
            const nearestOpp = [...opps]
              .sort((a, b) => Math.hypot(a.x - meState.x, a.z - meState.z) - Math.hypot(b.x - meState.x, b.z - meState.z))[0];
            if (nearestOpp && m.defenderId === nearestOpp.playerId) ballDefMatch++;

            const pTarget = selectPassTarget(court, {
              playerId: me.id, hoopSide: 1, kind: 'ball', tight: true, anchor: 'teammate', defenderId: m.defenderId,
            });
            if (pTarget) {
              ringPassTargetId = pTarget.playerId;
              passLaneChecked++;
              if (isPassLaneClear(meState, pTarget, opps)) passLaneClear++;
            }
          }
        }

        // Play the moment out with a random choice + median timing on the live quarter plan.
        if (poss && court) {
          const origPossPts = poss.made ? poss.points : 0;
          const prevPoss = detailed ? livePlan.possessions.filter((p) => p.end <= poss.start + 1e-4) : [];
          const prevScoreH = detailed ? quarterBaseH + prevPoss.reduce((s, p) => s + (p.made && p.side === 'home' ? p.points : 0), 0) : 0;
          const prevScoreA = detailed ? quarterBaseA + prevPoss.reduce((s, p) => s + (p.made && p.side === 'away' ? p.points : 0), 0) : 0;

          const opt = m.options[Math.floor(Math.random() * m.options.length)];
          const r = resolveMoment(m, opt.id, me, players, Math.random, drawMedianGrade());
          const st = stageOf(m, r);
          const tripSide = st.onDefense ? 'away' : 'home';
          const mate = ringPassTargetId
            ?? (st.shooter === 'mate'
              ? selectPassTarget(court, { playerId: me.id, hoopSide: 1, kind: m.kind, tight: true, anchor: 'teammate', defenderId: m.defenderId })?.playerId
              : undefined)
            ?? poss.fiveHome?.players.find((pl) => pl.playerId !== me.id)?.playerId;
          const wantId = st.shooter === 'me' ? me.id : st.shooter === 'mate' ? mate : m.defenderId;
          if (detailed) contTried++;
          const out = continuePossession(livePlan, players, {
            at: m.at, side: tripSide, mustHave: me.id, shooterId: wantId,
            play: st.play, made: st.made, points: st.points, shotKind: st.shotKind, rim: st.rim,
            assistId: st.assist ? me.id : undefined,
          });
          if (out) {
            const possAfter = possessionAt(out.plan, m.at)!;
            const newPossPts = possAfter.made ? possAfter.points : 0;
            if (m.kind === 'defense') {
              defMomentsTotal++;
              gameDefShift += -(newPossPts - origPossPts);
            } else {
              offMomentsTotal++;
              gameOffShift += newPossPts - origPossPts;
            }

            if (detailed) {
              contOk++;
              const courtAfter = courtStateAt(out.plan, m.at, fh, fa)!;
              const maxDrift = Math.max(...court.players.map((p, idx) => {
                const q2 = courtAfter.players[idx];
                return Math.hypot(p.x - q2.x, p.z - q2.z);
              }));
              if (possAfter.start === poss.start && maxDrift < 0.1) contPoseOk++;
              if (possAfter.made === st.made && (!st.made || possAfter.points === st.points)) contResultOk++;
              if (opt.id === 'pass' && ringPassTargetId) {
                passReceiverTried++;
                if (possAfter.fiveHome?.players[possAfter.shooter]?.playerId === ringPassTargetId) passReceiverMatch++;
              }

              // Verify score truth: before shot === previous possession score; after === before + made points (0 on miss).
              scoreMomentsChecked++;
              const beforeShot = planScoreAt(out.plan, out.shotAt - 0.001);
              const afterShot = planScoreAt(out.plan, out.shotAt);
              const bH = quarterBaseH + beforeShot.h;
              const bA = quarterBaseA + beforeShot.a;
              const aH = quarterBaseH + afterShot.h;
              const aA = quarterBaseA + afterShot.a;
              if (bH === prevScoreH && bA === prevScoreA) scoreBeforeOk++;
              const expAddH = !st.onDefense && st.made ? st.points : 0;
              const expAddA = st.onDefense && st.made ? st.points : 0;
              if (aH === bH + expAddH && aA === bA + expAddA) scoreAfterOk++;
            }

            livePlan = out.plan;
          }
        }
      }

      if (detailed) {
        // Verify monotonic scoreboard across every shot in the quarter.
        const shotTimes = [...new Set(livePlan.possessions.map((p) => p.shotAt))].sort((a, b) => a - b);
        for (const st of shotTimes) {
          const sc = planScoreAt(livePlan, st);
          const hNow = quarterBaseH + sc.h;
          const aNow = quarterBaseA + sc.a;
          if (hNow < runH || aNow < runA) gameMonotonic = false;
          runH = hNow;
          runA = aNow;
        }
      }
      const qEnd = planScore(livePlan);
      finalHome += qEnd.h;
      finalAway += qEnd.a;

      pending = nextPending.filter((m) => m.quarter > q);
      fh = livePlan.endFiveHome;
      fa = livePlan.endFiveAway;
      energy = breakRecovery(livePlan.endEnergy, q);
    }

    marginShifts.push((finalHome - finalAway) - (origHome - origAway));
    offShifts.push(gameOffShift);
    defShifts.push(gameDefShift);
    if (detailed) {
      if (gameMonotonic) monotonicGamesOk++;
      if (meMinutes >= 3) {
        playedGames++;
        if (gameScheduled >= 1) playedGotMoment++;
      }
      if (gameScheduled <= momentsForRole(rank)) countCapOk++;
    }
  }

  const defMatchPct = 100 * (ballDefMatch / Math.max(1, ballMoments));
  const passLanePct = 100 * (passLaneClear / Math.max(1, passLaneChecked));
  const meanMarginShift = mean(marginShifts);
  const meanOffShift = mean(offShifts);
  const meanDefShift = mean(defShifts);
  console.log(`\nReposicionamento e placar real (${SIM_GAMES} jogos detalhados · ${MARGIN_GAMES} jogos no saldo médio):`);
  console.log(`  em quadra ${onCourtOk}/${totalScheduled} · meia quadra pré-arremesso ${halfCourtOk}/${totalScheduled} · cena bate com a leitura ${sceneMatchOk}/${totalScheduled}`);
  console.log(`  marcador mais perto nos lances com a bola: ${f(defMatchPct, 1)}% (${ballDefMatch}/${ballMoments})`);
  console.log(`  alvo do Passar com linha de passe limpa: ${f(passLanePct, 1)}% (${passLaneClear}/${passLaneChecked}) · mesmo recebedor encenado ${passReceiverMatch}/${passReceiverTried}`);
  console.log(`  espaçamento >= ${MOMENT_MIN_GAP}s: ${gapOk}/${gapPairs} · placar intacto pré-escolha ${scoreInvarianceOk}/${quartersChecked} · jogou >=3 min e teve lance ${playedGotMoment}/${playedGames}`);
  console.log(`  continuação na mesma posse ${contOk}/${contTried} · pose congelada contínua ${contPoseOk}/${contOk} · resultado certo ${contResultOk}/${contOk}`);
  console.log(`  placar antes/depois exato ${scoreBeforeOk}/${scoreMomentsChecked} / ${scoreAfterOk}/${scoreMomentsChecked} · monotônico ${monotonicGamesOk}/${SIM_GAMES}`);
  console.log(`  desvio médio aleatório+mediano no saldo (${MARGIN_GAMES} jogos): ${f(meanMarginShift)} pts/jogo (ataque ${f(meanOffShift)} em ${f(offMomentsTotal / MARGIN_GAMES, 2)} lances/jogo · defesa ${f(meanDefShift)} em ${f(defMomentsTotal / MARGIN_GAMES, 2)} lances/jogo)`);
  check('todo lance agendado acontece com você em quadra', onCourtOk === totalScheduled, `${onCourtOk}/${totalScheduled}`);
  check('todo lance congela na meia quadra antes do arremesso', halfCourtOk === totalScheduled, `${halfCourtOk}/${totalScheduled}`);
  check('toda cena congelada combina com a leitura (ball/offball/defense)', sceneMatchOk === totalScheduled, `${sceneMatchOk}/${totalScheduled}`);
  check('em lances com a bola, defenderId é o adversário mais perto (>= 95%)', defMatchPct >= 95, `${f(defMatchPct, 1)}%`);
  check('alvos do Passar em lances reais têm linha de passe limpa (>= 80%)', passLanePct >= 80, `${f(passLanePct, 1)}%`);
  check('quem recebe o passe encenado é o mesmo companheiro marcado pelo anel', passReceiverMatch === passReceiverTried, `${passReceiverMatch}/${passReceiverTried}`);
  check('lances no mesmo quarto respeitam intervalo mínimo de 40s', gapOk === gapPairs, `${gapOk}/${gapPairs}`);
  check('pré-encenação não altera o placar do quarto antes da escolha', scoreInvarianceOk === quartersChecked, `${scoreInvarianceOk}/${quartersChecked}`);
  check('quem joga alguns minutos na noite sempre tem pelo menos 1 lance', playedGotMoment === playedGames, `${playedGotMoment}/${playedGames}`);
  check('quantidade de lances não passa do papel', countCapOk === SIM_GAMES, `${countCapOk}/${SIM_GAMES}`);
  check('jogada escolhida continua da mesma posse sem salto', contOk === contTried && contPoseOk === contOk && contResultOk === contOk, `${contOk}/${contTried} pose ${contPoseOk} res ${contResultOk}`);
  check('placar antes do arremesso bate com a posse anterior e soma só os pontos da bola que caiu',
    scoreBeforeOk === scoreMomentsChecked && scoreAfterOk === scoreMomentsChecked, `${scoreBeforeOk}/${scoreAfterOk}/${scoreMomentsChecked}`);
  check('placar nunca diminui em nenhum instante do jogo', monotonicGamesOk === SIM_GAMES, `${monotonicGamesOk}/${SIM_GAMES}`);
  check('efeito médio no saldo de escolhas aleatórias medianas fica em ±0,5 pt/jogo',
    Math.abs(meanMarginShift) <= 0.5, `${f(meanMarginShift)} pts/jogo`);
}

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
