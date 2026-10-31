// 評価器は正本だけを読んで指摘を返す
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate } from './evaluate.mjs';

const resource = (id, type, extra = {}) => ({ id, type, mode: 'managed', name: id.split('.').at(-1), values: {}, ...extra });
const relation = (type, from, to, extra = {}) => ({ id: `${type}:${from}->${to}`, type, from, to, basis: 'declared', detail: {}, evidence: [{ address: from }], ...extra });
const summary = (findings) => findings.map((x) => `${x.severity} ${x.rule} ${x.target}`).sort();

function iamFacts(allowActions) {
  return {
    resources: [resource('aws_lambda_function.fn', 'aws_lambda_function'), resource('aws_iam_role.r', 'aws_iam_role')],
    relations: [relation('assume', 'aws_lambda_function.fn', 'aws_iam_role.r'), relation('allow', 'aws_iam_role.r', 'any:*', { detail: { actions: allowActions } })],
  };
}

test('Action も Resource も * の権限は error にする', () => {
  assert.deepEqual(summary(evaluate(iamFacts(['*']))), ['error admin-access aws_lambda_function.fn']);
});

test('サービス単位の全リソース許可は warning にする', () => {
  const findings = evaluate(iamFacts(['ses:SendEmail']));
  assert.deepEqual(summary(findings), ['warning broad-access aws_lambda_function.fn']);
  assert.match(findings[0].message, /ses/);
});

test('AdministratorAccess は error、ReadOnlyAccess は warning にする', () => {
  const facts = (policy) => ({
    resources: [resource('aws_instance.a', 'aws_instance'), resource('aws_iam_role.r', 'aws_iam_role')],
    relations: [relation('assume', 'aws_instance.a', 'aws_iam_role.r'), relation('managed-policy', 'aws_iam_role.r', `managed:${policy}`)],
  });
  assert.deepEqual(summary(evaluate(facts('AdministratorAccess'))), ['error admin-access aws_instance.a']);
  assert.deepEqual(summary(evaluate(facts('ReadOnlyAccess'))), ['warning broad-access aws_instance.a']);
});

test('使う側が分からないロールの全リソース許可は、ロールに付ける', () => {
  const facts = { resources: [resource('aws_iam_role.r', 'aws_iam_role')], relations: [relation('allow', 'aws_iam_role.r', 'any:*', { detail: { actions: ['ses:SendEmail'] } })] };
  assert.deepEqual(summary(evaluate(facts)), ['warning broad-access aws_iam_role.r']);
});

test('public サブネットの DB と、外部公開の設定の DB は error にする', () => {
  const facts = {
    resources: [
      resource('aws_db_instance.pub', 'aws_db_instance'),
      resource('aws_db_instance.flag', 'aws_db_instance', { attrs: { publicly_accessible: true } }),
      resource('aws_db_instance.ok', 'aws_db_instance'),
      resource('aws_subnet.pub', 'aws_subnet'),
      resource('aws_subnet.priv', 'aws_subnet'),
      resource('aws_route_table.pub', 'aws_route_table'),
      resource('aws_internet_gateway.i', 'aws_internet_gateway'),
    ],
    relations: [
      relation('in-subnet', 'aws_db_instance.pub', 'aws_subnet.pub'),
      relation('in-subnet', 'aws_db_instance.ok', 'aws_subnet.priv'),
      relation('route-table', 'aws_subnet.pub', 'aws_route_table.pub'),
      relation('route', 'aws_route_table.pub', 'aws_internet_gateway.i'),
    ],
  };
  assert.deepEqual(summary(evaluate(facts)), ['error public-database aws_db_instance.flag', 'error public-database aws_db_instance.pub']);
});

function openSgFacts(type, ports) {
  const id = `${type}.x`;
  return {
    resources: [resource(id, type)],
    relations: [relation('has-sg', id, 'aws_security_group.s'), relation('sg-ingress', 'cidr:0.0.0.0/0', 'aws_security_group.s', { detail: { ports } })],
  };
}
const port = (n) => ({ protocol: 'tcp', from: n, to: n });

test('インターネット全体に開いた SG は、ポートに関係なく warning にする', () => {
  assert.deepEqual(summary(evaluate(openSgFacts('aws_instance', port(22)))), ['warning open-ingress aws_instance.x']);
  assert.deepEqual(summary(evaluate(openSgFacts('aws_instance', port(443)))), ['warning open-ingress aws_instance.x']);
});

test('公開が役割のロードバランサーが 1 ポートだけ開いているのは指摘しない', () => {
  assert.deepEqual(evaluate(openSgFacts('aws_lb', port(443))), []);
  assert.deepEqual(evaluate(openSgFacts('aws_lb', port(8443))), []);
});

test('ロードバランサーでも、ポートの範囲や全ポートを開いていたら warning にする', () => {
  assert.deepEqual(summary(evaluate(openSgFacts('aws_lb', { protocol: 'tcp', from: 0, to: 65535 }))), ['warning open-ingress aws_lb.x']);
  assert.deepEqual(summary(evaluate(openSgFacts('aws_lb', { protocol: '-1', from: 0, to: 0 }))), ['warning open-ingress aws_lb.x']);
});

test('ルールは差し替えられる', () => {
  const rule = { id: 'no-lambda', severity: 'warning', check: (f) => f.resourcesOfType('aws_lambda_function').map((r) => ({ target: r.id, message: 'Lambda 禁止', evidence: [] })) };
  assert.deepEqual(summary(evaluate(iamFacts(['*']), [rule])), ['warning no-lambda aws_lambda_function.fn']);
});

test('ルールが無ければ指摘も無い（評価は任意）', () => {
  assert.deepEqual(evaluate(iamFacts(['*']), []), []);
});

test('同じ相手の同じサービスへの許可は1件にまとめる', () => {
  const facts = iamFacts(['*']);
  const withManaged = { ...facts, relations: [...facts.relations, relation('managed-policy', 'aws_iam_role.r', 'managed:AdministratorAccess')] };
  const findings = evaluate(withManaged);
  assert.equal(findings.length, 1);
  assert.match(findings[0].message, /AdministratorAccess/);
});
