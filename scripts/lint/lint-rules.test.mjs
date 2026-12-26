import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const ROOT = resolve(new URL('../..', import.meta.url).pathname);
const BIOME = join(ROOT, 'node_modules/.bin/biome');
const NO_COMMENTS = join(ROOT, 'node_modules/.bin/no-comments');
const TEST_ENTRANCES = join(ROOT, 'scripts/lint/test-entrances.mjs');
const UNUSED_EXPORTS = join(ROOT, 'scripts/lint/unused-exports.mjs');

function lint(path, code) {
  const dir = mkdtempSync(join(tmpdir(), 'iacview-lint-'));
  try {
    cpSync(join(ROOT, 'biome'), join(dir, 'biome'), { recursive: true });
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), code);
    const results = [...(/\.m?js$/.test(path) ? [spawnSync(BIOME, ['lint', '--config-path=biome/config.json', path], { cwd: dir, encoding: 'utf8' })] : []), spawnSync(NO_COMMENTS, [path], { cwd: dir, encoding: 'utf8' }), ...(/(?:^|\/)test\//.test(path) || path.includes('.test.') ? [spawnSync(process.execPath, [TEST_ENTRANCES, path], { cwd: dir, encoding: 'utf8' })] : [])];
    return { failed: results.some((res) => res.status !== 0), output: results.map((res) => `${res.stdout}${res.stderr}`).join('') };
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
  ['抽出器の中立な仕組みが種類名を読む', 'model/extract/plan/x.mjs', "export const type = 'aws_lb';\n"],
  ['表示器の中立な仕組みが種類名を読む', 'model/derive/views/x.mjs', "export const type = 'aws_lb';\n"],
  ['クラウドの表示器が抽出器を import する', 'clouds/aws/display/x.mjs', "import { awsCloud } from '../extract/cloud.mjs';\nexport const a = awsCloud;\n"],
  ['クラウドの抽出器が表示器を import する', 'clouds/aws/extract/x.mjs', "import { awsDisplay } from '../display/display.mjs';\nexport const a = awsDisplay;\n"],
  ['クラウドの抽出器が正本の問い合わせを import する', 'clouds/aws/extract/network/x.mjs', "import { lookup } from '../../../../model/facts/lookup.mjs';\nexport const a = lookup;\n"],
  ['クラウドの表示器で重大度を決める', 'clouds/aws/display/x.mjs', "export const f = { severity: 'error' };\n"],
  ['クラウドの抽出器で重大度を決める', 'clouds/aws/extract/x.mjs', "export const f = { severity: 'warning' };\n"],
  ['IaC の読み取りが表示器を import する', 'iac/arm/x.mjs', "import { deriveModel } from '../../model/derive/model.mjs';\nexport const a = deriveModel;\n"],
  ['IaC の読み取りで重大度を決める', 'iac/arm/x.mjs', "export const f = { severity: 'warning' };\n"],
  ['評価器がクラウドの知識を import する', 'model/evaluate/x.mjs', "import { roleOf } from '../../clouds/aws/extract/types/catalog.mjs';\nexport const a = roleOf;\n"],
  ['表示器が IaC の読み取りを import する', 'model/derive/x.mjs', "import { readStack } from '../../iac/load.mjs';\nexport const a = readStack;\n"],
  ['クラウドの抽出器で動的 import を使う', 'clouds/aws/extract/x.mjs', "export const load = () => import('../display/display.mjs');\n"],
  ['IaC の読み取りの文言が敬体', 'iac/arm/x.mjs', "export const m = '読めない値があります';\n"],
  ['評価器が固有の関係を読む', 'model/evaluate/x.mjs', "export const type = 'firewall-allow';\n"],
  ['表示器で警告のカテゴリを付ける', 'model/derive/x.mjs', "export const f = { category: 'warning' };\n"],
  ['文言が敬体', 'model/evaluate/x.mjs', "export const m = 'AWS 全体を操作できる権限があります';\n"],
  ['文言が敬体（テンプレート）', 'model/evaluate/x.mjs', 'export const m = (p) => `${p} がインターネット全体に開いています`;\n'],
  ['文言が動詞の終止形', 'viewer/src/x.js', "export const m = '入ってくる';\n"],
  ['文言が動詞の終止形（出ていく）', 'viewer/src/x.js', "export const m = '出ていく';\n"],
  ['括弧の中が文', 'model/extract/x.mjs', "export const m = 'NAT（AZ 障害時は外向き通信が止まる）';\n"],
  ['文言が疑問', 'viewer/src/x.js', "export const m = 'なぜつながるか';\n"],
  ['文言に句点', 'viewer/src/x.js', "export const m = '許可なし。';\n"],
  ['行コメント', 'model/extract/x.mjs', '// なぜこうするかを書く\nexport const a = 1;\n'],
  ['URL に言い訳を添えたコメント', 'model/x.mjs', '// https://example.com/spec の制約なので回避する\nexport const a = 1;\n'],
  ['行末のコメント', 'viewer/src/x.js', 'export const a = 1; // 一時的な回避\n'],
  ['JSDoc', 'model/derive/x.mjs', '/** 説明 */\nexport const a = 1;\n'],
  ['テストのコメント', 'test/x.test.mjs', '// 前提\nexport const a = 1;\n'],
  ['クラウドのテストが抽出器の内部を読む', 'clouds/aws/test/x.test.mjs', "import { roleOf } from '../extract/types/catalog.mjs';\nexport const a = roleOf;\n"],
  ['テストが抽出器の内部を読む', 'test/x.test.mjs', "import { indexPlan } from '../model/extract/plan.mjs';\n"],
  ['テストが表示器の内部を読む', 'test/derive/x.test.mjs', "import { unified } from '../../model/derive/unified.mjs';\n"],
  ['テストがビューアのモジュールを読む', 'test/viewer/x.test.mjs', "import { gridLayout } from '../../viewer/src/gridLayout.js';\n"],
  ['テストが内部を再輸出で読む', 'test/x.test.mjs', "export { indexPlan } from '../model/extract/plan.mjs';\n"],
  ['テストが内部を動的 import で読む', 'test/x.test.mjs', "await import('../model/extract/plan.mjs');\n"],
  ['CSS のコメント', 'viewer/src/x.css', '/* 余白 */\n.a { margin: 0; }\n'],
  ['使わない変数', 'model/extract/x.mjs', "const unused = 1;\nexport const a = 2;\n"],
  ['使わない import', 'model/derive/x.mjs', "import { lookup } from '../facts/lookup.mjs';\nexport const a = 1;\n"],
  ['文言が長い説明', 'viewer/src/x.js', "export const m = 'plan で未確定 → ソースの名前・ARN から呼び出し先を推定';\n"],
  ['ビューアで innerHTML に入れる', 'viewer/src/x.js', 'export const f = (el, v) => {\n  el.innerHTML = v;\n};\n'],
  ['ビューアで outerHTML に足す', 'viewer/src/x.js', 'export const f = (el, v) => {\n  el.outerHTML += v;\n};\n'],
  ['ビューアで添字から innerHTML に入れる', 'viewer/src/x.js', "export const f = (el, v) => {\n  el['innerHTML'] = v;\n};\n"],
  ['ビューアで insertAdjacentHTML を呼ぶ', 'viewer/src/x.js', "export const f = (el, v) => el.insertAdjacentHTML('beforeend', v);\n"],
  ['ビューアで document.write を呼ぶ', 'viewer/src/x.js', 'export const f = (v) => document.write(v);\n'],
  ['表示器で引用符付きのキーで重大度を決める', 'model/derive/x.mjs', "export const f = { 'severity': 'error' };\n"],
  ['表示器で計算されたキーで重大度を決める', 'model/derive/x.mjs', "export const f = { ['severity']: 'error' };\n"],
  ['表示器で省略記法で重大度を決める', 'model/derive/x.mjs', "const severity = 'error';\nexport const f = { severity };\n"],
  ['表示器で代入で重大度を決める', 'model/derive/x.mjs', "export const f = (x) => {\n  x.severity = 'error';\n};\n"],
  ['ビューアで Object.assign から innerHTML に入れる', 'viewer/src/x.js', 'export const f = (el, v) => Object.assign(el, { innerHTML: v });\n'],
  ['ビューアで要素の属性に srcdoc を渡す', 'viewer/src/x.js', "export const f = (h, v) => h('iframe', { srcdoc: v });\n"],
  ['require で層をまたぐ', 'model/derive/x.mjs', "import { createRequire } from 'node:module';\nconst load = createRequire(import.meta.url);\nexport const x = load('../extract/plan.mjs');\n"],
  ['評価器にクラウドごとの置き場所を作る', 'model/evaluate/aws/x.mjs', "export const type = 'aws_lb';\n"],
  ['scripts のコメント', 'scripts/x.mjs', '// 説明\nexport const a = 1;\n'],
  ['scripts の使わない変数', 'scripts/x.mjs', 'const unused = 1;\nexport const a = 2;\n'],
  ['テストの補助が内部を読む', 'test/support/x.mjs', "export { indexPlan } from '../../model/extract/plan.mjs';\n"],
  ['テストが内部を require で読む', 'test/x.test.mjs', "import { createRequire } from 'node:module';\nconst require = createRequire(import.meta.url);\nexport const p = require('../model/extract/plan.mjs');\n"],
];

const UNPROCESSED = /No files were processed/;
const cleanCodeFor = (path) => (path.endsWith('.css') ? '.a { margin: 0; }\n' : 'export const a = 1;\n');

for (const [name, path, code] of VIOLATIONS) {
  test(`lint が止める: ${name}`, () => {
    const clean = lint(path, cleanCodeFor(path));
    assert.equal(clean.failed, false, `${path} は違反が無くても lint を通らない: ${clean.output}`);
    assert.doesNotMatch(clean.output, UNPROCESSED);
    assert.ok(lint(path, code).failed, `${path} が lint を通った`);
  });
}

for (const path of ['model/extract/x.test.mjs', 'clouds/aws/extract/x.test.mjs', 'iac/arm/x.test.mjs']) {
  test(`lint が止める: テストを実装の隣に置く（${path}）`, () => {
    assert.match(lint(path, cleanCodeFor(path)).output, /実装の隣に置かない/);
  });
}

const ALLOWED = [
  ['表示器が正本の問い合わせを import する', 'model/derive/x.mjs', "import { lookup } from '../facts/lookup.mjs';\nexport const a = lookup;\n"],
  ['評価器が正本の問い合わせを import する', 'model/evaluate/x.mjs', "import { lookup } from '../facts/lookup.mjs';\nexport const a = lookup;\n"],
  ['評価器が重大度を決める', 'model/evaluate/x.mjs', "export const f = { severity: 'error' };\n"],
  ['クラウドの抽出器が中立な仕組みを import する', 'clouds/aws/extract/x.mjs', "import { relation } from '../../../model/extract/relations/relation.mjs';\nexport const a = relation;\n"],
  ['クラウドの抽出器が種類名を読む', 'clouds/aws/extract/x.mjs', "export const type = 'aws_lb';\n"],
  ['クラウドのテストが入口を読む', 'clouds/aws/test/x.test.mjs', "import { extractFacts } from '../../../model/extract/facts.mjs';\nexport const a = extractFacts;\n"],
  ['ビューアが指摘の重大度を読む', 'viewer/src/x.js', "export const isError = (x) => x.severity === 'error';\n"],
  ['操作の動詞は文言に使える', 'viewer/src/x.js', "export const m = ['畳む', '開く', 'すべて開く'];\n"],
  ['体言止めの文言', 'viewer/src/x.js', "export const m = ['許可なし', 'public サブネットの DB', '全リソース許可'];\n"],
  ['件数の前の「ほか」', 'viewer/src/x.js', 'export const m = (n) => `ほか ${n} 件`;\n'],
  ['英語の属性名は長さに数えない', 'model/extract/x.mjs', "export const m = 'Firehose の processing_configuration_of_the_stream';\n"],
  ['長い名詞', 'model/extract/x.mjs', "export const m = 'ロググループのサブスクリプションフィルター';\n"],
  ['出典の URL だけのコメント', 'model/extract/x.mjs', '// https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_evaluation-logic.html\nexport const a = 1;\n'],
  ['テストが入口と補助を読む', 'test/x.test.mjs', "import { extractFacts } from '../model/extract/facts.mjs';\nimport { evaluate } from '../model/evaluate/evaluate.mjs';\nimport { factsOf } from './support/input.mjs';\nexport const all = [extractFacts, evaluate, factsOf];\n"],
  ['shebang', 'model/x.mjs', '#!/usr/bin/env node\nexport const a = 1;\n'],
  ['文字列の中の //', 'model/x.mjs', "export const a = 'https://example.com // x';\n"],
  ['ビューアで文字列を textContent に入れる', 'viewer/src/x.js', 'export const f = (el, v) => {\n  el.textContent = v;\n};\n'],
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

function lintExports(files) {
  const dir = mkdtempSync(join(tmpdir(), 'iacview-lint-'));
  try {
    for (const [path, code] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), code);
    }
    return spawnSync(process.execPath, [UNUSED_EXPORTS], { cwd: dir, encoding: 'utf8' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const EXPORT_VIOLATIONS = [
  ['どのファイルも読まない export', { 'model/a.mjs': 'export const used = 1;\nexport const unused = 2;\n', 'model/cli.mjs': "import { used } from './a.mjs';\nused;\n" }, /model\/a\.mjs: unused /],
  ['テストだけが読む export', { 'model/a.mjs': 'export const a = 1;\n', 'test/x.test.mjs': "import { a } from '../model/a.mjs';\na;\n" }, /model\/a\.mjs: a /],
  ['どのファイルも読まない export default', { 'viewer/src/v.js': 'export default 1;\n' }, /viewer\/src\/v\.js: default /],
  ['再輸出した名前を読まない', { 'model/a.mjs': 'export const a = 1;\n', 'model/b.mjs': "export { a as renamed } from './a.mjs';\n" }, /model\/b\.mjs: renamed /],
  ['export *', { 'model/a.mjs': 'export const a = 1;\n', 'model/b.mjs': "export * from './a.mjs';\n", 'model/cli.mjs': "import * as all from './b.mjs';\nall;\n" }, /model\/b\.mjs: export \*/],
];

for (const [name, files, expected] of EXPORT_VIOLATIONS) {
  test(`lint が止める: ${name}`, () => {
    const res = lintExports(files);
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, expected);
  });
}

test('lint が止めない: 本体、ビューア、名前空間の import で読む export', () => {
  const res = lintExports({
    'model/a.mjs': 'export const a = 1;\n',
    'model/b.mjs': 'export const b = 1;\nexport const c = 2;\n',
    'viewer/src/v.js': 'export default 1;\n',
    'viewer/src/main.js': "import v from './v.js';\nv;\n",
    'model/cli.mjs': "import { a } from './a.mjs';\nimport * as all from './b.mjs';\n[a, all];\n",
  });
  assert.equal(res.status, 0, res.stderr);
});

test('lint が止める: 引数なしの検査でも、テストの補助が内部を読むこと', () => {
  const dir = mkdtempSync(join(tmpdir(), 'iacview-lint-'));
  try {
    mkdirSync(join(dir, 'test/support'), { recursive: true });
    writeFileSync(join(dir, 'test/support/x.mjs'), "export { indexPlan } from '../../model/extract/plan.mjs';\n");
    const res = spawnSync(process.execPath, [TEST_ENTRANCES], { cwd: dir, encoding: 'utf8' });
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /test\/support\/x\.mjs/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const FLOW_ROWS = join(ROOT, 'scripts/lint/flow-rows.mjs');
const FLOW_TYPES = ['x_kms_key', 'x_queue', 'x_backup_vault'];
const FLOW_CANDIDATES = ['x_queue kms_key_id', 'x_queue destination_vault_arn', 'x_queue dead_letter_arn'];

function lintFlowRows(rows) {
  const dir = mkdtempSync(join(tmpdir(), 'iacview-lint-'));
  try {
    writeFileSync(join(dir, 'services.mjs'), `export const ATTRIBUTE_FLOWS = [${rows.join(', ')}];\n`);
    writeFileSync(join(dir, 'candidates.txt'), `${FLOW_CANDIDATES.join('\n')}\n`);
    writeFileSync(join(dir, 'types.txt'), `${FLOW_TYPES.join('\n')}\n`);
    return spawnSync(process.execPath, [FLOW_ROWS, 'services.mjs', 'candidates.txt', 'types.txt'], { cwd: dir, encoding: 'utf8' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const FLOW_ROW_VIOLATIONS = [
  ['名前の行がスキーマのどの属性にも当たらない', ["{ attribute: /^topic_arn$/, targets: /^x_queue$/, label: '通知' }"], /スキーマに無い/],
  ['指す先の種類の行がスキーマのどの属性にも当たらない', ["{ targets: /^x_backup_vault$/, label: 'バックアップ' }"], /スキーマに無い/],
  ['名前の行の線が、指す先の種類の行だけで引ける', ["{ attribute: /(?:^|_)kms_key_id$/, targets: /^x_kms_key$/, label: '暗号化' }", "{ targets: /^x_kms_key$/, label: '暗号化' }"], /指す先の種類の行だけで同じ線になる/],
  ['指す先の種類が一覧に無い', ["{ attribute: /^dead_letter_arn$/, targets: /^x_topic$/, label: 'デッドレター' }"], /一覧に無い/],
];

for (const [name, rows, expected] of FLOW_ROW_VIOLATIONS) {
  test(`lint が止める: ${name}`, () => {
    const res = lintFlowRows(rows);
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, expected);
  });
}

test('lint が止めない: 名前でしか分からない行と、指す先の種類で決まる行', () => {
  const res = lintFlowRows(["{ attribute: /(?:^|_)vault_arn$/, targets: /^x_backup_vault$/, label: 'バックアップ' }", "{ targets: /^x_kms_key$/, label: '暗号化' }"]);
  assert.equal(res.status, 0, res.stderr);
});
