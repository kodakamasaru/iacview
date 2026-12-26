#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { ensureViewerBuilt } from './viewer-build.mjs';

const PATTERNS = ['{clouds,iac,model,scripts,test,viewer}/**/*.test.mjs'];
const REPORTER = new URL('./report/test-report.mjs', import.meta.url).pathname;
const BUILDER = new URL('./report/report.mjs', import.meta.url).pathname;

const { values, positionals } = parseArgs({ allowPositionals: true, options: { report: { type: 'string' }, sha: { type: 'string' } } });
const patterns = positionals.length ? positionals : PATTERNS;
ensureViewerBuilt();

if (!values.report) {
  const res = spawnSync(process.execPath, ['--test', ...patterns], { stdio: 'inherit' });
  process.exit(res.status ?? 1);
}

const data = mkdtempSync(join(tmpdir(), 'iacview-report-data-'));
const reporters = ['--test-reporter=spec', '--test-reporter-destination=stdout', `--test-reporter=${REPORTER}`, `--test-reporter-destination=${join(data, 'results.json')}`];
const tests = spawnSync(process.execPath, ['--test', ...reporters, ...patterns], { stdio: 'inherit', env: { ...process.env, IACVIEW_E2E_REPORT: data } });
const built = spawnSync(process.execPath, [BUILDER, '--data', data, '--out', values.report, ...(values.sha ? ['--sha', values.sha] : [])], { stdio: 'inherit' });
rmSync(data, { recursive: true, force: true });
process.exit(tests.status || built.status || 0);
