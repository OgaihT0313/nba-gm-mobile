import React, { createContext, useContext, useLayoutEffect } from 'react';
import { Platform, View } from 'react-native';
import { vars } from 'nativewind';
import { getTeamAccent, darkenHex } from '../../constants';
import { COLORS } from './tokens';

// Per-team dynamic theming, ported from the web app's `--accent` CSS custom
// properties. NativeWind's `vars()` injects the same custom properties via a
// wrapping <View>, so any `bg-accent` / `text-accent` / `border-accent` class
// resolves to the current team color. `accent` is also exposed on the context
// as concrete strings for the few spots that need a real value (e.g. SVG icon
// stroke, which can't read a CSS variable).

interface ThemeContextValue {
  teamId: string | null;
  accent: { primary: string; secondary: string; dark: string };
}

const DEFAULT: ThemeContextValue = {
  teamId: null,
  accent: { primary: '#38bdf8', secondary: '#0284c7', dark: '#0284c7' },
};

const ThemeContext = createContext<ThemeContextValue>(DEFAULT);

export const useTheme = () => useContext(ThemeContext);

export const ThemeProvider: React.FC<{ teamId: string | null; children: React.ReactNode }> = ({ teamId, children }) => {
  const a = getTeamAccent(teamId);
  const accent = { primary: a.primary, secondary: a.secondary, dark: darkenHex(a.primary) };

  const varMap: Record<string, string> = {
    '--accent': accent.primary,
    '--accent-dark': accent.dark,
    '--accent-secondary': accent.secondary,
    // The surface ramp the tailwind classes (bg-ink, bg-panel...) read; COLORS
    // is the live palette, so these follow the light/dark mode.
    '--c-ink': COLORS.bg,
    '--c-panel': COLORS.panel,
    '--c-line': COLORS.line,
    '--c-sunken': COLORS.sunken,
    '--c-ghost': COLORS.ghost,
    '--c-cta': COLORS.cta,
    '--c-text': COLORS.text,
    '--c-text-soft': COLORS.textSoft,
    '--c-dim': COLORS.dim,
  };
  const themeVars = vars(varMap);

  // On the web a <Modal> renders in a portal at the end of <body>, outside the
  // <View> below, so every class color inside it (text-fg, bg-panel...) read an
  // unset variable: names came out black on the dark sheet. Mirroring the same
  // values on <html> gives portals something to inherit. Native needs nothing:
  // NativeWind passes vars() through React context, which a Modal keeps.
  const varKey = JSON.stringify(varMap);
  useLayoutEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const root = document.documentElement.style;
    for (const [name, value] of Object.entries(JSON.parse(varKey) as Record<string, string>)) {
      root.setProperty(name, value);
    }
  }, [varKey]);

  return (
    <ThemeContext.Provider value={{ teamId, accent }}>
      <View style={[{ flex: 1 }, themeVars]}>{children}</View>
    </ThemeContext.Provider>
  );
};
