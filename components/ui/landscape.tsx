import React from 'react';
import { View, Text, Pressable, ScrollView, StyleProp, ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { COLORS, FONT, onAccent, visibleTeamColor } from '../../src/theme/tokens';
import { useTheme } from '../../src/theme/ThemeProvider';

/** Height of the landscape top bar (excluding any status bar inset). */
export const LANDSCAPE_TOP_BAR_HEIGHT = 46;
/** Height of the tab buttons inside the landscape top bar. */
export const LANDSCAPE_TAB_HEIGHT = 44;

export interface LandscapeTabItem {
  id: string;
  label: string;
  badge?: number;
  dotColor?: string;
}

/**
 * Single-row 46dp top bar shared by landscape screens and hubs. Left slot holds
 * navigation/tabs/title, right slot holds status or the primary bar action.
 */
export const LandscapeTopBar: React.FC<{
  left: React.ReactNode;
  right?: React.ReactNode;
  /** Respects top safe-area inset when rendered outside a HubShell. */
  includeTopInset?: boolean;
  backgroundColor?: string;
  borderColor?: string;
  style?: StyleProp<ViewStyle>;
}> = ({
  left,
  right,
  includeTopInset = true,
  backgroundColor = COLORS.bg,
  borderColor = COLORS.line,
  style,
}) => {
  const insets = useSafeAreaInsets();
  const topInset = includeTopInset ? insets.top : 0;

  return (
    <View
      style={[
        {
          paddingTop: topInset,
          backgroundColor,
          borderBottomWidth: 1,
          borderBottomColor: borderColor,
          flexShrink: 0,
        },
        style,
      ]}
    >
      <View
        style={{
          height: LANDSCAPE_TOP_BAR_HEIGHT,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          paddingLeft: 14,
          paddingRight: 16,
        }}
      >
        <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {left}
        </View>
        {right ? (
          <View style={{ flexShrink: 0, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            {right}
          </View>
        ) : null}
      </View>
    </View>
  );
};

/**
 * 44dp inline tab strip designed to live inside LandscapeTopBar. Scrolls
 * horizontally on narrow phones (640dp) so tabs never clip or squeeze actions.
 */
export const LandscapeTabs: React.FC<{
  items: LandscapeTabItem[];
  value: string;
  onChange: (id: string) => void;
  gold?: boolean;
  style?: StyleProp<ViewStyle>;
}> = ({ items, value, onChange, gold = false, style }) => {
  const { accent } = useTheme();
  const activeColor = gold ? COLORS.gold : visibleTeamColor(accent.primary, accent.secondary);

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={[{ flexGrow: 0, flexShrink: 1 }, style]}
      contentContainerStyle={{ flexDirection: 'row', alignItems: 'center' }}
    >
      {items.map((it) => {
        const active = it.id === value;
        return (
          <Pressable
            key={it.id}
            accessibilityRole="tab"
            accessibilityLabel={it.label}
            aria-selected={active}
            onPress={() => onChange(it.id)}
            className="active:opacity-75"
            style={{
              height: LANDSCAPE_TAB_HEIGHT,
              paddingHorizontal: 11,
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
                fontSize: 15,
                letterSpacing: 0.8,
                textTransform: 'uppercase',
                color: active ? (gold ? COLORS.gold : COLORS.text) : COLORS.muted,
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
                <Text style={{ fontFamily: FONT.cond800, fontSize: 12, lineHeight: 13, color: onAccent(activeColor) }}>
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
                bottom: 0,
                height: 3,
                backgroundColor: active ? activeColor : 'transparent',
              }}
            />
          </Pressable>
        );
      })}
    </ScrollView>
  );
};

/**
 * Full-height landscape frame without page scrolling. Holds a top bar and a
 * LandscapeColumns body whose individual columns manage their own scroll.
 */
export const LandscapeFrame: React.FC<{
  topBar?: React.ReactNode;
  backgroundColor?: string;
  children: React.ReactNode;
}> = ({ topBar, backgroundColor = COLORS.bg, children }) => (
  <View style={{ flex: 1, minWidth: 0, minHeight: 0, backgroundColor }}>
    {topBar}
    {children}
  </View>
);

/**
 * Side-by-side column container matching the approved 832x384 layout padding
 * (10 top, 16 right, max(14, insets.bottom) bottom, 14 left; 12 gap).
 * Right safe inset is owned once by App.tsx's SafeAreaView.
 */
export const LandscapeColumns: React.FC<{
  children: React.ReactNode;
  gap?: number;
  style?: StyleProp<ViewStyle>;
}> = ({ children, gap = 12, style }) => {
  const insets = useSafeAreaInsets();
  return (
    <View
      style={[
        {
          flex: 1,
          minHeight: 0,
          minWidth: 0,
          flexDirection: 'row',
          gap,
          paddingTop: 10,
          paddingLeft: 14,
          paddingRight: 16,
          paddingBottom: Math.max(14, insets.bottom),
        },
        style,
      ]}
    >
      {children}
    </View>
  );
};

/** Non-scrolling flex or fixed-width column inside LandscapeColumns. */
export const LandscapeCol: React.FC<{
  children: React.ReactNode;
  flex?: number;
  width?: number;
  gap?: number;
  style?: StyleProp<ViewStyle>;
}> = ({ children, flex = 1, width, gap = 10, style }) => (
  <View
    style={[
      width !== undefined
        ? { width, flexShrink: 0, minHeight: 0 }
        : { flex, minWidth: 0, minHeight: 0 },
      { gap },
      style,
    ]}
  >
    {children}
  </View>
);

/** Independently scrolling column inside LandscapeColumns. */
export const LandscapeScrollCol: React.FC<{
  children: React.ReactNode;
  flex?: number;
  width?: number;
  gap?: number;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
}> = ({ children, flex = 1, width, gap = 10, style, contentStyle }) => (
  <ScrollView
    style={[
      width !== undefined
        // Override React Native ScrollView's default flexGrow: 1 so fixed-width columns never expand.
        ? { width, flexGrow: 0, flexShrink: 0, minHeight: 0 }
        : { flex, minWidth: 0, minHeight: 0 },
      style,
    ]}
    contentContainerStyle={[{ gap }, contentStyle]}
    showsVerticalScrollIndicator={false}
  >
    {children}
  </ScrollView>
);
