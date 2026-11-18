import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { moduleCalls, parseLocalTexts, scanStack } from './terraform/source.mjs';

/** ファイルの木を一時ディレクトリに作って、fn に渡す */
function withStack(files, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'infralens-modules-'));
  try {
    Object.entries(files).forEach(([path, text]) => {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    });
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const LAMBDA = 'resource "aws_lambda_function" "this" {\n  dynamic "environment" {\n    for_each = [1]\n    content {\n      variables = var.env\n    }\n  }\n}\n';

test('parseLocalTexts は locals の各値のコードを、複数行の値も閉じるまで読む。コメントは除く', () => {
  const text = 'locals {\n  consume = ["sqs:ReceiveMessage", "sqs:DeleteMessage"] # 受信\n  names = [\n    "a",\n    "b",\n  ]\n  n = 1\n}\n';
  const texts = parseLocalTexts(text);
  assert.equal(texts.consume.trim(), '["sqs:ReceiveMessage", "sqs:DeleteMessage"]');
  assert.deepEqual(texts.names.replace(/\s+/g, ''), '["a","b",]');
  assert.equal(texts.n, '1');
});

test('parseLocalTexts は文字列・ヒアドキュメントの中の括弧と = を数えず、閉じ括弧が値と同じ行でも切り詰めない', () => {
  const text = [
    'locals {',
    '  a = 1',
    '  re = "arn:aws:s3:::x/["',
    '  doc = <<EOT',
    'FOO = ${var.secret} {',
    'EOT',
    '  b = [',
    '    "x", var.y] }',
    'resource "aws_s3_bucket" "b" {',
    '  bucket = "b"',
    '}',
    'locals { one = ["s3:GetObject"] }',
  ].join('\n');
  const texts = parseLocalTexts(text);
  assert.deepEqual(Object.keys(texts).sort(), ['a', 'b', 'doc', 'one', 're']);
  assert.equal(texts.re, '"arn:aws:s3:::x/["');
  assert.ok(texts.doc.includes('FOO = ${var.secret}'));
  assert.equal(texts.b.replace(/\s+/g, ''), '["x",var.y]');
  assert.equal(texts.one, '["s3:GetObject"]');
});

test('moduleCalls は module ブロックの source だけを読む', () => {
  const text = 'terraform {\n  required_providers {\n    aws = {\n      source = "hashicorp/aws"\n    }\n  }\n}\nmodule "a" {\n  source = "./a"\n}\n';
  assert.deepEqual(moduleCalls(text), [{ name: 'a', source: './a' }]);
});

test('moduleCalls は 1 行の module ブロックも読む', () => {
  assert.deepEqual(moduleCalls('module "a" { source = "./a" }\n'), [{ name: 'a', source: './a' }]);
});

test('modules.json のモジュールは、module ブロックを読めなくても使う', () => {
  const manifest = JSON.stringify({ Modules: [{ Key: 'gen', Dir: 'gen' }] });
  const scanned = withStack({ 'main.tf': '', '.terraform/modules/modules.json': manifest, 'gen/main.tf': LAMBDA }, scanStack);
  assert.ok(scanned.dynamics['module.gen.aws_lambda_function.this']);
});

test('.terraform が無くても、ローカルのモジュールの dynamic を読む', () => {
  const scanned = withStack({ 'main.tf': 'module "fn" {\n  source = "./modules/fn"\n}\n', 'modules/fn/main.tf': LAMBDA }, scanStack);
  assert.deepEqual(scanned.dynamics['module.fn.aws_lambda_function.this'], { environment: ['var.env'] });
  assert.deepEqual(scanned.unreadModules, []);
});

test('入れ子のローカルモジュールもたどる', () => {
  const scanned = withStack({ 'main.tf': 'module "a" {\n  source = "./a"\n}\n', 'a/main.tf': 'module "b" {\n  source = "../b"\n}\n', 'b/main.tf': LAMBDA }, scanStack);
  assert.ok(scanned.dynamics['module.a.module.b.aws_lambda_function.this']);
});

test('リモートのモジュールと、見つからないローカルのモジュールは未読として返す', () => {
  const scanned = withStack({ 'main.tf': 'module "vpc" {\n  source = "terraform-aws-modules/vpc/aws"\n}\nmodule "gone" {\n  source = "./gone"\n}\n' }, scanStack);
  assert.deepEqual(scanned.unreadModules, ['module.vpc', 'module.gone']);
});

test('modules.json があればリモートのモジュールも読む', () => {
  const manifest = JSON.stringify({ Modules: [{ Key: '', Dir: '.' }, { Key: 'vpc', Dir: '.terraform/modules/vpc' }] });
  const scanned = withStack({ 'main.tf': 'module "vpc" {\n  source = "terraform-aws-modules/vpc/aws"\n}\n', '.terraform/modules/modules.json': manifest, '.terraform/modules/vpc/main.tf': LAMBDA }, scanStack);
  assert.ok(scanned.dynamics['module.vpc.aws_lambda_function.this']);
  assert.deepEqual(scanned.unreadModules, []);
});
