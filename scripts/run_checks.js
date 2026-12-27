// The check suite in one command: compiles scripts/check_*.ts and
// diagnose_season.ts to .check/, then runs each one and fails if any fails.
//
//   npm run check                       every check
//   npm run check -- eras history       only check_eras and check_history
//   SEED=7 npm run check                another draw (scripts/harness.ts)
//
// Each script exits 1 on a FAIL line (harness.ts); this one exits 1 if any did.
// Also what the "Checks" workflow runs on every push.
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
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

// A few at a time, each one's output printed whole when it ends: one after the
// other they took over 15 of the 30 minutes the workflow allows.
const JOBS = Math.max(1, Math.min(4, Number(process.env.JOBS) || os.availableParallelism()));
// The long ones first, so none is left running alone at the end.
const LONG = ['check_watch_director', 'check_career_stories', 'check_decisions'];
const nameOf = (f) => f.replace(/\.ts$/, '');
const queue = [...chosen].sort((a, b) => LONG.includes(nameOf(b)) - LONG.includes(nameOf(a)));

const runOne = (f) => new Promise((done) => {
  const name = nameOf(f);
  const t0 = Date.now();
  const chunks = [];
  const child = spawn(process.execPath, [path.join(out, 'scripts', `${name}.js`)], { cwd: root, env: process.env });
  child.stdout.on('data', (c) => chunks.push(c));
  child.stderr.on('data', (c) => chunks.push(c));
  child.on('error', (e) => chunks.push(Buffer.from(String(e))));
  child.on('close', (code) => {
    console.log(`\n===== ${name} =====`);
    process.stdout.write(Buffer.concat(chunks));
    done({ name, ok: code === 0, secs: Math.round((Date.now() - t0) / 1000) });
  });
});

const main = async () => {
  const results = [];
  const worker = async () => {
    for (let f = queue.shift(); f; f = queue.shift()) results.push(await runOne(f));
  };
  await Promise.all(Array.from({ length: JOBS }, worker));
  results.sort((a, b) => a.name.localeCompare(b.name));

  console.log('\n===== Resumo =====');
  results.forEach((r) => console.log(`${r.ok ? 'ok  ' : 'FALHOU'}  ${r.name} (${r.secs}s)`));
  const failed = results.filter((r) => !r.ok);
  console.log(failed.length
    ? `\n${failed.length} de ${results.length} falharam.`
    : results.length === 1 ? '\nO check passou.' : `\nOs ${results.length} passaram.`);
  process.exitCode = failed.length ? 1 : 0;
};
main();
