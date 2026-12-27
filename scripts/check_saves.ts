// The save files themselves (services/saveService, services/career/careerSave)
// on a fake disk that takes its time to write:
//   - deleting one slot while another is being written leaves the other alone;
//   - a slot deleted during its own write stays deleted;
//   - a broken file, or one from a newer build, is not an empty slot;
//   - salaries below zero from older saves are repaired on load.
//
//   npm run check -- saves
import './harness';
import { createSeason } from '../services/seasonLifecycle';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
declare const require: any;
declare const setTimeout: (fn: () => void, ms: number) => unknown;

const WRITE_MS = 30;
const disk = new Map<string, string>();
const wait = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });
const fake = {
  readSave: (slot: string) => disk.get(slot) ?? null,
  hasSave: (slot: string) => disk.has(slot),
  writeSave: async (text: string, slot: string) => { await wait(WRITE_MS); disk.set(slot, text); },
  removeSave: (slot: string) => { disk.delete(slot); },
  readPrefs: () => null,
  writePrefs: () => {},
};
// The real storage needs expo-file-system, which only exists on the phone.
const Module = require('module');
const realLoad = Module._load;
Module._load = (id: string, ...rest: unknown[]) => (id.endsWith('/saveStorage') ? fake : realLoad(id, ...rest));
const saves = require('../services/saveService') as typeof import('../services/saveService');
const careers = require('../services/career/careerSave') as typeof import('../services/career/careerSave');

let failures = 0;
const check = (label: string, ok: boolean, detail = '') => {
  if (!ok) { failures++; console.log(`  FAIL ${label} ${detail}`); } else console.log(`  ok   ${label}`);
};

const main = async () => {
  const season = createSeason('bos');

  console.log('Apagar durante a gravação');
  saves.saveGame(season, 2);
  await wait(WRITE_MS * 3);
  saves.saveGame(season, 1);
  await wait(5);
  saves.deleteSave(2);
  await wait(WRITE_MS * 3);
  check('o jogo 1, que estava gravando, continua', disk.has('save'));
  check('o jogo 2 foi apagado', !disk.has('save-2'));
  saves.saveGame(season, 3);
  await wait(5);
  saves.deleteSave(3);
  await wait(WRITE_MS * 3);
  check('apagado durante a própria gravação não volta', !disk.has('save-3'));

  console.log('Arquivo que não abre');
  disk.set('save-2', disk.get('save')!.slice(0, 5000));
  disk.set('save-3', JSON.stringify({ version: saves.SAVE_VERSION + 1, season }));
  const cards = saves.listSaves();
  check('o jogo bom aparece', !!cards[0].summary && cards[0].trouble === null);
  check('cortado: danificado, não vazio', !cards[1].summary && cards[1].trouble === 'damaged', `${cards[1].trouble}`);
  check('versão mais nova: avisado, não vazio', !cards[2].summary && cards[2].trouble === 'newer', `${cards[2].trouble}`);
  check('olhar não apaga o arquivo', disk.has('save-2') && disk.has('save-3'));
  saves.deleteSave(2);
  check('vazio de verdade é vazio', saves.listSaves()[1].trouble === null);
  disk.set('save-2', '');
  check('arquivo em branco também é danificado', saves.listSaves()[1].trouble === 'damaged');
  check('sem carreira, sem aviso', !careers.careerUnreadable());
  disk.set('career', '{"version":1,"career":{"mei');
  check('carreira cortada é avisada', careers.careerUnreadable() && careers.loadCareer() === null);

  console.log('Salário negativo de saves antigos');
  const id = season.teams[0].roster[0];
  disk.set('save', JSON.stringify({ version: 1, season: { ...season, players: { ...season.players, [id]: { ...season.players[id], salary: -4_270_000, nextSalary: -1 } } } }));
  const fixed = saves.loadGame(1)!.players[id];
  check('volta ao mínimo da liga', fixed.salary > 0 && fixed.nextSalary! > 0, `${fixed.salary}`);

  console.log(failures ? `\n${failures} falha(s).` : '\nSem falhas.');
};
void main();
