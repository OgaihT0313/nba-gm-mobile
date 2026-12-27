// Injuries when the player or the calendar moves (services/healthService), and
// what else used to go wrong at the end of a season:
//   - a traded player takes his injury with him, and the CPU's trades too;
//   - an injury carried into the playoffs runs out there;
//   - a team that sold at the deadline and got in plays its best players;
//   - a title won in a live Game 7 has a Finals MVP;
//   - no rookie in any era is paid less than the minimum.
//
//   npm run check -- health
import './harness';
import { createSeason, withPlayoff } from '../services/seasonLifecycle';
import { simulateOneDay } from '../services/seasonRunner';
import { simulationEngine } from '../services/simulationService';
import { executeTrade, tradeRefusal } from '../services/seasonActions';
import { settleHealth, fitForPlayoffs, outNote } from '../services/healthService';
import { UNDRAFTED_SALARY, generateRealDraftClass } from '../services/draftService';
import { ERAS } from '../data/eras';
import type { PlayoffSeries, SeasonState, Team } from '../types';

let failures = 0;
const check = (label: string, ok: boolean, detail = '') => {
  if (!ok) { failures++; console.log(`  FAIL ${label} ${detail}`); } else console.log(`  ok   ${label}`);
};
const hurt = (t: Team, id: string, duration: number): Team => ({ ...t, playerAbsences: { ...(t.playerAbsences ?? {}), [id]: { reason: 'injury', duration } } });
const teamOf = (s: SeasonState, id: string) => s.teams.find((t) => t.id === id)!;
/** An injury kept by a team whose player is on another roster. */
const strays = (teams: Team[]) => teams.flatMap((t) => [...Object.keys(t.playerAbsences ?? {}), ...Object.keys(t.playerStatusEffects ?? {})]
  .filter((id) => !t.roster.includes(id) && teams.some((x) => x.roster.includes(id))));

console.log('Troca');
{
  let s = createSeason('bos');
  // Any one-for-one the rules and the other GM accept.
  const pairs = teamOf(s, 'bos').roster.flatMap((x) => teamOf(s, 'atl').roster.map((y) => [x, y]));
  const [out, back] = pairs.find(([x, y]) => !tradeRefusal(s, { partnerTeamId: 'atl', userAssets: [x], partnerAssets: [y] })) ?? [];
  check('há uma troca válida para testar', !!out && !!back);
  s = { ...s, teams: s.teams.map((t) => (t.id === 'atl' ? { ...hurt(t, back, 40), playerStatusEffects: { [back]: { type: 'slump' as const, duration: 3, ovrChange: -4 } } } : t.id === 'bos' ? hurt(t, out, 5) : t)) };
  const before = JSON.stringify(s.teams);
  const n = executeTrade(s, { partnerTeamId: 'atl', userAssets: [out], partnerAssets: [back] });
  check('o machucado chega machucado', teamOf(n, 'bos').playerAbsences?.[back]?.duration === 40);
  check('e a má fase vem junto', teamOf(n, 'bos').playerStatusEffects?.[back]?.duration === 3);
  check('o que saiu também leva a dele', teamOf(n, 'atl').playerAbsences?.[out]?.duration === 5);
  check('nada fica no time antigo', !teamOf(n, 'atl').playerAbsences?.[back] && !teamOf(n, 'bos').playerAbsences?.[out]);
  check('ele não entra na rotação', !simulationEngine.getTeamRotation(teamOf(n, 'bos'), n.players, 10).includes(back));
  check('a tela de trocas avisa', outNote(n.teams, back) === 'fora por 40 jogos');
  check('o estado anterior não muda', JSON.stringify(s.teams) === before);
  const cut = s.teams.map((t) => (t.id === 'atl' ? { ...t, roster: t.roster.filter((id) => id !== back) } : t));
  check('dispensado e sem time: a lesão espera', settleHealth(cut) === cut);
}

console.log('Uma temporada inteira');
let end = createSeason('bos');
{
  let bad = 0;
  while (end.status === 'active') {
    end = { ...simulateOneDay(end).season, decisions: [] };
    bad += strays(end.teams).length;
  }
  check('nenhuma lesão perdida em troca da CPU', bad === 0, `${bad}`);
}

