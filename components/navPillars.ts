import type { IconName } from './Icon';

export type NavPillar = 'simulation' | 'my-team' | 'market' | 'league' | 'history';

export interface NavBadges {
  /** Critical/pending attention items indicator on Temporada. */
  attentionDot?: string;
  /** Open incoming trade offers count on Mercado. */
  offersCount?: number;
  /** Dot color when Draft or Free Agency is open. */
  marketDot?: string;
  /** Dot color when Playoffs are live. */
  leagueDot?: string;
  /** Dot color when Season Awards / Champion screen is ready. */
  historyDot?: string;
}

export interface NavPillarItem {
  id: NavPillar;
  label: string;
  icon: IconName;
}

export const PILLARS: NavPillarItem[] = [
  { id: 'simulation', label: 'Temporada', icon: 'calendar' },
  { id: 'my-team', label: 'Meu time', icon: 'my-team' },
  { id: 'market', label: 'Mercado', icon: 'trade' },
  { id: 'league', label: 'Liga', icon: 'standings' },
  { id: 'history', label: 'História', icon: 'legacy' },
];

export const badgeForPillar = (
  badges: NavBadges | undefined,
  id: NavPillar,
): { count?: number; dot?: string } => {
  if (!badges) return {};
  if (id === 'simulation') return { dot: badges.attentionDot };
  if (id === 'market') return { count: badges.offersCount, dot: badges.marketDot };
  if (id === 'league') return { dot: badges.leagueDot };
  if (id === 'history') return { dot: badges.historyDot };
  return {};
};
