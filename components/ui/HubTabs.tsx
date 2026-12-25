import React, { createContext, useContext, useState } from 'react';
import { LinearGradient } from 'expo-linear-gradient';
import { View, Text, ScrollView, Pressable } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { COLORS, FONT, withAlpha } from '../../src/theme/tokens';
import { useTheme } from '../../src/theme/ThemeProvider';
import { useDesktop } from '../desktop/useDesktop';
import { Hover, PAGE_X } from '../desktop/kit';
import { useLandscape } from './useLandscape';
import { LandscapeTopBar, LandscapeTabs } from './landscape';

/**
 * True when a screen is rendered inside a <HubShell>, which already owns the
 * top safe-area inset on mobile so nested <Screen> views don't double-pad.
 */
export const HubInsetContext = createContext(false);
export const useInHub = () => useContext(HubInsetContext);

export interface HubTabItem {
  id: string;
  label: string;
  badge?: number;
  dotColor?: string;
}

interface HubShellProps {
  tabs: HubTabItem[];
  value: string;
  onChange: (id: string) => void;
  /** Matches the golden champion screen palette when active. */
  gold?: boolean;
  /** Landscape-only content pinned to the left of the hub tabs. */
  landscapeLead?: React.ReactNode;
  /** Landscape-only status/action pinned to the right of the 46dp top bar. */
  landscapeRight?: React.ReactNode;
  children: React.ReactNode;
}

/**
 * Shared top sub-tab bar for the unified hubs (Mercado, Liga, História).
 * Uses the exact "Transmissão" typography, hairline borders, and active bar.
 */
