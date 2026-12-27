// The career screens' shared pieces, in the app's "Transmissão" language:
// flat panels, condensed caps, one light CTA. Kept here so the career screens
// read as one family without touching the GM's components.
import React from 'react';
import { View, Text, Pressable, ScrollView, StyleProp, ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Svg, Path, Circle, Rect } from 'react-native-svg';

import { COLORS, FONT, LAYOUT, SPACE, TYPE } from '../../src/theme/tokens';
import { Panel, HeroTitle, BodyText, CtaButton, GhostButton, ContextBar, Dock } from '../../components/ui/kit';
import { useDesktop } from '../../components/desktop/useDesktop';

/**
 * Set by CareerHub when it draws the bar on top (phone) or the side rail (PC):
 * pages under it then skip the status-bar inset and widen on a PC.
 */
export const CareerChrome = React.createContext<{ framed: boolean }>({ framed: false });

/**
 * A scrolling page: the context bar on top (back on the left, as in the GM),
 * content in a column, the main action docked at the bottom.
 */
export const Page: React.FC<{
  children: React.ReactNode;
  dock?: React.ReactNode;
  band?: { color: string; height: number };
  /** The page's own context bar, for screens outside the hub. */
  header?: { title: string; eyebrow?: string; onBack?: () => void; backA11y?: string };
}> = ({ children, dock, band, header }) => {
  const insets = useSafeAreaInsets();
  const desktop = useDesktop();
  const { framed } = React.useContext(CareerChrome);
  const top = framed || header ? 0 : insets.top;
  return (
    <View style={{ flex: 1, backgroundColor: COLORS.bg }}>
      {header ? (
        <View style={{ paddingTop: insets.top, backgroundColor: COLORS.bg }}>
          <ContextBar title={header.title} eyebrow={header.eyebrow} onBack={header.onBack} backA11y={header.backA11y} />
        </View>
      ) : null}
      <View style={{ flex: 1 }}>
        {band ? <View style={{ position: 'absolute', left: 0, right: 0, top: 0, height: band.height + top, backgroundColor: band.color }} /> : null}
        <ScrollView
          contentContainerStyle={{
            paddingTop: top + SPACE.md, paddingHorizontal: LAYOUT.gutter, paddingBottom: SPACE.xl, gap: LAYOUT.cardGap,
            width: '100%', maxWidth: desktop && framed ? 880 : 640, alignSelf: 'center',
          }}
          showsVerticalScrollIndicator={false}
        >
          {children}
        </ScrollView>
      </View>
      {dock ? (
        <Dock>
          <View style={{ width: '100%', maxWidth: desktop && framed ? 848 : 608, alignSelf: 'center' }}>{dock}</View>
        </Dock>
      ) : null}
    </View>
  );
};

// Label, Title, Body, Box, Cta and Ghost are the GM kit's pieces under the
// names the career screens already use (layout pass, 2026-12): one kit, so a
// fix to a button or a card lands in both modes at once.
export const Label: React.FC<{ children: React.ReactNode; color?: string; style?: StyleProp<any> }> = ({ children, color = COLORS.muted, style }) => (
  <Text style={[TYPE.label, { fontSize: 13, lineHeight: 15, color }, style]}>{children}</Text>
);

export const Title: React.FC<{ children: React.ReactNode; size?: number; color?: string }> = ({ children, size = 30, color = COLORS.text }) => (
  <HeroTitle size={size} color={color}>{children}</HeroTitle>
);

export const Body: React.FC<{ children: React.ReactNode; color?: string; size?: number }> = ({ children, color = COLORS.muted, size = 13.5 }) => (
  <BodyText size={size} color={color}>{children}</BodyText>
);

export const Box: React.FC<{ children: React.ReactNode; style?: StyleProp<ViewStyle>; highlight?: string }> = ({ children, style, highlight }) => (
  <Panel highlight={highlight} style={[{ gap: SPACE.xs }, style]}>{children}</Panel>
);

/**
 * A choice among several. Picked = outlined with a check, never the light
 * fill: that is the main button's look, and a picked option read as one.
 */
