// 公開するパッケージの中身。手元のモデルやサンプル（dist に写る）を含めないこと。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const ROOT = new URL('..', import.meta.url);
const pkg = JSON.parse(readFileSync(new URL('package.json', ROOT), 'utf8'));
const pack = spawnSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: ROOT, encoding: 'utf8' });
const files = JSON.parse(pack.stdout)[0].files.map((f) => f.path);

test('実行に必要なものが入っている', () => {
  // .mjs のほかに、入口が読む表も要る
  ['model/cli.mjs', 'model/extract/facts.mjs', 'model/derive/html.mjs', 'model/evaluate/evaluate.mjs', 'model/extract/iac/cloudformation/sensitive-attributes.json', 'model/extract/iac/pulumi/tables/aws.json', 'package.json'].forEach((f) => assert.ok(files.includes(f), f));
  assert.equal(pkg.bin.infralens, 'model/cli.mjs');
});

test('テスト、fixture、モデル、サンプルが入っていない', () => {
  const unwanted = files.filter((f) => /\.test\.|fixtures|^samples|^infra|^viewer|^scripts|model\.json|^dist\/(?!index\.html$|icons\.json$|THIRD_PARTY_NOTICES\.txt$)/.test(f));
  assert.deepEqual(unwanted, []);
});

test('実行時の依存は入口が読む yaml だけ。ビューアの依存はビルドで HTML に入る', () => {
  assert.deepEqual(Object.keys(pkg.dependencies), ['yaml']);
});
