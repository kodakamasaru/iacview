// 評価器は正本だけを読んで指摘を返す。種類名も ID の形式も読まないので、テストの ID や種類は特定の IaC・クラウドに寄せない
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate } from './evaluate.mjs';

const resource = (id, type = 'any-type', extra = {}) => ({ id, type, managed: true, name: id, values: {}, ...extra });
const relation = (type, from, to, extra = {}) => ({ id: `${type}:${from}->${to}`, type, from, to, basis: 'declared', detail: {}, evidence: [{ address: from }], ...extra });
const summary = (findings) => findings.map((x) => `${x.severity} ${x.rule} ${x.target}`).sort();
const action = (a) => ({ service: a === '*' ? '*' : a.split(':')[0], action: a });

const allow = (role, target, actions, unrestricted = actions) => relation('allow', role, target, { detail: { actions, unrestricted: unrestricted.map(action) } });
const grantFacts = (actions) => ({
  resources: [resource('fn'), resource('identity')],
  relations: [relation('runs-as', 'fn', 'identity'), allow('identity', 'any:*', actions)],
});
const reachFacts = (id, extra = {}, ports = [{ protocol: 'tcp', from: 22, to: 22 }]) => ({
  resources: [resource(id, 'any-type', extra)],
  relations: [relation('internet-access', 'internet', id, { detail: { via: 'network', ports } })],
});

test('全リソースへの許可は、使う主体に warning を付ける', () => {
  const findings = evaluate(grantFacts(['*']));
  assert.deepEqual(summary(findings), ['warning broad-permission fn']);
  assert.match(findings[0].message, /無制限の権限/);
});

test('個別のリソースでも、操作が無制限なら指摘する', () => {
  const facts = { resources: [resource('fn')], relations: [relation('runs-as', 'fn', 'identity'), allow('identity', 'bucket', ['s3:*'])] };
  assert.deepEqual(summary(evaluate(facts)), ['warning broad-permission fn']);
});

test('操作を絞った個別のリソースへの許可は指摘しない', () => {
  const facts = { resources: [resource('fn')], relations: [relation('runs-as', 'fn', 'identity'), allow('identity', 'bucket', ['s3:GetObject'], [])] };
  assert.deepEqual(evaluate(facts), []);
});

test('範囲が分かっている管理ポリシーを指摘する', () => {
  const managed = (scope) => ({
    resources: [resource('vm')],
    relations: [relation('runs-as', 'vm', 'identity'), relation('managed-policy', 'identity', 'managed:p', { detail: { actions: [], scope } })],
  });
  assert.deepEqual(summary(evaluate(managed({ service: '*', access: 'all' }))), ['warning broad-permission vm']);
  assert.deepEqual(evaluate(managed(null)), []);
});

test('使う側が分からない権限は、権限の持ち主に付ける', () => {
  const facts = { resources: [resource('identity')], relations: [allow('identity', 'any:*', ['ses:SendEmail'])] };
  assert.deepEqual(summary(evaluate(facts)), ['warning broad-permission identity']);
});

test('同じ主体の無制限の権限は1件にまとめる', () => {
  const facts = grantFacts(['s3:GetObject', 'sqs:SendMessage']);
  const withManaged = { ...facts, relations: [...facts.relations, relation('managed-policy', 'identity', 'managed:Everything', { detail: { actions: [], scope: { service: '*', access: 'all' } } })] };
  const findings = evaluate(withManaged);
  assert.equal(findings.length, 1);
  assert.match(findings[0].message, /s3:GetObject.*Everything/);
});

test('インターネットから届く入口以外のリソースは warning にする', () => {
  const findings = evaluate(reachFacts('vm'));
  assert.deepEqual(summary(findings), ['warning internet-reachable vm']);
  assert.match(findings[0].message, /tcp\/22/);
});

test('入口の役割を持つリソースは、届いても指摘しない', () => {
  assert.deepEqual(evaluate(reachFacts('lb', { role: 'entry' })), []);
});