export const Option: React.FC<{
  label: string;
  sub?: string;
  active: boolean;
  onPress: () => void;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}> = ({ label, sub, active, onPress, disabled, style }) => (
  <Pressable
    accessibilityRole="button"
    accessibilityLabel={label}
    aria-selected={active}
    onPress={disabled ? undefined : onPress}
    className="active:opacity-75"
    style={[{
      minHeight: LAYOUT.touch, flexDirection: 'row', alignItems: 'center', gap: SPACE.sm,
      paddingVertical: sub ? 10 : 9, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1.5,
      borderColor: active ? COLORS.text : 'transparent',
      backgroundColor: active ? COLORS.surface2 : COLORS.sunken, opacity: disabled ? 0.45 : 1,
    }, style]}
  >
    <View style={{ flex: 1, minWidth: 0 }}>
      <Text style={{ fontFamily: FONT.cond800, fontSize: 15.5, letterSpacing: 0.4, color: COLORS.text, textTransform: 'uppercase' }}>{label}</Text>
      {sub ? <Text style={{ fontFamily: FONT.body500, fontSize: 13, lineHeight: 18, marginTop: 2, color: COLORS.muted }}>{sub}</Text> : null}
    </View>
    {active ? <Text style={{ fontFamily: FONT.cond800, fontSize: 16, color: COLORS.text }}>✓</Text> : null}
  </Pressable>
);

/** - value + */
export const Stepper: React.FC<{ value: string; onMinus: () => void; onPlus: () => void; label: string }> = ({ value, onMinus, onPlus, label }) => (
  <View className="flex-row items-center" style={{ gap: 10 }}>
    <Pressable accessibilityRole="button" accessibilityLabel={`Diminuir ${label}`} onPress={onMinus} className="active:opacity-70"
      style={{ width: 44, height: 44, borderRadius: 10, backgroundColor: COLORS.sunken, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ fontFamily: FONT.cond800, fontSize: 22, color: COLORS.text }}>−</Text>
    </Pressable>
    <Text style={{ flex: 1, textAlign: 'center', fontFamily: FONT.cond800, fontSize: 24, color: COLORS.text }}>{value}</Text>
    <Pressable accessibilityRole="button" accessibilityLabel={`Aumentar ${label}`} onPress={onPlus} className="active:opacity-70"
      style={{ width: 44, height: 44, borderRadius: 10, backgroundColor: COLORS.sunken, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ fontFamily: FONT.cond800, fontSize: 22, color: COLORS.text }}>+</Text>
    </Pressable>
  </View>
);

/** A horizontal bar with its number. `min` defaults to 40 (attributes); pass 0 for 0-100 scales. */
export const Bar: React.FC<{ label: string; value: number; min?: number; max?: number; color?: string; right?: React.ReactNode }> = ({
  label, value, min = 40, max = 99, color = COLORS.text, right,
}) => (
  <View className="flex-row items-center" style={{ gap: 10 }}>
    <Text style={{ width: 104, fontFamily: FONT.cond700, fontSize: 13, letterSpacing: 0.6, color: COLORS.textSoft, textTransform: 'uppercase' }} numberOfLines={1}>{label}</Text>
    <View style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: COLORS.sunken, overflow: 'hidden' }}>
      <View style={{ width: `${Math.max(0, Math.min(1, (value - min) / Math.max(1, max - min))) * 100}%`, height: '100%', backgroundColor: color }} />
    </View>
    <Text style={{ width: 26, textAlign: 'right', fontFamily: FONT.cond800, fontSize: 15, color: COLORS.text }}>{Math.round(value)}</Text>
    {right}
  </View>
);

