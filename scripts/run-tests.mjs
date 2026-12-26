// Compile the pure evidence-first test suite with the project's TypeScript compiler and run it
// with Node's built-in test runner. No external test framework or network access is needed.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, '.test-build');
const tsc = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc');
if (!existsSync(tsc)) {
  console.error('TypeScript not installed (node_modules/typescript missing). Run npm install first.');
  process.exit(1);
}
rmSync(outDir, { recursive: true, force: true });
execFileSync(process.execPath, [tsc, '-p', 'tsconfig.test.json'], { stdio: 'inherit', cwd: root });

function collectTests(dir) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out.push(...collectTests(full));
    else if (name.endsWith('.test.js')) out.push(full);
  }
  return out;
}

const files = collectTests(path.join(outDir, 'tests'));
if (files.length === 0) {
  console.error('No compiled test files found under .test-build/tests');
  process.exit(1);
}
execFileSync(process.execPath, ['--test', ...files], { stdio: 'inherit', cwd: root });
