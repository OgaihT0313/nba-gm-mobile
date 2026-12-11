// How fast a simulated day is, season after season, and how big the save
// gets. Not a check (it fails nothing): a ruler for the engine's cost, which
// used to grow with every retired player kept in the league.
//
// It also prints a fingerprint of the final league. With the same seed it
// must not change when the engine is only made faster: a different
// fingerprint means the optimization changed what happens, not just how fast.
// (Measured 2026-12-10, 12 seasons, seed 20261025: 10.3 -> 8.3 ms per day,
// season 12 11.6 -> 8.5, the same fingerprint before and after.)
//
//   npm run bench [-- seasons]     (scripts/run_bench.js)
import './harness';
import { createSeason, simulatePlayoffs } from '../services/seasonLifecycle';
import type { SeasonState } from '../types';
import { simulateOneDay } from '../services/seasonRunner';
import { resolveDecision } from '../services/decisionService';
import { startOffseason, finishDraft, startSeason } from '../services/offseasonService';
import { makeUserPick, consensusValue } from '../services/draftService';
import { seasonGamesOf } from '../services/scheduleService';
import { getFreeAgents } from '../services/freeAgencyService';
import { playerValue, MAX_ROSTER_SIZE } from '../services/tradeService';
import { signFreeAgent, signRefusal } from '../services/seasonActions';

declare const process: { argv: string[]; env: { [k: string]: string | undefined }; hrtime: { bigint: () => bigint } };
const SEASONS = Number(process.argv[2] || 12);
// GUARD=1: the whole league is deep-frozen before each day, so any write to
// the day before throws (the compiled scripts run in strict mode).
// simulateOneDay copies only what the day changes and shares the rest; this
// proves it never writes into the state it was given.
const GUARD = process.env.GUARD === '1';
const deepFreeze = (o: unknown): void => {
  if (!o || typeof o !== 'object' || Object.isFrozen(o)) return;
  Object.freeze(o);
  Object.values(o as object).forEach(deepFreeze);
};

// A stable hash of the whole league (FNV-1a over its JSON, keys sorted: the
// values are what matters, not the order an object's fields were added in).
const canonical = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(canonical);
  if (!v || typeof v !== 'object') return v;
  const o = v as { [k: string]: unknown };
  const out: { [k: string]: unknown } = {};
  Object.keys(o).sort().forEach((k) => { out[k] = canonical(o[k]); });
  return out;
};
const fingerprint = (s: SeasonState): string => {
  // A trade offer's id carries the wall clock (Date.now()), the one thing a
  // seed does not fix.
  const text = JSON.stringify(canonical({ ...s, tradeOffers: (s.tradeOffers ?? []).map((o, i) => ({ ...o, id: i })) }));
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
};

const decide = (s: SeasonState): SeasonState => {
  while (s.decisions && s.decisions.length) {
    const d = s.decisions[0];
    const enabled = d.options.filter(o => !o.disabled);
    s = enabled.length ? resolveDecision(s, d.id, enabled[0].id) : { ...s, decisions: s.decisions.slice(1) };
  }
  return s;
};

const summer = (s: SeasonState): SeasonState => {
  let guard = 0;
  while (s.draft && !s.draft.complete && guard++ < 100) {
    const board = s.draft;
    const best = [...board.available].sort((a, b) => consensusValue(board.reports[b]) - consensusValue(board.reports[a]))[0];
    const r = makeUserPick(board, s.teams, s.players, s.userTeamId, best);
    s = { ...s, draft: r.draft, teams: r.teams, players: r.players };
  }
  s = finishDraft(s);
  // Fill the roster to 13 from the market and cut down to the limit, as the
  // user must before startSeason will open the season.
  const me = () => s.teams.find(t => t.id === s.userTeamId)!;
  for (let i = 0; i < 18 && me().roster.length < 13; i++) {
    const fa = getFreeAgents(s.teams, s.players).find(p => !signRefusal(s, p.id));
    if (!fa) break;
    s = signFreeAgent(s, fa.id);
  }
  while (me().roster.length > MAX_ROSTER_SIZE) {
    const worst = [...me().roster].sort((a, b) => playerValue(s.players[a]) - playerValue(s.players[b]))[0];
    const team = me();
    s = { ...s, teams: s.teams.map(t => t.id === team.id ? { ...t, roster: t.roster.filter(id => id !== worst) } : t) };
  }
  return startSeason(s);
};

let s = createSeason('bos');
let totalMs = 0;
let totalDays = 0;
console.log('temp | jogadores (aposentados) | ms por dia | save MB');
for (let y = 0; y < SEASONS; y++) {
  const days = seasonGamesOf(s.schedule);
  const t0 = process.hrtime.bigint();
  let n = 0;
  while (s.status === 'active' && s.gamesPlayed < days && n++ < 400) {
    if (GUARD) deepFreeze(s);
    s = decide(simulateOneDay(s).season);
    // DAYPRINT=1: a fingerprint per day, to find the first day two builds part ways.
    if (process.env.DAYPRINT === '1') console.log(`dia ${y + 1}.${s.gamesPlayed} ${fingerprint(s)}`);
  }
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  totalMs += ms;
  totalDays += n;
  const all = Object.values(s.players);
  console.log(`${String(y + 1).padStart(4)} | ${String(all.length).padStart(9)} (${String(all.filter(p => p.retired).length).padStart(4)})      | ${(ms / n).toFixed(2).padStart(10)} | ${(JSON.stringify(s).length / 1e6).toFixed(2)}`);
  s = simulatePlayoffs(s);
  if (y < SEASONS - 1) s = summer(startOffseason(s));
  if (y < SEASONS - 1 && s.status !== 'active') {
    console.log(`a temporada ${y + 2} nao abriu (status ${s.status}); parando aqui.`);
    break;
  }
}
console.log(`\nmedia: ${(totalMs / totalDays).toFixed(2)} ms por dia em ${totalDays} dias`);
console.log(`impressao digital da liga final: ${fingerprint(s)}`);
