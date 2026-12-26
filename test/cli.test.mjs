import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ICONS_SLOT, MODEL_SLOT } from '../model/derive/html.mjs';
import { FACTS_SCHEMA } from '../model/schema.mjs';

const REPOSITORY = fileURLToPath(new URL('../', import.meta.url));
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
  root = join(realpathSync(mkdtempSync(join(tmpdir(), 'iacview-cli-'))), 'パス に 空白');
  cwd = join(root, 'work');
  mkdirSync(join(root, 'dist'), { recursive: true });
  mkdirSync(cwd);
  for (const box of ['clouds', 'iac', 'model']) cpSync(join(REPOSITORY, box), join(root, box), { recursive: true, filter: (src) => basename(src) !== 'test' });
  writeFileSync(join(root, 'package.json'), '{"version":"9.9.9","type":"module"}');
  symlinkSync(fileURLToPath(new URL('../node_modules/', import.meta.url)), join(root, 'node_modules'));
  writeFileSync(join(root, 'dist/index.html'), `<!doctype html><head></head><body>${MODEL_SLOT}${ICONS_SLOT}</body>`);
  writeFileSync(join(root, 'dist/icons.json'), '{}');
  writeFileSync(join(cwd, 'plan.json'), PLAN_TEXT);
});

after(() => rmSync(root, { recursive: true, force: true }));

const run = (args, input) => spawnSync(process.execPath, [join(root, 'model/cli.mjs'), ...args], { cwd, input, encoding: 'utf8' });
const clean = (name) => rmSync(join(cwd, name), { force: true });

test('plan だけで iacview.html を出し、出力先の絶対パスを表示する', () => {
  clean('iacview.html');
  const res = run(['plan.json']);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout.trim(), resolve(cwd, 'iacview.html'));
  const html = readFileSync(join(cwd, 'iacview.html'), 'utf8');
  assert.ok(html.includes('aws_s3_bucket.b'));
  assert.ok(html.includes('Content-Security-Policy'));
});

test('読めない参照があるときだけ、件数を標準エラーに出す', () => {
  clean('iacview.html');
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
  assert.equal(JSON.parse(run(['extract', '-'], PLAN_TEXT).stdout).schema, FACTS_SCHEMA);
});

test('model はこれまでどおり JSON を標準出力に出し、HTML を作らない', () => {
  clean('iacview.html');
  const res = run(['model', 'plan.json']);
  assert.equal(res.status, 0, res.stderr);
  assert.ok(JSON.parse(res.stdout).views);
  assert.ok(!existsSync(join(cwd, 'iacview.html')));
});

function writePlan(name, { old = false, admin = false } = {}) {
  const plan = structuredClone(PLAN);
  const add = (address, type, values, expressions = {}) => {
    const entry = { address, type, name: address.split('.')[1], mode: 'managed' };
    plan.configuration.root_module.resources.push({ ...entry, expressions });
    plan.planned_values.root_module.resources.push({ ...entry, values });
  };
  if (old) add('aws_s3_bucket.old', 'aws_s3_bucket', { bucket: 'old' });
  if (admin) {
    add('aws_iam_role.admin', 'aws_iam_role', { name: 'admin', assume_role_policy: JSON.stringify({ Statement: [{ Effect: 'Allow', Principal: { Service: 'lambda.amazonaws.com' }, Action: 'sts:AssumeRole' }] }) });
    add('aws_iam_role_policy.admin', 'aws_iam_role_policy', { role: 'admin', policy: JSON.stringify({ Statement: [{ Effect: 'Allow', Action: '*', Resource: '*' }] }) }, { role: { references: ['aws_iam_role.admin.id', 'aws_iam_role.admin'] } });
  }
  writeFileSync(join(cwd, name), JSON.stringify(plan));
}

const modelJson = (args) => {
  const res = run(['model', ...args]);
  assert.equal(res.status, 0, res.stderr);
  return JSON.parse(res.stdout);
};
const withoutDiff = (findings) => findings.map(({ diff: _diff, ...x }) => x);

test('--before を付けると、その入力との差分になる。HTML も作る', () => {
  writePlan('old.json', { old: true });
  const model = modelJson(['plan.json', '--before', 'old.json']);
  assert.deepEqual(model.meta.diff.nodes, { added: 0, removed: 1, changed: 0 });
  assert.equal(model.nodes.find((n) => n.id === 'aws_s3_bucket.old')?.diff, 'removed');
  clean('diff.html');
  assert.equal(run(['plan.json', '--before', 'old.json', '-o', 'diff.html']).status, 0);
  assert.ok(readFileSync(join(cwd, 'diff.html'), 'utf8').includes('"removed"'));
});

test('--before の指摘は後の時点のもので、新規と解消を分ける', () => {
  writePlan('admin.json', { admin: true });
  const added = modelJson(['admin.json', '--before', 'plan.json']);
  assert.ok(added.findings.length > 0);
  assert.deepEqual(withoutDiff(added.findings), modelJson(['admin.json']).findings);
  assert.deepEqual(added.findings.map((x) => [x.rule, x.target, x.diff]), [['broad-permission', 'aws_iam_role.admin', 'added']]);
  assert.deepEqual(added.meta.diff.findings, { added: 1, removed: 0 });
  const resolved = modelJson(['plan.json', '--before', 'admin.json']);
  assert.deepEqual(resolved.findings, []);
  assert.deepEqual(resolved.meta.diff.resolvedFindings.map((x) => x.target), ['aws_iam_role.admin']);
  assert.deepEqual(resolved.meta.diff.findings, { added: 0, removed: 1 });
});

