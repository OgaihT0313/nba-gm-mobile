// Rules the league around the user has to keep:
//   - CPU trades answer to the same rules as the user's, and still happen;
//   - every era opens with rosters inside the limits, all their players real
//     except the few who fill a bench under 12;
//   - a watched game's points are the ones that count, player by player, with
//     its team's assists shared by profile, and they are drawn the way a simulated game's are;
//   - a second tap can't crown a champion or age the league twice.
//
//   npm run check -- league_rules
import './harness';
import { createSeason, crownChampion, simulatePlayoffs } from '../services/seasonLifecycle';
import { simulateOneDay } from '../services/seasonRunner';
import { simulationEngine } from '../services/simulationService';
import { startOffseason } from '../services/offseasonService';
import { evaluateTradeLegality, playerValue, MAX_ROSTER_SIZE } from '../services/tradeService';
import { ERA_MIN_ROSTER } from '../services/eraRosterService';
import { planQuarter, buildFive, initialEnergy, breakRecovery } from '../services/watchDirector';
import { createWatchBox, recordFromPlan, topScorers, boxLines } from '../services/watchBox';
import { ERAS } from '../data/eras';
import type { SeasonState, Team } from '../types';

let failures = 0;
const check = (label: string, ok: boolean, detail = '') => {
  if (!ok) { failures++; console.log(`  FAIL ${label} ${detail}`); } else console.log(`  ok   ${label} ${detail}`);
};

console.log('Trocas entre times da CPU');
let end!: SeasonState;
{
  const SEASONS = 4;
  let trades = 0; let illegal = 0; let lopsided = 0;
  for (let n = 0; n < SEASONS; n++) {
    let s = createSeason('__nobody__');
    while (s.status === 'active') {
      const before = s;
      s = { ...simulateOneDay(s).season, decisions: [] };
      const moved = s.teams.filter((t) => t.roster.some((id) => !before.teams.find((b) => b.id === t.id)!.roster.includes(id)));
      if (moved.length !== 2) continue;
      const [a, b] = moved.map((t) => before.teams.find((x) => x.id === t.id)!);
      const out = (t: Team) => t.roster.filter((id) => !s.teams.find((x) => x.id === t.id)!.roster.includes(id));
      trades++;
      if (!evaluateTradeLegality(a, out(a), b, out(b), before.players, before.gamesPlayed).legal) illegal++;
      const [va, vb] = [out(a), out(b)].map((ids) => ids.reduce((v, id) => v + playerValue(before.players[id]), 0));
      if (Math.min(va, vb) < 0.78 * Math.max(va, vb)) lopsided++;
    }
    end = s;
  }
  check('nenhuma fora da regra', illegal === 0, `${illegal} de ${trades}`);
  check('nenhuma absurda em valor', lopsided === 0, `${lopsided} de ${trades}`);
  check('o mercado continua vivo', trades / SEASONS >= 1, `${(trades / SEASONS).toFixed(1)} por temporada`);
}

console.log('Elencos das eras');
{
  let outside = 0; let invented = 0; let total = 0; let lost = 0;
  ERAS.forEach((era) => {
    const s = createSeason(era.teams[0].id, era.id);
    s.teams.forEach((t) => {
      if (t.roster.length < ERA_MIN_ROSTER || t.roster.length > MAX_ROSTER_SIZE) outside++;
      t.roster.forEach((id) => { total++; if (!era.players[id]) invented++; if (!s.players[id]) lost++; });
    });
  });
  check('todos entre 12 e o máximo', outside === 0, `${outside} fora`);
  check('todo mundo do elenco existe', lost === 0);
  check('quase ninguém é inventado', invented / total < 0.005, `${invented} de ${total}`);
}

