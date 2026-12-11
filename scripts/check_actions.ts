// The GM's own moves (services/seasonActions) on a fresh league, headless.
// They lived inside App.tsx until the checks could not reach them; these are
// the rules each one promises.
//
// What it gates:
//   · a trade moves exactly the players and picks named, keeps both rosters
//     "best first", and carries the protection the user put on his pick;
//   · a CPU offer that went stale (a player gone) is dropped, not executed;
//   · a cut frees the player at his asking price, no Bird right, clears a
//     pinned starter slot and voids offers that wanted him; the minimum
//     roster refuses it;
//   · the lineup, rotation, trade block and watch list toggles do what they
//     say and only on the user's team;
//   · every refused move hands the season back untouched.
//
//   npm run check -- actions
import './harness';
import { createSeason } from '../services/seasonLifecycle';
import { picksOf } from '../constants';
import type { SeasonState } from '../types';
import { ROTATION_MAX, ROTATION_MIN } from '../services/simulationService';
import { MIN_ROSTER_SIZE } from '../services/tradeService';
import {
  executeTrade, acceptTradeOffer, offerRefusal, waivePlayer, waiveRefusal, setStarter, autoLineup,
  setRotationSize, toggleTradeBlock, toggleWatch, toggleLoadManagement, rejectTradeOffer,
} from '../services/seasonActions';

let failures = 0;
const check = (label: string, ok: boolean, detail = '') => {
  if (!ok) { failures++; console.log(`  FAIL ${label} ${detail}`); } else console.log(`  ok   ${label}`);
};

const base = createSeason('bos');
const user = (s: SeasonState) => s.teams.find((t) => t.id === s.userTeamId)!;
const team = (s: SeasonState, id: string) => s.teams.find((t) => t.id === id)!;
const bestFirst = (s: SeasonState, roster: string[]) =>
  roster.every((id, i) => i === 0 || (s.players[roster[i - 1]].ovr ?? 0) >= (s.players[id].ovr ?? 0));
const partnerId = base.teams.find((t) => t.id !== base.userTeamId)!.id;

console.log('Troca proposta pelo usuario');
{
  const mine = user(base).roster[user(base).roster.length - 1];
  const theirs = team(base, partnerId).roster[0];
  const myPick = picksOf(user(base))[0];
  const after = executeTrade(base, {
    partnerTeamId: partnerId, userAssets: [mine], partnerAssets: [theirs],
    userPickIds: [myPick.id], protections: { [myPick.id]: 10 },
  });
  check('o jogador pedido chega ao usuario', user(after).roster.includes(theirs) && !team(after, partnerId).roster.includes(theirs));
  check('o jogador enviado vai ao parceiro', team(after, partnerId).roster.includes(mine) && !user(after).roster.includes(mine));
  check('os elencos seguem do melhor para o pior', bestFirst(after, user(after).roster) && bestFirst(after, team(after, partnerId).roster));
  const moved = picksOf(team(after, partnerId)).find((p) => p.id === myPick.id);
  check('a escolha vai ao parceiro com a protecao', moved?.protection === 10 && !picksOf(user(after)).some((p) => p.id === myPick.id));
  const ghost = executeTrade(base, { partnerTeamId: partnerId, userAssets: [], partnerAssets: [], partnerPickIds: ['nao-existe'] });
  check('uma escolha que o parceiro nao tem nao muda de dono', picksOf(user(ghost)).length === picksOf(user(base)).length);
  check('parceiro inexistente devolve a temporada intacta', executeTrade(base, { partnerTeamId: 'xxx', userAssets: [mine], partnerAssets: [] }) === base);
}

