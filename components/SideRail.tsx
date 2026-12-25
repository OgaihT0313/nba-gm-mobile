import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '../src/theme/ThemeProvider';
import { COLORS, FONT, onAccent, visibleTeamColor } from '../src/theme/tokens';
import Icon from './Icon';
import { PILLARS, badgeForPillar, type NavPillar, type NavBadges } from './navPillars';

/** Usable rail width excluding the left camera/cutout safe inset. */
export const SIDE_RAIL_WIDTH = 72;
const MIN_LEFT_INSET = 12;

interface SideRailProps {
  activePillar: NavPillar;
  onNavigate: (pillar: NavPillar) => void;
  badges?: NavBadges;
}

/**
 * Landscape left navigation rail: same five pillars, icons, badges, and
 * callbacks as BottomNav, sized to 72dp usable width plus the left safe inset
 * (at least 12dp) and respecting the bottom safe inset.
 */
const SideRail: React.FC<SideRailProps> = ({ activePillar, onNavigate, badges }) => {
  const { accent } = useTheme();
  const insets = useSafeAreaInsets();
  const leftPad = Math.max(MIN_LEFT_INSET, insets.left);
  const topPad = Math.max(6, insets.top);
  const bottomPad = Math.max(14, insets.bottom);
  const activeStripe = visibleTeamColor(accent.primary, accent.secondary);

  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel="Menu"
      style={{
        width: SIDE_RAIL_WIDTH + leftPad,
        flexShrink: 0,
        paddingLeft: leftPad,
        paddingTop: topPad,
        paddingBottom: bottomPad,
        backgroundColor: COLORS.navBg,
        borderRightWidth: 1,
        borderRightColor: COLORS.navLine,
      }}
    >
      {PILLARS.map((item) => {
        const active = activePillar === item.id;
        const { count, dot } = badgeForPillar(badges, item.id);
        const ink = active ? COLORS.text : COLORS.muted;
        return (
          <Pressable
            key={item.id}
            onPress={() => onNavigate(item.id)}
            accessibilityRole="tab"
            accessibilityLabel={count ? `${item.label}, ${count} pendente${count === 1 ? '' : 's'}` : item.label}
            aria-selected={active}
            className="active:opacity-75"
            style={{
              flex: 1,
              minHeight: 44,
              width: '100%',
              borderLeftWidth: 3,
              borderLeftColor: active ? activeStripe : 'transparent',
              backgroundColor: active ? COLORS.surface2 : 'transparent',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 3,
              paddingRight: 3,
            }}
          >
            <View>
              <Icon name={item.icon} size={22} color={ink} strokeWidth={active ? 2.1 : 1.9} />
              {count && count > 0 ? (
                <View
                  style={{
                    position: 'absolute',
                    top: -5,
                    right: -11,
                    minWidth: 18,
                    height: 18,
                    borderRadius: 9,
                    paddingHorizontal: 4,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: accent.primary,
                    borderWidth: 2,
                    borderColor: active ? COLORS.surface2 : COLORS.navBg,
                  }}
                >
                  <Text style={{ fontFamily: FONT.cond800, fontSize: 12, lineHeight: 13, color: onAccent(accent.primary) }}>
                    {count}
                  </Text>
                </View>
              ) : dot ? (
                <View
                  style={{
                    position: 'absolute',
                    top: -2,
                    right: -4,
                    width: 8,
                    height: 8,
                    borderRadius: 4,
                    backgroundColor: dot,
                    borderWidth: 1.5,
                    borderColor: active ? COLORS.surface2 : COLORS.navBg,
                  }}
                />
              ) : null}
            </View>
            <Text
              numberOfLines={1}
              style={{
                fontFamily: FONT.cond700,
                fontSize: 12,
                lineHeight: 14,
                letterSpacing: 0.5,
                textTransform: 'uppercase',
                color: ink,
              }}
            >
              {item.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
};

export default SideRail;
