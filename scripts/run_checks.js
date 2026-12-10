// The check suite in one command: compiles scripts/check_*.ts and
// diagnose_season.ts to .check/, then runs each one and fails if any fails.
//
//   npm run check                       every check
//   npm run check -- eras history       only check_eras and check_history
//   SEED=7 npm run check                another draw (scripts/harness.ts)
//
// Each script exits 1 on a FAIL line (harness.ts); this one exits 1 if any did.
// Also what the "Checks" workflow runs on every push.
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const out = path.join(root, '.check');
const wanted = process.argv.slice(2).map((a) => a.replace(/^check_/, '').replace(/\.ts$/, ''));

const all = fs.readdirSync(path.join(root, 'scripts'))
  .filter((f) => /^check_.*\.ts$/.test(f) || f === 'diagnose_season.ts')
  .sort();
const chosen = wanted.length
  ? all.filter((f) => wanted.includes(f.replace(/^check_/, '').replace(/\.ts$/, '')))
  : all;
if (!chosen.length) {
  console.error(`Nenhum check com esse nome. Existem: ${all.map((f) => f.replace(/\.ts$/, '')).join(', ')}`);
  process.exit(1);
}

console.log(`Compilando ${chosen.length} check(s) para .check/ ...`);
fs.rmSync(out, { recursive: true, force: true });
const tsc = require.resolve('typescript/bin/tsc', { paths: [root] });
const compiled = spawnSync(process.execPath, [
  tsc, ...chosen.map((f) => path.join('scripts', f)),
  '--ignoreConfig', '--ignoreDeprecations', '6.0', '--outDir', out,
  '--module', 'commonjs', '--target', 'es2020', '--moduleResolution', 'node',
  '--esModuleInterop', '--resolveJsonModule', '--skipLibCheck',
], { cwd: root, stdio: 'inherit' });
if (compiled.status !== 0) {
  console.error('\nA compilação falhou.');
  process.exit(1);
}
// The compiled code reads the JSON data at runtime from ../data.
fs.cpSync(path.join(root, 'data'), path.join(out, 'data'), { recursive: true });

const results = [];
for (const f of chosen) {
  const js = path.join(out, 'scripts', f.replace(/\.ts$/, '.js'));
  const name = f.replace(/\.ts$/, '');
  console.log(`\n===== ${name} =====`);
  const t0 = Date.now();
  const run = spawnSync(process.execPath, [js], { cwd: root, stdio: 'inherit', env: process.env });
  results.push({ name, ok: run.status === 0, secs: Math.round((Date.now() - t0) / 1000) });
}

console.log('\n===== Resumo =====');
results.forEach((r) => console.log(`${r.ok ? 'ok  ' : 'FALHOU'}  ${r.name} (${r.secs}s)`));
const failed = results.filter((r) => !r.ok);
console.log(failed.length
  ? `\n${failed.length} de ${results.length} falharam.`
  : results.length === 1 ? '\nO check passou.' : `\nOs ${results.length} passaram.`);
process.exit(failed.length ? 1 : 0);
