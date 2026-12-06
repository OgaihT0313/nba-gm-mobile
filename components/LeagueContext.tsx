import { createContext, useContext } from 'react';

import type { Player } from '../types';

// Cross-screen league bridge: gives any screen (Standings, Playoffs, Leaders,
// All-Star, Awards, Next Game, PlayerDetailModal) direct one-tap navigation to
// teams, player cards, and pre-filled trade negotiations without prop-drilling.
// Absent in Minha Carreira, where those actions simply hide.
export interface LeagueValue {
  players: Record<string, Player>;
  /** The team a player is on; undefined for free agents and the retired. */
  teamOf: (playerId: string) => string | undefined;
  userTeamId?: string;
  /** True when the trade window is open (before deadline or offseason). */
  canTrade?: boolean;
  /** Opens TeamDetail (or Meu Time if it is the user's team) with smart Back. */
  openTeam?: (teamId: string) => void;
  /** Opens the global PlayerDetailModal for any player in the league. */
  openPlayer?: (playerId: string) => void;
  /** Opens Mercado -> Trocas, optionally pre-selecting partner and/or player. */
  openTrade?: (opts?: { partnerTeamId?: string; playerId?: string }) => void;
}

export const LeagueContext = createContext<LeagueValue | null>(null);
export const useLeague = () => useContext(LeagueContext);
