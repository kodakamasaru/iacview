#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';

const PATTERNS = ['test/**/*.test.mjs', 'scripts/*.test.mjs'];
const REPORTER = new URL('./test-report.mjs', import.meta.url).pathname;

const { values } = parseArgs({ options: { report: { type: 'string' } } });
const reporters = values.report ? ['--test-reporter=spec', '--test-reporter-destination=stdout', `--test-reporter=${REPORTER}`, `--test-reporter-destination=${values.report}`] : [];
const res = spawnSync(process.execPath, ['--test', ...reporters, ...PATTERNS], { stdio: 'inherit' });
process.exit(res.status ?? 1);