console.log('Playoffs');
{
  // Seed 1 of the East: its best player out for 3 games, another for 200, and
  // the team marked as playing for the lottery.
  const seed = end.playoff!.east.initialSeeds[0].id;
  const [a, b] = [...teamOf(end, seed).roster].sort((x, y) => end.players[y].ovr - end.players[x].ovr);
  const mark = (t: Team): Team => ({ ...t, tanking: true, playerAbsences: { [a]: { reason: 'injury', duration: 3 }, [b]: { reason: 'injury', duration: 200 } } });
  const playoff = JSON.parse(JSON.stringify(end.playoff!), (_k, v) => (v && v.id === seed && Array.isArray(v.roster) ? mark(v) : v));
  let s: SeasonState = { ...end, playoff, teams: end.teams.map((t) => (t.id === seed ? mark(t) : t)) };
  let consistent = true;
  let champion: Team | undefined;
  for (let i = 0; i < 20 && !champion; i++) {
    const r = simulationEngine.advancePlayoffRound(s.playoff!, s.players, s.coaches, '__nobody__');
    s = withPlayoff(s, r.updatedPlayoff);
    champion = r.newChampion;
    // The league's copy of the team must agree with the bracket's.
    const games = s.playoff!.played?.[seed] ?? 0;
    const left = teamOf(s, seed).playerAbsences?.[b]?.duration;
    if (left !== 200 - games) consistent = false;
  }
  const games = s.playoff!.played?.[seed] ?? 0;
  check('os jogos dos playoffs são contados', games >= 4, `${games}`);
  check('quem perdia 3 jogos voltou', !teamOf(s, seed).playerAbsences?.[a]);
  check('quem perdia 200 continua fora, com a conta certa', consistent);
  check('ninguém joga pela loteria nos playoffs', !teamOf(s, seed).tanking);
  const series = Object.values(s.playoff!.east.bracket).flat().filter(Boolean) as PlayoffSeries[];
  const total = [...series, ...Object.values(s.playoff!.west.bracket).flat().filter(Boolean) as PlayoffSeries[], s.playoff!.finals!]
    .filter((x) => x.s && !x.bye).reduce((n, x) => n + x.s!.split('-').reduce((k, v) => k + Number(v), 0), 0);
  const played = Object.values(s.playoff!.played ?? {}).reduce((n, v) => n + v, 0);
  check('a conta bate com o placar das séries e o play-in', played === (total + 6) * 2, `${played} x ${(total + 6) * 2}`);
  const before = simulationEngine.getTeamRotation(fitForPlayoffs(mark(teamOf(end, seed)), 2), s.players, 5);
  const after = simulationEngine.getTeamRotation(fitForPlayoffs(mark(teamOf(end, seed)), 3), s.players, 5);
  check('fora no 3º jogo, titular no 4º', !before.includes(a) && after.includes(a));

  // The same Finals, stopped before a live Game 7.
  const [x, y] = s.playoff!.finals!.m as Team[];
  const live = { ...s.playoff!, champion: null, awards: {}, finals: { m: [x, y], s: '3-3' } as PlayoffSeries, pendingDecider: { scope: 'finals' as const } };
  const after7 = simulationEngine.applyDeciderResult(live as never, x, y, y.id, s.players);
  check('título no jogo 7 ao vivo tem MVP das Finais', !!after7.awards.finalsMVP && y.roster.includes(after7.awards.finalsMVP));
  check('e o jogo 7 conta', after7.played![y.id] === (live.played![y.id] ?? 0) + 1);
}

console.log('Calouros');
{
  let low = 0; let seen = 0; let deepest = 0;
  ERAS.forEach((era, i) => {
    if (!era.realDraftClass) return;
    const made = generateRealDraftClass(era.realDraftClass.picks, ERAS[i + 1]?.players ?? {}, [], 30);
    deepest = Math.max(deepest, made.ids.length);
    made.ids.forEach((id) => { seen++; if (made.prospects[id].salary < UNDRAFTED_SALARY) low++; });
  });
  check('classes com as duas rodadas foram testadas', deepest >= 58, `${deepest}`);
  check('nenhum calouro abaixo do mínimo', low === 0, `${low} de ${seen}`);
}

console.log(failures ? `\n${failures} falha(s).` : '\nSem falhas.');