test('公開ポリシー・公開 ACL・公開エンドポイントで届くものも指摘する', () => {
  const reach = (via) => ({ resources: [resource('store')], relations: [relation('internet-access', 'internet', 'store', { detail: { via, ports: [] } })] });
  assert.match(evaluate(reach('policy'))[0].message, /公開ポリシー/);
  assert.match(evaluate(reach('endpoint'))[0].message, /公開エンドポイント/);
  assert.match(evaluate(reach('acl'))[0].message, /公開 ACL/);
});

test('到達性が決まらないものは、問題とせず未評価として返す', () => {
  const facts = { resources: [resource('a', 'any-type', { exposure: 'unknown' }), resource('b', 'any-type', { exposure: 'private' }), resource('c', 'any-type', { exposure: 'unknown', role: 'entry' })], relations: [] };
  assert.deepEqual(summary(evaluate(facts)), ['unevaluated internet-reachable a']);
});

test('同じ事実なら、種類名と ID の形式が違っても結果は同じ', () => {
  const asFacts = (id, type) => ({ resources: [resource(id, type)], relations: reachFacts(id).relations });
  const results = [
    ['aws_db_instance.db', 'aws_db_instance'],
    ['arn:aws:cloudformation:ap-northeast-1:123456789012:stack/app/Db', 'AWS::RDS::DBInstance'],
    ['google_sql_database_instance.db', 'google_sql_database_instance'],
  ].map(([id, type]) => evaluate(asFacts(id, type)).map((x) => `${x.severity} ${x.rule} ${x.message}`));
  assert.deepEqual(results[1], results[0]);
  assert.deepEqual(results[2], results[0]);
});

test('ルールは差し替えられる', () => {
  const rule = { id: 'no-vm', severity: 'warning', check: (f) => f.resourcesOfType('vm-type').map((r) => ({ target: r.id, message: 'VM 禁止', evidence: [] })) };
  assert.deepEqual(summary(evaluate({ resources: [resource('a', 'vm-type')], relations: [] }, {}, [rule])), ['warning no-vm a']);
});

test('ルールが無ければ指摘も無い（評価は任意）', () => {
  assert.deepEqual(evaluate(grantFacts(['*']), {}, []), []);
});

test('設定で重大度を変え、off のルールは動かさない', () => {
  const facts = grantFacts(['ses:SendEmail']);
  assert.deepEqual(summary(evaluate(facts, { rules: { 'broad-permission': 'error' } })), ['error broad-permission fn']);
  assert.deepEqual(evaluate(facts, { rules: { 'broad-permission': 'off' } }), []);
});

test('ignore は同じルールの同じ ID の指摘だけを外す', () => {
  const facts = grantFacts(['ses:SendEmail']);
  assert.deepEqual(evaluate(facts, { ignore: [{ rule: 'broad-permission', target: 'fn' }] }), []);
  assert.equal(evaluate(facts, { ignore: [{ rule: 'internet-reachable', target: 'fn' }] }).length, 1);
  assert.equal(evaluate(facts, { ignore: [{ rule: 'broad-permission', target: 'other' }] }).length, 1);
});

test('ignore の target は形式を解釈しない（Terraform 以外の ID でも使える）', () => {
  const id = 'arn:aws:cloudformation:ap-northeast-1:123456789012:stack/app/Fn';
  const facts = { resources: [resource(id), resource('identity')], relations: [relation('runs-as', id, 'identity'), allow('identity', 'any:*', ['ses:SendEmail'])] };
  assert.deepEqual(evaluate(facts, { ignore: [{ rule: 'broad-permission', target: id }] }), []);
});

test('設定の誤りはエラーにする', () => {
  const facts = grantFacts(['ses:SendEmail']);
  assert.throws(() => evaluate(facts, { rules: { 'broad-permision': 'off' } }), /不明なルール: broad-permision/);
  assert.throws(() => evaluate(facts, { rules: { 'broad-permission': 'info' } }), /重大度が不正/);
  assert.throws(() => evaluate(facts, { ignore: [{ rule: 'nope', target: 'x' }] }), /不明なルール: nope/);
  assert.throws(() => evaluate(facts, { ignore: [{ rule: 'broad-permission' }] }), /target が不正/);
  assert.throws(() => evaluate(facts, { rule: {} }), /不明な項目: rule/);
});
