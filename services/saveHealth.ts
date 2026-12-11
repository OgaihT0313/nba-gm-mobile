// Whether the game is managing to save. A failed write used to be only a
// console.warn: in the browser, once a long career (1.3 MB after 12 seasons,
// three slots plus Minha Carreira) filled localStorage's ~5 MB, every save
// failed and the player kept playing, sure the progress was kept, until the
// next visit opened the save from hours before.
//
// The save writers (saveService, career/careerSave) report each write here;
// the screen (components/SaveProblemBar) listens and shows a warning that
// stays up while saves are failing.

export type SaveProblemKind = 'full' | 'blocked' | 'other';

export interface SaveProblem {
  kind: SaveProblemKind;
  /** Size of the write that failed, bytes. */
  bytes: number;
  /** Which save: a GM slot (1-3) or 'career'. */
  slot: number | 'career';
}

/** What went wrong, from the error the storage threw. */
export const kindOf = (e: unknown): SaveProblemKind => {
  const err = e as { name?: string; code?: number; message?: string } | null;
  const name = err?.name ?? '';
  const message = (err?.message ?? '').toLowerCase();
  // Browsers name it differently: QuotaExceededError (code 22), Firefox's
  // NS_ERROR_DOM_QUOTA_REACHED (1014); the phone reports a full disk in words.
  if (name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED' || err?.code === 22 || err?.code === 1014
    || /quota|no space|disk full|enospc/.test(message)) return 'full';
  // Private windows and blocked site data refuse any access.
  if (name === 'SecurityError' || /denied|security|not allowed/.test(message)) return 'blocked';
  return 'other';
};

// One entry per save that is failing: a GM slot that saves fine must not clear
// the warning about Minha Carreira, nor the other way round.
const failing = new Map<SaveProblem['slot'], SaveProblem>();
const listeners = new Set<(p: SaveProblem | null) => void>();

/** The problem to show: the first save still failing, or null when every write goes through. */
export const saveProblem = (): SaveProblem | null => failing.values().next().value ?? null;

/** The save writers call this after each write of `slot`: the problem, or null when it went through. */
export const reportSave = (slot: SaveProblem['slot'], problem: SaveProblem | null): void => {
  const before = failing.get(slot);
  if (!problem && !before) return;
  if (problem && before && problem.kind === before.kind) {
    failing.set(slot, problem);
    return;
  }
  if (problem) failing.set(slot, problem); else failing.delete(slot);
  const shown = saveProblem();
  listeners.forEach((fn) => fn(shown));
};

/** Called on every change (a problem starts, changes, or clears). Returns the unsubscribe. */
export const onSaveProblem = (fn: (p: SaveProblem | null) => void): (() => void) => {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
};

/** The warning, in the player's words. */
export const describeSaveProblem = (p: SaveProblem): { title: string; detail: string } => {
  const mb = (p.bytes / 1e6).toFixed(1);
  const which = p.slot === 'career' ? 'A carreira' : `O jogo ${p.slot}`;
  if (p.kind === 'full') return {
    title: `${which} não está sendo salvo: falta espaço`,
    detail: `O save tem ${mb} MB e o armazenamento deste navegador encheu. Apague um jogo que você não usa na tela inicial para liberar espaço.`,
  };
  if (p.kind === 'blocked') return {
    title: `${which} não está sendo salvo`,
    detail: 'O navegador bloqueou o armazenamento (janela anônima ou dados de site bloqueados). O progresso some ao fechar a página.',
  };
  return {
    title: `${which} não está sendo salvo`,
    detail: 'A gravação falhou. O jogo tenta de novo a cada mudança; se o aviso continuar, o progresso desde então não está guardado.',
  };
};
