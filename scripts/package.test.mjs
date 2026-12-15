import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const ROOT = new URL('..', import.meta.url);
const pkg = JSON.parse(readFileSync(new URL('package.json', ROOT), 'utf8'));
const pack = spawnSync('pnpm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: ROOT, encoding: 'utf8' });
const files = JSON.parse(pack.stdout).files.map((f) => f.path);

test('実行に必要なものが入っている', () => {
  ['model/cli.mjs', 'model/extract/facts.mjs', 'model/derive/html.mjs', 'model/evaluate/evaluate.mjs', 'model/extract/aws/sensitive-attributes.json', 'model/extract/iac/pulumi/tables/aws.json', 'package.json'].forEach((f) => assert.ok(files.includes(f), f));
  assert.equal(pkg.bin.infralens, 'model/cli.mjs');
});

test('テスト、fixture、モデル、サンプルが入っていない', () => {
  const unwanted = files.filter((f) => /\.test\.|fixtures|^samples|^infra|^viewer|^scripts|model\.json|^dist\/(?!index\.html$|icons\.json$|THIRD_PARTY_NOTICES\.txt$)/.test(f));
  assert.deepEqual(unwanted, []);
});

test('実行時の依存は入口が読む yaml と TOML だけ。ビューアの依存はビルドで HTML に入る', () => {
  assert.deepEqual(Object.keys(pkg.dependencies), ['smol-toml', 'yaml']);
});

test('同梱するデータファイルは、どれも THIRD_PARTY_NOTICES.md に元と許諾が書いてある。書いてあるファイルは同梱される', () => {
  const notices = readFileSync(new URL('THIRD_PARTY_NOTICES.md', ROOT), 'utf8');
  const named = [...notices.matchAll(/`(model\/[^`]+)`/g)].map(([, path]) => path);
  assert.deepEqual(files.filter((f) => f.startsWith('model/') && f.endsWith('.json') && !named.includes(f)), []);
  assert.deepEqual(named.filter((f) => !files.includes(f)), []);
  assert.ok(files.includes('THIRD_PARTY_NOTICES.md'));
});

test('MIT で公開し、MIT が本体のコードだけに及び、同梱するアイコンやデータはそれぞれの条件に従うと LICENSE に書く', () => {
  assert.equal(pkg.license, 'MIT');
  assert.equal(pkg.private, undefined);
  assert.ok(files.includes('LICENSE'));
  const license = readFileSync(new URL('LICENSE', ROOT), 'utf8');
  assert.match(license, /^MIT License/);
  ['THIRD_PARTY_NOTICES.md', 'dist/THIRD_PARTY_NOTICES.txt'].forEach((notice) => {
    assert.ok(license.includes(notice), notice);
    assert.ok(files.includes(notice), notice);
  });
});
