#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { parseAllDocuments } from 'yaml';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SCREENS = 'test/e2e/screens.test.mjs';
const GOLDEN_DIR = 'test/e2e/golden';
const WORKDIR = '/work';
const PASSED_ENV = ['HTTPS_PROXY', 'https_proxy', 'NO_PROXY', 'no_proxy', 'NODE_EXTRA_CA_CERTS', 'npm_config_https_proxy', 'npm_config_noproxy'];
const lockedPackages = parseAllDocuments(readFileSync(new URL('../pnpm-lock.yaml', import.meta.url), 'utf8')).flatMap((doc) => Object.keys(doc.toJS()?.packages ?? {}));
const playwright = lockedPackages.find((key) => key.startsWith('playwright@'))?.slice('playwright@'.length);
if (!playwright) throw new Error('pnpm-lock.yaml に playwright が無い');
const IMAGE = `mcr.microsoft.com/playwright:v${playwright}-noble`;
const PNPM = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).devEngines.packageManager.version;
const RUN_IMAGE = `iacview-golden:${playwright}-pnpm-${PNPM}`;
const DOCKERFILE = [
  `FROM ${IMAGE}`,
  '# https://pnpm.io/docker#adding-pnpm-to-your-own-image',
  `COPY --from=ghcr.io/pnpm/pnpm:${PNPM} /opt/pnpm /opt/pnpm`,
  'RUN for bin in pnpm pn pnpx pnx; do ln -s "/opt/pnpm/$bin" "/usr/local/bin/$bin"; done',
].join('\n');

const { values } = parseArgs({ options: { update: { type: 'boolean', default: false }, report: { type: 'string' }, image: { type: 'boolean', default: false } } });

if (values.image) {
  console.log(IMAGE);
  process.exit(0);
}

const report = values.report && relative(ROOT, resolve(values.report));
if (report?.startsWith('..')) throw new Error(`--report はリポジトリの中に書く: ${values.report}`);
const written = ['dist', GOLDEN_DIR, report].filter(Boolean).join(' ');
const steps = ['pnpm install --frozen-lockfile --ignore-scripts', 'pnpm exec vite build --config viewer/vite.config.js --logLevel error', `node scripts/test.mjs ${report ? `--report ${report} ` : ''}${SCREENS}`].join(' && ');
const inside = `${steps}; status=$?; chown -R ${process.getuid()}:${process.getgid()} ${written} 2>/dev/null; exit $status`;
const docker = [
  'run',
  '--rm',
  '--ipc=host',
  '--network=host',
  ...PASSED_ENV.filter((name) => process.env[name]).flatMap((name) => ['--env', name]),
  ...(process.env.NODE_EXTRA_CA_CERTS ? ['--volume', `${process.env.NODE_EXTRA_CA_CERTS}:${process.env.NODE_EXTRA_CA_CERTS}:ro`] : []),
  '--env',
  `IACVIEW_GOLDEN=${values.update ? 'update' : 'compare'}`,
  '--volume',
  `${ROOT}:${WORKDIR}`,
  '--volume',
  `${WORKDIR}/node_modules`,
  '--workdir',
  WORKDIR,
  RUN_IMAGE,
  'bash',
  '-c',
  inside,
];
const built = spawnSync('docker', ['build', '--quiet', '--tag', RUN_IMAGE, '-'], { input: DOCKERFILE, stdio: ['pipe', 'ignore', 'inherit'] });
if (built.error) throw new Error(`docker を起動できない: ${built.error.message}`);
if (built.status !== 0) process.exit(built.status ?? 1);
console.log(`${IMAGE} に pnpm ${PNPM} を入れたイメージの中で ${values.update ? 'golden を書き直す' : 'golden と比べる'}`);
const res = spawnSync('docker', docker, { stdio: 'inherit' });
process.exit(res.status ?? 1);
