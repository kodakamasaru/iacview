import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ensureViewerBuilt } from '../../scripts/viewer-build.mjs';

const ROOT = new URL('../../', import.meta.url).pathname;
const CLI = join(ROOT, 'model/cli.mjs');
export const REAL = join(ROOT, 'test/fixtures/real');
export const FULL = join(ROOT, 'test/fixtures/full');

const inputOf = (dir) => (existsSync(join(dir, 'plan.json')) ? [join(dir, 'plan.json'), dir] : [dir]);

export function drawHtml(dir, { before, stacks = [], config } = {}) {
  ensureViewerBuilt();
  const out = mkdtempSync(join(tmpdir(), 'infralens-cli-'));
  const file = join(out, 'index.html');
  const res = spawnSync(process.execPath, [CLI, ...(stacks.length ? [] : inputOf(dir)), '-o', file, ...(before ? ['--before', before] : []), ...(config ? ['--config', config] : []), ...stacks.flatMap((stack) => ['--stack', stack])], { encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  return { file, cleanup: () => rmSync(out, { recursive: true, force: true }) };
}

export function ruleIds() {
  const res = spawnSync(process.execPath, [CLI, 'rules'], { encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  return JSON.parse(res.stdout).map(({ id }) => id);
}
