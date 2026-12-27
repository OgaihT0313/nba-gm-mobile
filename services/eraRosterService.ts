// An era's opening rosters, brought inside the game's limits. The data lists
// everyone who played for a team that season, so a few open with 19-21 names
// (the limit is MAX_ROSTER_SIZE), and the thin sources of 1979-82, 1997-2002
// and 2004-05 leave some with 9-11.
//
// 12 is the floor on purpose: it was the league's own active roster through
// those years. Filling every team to today's 15 would put a hundred invented
// names next to the real ones.
import type { Player, Team } from '../types';
import { askingSalary } from './freeAgencyService';
import { generateUndraftedClass } from './draftService';
import { MAX_ROSTER_SIZE, playerValue } from './tradeService';

export const ERA_MIN_ROSTER = 12;

export const evenRosters = (
  teams: Team[], players: { [id: string]: Player },
): { teams: Team[]; players: { [id: string]: Player } } => {
  const out = { ...players };
  const next = teams.map((t) => {
    if (t.roster.length > MAX_ROSTER_SIZE) {
      // The least valuable go to the market, free to sign with anyone.
      const cut = new Set([...t.roster].sort((a, b) => playerValue(out[b]) - playerValue(out[a])).slice(MAX_ROSTER_SIZE));
      cut.forEach((id) => { out[id] = { ...out[id], contractYears: 0, salary: askingSalary(out[id]) }; });
      return { ...t, roster: t.roster.filter((id) => !cut.has(id)) };
    }
    if (t.roster.length < ERA_MIN_ROSTER) {
      const extra = generateUndraftedClass(ERA_MIN_ROSTER - t.roster.length, Object.keys(out));
      extra.ids.forEach((id) => { out[id] = { ...extra.players[id], prospect: undefined, contractYears: 1 }; });
      return { ...t, roster: [...t.roster, ...extra.ids] };
    }
    return t;
  });
  return { teams: next, players: out };
};
