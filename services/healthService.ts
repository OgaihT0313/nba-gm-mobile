// Who is out, and for how long, when a player's team or the calendar changes
// under him. Team.playerAbsences and playerStatusEffects are kept on the TEAM,
// keyed by player: a player who moved used to leave his injury behind (a trade
// was a cure), and the playoffs, which play on the bracket's own copies of the
// teams, never counted a game off anybody's absence.
import type { Team } from '../types';

type Tracked = 'playerAbsences' | 'playerStatusEffects';

/**
 * Every injury, suspension, hot streak and slump follows its player to the
 * team that has him now. Run it after any move. An entry whose player is on no
 * roster stays where it is and keeps ticking, so a released player who signs
 * again (anywhere) is still as hurt as he was.
 */
export const settleHealth = (teams: Team[]): Team[] => {
  const teamOf = new Map<string, string>();
  teams.forEach((t) => t.roster.forEach((id) => teamOf.set(id, t.id)));
  const moved = (t: Team, field: Tracked) => Object.keys(t[field] ?? {}).filter((id) => {
    const now = teamOf.get(id);
    return now !== undefined && now !== t.id;
  });
  if (!teams.some((t) => moved(t, 'playerAbsences').length || moved(t, 'playerStatusEffects').length)) return teams;

  const out = teams.map((t) => ({ ...t }));
  const byId = new Map(out.map((t) => [t.id, t]));
  const carry = <F extends Tracked>(field: F) => {
    teams.forEach((from) => moved(from, field).forEach((id) => {
      const entry = from[field]![id];
      const source = byId.get(from.id)!;
      const target = byId.get(teamOf.get(id)!)!;
      const { [id]: _gone, ...rest } = source[field]!;
      source[field] = rest as Team[F];
      target[field] = { ...(target[field] ?? {}), [id]: entry } as Team[F];
    }));
  };
  carry('playerAbsences');
  carry('playerStatusEffects');
  return out;
};

const tick = <T extends { duration: number }>(entries: { [id: string]: T } | undefined, games: number) => {
  if (!entries || !games) return entries;
  return Object.fromEntries(
    Object.entries(entries).filter(([, e]) => e.duration > games).map(([id, e]) => [id, { ...e, duration: e.duration - games }]),
  ) as { [id: string]: T };
};

/**
 * The team as it takes the floor after `games` postseason games: whoever has
 * served his absence is back. Nobody plays for the lottery in the playoffs, so
 * players shut down at the deadline are back too.
 */
export const fitForPlayoffs = (team: Team, games: number): Team => ({
  ...team,
  tanking: undefined,
  playerAbsences: tick(team.playerAbsences, games),
  playerStatusEffects: tick(team.playerStatusEffects, games),
});

/** "fora por 12 jogos" for a player who can't play now, or null: a trade no longer cures him. */
export const outNote = (teams: Team[], playerId: string): string | null => {
  const games = teams.find((t) => t.roster.includes(playerId))?.playerAbsences?.[playerId]?.duration;
  return games ? `fora por ${games} ${games === 1 ? 'jogo' : 'jogos'}` : null;
};

type GamesByTeam = { [teamId: string]: number } | undefined;

/** The league's teams after the postseason games played between two brackets (PlayoffState.played). */
export const restForPlayoffs = (teams: Team[], before: GamesByTeam, after: GamesByTeam): Team[] =>
  teams.map((t) => {
    const games = (after?.[t.id] ?? 0) - (before?.[t.id] ?? 0);
    return games > 0 ? fitForPlayoffs(t, games) : t;
  });