console.log('Jogo assistido');
{
  const s = createSeason('bos');
  const g = s.schedule.find((x) => x.day === 1 && (x.homeTeamId === 'bos' || x.awayTeamId === 'bos'))!;
  const home = s.teams.find((t) => t.id === g.homeTeamId)!;
  const away = s.teams.find((t) => t.id === g.awayTeamId)!;
  const watch = (h: Team, a: Team) => {
    const box = createWatchBox(h, a, s.players);
    const minutes: { [id: string]: number } = {};
    let fh = buildFive(h, s.players, 'home'); let fa = buildFive(a, s.players, 'away'); let energy = initialEnergy([h, a], s.players);
    for (let q = 1; q <= 4; q++) {
      const plan = planQuarter({ home: h, away: a, players: s.players, coaches: s.coaches, fiveHome: fh, fiveAway: fa, energy, userSide: 'home', play: 'pick_roll', coached: false, timeout: false, quarter: q, from: 0 });
      recordFromPlan(box, plan, 0);
      plan.possessions.forEach((p) => [p.fiveHome, p.fiveAway].forEach((five) => five?.players.forEach((x) => { minutes[x.playerId] = (minutes[x.playerId] ?? 0) + (p.end - p.start) / 60; })));
      fh = plan.endFiveHome; fa = plan.endFiveAway; energy = breakRecovery(plan.endEnergy, q);
    }
    const pts = (side: 'home' | 'away') => topScorers(box, side).reduce((n, p) => n + p.pts, 0);
    return { box, minutes, home: pts('home'), away: pts('away') };
  };
  const w = watch(home, away);
  if (w.home === w.away) w.home += 1;
  const lines = boxLines(w.box);
  const play = (extra: number) => simulateOneDay(s, { homeTeamId: home.id, awayTeamId: away.id, scoreHome: w.home + extra, scoreAway: w.away, minutes: w.minutes, box: lines }).season;
  const n = play(0);
  const off = away.roster.filter((id) => lines[id] && (Math.abs((n.players[id].seasonStats?.ppg ?? -9) - lines[id].pts) > 0.01));
  check('pontos iguais aos da tela, jogador por jogador', off.length === 0, `${off.length} diferentes`);
  const sum = (x: SeasonState, t: Team) => t.roster.reduce((v, id) => v + (x.players[id].seasonStats?.ppg ?? 0), 0);
  check('a soma é o placar, mesmo com pontos sem dono', Math.abs(sum(play(3), home) - (w.home + 3)) < 0.01);

  const shown = away.roster.reduce((v, id) => v + (lines[id]?.ast ?? 0), 0);
  const apg = away.roster.map((id) => n.players[id].seasonStats?.apg ?? 0);
  check('assistências somam as da tela', Math.abs(apg.reduce((a, b) => a + b, 0) - shown) <= 1, `${shown}`);
  check('e não ficam todas no armador', Math.max(...apg) <= shown * 0.45 && apg.filter((v) => v >= 1).length >= 5, `máx ${Math.max(...apg).toFixed(1)}`);

  // Averages over many games: what is on screen against the engine's split.
  const GAMES = 90; const screen = [0, 0, 0]; const engine = [0, 0, 0]; let ast = 0;
  for (let i = 0; i < GAMES; i++) {
    const h = s.teams[(i * 7) % 30]; const a = s.teams[(i * 7 + 11) % 30];
    const r = watch(h, a); const got = boxLines(r.box);
    for (const [t, points] of [[h, r.home], [a, r.away]] as const) {
      const players = JSON.parse(JSON.stringify(s.players)) as SeasonState['players'];
      simulationEngine.recordGameStats({ ...t, wins: 1, losses: 0, stats: undefined } as unknown as Team, points, 100, players);
      const top = [...t.roster].sort((x, y) => s.players[y].ovr - s.players[x].ovr).slice(0, 3);
      top.forEach((id, k) => { screen[k] += got[id]?.pts ?? 0; engine[k] += players[id].seasonStats?.ppg ?? 0; });
      ast += t.roster.reduce((v, id) => v + (got[id]?.ast ?? 0), 0);
    }
  }
  const avg = (v: number) => v / (GAMES * 2);
  screen.forEach((v, k) => check(`${k + 1}º melhor do time: tela perto da simulação`, Math.abs(avg(v) - avg(engine[k])) <= 2.5, `${avg(v).toFixed(1)} x ${avg(engine[k]).toFixed(1)}`));
  check('assistências por time em faixa real', avg(ast) >= 24 && avg(ast) <= 30, avg(ast).toFixed(1));
}

console.log('Toque duplo');
{
  const done = simulatePlayoffs(end);
  const again = crownChampion(done, done.playoff!, done.playoff!.champion!);
  check('campeão coroado uma vez só', again.gmLegacy.seasons === done.gmLegacy.seasons && again.awardHistory.length === done.awardHistory.length);
  const summer = startOffseason(done);
  check('o verão começa uma vez só', startOffseason(summer) === summer || JSON.stringify(startOffseason(summer).players) === JSON.stringify(summer.players));
}

console.log(failures ? `\n${failures} falha(s).` : '\nSem falhas.');
