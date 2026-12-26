// Applies the player's screen orientation lock on native via
// expo-screen-orientation. No-op on web; failures never throw.
import { Platform } from 'react-native';
import * as ScreenOrientation from 'expo-screen-orientation';

import type { OrientationMode } from './prefsService';

let queue: Promise<void> = Promise.resolve();
let latestSeq = 0;
let warned = false;

const applyNative = (mode: OrientationMode): Promise<void> => {
  if (mode === 'portrait') {
    return ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP);
  }
  if (mode === 'landscape') {
    return ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE);
  }
  return ScreenOrientation.unlockAsync();
};

/** Applies the chosen orientation lock; rapid calls coalesce to the latest choice. */
export const applyOrientationMode = (mode: OrientationMode): Promise<void> => {
  if (Platform.OS === 'web') return Promise.resolve();
  const seq = ++latestSeq;
  queue = queue.then(async () => {
    if (seq !== latestSeq) return;
    try {
      await applyNative(mode);
    } catch (e) {
      if (!warned) {
        warned = true;
        console.warn('[orientation] failed to apply lock', e);
      }
    }
  });
  return queue;
};
