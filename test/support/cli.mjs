import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ensureViewerBuilt } from '../../scripts/viewer-build.mjs';

const ROOT = new URL('../../', import.meta.url).pathname;
const CLI = join(ROOT, 'model/cli.mjs');
export const REAL = join(ROOT, 'test/fixtures/real');

export function drawHtml(dir, { before, stacks = [] } = {}) {
  ensureViewerBuilt();
  const out = mkdtempSync(join(tmpdir(), 'infralens-cli-'));
  const file = join(out, 'index.html');
  const res = spawnSync(process.execPath, [CLI, join(dir, 'plan.json'), dir, '-o', file, ...(before ? ['--before', before] : []), ...stacks.flatMap((stack) => ['--stack', stack])], { encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  return { file, cleanup: () => rmSync(out, { recursive: true, force: true }) };
}
