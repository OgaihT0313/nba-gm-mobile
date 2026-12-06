import React from 'react';
import { View, Text, Pressable } from 'react-native';

import { useTheme } from '../src/theme/ThemeProvider';
import { COLORS, FONT } from '../src/theme/tokens';

// "Transmissão" nav: five cohesive pillars (no "Mais" drawer).
// Active tab is marked by a 20x3 stroke in the team's primary above its label,
// with subtle live badges when trades, offseason phases, or alerts are active.

export type NavPillar = 'simulation' | 'my-team' | 'market' | 'league' | 'history';

export interface NavBadges {
  /** Critical/pending attention items count on Temporada. */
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

interface BottomNavProps {
  activePillar: NavPillar;
  onNavigate: (pillar: NavPillar) => void;
  badges?: NavBadges;
}

const PILLARS: { id: NavPillar; label: string }[] = [
  { id: 'simulation', label: 'Temporada' },
  { id: 'my-team', label: 'Meu time' },
  { id: 'market', label: 'Mercado' },
  { id: 'league', label: 'Liga' },
  { id: 'history', label: 'História' },
];

const BottomNav: React.FC<BottomNavProps> = ({ activePillar, onNavigate, badges }) => {
  const { accent } = useTheme();

  const badgeOf = (id: NavPillar): { count?: number; dot?: string } => {
    if (!badges) return {};
    if (id === 'simulation') return { dot: badges.attentionDot };
    if (id === 'market') return { count: badges.offersCount, dot: badges.marketDot };
    if (id === 'league') return { dot: badges.leagueDot };
    if (id === 'history') return { dot: badges.historyDot };
    return {};
  };

  return (
    <View
      className="flex-row"
      style={{ backgroundColor: COLORS.navBg, borderTopWidth: 1, borderTopColor: COLORS.navLine, height: 64 }}
    >
      {PILLARS.map((item) => {
        const active = activePillar === item.id;
        const { count, dot } = badgeOf(item.id);
        return (
          <Pressable
            key={item.id}
            onPress={() => onNavigate(item.id)}
            accessibilityRole="tab"
            accessibilityLabel={item.label}
            aria-selected={active}
            className="flex-1 items-center justify-center active:opacity-75"
            style={{ paddingHorizontal: 2 }}
          >
            <View className="items-center" style={{ gap: 7 }}>
              <View style={{ width: 20, height: 3, borderRadius: 2, backgroundColor: active ? accent.primary : 'transparent' }} />
              <View className="flex-row items-center" style={{ gap: 4 }}>
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.78}
                  style={{
                    fontFamily: FONT.cond700,
                    fontSize: 12.5,
                    letterSpacing: 0.85,
                    color: active ? COLORS.text : COLORS.dim,
                    textTransform: 'uppercase',
                  }}
                >
                  {item.label}
                </Text>
                {count && count > 0 ? (
                  <View
                    style={{
                      minWidth: 15,
                      height: 15,
                      borderRadius: 8,
                      paddingHorizontal: 3.5,
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: accent.primary,
                    }}
                  >
                    <Text style={{ fontFamily: FONT.cond800, fontSize: 9.5, color: '#ffffff' }}>{count}</Text>
                  </View>
                ) : dot ? (
                  <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: dot }} />
                ) : null}
              </View>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
};

export default BottomNav;
