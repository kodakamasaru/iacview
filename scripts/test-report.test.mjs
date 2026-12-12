import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const REPORTER = new URL('./test-report.mjs', import.meta.url).pathname;

test('結果は JSON で、テストごとのファイル・名前・成否を出し、失敗には実際と期待の値を添える', () => {
  const dir = mkdtempSync(join(tmpdir(), 'infralens-report-'));
  writeFileSync(join(dir, 'sample.test.mjs'), "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest('通る', () => {});\ntest('落ちる', () => assert.equal(1, 2));\ntest('飛ばす', { skip: '理由' }, () => {});\n");
  spawnSync(process.execPath, ['--test', `--test-reporter=${REPORTER}`, `--test-reporter-destination=${join(dir, 'results.json')}`, join(dir, 'sample.test.mjs')], { encoding: 'utf8', env: Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== 'NODE_TEST_CONTEXT')) });
  const { results } = JSON.parse(readFileSync(join(dir, 'results.json'), 'utf8'));
  rmSync(dir, { recursive: true, force: true });
  assert.deepEqual(results.map(({ name, status }) => [name, status]), [['通る', 'pass'], ['落ちる', 'fail'], ['飛ばす', 'skip']]);
  assert.ok(results.every((r) => r.file.endsWith('sample.test.mjs')));
  assert.match(results[1].error, /実際: 1 期待: 2/);
});
