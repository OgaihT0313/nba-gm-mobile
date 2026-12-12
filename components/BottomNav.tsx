import React from 'react';
import { View, Text, Pressable } from 'react-native';

import { useTheme } from '../src/theme/ThemeProvider';
import { COLORS, FONT, LAYOUT, TYPE } from '../src/theme/tokens';
import Icon, { type IconName } from './Icon';

// "Transmissão" nav: five cohesive pillars (no "Mais" drawer).
// Each tab is an icon over its label (layout pass, 2026-12: text alone made five
// look-alike words). The active one is lit and carries the team's 20x3 stroke on
// the bar's top edge; live badges sit on the icon's corner.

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

const PILLARS: { id: NavPillar; label: string; icon: IconName }[] = [
  { id: 'simulation', label: 'Temporada', icon: 'calendar' },
  { id: 'my-team', label: 'Meu time', icon: 'my-team' },
  { id: 'market', label: 'Mercado', icon: 'trade' },
  { id: 'league', label: 'Liga', icon: 'standings' },
  { id: 'history', label: 'História', icon: 'legacy' },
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
      style={{ backgroundColor: COLORS.navBg, borderTopWidth: 1, borderTopColor: COLORS.navLine, height: LAYOUT.nav }}
    >
      {PILLARS.map((item) => {
        const active = activePillar === item.id;
        const { count, dot } = badgeOf(item.id);
        const ink = active ? COLORS.text : COLORS.dim;
        return (
          <Pressable
            key={item.id}
            onPress={() => onNavigate(item.id)}
            accessibilityRole="tab"
            accessibilityLabel={count ? `${item.label}, ${count} pendente${count === 1 ? '' : 's'}` : item.label}
            aria-selected={active}
            className="flex-1 items-center justify-center active:opacity-75"
            style={{ paddingHorizontal: 2, gap: 3 }}
          >
            <View style={{ position: 'absolute', top: -1, width: 20, height: 3, borderRadius: 2, backgroundColor: active ? accent.primary : 'transparent' }} />
            <View>
              <Icon name={item.icon} size={21} color={ink} strokeWidth={active ? 2.1 : 1.8} />
              {count && count > 0 ? (
                <View
                  style={{
                    position: 'absolute', top: -5, right: -10,
                    minWidth: 16, height: 16, borderRadius: 8, paddingHorizontal: 4,
                    alignItems: 'center', justifyContent: 'center',
                    backgroundColor: accent.primary, borderWidth: 2, borderColor: COLORS.navBg,
                  }}
                >
                  <Text style={{ fontFamily: FONT.cond800, fontSize: 10, lineHeight: 11, color: '#ffffff' }}>{count}</Text>
                </View>
              ) : dot ? (
                <View style={{ position: 'absolute', top: -2, right: -4, width: 8, height: 8, borderRadius: 4, backgroundColor: dot, borderWidth: 1.5, borderColor: COLORS.navBg }} />
              ) : null}
            </View>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.85}
              style={[TYPE.label, { letterSpacing: 0.6, color: ink }]}
            >
              {item.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
};

export default BottomNav;
