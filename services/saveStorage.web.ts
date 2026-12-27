// Web build of saveStorage.ts: the career goes to localStorage, ~5 MB per
// origin. A first season is ~0.5 MB of JSON, but a save grows with every
// retired player (1.3 MB after 12 seasons), and three slots plus Minha
// Carreira can fill it. Private windows and blocked site data make every call
// throw. Reads and removes are guarded here; a failed write throws to its
// caller, which reports it (services/saveHealth) so the player is told.
// 'save', 'save-2', 'save-3' are the GM's three (the first keeps the original
// key), 'career' is Minha Carreira's.
export type SaveSlot = 'save' | 'save-2' | 'save-3' | 'career';
const keyOf = (slot: SaveSlot) => `nba-manager-${slot}`;

export const readSave = (slot: SaveSlot = 'save'): string | null => {
  try {
    return window.localStorage.getItem(keyOf(slot));
  } catch (e) {
    console.warn('[save] leitura falhou', e);
    return null;
  }
};

/** Something is stored, readable or not: what tells a broken save from an empty slot. */
export const hasSave = (slot: SaveSlot = 'save'): boolean => {
  try {
    return window.localStorage.getItem(keyOf(slot)) !== null;
  } catch {
    return false;
  }
};

export const writeSave = async (text: string, slot: SaveSlot = 'save'): Promise<void> => {
  window.localStorage.setItem(keyOf(slot), text);
};

export const removeSave = (slot: SaveSlot = 'save'): void => {
  try {
    window.localStorage.removeItem(keyOf(slot));
  } catch (e) {
    console.warn('[save] remoção falhou', e);
  }
};

// Small preferences (the light/dark mode), apart from the career.
const PREFS_KEY = 'nba-manager-prefs';

export const readPrefs = (): string | null => {
  try {
    return window.localStorage.getItem(PREFS_KEY);
  } catch {
    return null;
  }
};

export const writePrefs = (text: string): void => {
  try {
    window.localStorage.setItem(PREFS_KEY, text);
  } catch (e) {
    console.warn('[prefs] gravação falhou', e);
  }
};