const HubShell: React.FC<HubShellProps> = ({
  tabs, value, onChange, gold = false, landscapeLead, landscapeRight, children,
}) => {
  const desktop = useDesktop();
  const landscape = useLandscape();
  const insets = useSafeAreaInsets();
  const { accent } = useTheme();
  const activeColor = gold ? COLORS.gold : accent.primary;
  const barBg = gold ? COLORS.goldBg : desktop ? COLORS.bg : COLORS.navBg;
  // Phone: when the tabs run past the edge (História has five), the cut side
  // fades out, so it reads as "there is more" instead of a missing tab.
  const [bar, setBar] = useState({ view: 0, content: 0, x: 0 });
  const moreRight = bar.content - bar.view - bar.x > 4;
  const moreLeft = bar.x > 4;
  const borderColor = gold ? COLORS.goldLine : desktop ? COLORS.line : COLORS.navLine;

  return (
    <View style={{ flex: 1, minWidth: 0, backgroundColor: gold ? COLORS.goldBg : COLORS.bg }}>
      {desktop ? (
        <View
          style={{
            flexDirection: 'row',
            paddingHorizontal: PAGE_X,
            backgroundColor: barBg,
            borderBottomWidth: 1,
            borderBottomColor: borderColor,
          }}
        >
          {tabs.map((it) => {
            const on = it.id === value;
            return (
              <Hover
                key={it.id}
                onPress={() => onChange(it.id)}
                selected={on}
                accessibilityLabel={it.label}
                hoverStyle={{ backgroundColor: gold ? COLORS.goldPanel : COLORS.surface }}
                style={{
                  height: 48,
                  paddingHorizontal: 20,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 7,
                }}
              >
                <Text
                  style={{
                    fontFamily: FONT.cond700,
                    fontSize: 15,
                    letterSpacing: 1.2,
                    color: on ? (gold ? COLORS.gold : COLORS.text) : COLORS.dim,
                    textTransform: 'uppercase',
                  }}
                >
                  {it.label}
                </Text>
                {it.badge && it.badge > 0 ? (
                  <View
                    style={{
                      minWidth: 18,
                      height: 18,
                      borderRadius: 9,
                      paddingHorizontal: 5,
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: activeColor,
                    }}
                  >
                    <Text style={{ fontFamily: FONT.cond800, fontSize: 11, color: '#ffffff' }}>
                      {it.badge}
                    </Text>
                  </View>
                ) : it.dotColor ? (
                  <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: it.dotColor }} />
                ) : null}
                <View
                  style={{
                    position: 'absolute',
                    left: 0,
                    right: 0,
                    bottom: -1,
                    height: 3,
                    backgroundColor: on ? activeColor : 'transparent',
                  }}
                />
              </Hover>
            );
          })}
        </View>
      ) : landscape ? (
        <LandscapeTopBar
          backgroundColor={gold ? COLORS.goldBg : COLORS.bg}
          borderColor={gold ? COLORS.goldLine : COLORS.line}
          left={(
            <>
              {landscapeLead}
              <LandscapeTabs items={tabs} value={value} onChange={onChange} gold={gold} />
            </>
          )}
          right={landscapeRight}
        />
      ) : (
        <View
          style={{
            paddingTop: insets.top,
            backgroundColor: barBg,
            borderBottomWidth: 1,
            borderBottomColor: borderColor,
          }}
        >
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: 10, gap: 2, minWidth: '100%' }}
            onLayout={(e) => { const w = e.nativeEvent.layout.width; setBar((b) => (b.view === w ? b : { ...b, view: w })); }}
            onContentSizeChange={(w) => setBar((b) => (b.content === w ? b : { ...b, content: w }))}
            onScroll={(e) => { const x = e.nativeEvent.contentOffset.x; setBar((b) => ({ ...b, x })); }}
            scrollEventThrottle={32}
          >
            {tabs.map((it) => {
              const on = it.id === value;
              return (
                <Pressable
                  key={it.id}
                  accessibilityRole="tab"
                  accessibilityLabel={it.label}
                  aria-selected={on}
                  onPress={() => onChange(it.id)}
                  className="active:opacity-75"
                  style={{
                    flexGrow: 1,
                    height: 44,
                    paddingHorizontal: 12,
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 6,
                  }}
                >
                  <Text
                    numberOfLines={1}
                    style={{
                      fontFamily: FONT.cond700,
                      fontSize: 13.5,
                      letterSpacing: 1,
                      color: on ? (gold ? COLORS.gold : COLORS.text) : COLORS.dim,
                      textTransform: 'uppercase',
                    }}
                  >
                    {it.label}
                  </Text>
                  {it.badge && it.badge > 0 ? (
                    <View
                      style={{
                        minWidth: 16,
                        height: 16,
                        borderRadius: 8,
                        paddingHorizontal: 4,
                        alignItems: 'center',
                        justifyContent: 'center',
                        backgroundColor: activeColor,
                      }}
                    >
                      <Text style={{ fontFamily: FONT.cond800, fontSize: 10, color: '#ffffff' }}>
                        {it.badge}
                      </Text>
                    </View>
                  ) : it.dotColor ? (
                    <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: it.dotColor }} />
                  ) : null}
                  <View
                    style={{
                      position: 'absolute',
                      left: 10,
                      right: 10,
                      bottom: 0,
                      height: 3,
                      borderRadius: 2,
                      backgroundColor: on ? activeColor : 'transparent',
                    }}
                  />
                </Pressable>
              );
            })}
          </ScrollView>
          {moreLeft ? (
            <LinearGradient pointerEvents="none" colors={[barBg, withAlpha(barBg, 0)]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ position: 'absolute', left: 0, bottom: 0, height: 44, width: 36 }} />
          ) : null}
          {moreRight ? (
            <LinearGradient pointerEvents="none" colors={[withAlpha(barBg, 0), barBg]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ position: 'absolute', right: 0, bottom: 0, height: 44, width: 48 }} />
          ) : null}
        </View>
      )}

      <HubInsetContext.Provider value={true}>
        <View style={{ flex: 1, minHeight: 0, minWidth: 0 }}>{children}</View>
      </HubInsetContext.Provider>
    </View>
  );
};

export default HubShell;
