// App preferences that outlive any one career -- the light/dark mode, screen
// orientation lock, and which GM save slot was last played. Stored apart from
// the save (saveStorage's prefs file / localStorage key), read once at startup.

import type { ThemeMode } from '../src/theme/tokens';
import { readPrefs, writePrefs } from './saveStorage';

export type OrientationMode = 'auto' | 'portrait' | 'landscape';

interface Prefs {
  themeMode?: ThemeMode;
  orientationMode?: OrientationMode;
  /** The GM slot (1-3) the app opens on. */
  activeSlot?: number;
  /** First-time tips already dismissed (components/ScreenTip). */
  seenTips?: string[];
  /** Minha Carreira manual timing on moments; defaults to enabled. */
  momentTiming?: boolean;
}

const load = (): Prefs => {
  try {
    const text = readPrefs();
    return text ? (JSON.parse(text) as Prefs) : {};
  } catch {
    return {};
  }
};

export const loadThemeMode = (): ThemeMode => (load().themeMode === 'light' ? 'light' : 'dark');

export const saveThemeMode = (mode: ThemeMode): void => {
  writePrefs(JSON.stringify({ ...load(), themeMode: mode }));
};

export const loadOrientationMode = (): OrientationMode => {
  const mode = load().orientationMode;
  return mode === 'portrait' || mode === 'landscape' ? mode : 'auto';
};

export const saveOrientationMode = (mode: OrientationMode): void => {
  writePrefs(JSON.stringify({ ...load(), orientationMode: mode }));
};

export const loadActiveSlot = (): number => {
  const n = load().activeSlot;
  return n === 2 || n === 3 ? n : 1;
};

export const saveActiveSlot = (slot: number): void => {
  writePrefs(JSON.stringify({ ...load(), activeSlot: slot }));
};

export const hasSeenTip = (id: string): boolean => (load().seenTips ?? []).includes(id);

export const markTipSeen = (id: string): void => {
  const prefs = load();
  const seen = new Set(prefs.seenTips ?? []);
  seen.add(id);
  writePrefs(JSON.stringify({ ...prefs, seenTips: [...seen] }));
};

export const loadMomentTiming = (): boolean => load().momentTiming !== false;

export const saveMomentTiming = (enabled: boolean): void => {
  writePrefs(JSON.stringify({ ...load(), momentTiming: enabled }));
};
