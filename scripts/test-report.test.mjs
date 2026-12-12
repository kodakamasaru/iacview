import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const REPORTER = new URL('./test-report.mjs', import.meta.url).pathname;

test('レポートは件数と、ファイルごとのテスト名を出し、失敗には実際と期待の値を添える', () => {
  const dir = mkdtempSync(join(tmpdir(), 'infralens-report-'));
  writeFileSync(join(dir, 'sample.test.mjs'), "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest('通る', () => {});\ntest('落ちる', () => assert.equal(1, 2));\ntest('飛ばす', { skip: '理由' }, () => {});\n");
  spawnSync(process.execPath, ['--test', `--test-reporter=${REPORTER}`, `--test-reporter-destination=${join(dir, 'report.md')}`, join(dir, 'sample.test.mjs')], { encoding: 'utf8', env: Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== 'NODE_TEST_CONTEXT')) });
  const report = readFileSync(join(dir, 'report.md'), 'utf8');
  rmSync(dir, { recursive: true, force: true });
  assert.match(report, /成功 1 件　❌ 失敗 1 件　⏭ skip 1 件/);
  assert.match(report, /- ❌ `.*sample\.test\.mjs` 落ちる\n {2}- .*実際: `1` 期待: `2`/);
  assert.match(report, /<summary>❌ .*sample\.test\.mjs（3 件）<\/summary>\n\n- ✅ 通る\n- ❌ 落ちる\n- ⏭ 飛ばす/);
});
