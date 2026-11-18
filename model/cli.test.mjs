// CLI の入出力。ビルドに依存しないよう、model/ を一時ディレクトリに写し、小さなビューアを置いて動かす。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ICONS_SLOT, MODEL_SLOT } from './derive/html.mjs';

const MODEL_DIR = fileURLToPath(new URL('.', import.meta.url));
const PLAN = {
  format_version: '1.2',
  configuration: { root_module: { resources: [{ address: 'aws_s3_bucket.b', type: 'aws_s3_bucket', name: 'b', mode: 'managed', expressions: {} }] } },
  planned_values: { root_module: { resources: [{ address: 'aws_s3_bucket.b', type: 'aws_s3_bucket', name: 'b', mode: 'managed', values: { bucket: 'b' } }] } },
  resource_changes: [],
};
const PLAN_TEXT = JSON.stringify(PLAN);
const NEXT = 'terraform show -json plan.out > plan.json';

let root;
let cwd;

before(() => {
  // 空白と日本語を含むパスでも動くこと（npx の置き場所は選べない）
  root = join(realpathSync(mkdtempSync(join(tmpdir(), 'infralens-cli-'))), 'パス に 空白');
  cwd = join(root, 'work');
  mkdirSync(join(root, 'dist'), { recursive: true });
  mkdirSync(cwd);
  cpSync(MODEL_DIR, join(root, 'model'), { recursive: true, filter: (src) => basename(src) !== 'fixtures' });
  writeFileSync(join(root, 'package.json'), '{"version":"9.9.9","type":"module"}');
  symlinkSync(fileURLToPath(new URL('../node_modules', import.meta.url)), join(root, 'node_modules'));
  writeFileSync(join(root, 'dist/index.html'), `<!doctype html><head></head><body>${MODEL_SLOT}${ICONS_SLOT}</body>`);
  writeFileSync(join(root, 'dist/icons.json'), '{}');
  writeFileSync(join(cwd, 'plan.json'), PLAN_TEXT);
});

after(() => rmSync(root, { recursive: true, force: true }));

const run = (args, input) => spawnSync(process.execPath, [join(root, 'model/cli.mjs'), ...args], { cwd, input, encoding: 'utf8' });
const clean = (name) => rmSync(join(cwd, name), { force: true });

test('plan だけで infralens.html を出し、出力先の絶対パスを表示する', () => {
  clean('infralens.html');
  const res = run(['plan.json']);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout.trim(), resolve(cwd, 'infralens.html'));
  const html = readFileSync(join(cwd, 'infralens.html'), 'utf8');
  assert.ok(html.includes('aws_s3_bucket.b'));
  assert.ok(html.includes('Content-Security-Policy'));
});

test('読めない参照があるときだけ、件数を標準エラーに出す', () => {
  clean('infralens.html');
  assert.ok(!run(['plan.json']).stderr.includes('読めない参照'));
  const unread = structuredClone(PLAN);
  unread.configuration.root_module.resources[0].expressions.policy = { references: ['local.policy'] };
  unread.resource_changes = [{ address: 'aws_s3_bucket.b', type: 'aws_s3_bucket', change: { after: { bucket: 'b' }, after_unknown: { policy: true } } }];
  writeFileSync(join(cwd, 'unread.json'), JSON.stringify(unread));
  const res = run(['unread.json', '-o', 'unread.html', '--force']);
  assert.match(res.stderr, /読めない参照 1 件/);
  assert.equal(res.status, 0);
});

test('既存の出力先は上書きせず、中身も変えない', () => {
  writeFileSync(join(cwd, 'kept.html'), 'kept');
  const res = run(['plan.json', '-o', 'kept.html']);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /既存のファイル/);
  assert.equal(readFileSync(join(cwd, 'kept.html'), 'utf8'), 'kept');
});

test('--force なら上書きする', () => {
  writeFileSync(join(cwd, 'forced.html'), 'kept');
  assert.equal(run(['plan.json', '-o', 'forced.html', '--force']).status, 0);
  assert.notEqual(readFileSync(join(cwd, 'forced.html'), 'utf8'), 'kept');
});

test('- で標準入力から読む', () => {
  clean('stdin.html');
  const res = run(['-', '-o', 'stdin.html'], PLAN_TEXT);
  assert.equal(res.status, 0, res.stderr);
  assert.ok(existsSync(join(cwd, 'stdin.html')));
  assert.ok(JSON.parse(run(['model', '-'], PLAN_TEXT).stdout).nodes);
  assert.equal(JSON.parse(run(['extract', '-'], PLAN_TEXT).stdout).schema, 'infralens.facts/2');
});

test('model はこれまでどおり JSON を標準出力に出し、HTML を作らない', () => {
  clean('infralens.html');
  const res = run(['model', 'plan.json']);
  assert.equal(res.status, 0, res.stderr);
  assert.ok(JSON.parse(res.stdout).views);
  assert.ok(!existsSync(join(cwd, 'infralens.html')));
});

