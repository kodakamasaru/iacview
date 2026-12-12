#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const HARNESS_ENTRIES = ['scripts/test.mjs', 'scripts/test-report.mjs', 'scripts/test-report.test.mjs', 'scripts/report.mjs', 'test/support/e2e-report.mjs'];
const HARNESS_ASSETS = ['scripts/report'];
const LOCAL_IMPORT = /^\s*import\s[^'"]*['"](\.{1,2}\/[^'"]+)['"]/gm;

function harness() {
  const found = new Set();
  const visit = (path) => {
    if (found.has(path)) return;
    found.add(path);
    for (const [, target] of readFileSync(join(ROOT, path), 'utf8').matchAll(LOCAL_IMPORT)) {
      const next = normalize(join(dirname(path), target));
      if (dirname(next) === 'scripts') visit(next);
    }
  };
  HARNESS_ENTRIES.forEach(visit);
  return [...found, ...HARNESS_ASSETS];
}

function run(command, args, cwd) {
  console.log(`$ ${command} ${args.join(' ')}`);
  return spawnSync(command, args, { cwd, stdio: 'inherit' }).status;
}

function must(command, args, cwd) {
  if (run(command, args, cwd) !== 0) throw new Error(`${command} ${args.join(' ')} が失敗した`);
}

const { values } = parseArgs({ options: { 'base-sha': { type: 'string' }, out: { type: 'string' } } });
if (!values['base-sha'] || !values.out) throw new Error('使い方: report-baseline.mjs --base-sha <sha> --out <dir>');
const out = resolve(values.out);
const base = mkdtempSync(join(tmpdir(), 'infralens-base-'));
try {
  if (run('git', ['cat-file', '-e', `${values['base-sha']}^{commit}`], ROOT) !== 0) must('git', ['fetch', '--depth=1', 'origin', values['base-sha']], ROOT);
  must('git', ['worktree', 'add', '--detach', base, values['base-sha']], ROOT);
  for (const path of harness()) cpSync(join(ROOT, path), join(base, path), { recursive: true });
  must('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], base);
  must('npx', ['vite', 'build', '--logLevel', 'error'], base);
  const status = run(process.execPath, ['scripts/test.mjs', '--report', out, '--sha', values['base-sha']], base);
  if (!existsSync(join(out, 'index.html'))) throw new Error(`土台のコミットでレポートを作れなかった（テストの終了コード ${status}）`);
  console.log(`土台のコミット ${values['base-sha'].slice(0, 7)} のレポートを ${out} に書いた（テストの終了コード ${status}）`);
} finally {
  run('git', ['worktree', 'remove', '--force', base], ROOT);
  rmSync(base, { recursive: true, force: true });
}
