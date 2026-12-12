#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SCREENS = 'test/e2e/screens.test.mjs';
const GOLDEN_DIR = 'test/e2e/golden';
const WORKDIR = '/work';
const PASSED_ENV = ['HTTPS_PROXY', 'https_proxy', 'NO_PROXY', 'no_proxy', 'NODE_EXTRA_CA_CERTS', 'npm_config_https_proxy', 'npm_config_noproxy'];
const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));
const IMAGE = `mcr.microsoft.com/playwright:v${lock.packages['node_modules/playwright'].version}-noble`;

const { values } = parseArgs({ options: { update: { type: 'boolean', default: false }, report: { type: 'string' }, image: { type: 'boolean', default: false } } });

if (values.image) {
  console.log(IMAGE);
  process.exit(0);
}

const report = values.report && relative(ROOT, resolve(values.report));
if (report?.startsWith('..')) throw new Error(`--report はリポジトリの中に書く: ${values.report}`);
const written = ['dist', GOLDEN_DIR, report].filter(Boolean).join(' ');
const steps = ['npm ci --ignore-scripts --no-audit --no-fund', 'npx vite build --logLevel error', `node scripts/test.mjs ${report ? `--report ${report} ` : ''}${SCREENS}`].join(' && ');
const inside = `${steps}; status=$?; chown -R ${process.getuid()}:${process.getgid()} ${written} 2>/dev/null; exit $status`;
const docker = [
  'run',
  '--rm',
  '--ipc=host',
  '--network=host',
  ...PASSED_ENV.filter((name) => process.env[name]).flatMap((name) => ['--env', name]),
  ...(process.env.NODE_EXTRA_CA_CERTS ? ['--volume', `${process.env.NODE_EXTRA_CA_CERTS}:${process.env.NODE_EXTRA_CA_CERTS}:ro`] : []),
  '--env',
  `INFRALENS_GOLDEN=${values.update ? 'update' : 'compare'}`,
  '--volume',
  `${ROOT}:${WORKDIR}`,
  '--volume',
  `${WORKDIR}/node_modules`,
  '--workdir',
  WORKDIR,
  IMAGE,
  'bash',
  '-c',
  inside,
];
console.log(`${IMAGE} の中で ${values.update ? 'golden を書き直す' : 'golden と比べる'}`);
const res = spawnSync('docker', docker, { stdio: 'inherit' });
if (res.error) throw new Error(`docker を起動できない: ${res.error.message}`);
process.exit(res.status ?? 1);
