import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ensureViewerBuilt } from '../../../scripts/viewer-build.mjs';

const ROOT = new URL('../../../', import.meta.url).pathname;
const CLI = join(ROOT, 'model/cli.mjs');
export const REAL = join(ROOT, 'test/fixtures/real');
export const FULL = join(ROOT, 'test/fixtures/full');

const inputOf = (dir) => (existsSync(join(dir, 'plan.json')) ? [join(dir, 'plan.json'), dir] : [dir]);

const STACK_DIRS = Object.freeze({ tf: 'terraform', workers: 'workers' });

export function inputsOf(dir) {
  const present = Object.entries(STACK_DIRS).filter(([, sub]) => existsSync(join(dir, sub)));
  if (!present.length) return { stacks: [], plans: [join(dir, 'plan.json')] };
  const planOf = (sub) => join(dir, sub, 'plan.json');
  return {
    stacks: present.map(([name, sub]) => (existsSync(planOf(sub)) ? `${name}=${planOf(sub)}:${join(dir, sub)}` : `${name}=${join(dir, sub)}`)),
    plans: present.map(([, sub]) => planOf(sub)),
  };
}

export function drawHtml(dir, { before, stacks = inputsOf(dir).stacks, config } = {}) {
  ensureViewerBuilt();
  const out = mkdtempSync(join(tmpdir(), 'iacview-cli-'));
  const file = join(out, 'index.html');
  const res = spawnSync(process.execPath, [CLI, ...(stacks.length ? [] : inputOf(dir)), '-o', file, ...(before ? ['--before', before] : []), ...(config ? ['--config', config] : []), ...stacks.flatMap((stack) => ['--stack', stack])], { encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  return { file, cleanup: () => rmSync(out, { recursive: true, force: true }) };
}

function rules() {
  const res = spawnSync(process.execPath, [CLI, 'rules'], { encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  return JSON.parse(res.stdout);
}

export const ruleIds = () => rules().map(({ id }) => id);

export const rulesOffByDefault = () => rules().filter(({ severity }) => severity === 'off').map(({ id }) => id);