test('評価しない diff は、問題の件数を持たない（未評価と問題なしを区別する）', () => {
  writePlan('admin.json', { admin: true });
  for (const [name, plan] of [['before.facts.json', 'admin.json'], ['after.facts.json', 'plan.json']]) writeFileSync(join(cwd, name), run(['extract', plan]).stdout);
  const res = run(['diff', 'before.facts.json', 'after.facts.json']);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(JSON.parse(res.stdout).meta.diff.findings, undefined);
});

test('--before の誤った使い方は、理由を出して止める', () => {
  assert.match(run(['model', 'plan.json', '--before', '-']).stderr, /標準入力は不可/);
  assert.match(run(['model', 'plan.json', '--before', 'nothing.json']).stderr, /nothing\.json/);
  assert.match(run(['model', '--stack', 'a=plan.json', '--before', 'plan.json']).stderr, /--stack は併用不可/);
  assert.match(run(['extract', 'plan.json', '--before', 'plan.json']).stderr, /HTML と model だけ/);
});

test('--stack と入力を一緒に渡すと、入力を黙って捨てずに止める', () => {
  for (const args of [['model', 'plan.json', '--stack', 'a=plan.json'], ['extract', 'plan.json', '--stack', 'a=plan.json'], ['plan.json', '--stack', 'a=plan.json', '-o', 'both.html']]) {
    const res = run(args);
    assert.equal(res.status, 1, args.join(' '));
    assert.match(res.stderr, /入力（plan\.json）と --stack は併用不可/);
  }
  assert.ok(!existsSync(join(cwd, 'both.html')));
  const stacked = run(['model', '--stack', 'a=plan.json', '--stack', 'b=plan.json']);
  assert.equal(stacked.status, 0, stacked.stderr);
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
    clean('iacview.html');
    writeFileSync(join(cwd, 'wrong'), content);
    const res = run(['wrong']);
    assert.equal(res.status, 1);
    assert.match(res.stderr, message);
    assert.ok(res.stderr.includes(NEXT));
    assert.ok(!res.stderr.includes('    at '), res.stderr);
    assert.ok(!existsSync(join(cwd, 'iacview.html')));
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
  clean('iacview.html');
  assert.equal(run(['constructor']).status, 0);
});

test('derive は、根拠のアドレスが正本のどこにも無い権限でも落ちない', () => {
  const plan = {
    format_version: '1.2',
    configuration: { root_module: { resources: [
      { address: 'aws_iam_role.backup', type: 'aws_iam_role', name: 'backup', mode: 'managed', expressions: {} },
      { address: 'aws_iam_role_policy_attachment.backup', type: 'aws_iam_role_policy_attachment', name: 'backup', mode: 'managed', expressions: { role: { references: ['aws_iam_role.backup.name', 'aws_iam_role.backup'] } } },
    ] } },
    planned_values: { root_module: { resources: [
      { address: 'aws_iam_role.backup', type: 'aws_iam_role', name: 'backup', mode: 'managed', values: { name: 'backup', assume_role_policy: JSON.stringify({ Statement: [{ Effect: 'Allow', Principal: { Service: 'backup.amazonaws.com' }, Action: 'sts:AssumeRole' }] }) } },
      { address: 'aws_iam_role_policy_attachment.backup', type: 'aws_iam_role_policy_attachment', name: 'backup', mode: 'managed', values: { role: 'backup', policy_arn: 'arn:aws:iam::aws:policy/service-role/AWSBackupServiceRolePolicyForBackup' } },
    ] } },
  };
  writeFileSync(join(cwd, 'backup-plan.json'), JSON.stringify(plan));
  const extracted = run(['extract', 'backup-plan.json']);
  assert.equal(extracted.status, 0, extracted.stderr);
  const facts = JSON.parse(extracted.stdout);
  const grant = facts.relations.find((r) => r.type === 'grant' && r.detail.access === 'service');
  assert.ok(grant, 'サービス用の定義済みポリシーの権限');
  const address = grant.evidence[0].address;
  delete facts.configs[address];
  facts.resources = facts.resources.filter((r) => r.id !== address);
  writeFileSync(join(cwd, 'backup-facts.json'), JSON.stringify(facts));
  const derived = run(['derive', 'backup-facts.json']);
  assert.equal(derived.status, 0, derived.stderr);
  assert.ok(JSON.parse(derived.stdout).views.permission);
  clean('backup-plan.json');
  clean('backup-facts.json');
});

test('rules は、設定に書けるルールと既定の重大度を一覧する', () => {
  const res = run(['rules']);
  assert.equal(res.status, 0, res.stderr);
  const rules = JSON.parse(res.stdout);
  assert.ok(rules.length > 0);
  writeFileSync(join(cwd, 'all-off.json'), JSON.stringify({ rules: Object.fromEntries(rules.map(({ id }) => [id, 'off'])) }));
  const model = run(['model', 'plan.json', '--config', 'all-off.json']);
  assert.equal(model.status, 0, model.stderr);
  assert.deepEqual(JSON.parse(model.stdout).findings ?? [], []);
  clean('all-off.json');
});
