// Minha Carreira's own save, apart from the GM's (saveStorage slot 'career'):
// one slot, the whole CareerState as JSON with a format version, written the
// same way the GM's is -- through a temp file on the phone, never two at once.
import { readSave, writeSave, removeSave, hasSave } from '../saveStorage';
import type { CareerState } from './careerTypes';
import { ensureStaff } from '../staffService';
import { repairSalaries } from '../draftService';
import { reportSave, kindOf } from '../saveHealth';

const VERSION = 1;

export const loadCareer = (): CareerState | null => {
  const text = readSave('career');
  if (!text) return null;
  try {
    const file = JSON.parse(text) as { version: number; career: CareerState };
    if (file.version !== VERSION || !file.career?.league || !file.career.meId) return null;
    // A league from before the staff came to Minha Carreira (PLANO-STAFF fase 3)
    // gets an average one, so nothing changes mid-season; the summers vary it.
    return { ...file.career, league: repairSalaries(ensureStaff(file.career.league)) };
  } catch (e) {
    console.warn('[carreira] save ilegível', e);
    return null;
  }
};

/** There is a career file, but it can't be opened (broken, or from a newer build). */
export const careerUnreadable = (): boolean => hasSave('career') && !loadCareer();

let writing = false;
let queued: CareerState | null = null;
let generation = 0;

const flush = async () => {
  writing = true;
  while (queued) {
    const career = queued;
    queued = null;
    const gen = generation;
    let text = '';
    try {
      text = JSON.stringify({ version: VERSION, savedAt: new Date().toISOString(), career });
      await writeSave(text, 'career');
      if (gen !== generation) removeSave('career');
      reportSave('career', null);
    } catch (e) {
      console.warn('[carreira] gravação falhou', e);
      reportSave('career', { kind: kindOf(e), bytes: text.length, slot: 'career' });
    }
  }
  writing = false;
};

export const saveCareer = (career: CareerState): void => {
  queued = career;
  if (!writing) flush();
};

export const deleteCareer = (): void => {
  queued = null;
  generation++;
  removeSave('career');
  reportSave('career', null);
};
