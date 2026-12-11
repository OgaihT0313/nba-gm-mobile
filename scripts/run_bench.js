// Compiles and runs scripts/bench_season.ts (the engine's speed and save size,
// season after season). Not part of `npm run check`: it measures, it does not
// pass or fail.
//
//   npm run bench                 12 seasons
//   npm run bench -- 4            4 seasons
//   GUARD=1 npm run bench         also freezes each day's input (proves the
//                                 runner never writes into the day before)
//   DAYPRINT=1 npm run bench      a fingerprint per day, to compare two builds
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const out = path.join(root, '.check');
const tsc = require.resolve('typescript/bin/tsc', { paths: [root] });
const compiled = spawnSync(process.execPath, [
  tsc, path.join('scripts', 'bench_season.ts'),
  '--ignoreConfig', '--ignoreDeprecations', '6.0', '--outDir', out,
  '--module', 'commonjs', '--target', 'es2020', '--moduleResolution', 'node',
  '--esModuleInterop', '--resolveJsonModule', '--skipLibCheck',
], { cwd: root, stdio: 'inherit' });
if (compiled.status !== 0) process.exit(1);
fs.cpSync(path.join(root, 'data'), path.join(out, 'data'), { recursive: true });
const run = spawnSync(process.execPath, [path.join(out, 'scripts', 'bench_season.js'), ...process.argv.slice(2)], { cwd: root, stdio: 'inherit', env: process.env });
process.exit(run.status ?? 1);