test('--before を付けると、その入力との差分になり、指摘は後の時点のものを持つ', () => {
  const old = structuredClone(PLAN);
  const bucket = (name) => ({ address: `aws_s3_bucket.${name}`, type: 'aws_s3_bucket', name, mode: 'managed' });
  old.configuration.root_module.resources.push({ ...bucket('old'), expressions: {} });
  old.planned_values.root_module.resources.push({ ...bucket('old'), values: { bucket: 'old' } });
  writeFileSync(join(cwd, 'old.json'), JSON.stringify(old));
  const res = run(['model', 'plan.json', '--before', 'old.json']);
  assert.equal(res.status, 0, res.stderr);
  const model = JSON.parse(res.stdout);
  assert.deepEqual(model.meta.diff.nodes, { added: 0, removed: 1, changed: 0 });
  assert.equal(model.nodes.find((n) => n.id === 'aws_s3_bucket.old')?.diff, 'removed');
  assert.deepEqual(model.findings, JSON.parse(run(['model', 'plan.json']).stdout).findings);
  clean('diff.html');
  assert.equal(run(['plan.json', '--before', 'old.json', '-o', 'diff.html']).status, 0);
  assert.ok(readFileSync(join(cwd, 'diff.html'), 'utf8').includes('"removed"'));
  assert.match(run(['model', 'plan.json', '--before', '-']).stderr, /標準入力は不可/);
});

test('BOM 付きの UTF-8 と、PowerShell の UTF-16 の plan を読む', () => {
  writeFileSync(join(cwd, 'bom.json'), `﻿${PLAN_TEXT}`);
  writeFileSync(join(cwd, 'utf16.json'), Buffer.from(`﻿${PLAN_TEXT}`, 'utf16le'));
  assert.ok(JSON.parse(run(['model', 'bom.json']).stdout).views);
  assert.ok(JSON.parse(run(['model', 'utf16.json']).stdout).views);
});

const WRONG_INPUTS = [
  ['バイナリの plan', Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), Buffer.alloc(32)]), /バイナリの plan/],
  ['空のファイル', '', /空のファイル/],
  ['state の JSON', '{"format_version":"1.0","values":{"root_module":{}}}', /対応していない入力/],
  ['tfstate', '{"version":4,"serial":1,"resources":[]}', /対応していない入力/],
  ['terraform plan -json の出力', '{"@level":"info"}\n{"@level":"info"}\n', /対応していない入力/],
  ['HCL', 'resource "aws_s3_bucket" "b" {}', /対応していない入力/],
  ['null', 'null', /対応していない入力/],
];

for (const [name, content, message] of WRONG_INPUTS) {
  test(`${name} を渡すと、次のコマンドが分かるエラーにする`, () => {
    clean('infralens.html');
    writeFileSync(join(cwd, 'wrong'), content);
    const res = run(['wrong']);
    assert.equal(res.status, 1);
    assert.match(res.stderr, message);
    assert.ok(res.stderr.includes(NEXT));
    assert.ok(!res.stderr.includes('    at '), res.stderr);
    assert.ok(!existsSync(join(cwd, 'infralens.html')));
  });
}

test('無いファイルとディレクトリは、スタックトレースを出さずに次のコマンドを示す', () => {
  [run(['missing.json']), run(['.'])].forEach((res) => {
    assert.equal(res.status, 1);
    assert.ok(res.stderr.includes(NEXT), res.stderr);
    assert.ok(!res.stderr.includes('    at '), res.stderr);
  });
});

test('tf-dir が無いディレクトリならエラーにする', () => {
  const res = run(['plan.json', 'out.html']);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /out\.html: ディレクトリなし/);
});

test('知らないオプションと引数なしは、スタックトレースなしで失敗する', () => {
  const unknown = run(['plan.json', '--nope']);
  assert.equal(unknown.status, 1);
  assert.ok(!unknown.stderr.includes('    at '), unknown.stderr);
  assert.equal(run([]).status, 1);
  assert.match(run(['--help']).stdout, /usage:/);
  assert.equal(run(['--version']).stdout.trim(), '9.9.9');
});

test('CloudFormation のテンプレートも標準入力から読む', () => {
  const template = 'Resources:\n  Q:\n    Type: AWS::SQS::Queue\n    Properties:\n      QueueName: q\n';
  const res = run(['model', '-'], template);
  assert.equal(res.status, 0, res.stderr);
  assert.ok(JSON.parse(res.stdout).nodes.some((n) => n.type === 'aws_sqs_queue'));
});

test('出力先がディレクトリなら、そう伝える', () => {
  const res = run(['plan.json', '-o', '.']);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /ディレクトリ/);
});

test('constructor のような名前のファイルをコマンドと取り違えない', () => {
  writeFileSync(join(cwd, 'constructor'), PLAN_TEXT);
  clean('infralens.html');
  assert.equal(run(['constructor']).status, 0);
});
