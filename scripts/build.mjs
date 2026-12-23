// Production assembly for the static MultArena UI:
//   1. run the integrity check (modules, translations, catalog, HTML assets)
//   2. run the unit test suite
//   3. stage a deployable copy of the application in dist/
// The app itself is unbundled native ES modules; no transpilation needed.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit' });
  if (result.status !== 0) {
    console.error(`Build failed during: ${command} ${args.join(' ')}`);
    process.exit(result.status || 1);
  }
}

run('node', ['scripts/check.mjs']);
run('node', ['--test']);

const dist = path.join(root, 'dist');
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

for (const asset of ['index.html', 'src', 'styles', 'data', 'PHIL.md', 'PRAVKI.md', 'README.md']) {
  const source = path.join(root, asset);
  if (!existsSync(source)) continue;
  cpSync(source, path.join(dist, asset), { recursive: true });
}

writeFileSync(path.join(dist, 'BUILD.txt'),
  `MultArena UI Implementation v1\nBuilt ${new Date().toISOString()}\n` +
  'Serve dist/ with any static server, e.g. `python3 -m http.server 8000` from this directory.\n');

console.log('\nBuild OK → dist/ (static copy: index.html, src/, styles/, data/)');
