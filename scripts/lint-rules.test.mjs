// lint のルール自体が効いていることを確かめる。プラグインは壊れても info になるだけで lint が通るので、違反を渡して落ちることを見る
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const ROOT = resolve(new URL('..', import.meta.url).pathname);
const BIOME = join(ROOT, 'node_modules/.bin/biome');

/** 設定を一時ディレクトリに写し、同じ場所にファイルを置いて lint する（stdin では lint の結果が返らない） */
function lint(path, code) {
  const dir = mkdtempSync(join(tmpdir(), 'infralens-lint-'));
  try {
    cpSync(join(ROOT, 'biome.json'), join(dir, 'biome.json'));
    cpSync(join(ROOT, 'biome'), join(dir, 'biome'), { recursive: true });
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), code);
    const res = spawnSync(BIOME, ['lint', path], { cwd: dir, encoding: 'utf8' });
    return { failed: res.status !== 0, output: `${res.stdout}${res.stderr}` };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const VIOLATIONS = [
  ['表示器が評価器を import する', 'model/derive/x.mjs', "import { evaluate } from '../evaluate/evaluate.mjs';\n"],
  ['回り道のパスで import する', 'model/derive/x.mjs', "import { evaluate } from '../../model/evaluate/evaluate.mjs';\n"],
  ['表示器が抽出器を import する', 'model/derive/x.mjs', "import { indexPlan } from '../extract/plan.mjs';\n"],
  ['評価器が抽出器を import する', 'model/evaluate/x.mjs', "import { indexPlan } from '../extract/plan.mjs';\n"],
  ['評価器が表示器を import する', 'model/evaluate/x.mjs', "import { deriveModel } from '../derive/model.mjs';\n"],
  ['抽出器が評価器を import する', 'model/extract/x.mjs', "import { evaluate } from '../evaluate/evaluate.mjs';\n"],
  ['正本の問い合わせが抽出器を import する', 'model/facts/x.mjs', "import { indexPlan } from '../extract/plan.mjs';\n"],
  ['ビューアが評価器を import する', 'viewer/src/x.js', "import { evaluate } from '../../model/evaluate/evaluate.mjs';\n"],
  ['動的 import で層をまたぐ', 'model/derive/x.mjs', "export const load = () => import('../extract/plan.mjs');\n"],
  ['表示器の文字列に判定の語彙を書く', 'viewer/src/x.js', "export const text = '⚠ 全リソース';\n"],
  ['表示器のテンプレート文字列に判定の語彙を書く', 'model/derive/x.mjs', 'export const text = (s) => `⚠ ${s}`;\n'],
  ['表示器で重大度を決める', 'model/derive/x.mjs', "export const f = { severity: 'error' };\n"],
  ['抽出器で重大度を決める', 'model/extract/x.mjs', "export const f = { severity: 'warning' };\n"],
  ['評価器が種類名を読む', 'model/evaluate/x.mjs', "export const type = 'aws_lb';\n"],
  ['評価器が固有の関係を読む', 'model/evaluate/x.mjs', "export const type = 'firewall-allow';\n"],
  ['表示器で警告のカテゴリを付ける', 'model/derive/x.mjs', "export const f = { category: 'warning' };\n"],
];

for (const [name, path, code] of VIOLATIONS) {
  test(`lint が止める: ${name}`, () => {
    assert.ok(lint(path, code).failed, `${path} が lint を通った`);
  });
}

const ALLOWED = [
  ['表示器が正本の問い合わせを import する', 'model/derive/x.mjs', "import { lookup } from '../facts/lookup.mjs';\n"],
  ['評価器が正本の問い合わせを import する', 'model/evaluate/x.mjs', "import { lookup } from '../facts/lookup.mjs';\n"],
  ['評価器が重大度を決める', 'model/evaluate/x.mjs', "export const f = { severity: 'error' };\n"],
  ['コメントに判定の語彙を書く', 'viewer/src/x.js', '// ⚠ は評価器の出力を描くだけ\nexport const a = 1;\n'],
  ['ビューアが指摘の重大度を読む', 'viewer/src/x.js', "export const isError = (x) => x.severity === 'error';\n"],
];

for (const [name, path, code] of ALLOWED) {
  test(`lint が止めない: ${name}`, () => {
    assert.equal(lint(path, code).failed, false);
  });
}

test('lint のプラグインがエラーを出していない（壊れても lint は通るので、出力で確かめる）', () => {
  const { failed, output } = lint('model/derive/x.mjs', 'export const a = 1;\n');
  assert.equal(failed, false);
  assert.doesNotMatch(output, /errored|Failed to compile/);
});
