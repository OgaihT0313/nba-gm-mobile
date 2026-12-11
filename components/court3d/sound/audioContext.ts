// The phone's Web Audio implementation (react-native-audio-api, Software
// Mansion). The web build resolves audioContext.web.ts instead.
import { AudioContext } from 'react-native-audio-api';

export const createAudioContext = (): any => new AudioContext();