console.log('Proposta da CPU');
{
  // The first one-for-one the salary rules allow, so acceptance itself runs.
  const offerOf = (mine: string, theirs: string): SeasonState =>
    ({ ...base, tradeOffers: [{ id: 'o1', fromTeamId: partnerId, requestIds: [mine], offerIds: [theirs] }] });
  const pair = user(base).roster.slice(2).flatMap((m) => team(base, partnerId).roster.slice(2).map((t) => [m, t] as const))
    .find(([m, t]) => !offerRefusal(offerOf(m, t), 'o1'));
  check('existe uma proposta legal de 1 por 1 para testar', !!pair);
  const [mine, theirs] = pair ?? [user(base).roster[3], team(base, partnerId).roster[4]];
  const withOffer = offerOf(mine, theirs);
  const after = acceptTradeOffer(withOffer, 'o1');
  check('aceitar troca os jogadores', user(after).roster.includes(theirs) && team(after, partnerId).roster.includes(mine));
  check('aceitar tira a proposta da lista', (after.tradeOffers ?? []).length === 0);
  check('os elencos seguem do melhor para o pior', bestFirst(after, user(after).roster) && bestFirst(after, team(after, partnerId).roster));
  // The player the CPU wanted is cut before the user accepts.
  const stale = waivePlayer(withOffer, mine);
  check('o corte anula a proposta que o pedia', !(stale.tradeOffers ?? []).some((o) => o.id === 'o1'));
  const staleAgain: SeasonState = { ...stale, tradeOffers: withOffer.tradeOffers };
  const accepted = acceptTradeOffer(staleAgain, 'o1');
  check('uma proposta velha nao executa', !team(accepted, partnerId).roster.includes(mine) && user(accepted).roster.includes(theirs) === false);
  check('e sai da lista', (accepted.tradeOffers ?? []).length === 0);
  check('recusar tira a proposta', (rejectTradeOffer(withOffer, 'o1').tradeOffers ?? []).length === 0);
}

console.log('Dispensa');
{
  const cut = user(base).roster[2];
  const pinned = setStarter(base, 'PG', cut);
  const after = waivePlayer(pinned, cut);
  const p = after.players[cut];
  check('sai do elenco', !user(after).roster.includes(cut));
  check('vira agente livre sem direito Bird', p.contractYears === 0 && p.birdTeamId === undefined);
  check('a vaga de titular fixa e liberada', !Object.values(user(after).starters ?? {}).includes(cut));
  const small: SeasonState = { ...base, teams: base.teams.map((t) => (t.id === base.userTeamId ? { ...t, roster: t.roster.slice(0, MIN_ROSTER_SIZE) } : t)) };
  check('o minimo de elenco recusa o corte', !!waiveRefusal(small, small.teams.find((t) => t.id === 'bos')!.roster[0]));
  check('corte recusado devolve a temporada intacta', waivePlayer(small, user(small).roster[0]) === small);
  check('jogador de outro time nao pode ser cortado', waivePlayer(base, team(base, partnerId).roster[0]) === base);
}

console.log('Escalacao e listas');
{
  const pid = user(base).roster[5];
  const s1 = setStarter(base, 'C', pid);
  check('titular fixo gravado so no time do usuario', user(s1).starters?.C === pid && base.teams.filter((t) => t.id !== 'bos').every((t, i) => t === s1.teams.filter((x) => x.id !== 'bos')[i]));
  check('"melhor cinco" solta os titulares', user(autoLineup(s1)).starters === undefined);
  check('rotacao limitada ao minimo e ao maximo', user(setRotationSize(base, 99)).rotationSize === ROTATION_MAX && user(setRotationSize(base, 1)).rotationSize === ROTATION_MIN);
  const blocked = toggleTradeBlock(base, pid);
  check('bloco de trocas liga e desliga', (user(blocked).tradeBlockIds ?? []).includes(pid) && !(user(toggleTradeBlock(blocked, pid)).tradeBlockIds ?? []).includes(pid));
  check('bloco de trocas ignora jogador de outro time', (user(toggleTradeBlock(base, team(base, partnerId).roster[0])).tradeBlockIds ?? []).length === 0);
  const watched = toggleWatch(base, pid);
  check('lista de observacao liga e desliga', (watched.watchList ?? []).includes(pid) && !(toggleWatch(watched, pid).watchList ?? []).includes(pid));
  const rested = toggleLoadManagement(base, pid);
  check('controle de carga liga e desliga', (user(rested).loadManagedIds ?? []).includes(pid) && !(user(toggleLoadManagement(rested, pid)).loadManagedIds ?? []).includes(pid));
}

console.log(failures ? `\n${failures} falha(s).` : '\nSem falhas.');
