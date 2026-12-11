// The "not being saved" warning (services/saveHealth): the storage errors it
// recognizes, and that one save's success never clears another's failure.
//
//   npm run check -- save_health
import './harness';
import { kindOf, reportSave, saveProblem, onSaveProblem, describeSaveProblem } from '../services/saveHealth';

let failures = 0;
const check = (label: string, ok: boolean, detail = '') => {
  if (!ok) { failures++; console.log(`  FAIL ${label} ${detail}`); } else console.log(`  ok   ${label}`);
};

console.log('Erros do armazenamento');
check('Chrome/Safari: QuotaExceededError e espaco', kindOf({ name: 'QuotaExceededError', code: 22 }) === 'full');
check('Firefox: NS_ERROR_DOM_QUOTA_REACHED e espaco', kindOf({ name: 'NS_ERROR_DOM_QUOTA_REACHED', code: 1014 }) === 'full');
check('celular: disco cheio e espaco', kindOf(new Error('ENOSPC: no space left on device')) === 'full');
check('janela anonima: SecurityError e bloqueio', kindOf({ name: 'SecurityError' }) === 'blocked');
check('qualquer outro erro e "outro"', kindOf(new Error('boom')) === 'other' && kindOf(null) === 'other');

console.log('Quem mostra e quem apaga o aviso');
const seen: (string | null)[] = [];
const off = onSaveProblem((p) => seen.push(p ? `${p.slot}:${p.kind}` : null));
check('sem falha, sem aviso', saveProblem() === null);
reportSave(1, null);
check('um save que deu certo nao avisa ninguem', seen.length === 0);
reportSave(2, { kind: 'full', bytes: 1_300_000, slot: 2 });
check('a falha aparece', saveProblem()?.slot === 2 && seen.join() === '2:full');
reportSave(2, { kind: 'full', bytes: 1_310_000, slot: 2 });
check('a mesma falha de novo nao repete o aviso', seen.length === 1);
reportSave('career', { kind: 'full', bytes: 400_000, slot: 'career' });
reportSave(2, null);
check('o jogo 2 voltou a salvar, mas a carreira continua falhando', saveProblem()?.slot === 'career');
reportSave(1, null);
check('outro save que da certo nao apaga o aviso da carreira', saveProblem()?.slot === 'career');
reportSave('career', null);
check('todos salvando: o aviso some', saveProblem() === null && seen[seen.length - 1] === null);
off();

const text = describeSaveProblem({ kind: 'full', bytes: 1_300_000, slot: 2 });
check('o texto diz qual jogo, o tamanho e o que fazer', /jogo 2/.test(text.title) && /1\.3 MB/.test(text.detail) && /Apague/.test(text.detail));

console.log(failures ? `\n${failures} falha(s).` : '\nSem falhas.');
