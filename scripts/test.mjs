#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const PATTERNS = ['test/**/*.test.mjs', 'scripts/*.test.mjs'];
const REPORTER = new URL('./test-report.mjs', import.meta.url).pathname;
const BUILDER = new URL('./report.mjs', import.meta.url).pathname;

const { values } = parseArgs({ options: { report: { type: 'string' }, baseline: { type: 'string' }, sha: { type: 'string' }, 'base-sha': { type: 'string' }, 'base-label': { type: 'string' } } });

if (!values.report) {
  const res = spawnSync(process.execPath, ['--test', ...PATTERNS], { stdio: 'inherit' });
  process.exit(res.status ?? 1);
}

const data = mkdtempSync(join(tmpdir(), 'infralens-report-data-'));
const reporters = ['--test-reporter=spec', '--test-reporter-destination=stdout', `--test-reporter=${REPORTER}`, `--test-reporter-destination=${join(data, 'results.json')}`];
const tests = spawnSync(process.execPath, ['--test', ...reporters, ...PATTERNS], { stdio: 'inherit', env: { ...process.env, INFRALENS_E2E_REPORT: data } });
const passed = ['baseline', 'sha', 'base-sha', 'base-label'].flatMap((key) => (values[key] ? [`--${key}`, values[key]] : []));
const built = spawnSync(process.execPath, [BUILDER, '--data', data, '--out', values.report, ...passed], { stdio: 'inherit' });
rmSync(data, { recursive: true, force: true });
process.exit(tests.status || built.status || 0);
