import { useWindowDimensions } from 'react-native';

import { useDesktop } from '../desktop/useDesktop';

/** Phone-sized landscape ceiling; taller viewports stay on portrait or PC. */
export const LANDSCAPE_MAX_HEIGHT = 500;

/**
 * True when the app is running in phone landscape: not the web desktop layout,
 * wider than tall, and shorter than 500 layout units.
 */
export const useLandscape = (): boolean => {
  const desktop = useDesktop();
  const { width, height } = useWindowDimensions();
  return !desktop && width > height && height < LANDSCAPE_MAX_HEIGHT;
};
