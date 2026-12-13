import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

const ROOT = new URL('..', import.meta.url).pathname;

test('CI は、pnpm run golden が golden を撮るのと同じ Playwright のイメージの中で比べる', () => {
  const res = spawnSync(process.execPath, ['scripts/golden.mjs', '--image'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  const workflow = parse(readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8'));
  assert.equal(workflow.jobs.check.container.image, res.stdout.trim());
  assert.equal(workflow.jobs.check.env.INFRALENS_GOLDEN, 'compare');
});