/** The career's bottom tabs. */
export const Tabs = <T extends string>({ tabs, active, onChange, accent }: {
  tabs: { id: T; label: string; dot?: boolean; a11yLabel?: string }[];
  active: T;
  onChange: (id: T) => void;
  accent: string;
}) => {
  const insets = useSafeAreaInsets();
  return (
    <View className="flex-row" style={{ minHeight: LAYOUT.nav, backgroundColor: COLORS.navBg, borderTopWidth: 1, borderTopColor: COLORS.navLine, paddingTop: 6, paddingBottom: 6 + Math.max(0, insets.bottom - 8) }}>
      {tabs.map((t) => {
        const on = t.id === active;
        return (
          <Pressable key={t.id} accessibilityRole="tab" accessibilityLabel={t.a11yLabel ?? t.label} accessibilityState={{ selected: on }} aria-selected={on} onPress={() => onChange(t.id)} className="flex-1 items-center active:opacity-70" style={{ gap: 7, paddingVertical: 4 }}>
            <View style={{ width: 20, height: 3, borderRadius: 2, backgroundColor: on ? accent : 'transparent' }} />
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Text style={[TYPE.label, { fontSize: 13, lineHeight: 15, color: on ? COLORS.text : COLORS.dim }]}>{t.label}</Text>
              {t.dot ? <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: COLORS.warn }} /> : null}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
};

/** A light, full-width button. The kit's CtaButton adds the "›" itself. */
export const Cta: React.FC<{ label: string; sub?: string; onPress: () => void; disabled?: boolean; tint?: string }> = ({ label, sub, onPress, disabled, tint }) => (
  <CtaButton label={label} sub={sub?.replace(/\s*›$/, '')} onPress={onPress} disabled={disabled} tint={tint} />
);

/** An outlined secondary button. */
export const Ghost: React.FC<{ label: string; onPress: () => void; disabled?: boolean; style?: StyleProp<ViewStyle> }> = ({ label, onPress, disabled, style }) => (
  <GhostButton label={label} onPress={onPress} disabled={disabled} style={style} />
);

/** Feet-inches for a height in cm (the NBA's own unit), with the cm. */
export const heightLabel = (cm: number) => {
  const inches = Math.round(cm / 2.54);
  return `${Math.floor(inches / 12)}'${inches % 12}" · ${cm} cm`;
};

export type CareerIconName = 'hoje' | 'evolucao' | 'liga' | 'time' | 'vida' | 'legado';

const TROPHY_PATH = (
  <>
    <Path d="M7 4h10v4.5a5 5 0 0 1-10 0V4z" />
    <Path d="M7 5.5H4.8a1.8 1.8 0 0 0 0 3.6H7M17 5.5h2.2a1.8 1.8 0 0 1 0 3.6H17" />
    <Path d="M12 13.5V17" />
    <Path d="M8.5 20.5c0-1.6 1.1-3.5 3.5-3.5s3.5 1.9 3.5 3.5z" />
  </>
);

const CAREER_ICON_PATHS: Record<CareerIconName, React.ReactNode> = {
  hoje: <><Rect x="4" y="5" width="16" height="15" rx="2" /><Path d="M4 9.5h16M8 3v4M16 3v4" /></>,
  evolucao: <Path d="M13 2.5 5 13h6l-1 8.5L19 11h-6l0-8.5z" />,
  liga: TROPHY_PATH,
  time: TROPHY_PATH,
  vida: <><Circle cx="9" cy="8.5" r="3.2" /><Path d="M3.5 19.5c.4-3.1 2.5-5 5.5-5s5.1 1.9 5.5 5" /><Circle cx="16.5" cy="9.5" r="2.4" /><Path d="M16.5 14.5c2.1 0 3.7 1.3 4 3.8" /></>,
  legado: <><Path d="M6.5 4h11v16.5L12 16.5l-5.5 4V4z" /><Path d="M10 8.5h4" /></>,
};

/** Line icons for Minha Carreira's navigation rail (local to Career, GM untouched). */
export const CareerIcon: React.FC<{ name: CareerIconName; size?: number; color?: string; strokeWidth?: number }> = ({
  name,
  size = 21,
  color = COLORS.textSoft,
  strokeWidth = 1.9,
}) => (
  <Svg
    viewBox="0 0 24 24"
    width={size}
    height={size}
    fill="none"
    stroke={color}
    strokeWidth={strokeWidth}
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    {CAREER_ICON_PATHS[name]}
  </Svg>
);
