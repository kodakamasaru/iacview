import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate } from '../../model/evaluate/evaluate.mjs';

const resource = (id, type = 'any-type', extra = {}) => ({ id, type, managed: true, name: id, values: {}, ...extra });
const relation = (type, from, to, extra = {}) => ({ id: `${type}:${from}->${to}`, type, from, to, basis: 'declared', detail: {}, evidence: [{ address: from }], ...extra });
const summary = (findings) => findings.map((x) => `${x.severity} ${x.rule} ${x.target}`).sort();
const grant = (from, to, targets, actions, labels = ['ses:SendEmail']) => relation('grant', from, to, { detail: { scope: { targets, actions }, actions: labels, services: [] } });
const grantFacts = (targets = 'all', actions = 'listed') => ({
  resources: [resource('fn'), resource('identity')],
  relations: [relation('runs-as', 'fn', 'identity'), grant('identity', 'any:*', targets, actions)],
});
const reachFacts = (id, extra = {}, ports = [{ protocol: 'tcp', from: 22, to: 22 }]) => ({
  resources: [resource(id, 'any-type', extra)],
  relations: [relation('internet-access', 'internet', id, { detail: { via: 'network', ports } })],
});

test('対象か操作を絞っていない権限は、使う主体に warning を付ける', () => {
  for (const [targets, actions] of [['all', 'listed'], ['listed', 'all'], ['all', 'all']]) {
    const findings = evaluate(grantFacts(targets, actions));
    assert.deepEqual(summary(findings), ['warning broad-permission fn']);
    assert.match(findings[0].message, /無制限の権限/);
  }
});

test('絞っている権限は既定で指摘しない。pattern と unknown は既定で動かない', () => {
  assert.deepEqual(evaluate(grantFacts('listed', 'listed')), []);
  assert.deepEqual(evaluate(grantFacts('pattern', 'pattern')), []);
  assert.deepEqual(evaluate(grantFacts('unknown', 'unknown')), []);
});

test('権限の主体が読めない処理は、無制限の権限を未評価にする', () => {
  const facts = { resources: [{ ...resource('vm'), identity: 'unknown' }], relations: [] };
  assert.deepEqual(summary(evaluate(facts)), ['unevaluated broad-permission vm']);
});

test('pattern-permission と unknown-permission は設定で有効にできる', () => {
  assert.deepEqual(summary(evaluate(grantFacts('pattern', 'listed'), { rules: { 'pattern-permission': 'warning' } })), ['warning pattern-permission fn']);
  assert.deepEqual(summary(evaluate(grantFacts('unknown', 'unknown'), { rules: { 'unknown-permission': 'error' } })), ['error unknown-permission fn']);
});

test('操作の書かれていない定義済みの権限は、名前で示す', () => {
  const facts = { resources: [resource('vm')], relations: [relation('runs-as', 'vm', 'identity'), grant('identity', 'preset:AdministratorAccess', 'all', 'all', [])] };
  assert.match(evaluate(facts)[0].message, /無制限の権限（AdministratorAccess）/);
});

test('使う側が分からない権限は、権限の持ち主に付ける', () => {
  const facts = { resources: [resource('identity')], relations: [grant('identity', 'any:*', 'all', 'listed')] };
  assert.deepEqual(summary(evaluate(facts)), ['warning broad-permission identity']);
});

test('同じ主体の権限は1件にまとめる', () => {
  const facts = grantFacts();
  const more = { ...facts, relations: [...facts.relations, grant('identity', 'preset:Everything', 'all', 'all', [])] };
  const findings = evaluate(more);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].message, '無制限の権限（Everything, ses:SendEmail）');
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
  const rule = { id: 'no-vm', severity: 'warning', check: (f) => f.resources().filter((r) => r.type === 'vm-type').map((r) => ({ target: r.id, message: 'VM 禁止', evidence: [] })) };
  assert.deepEqual(summary(evaluate({ resources: [resource('a', 'vm-type')], relations: [] }, {}, [rule])), ['warning no-vm a']);
});

test('ルールが無ければ指摘も無い（評価は任意）', () => {
  assert.deepEqual(evaluate(grantFacts(), {}, []), []);
});

test('設定で重大度を変え、off のルールは動かさない', () => {
  const facts = grantFacts();
  assert.deepEqual(summary(evaluate(facts, { rules: { 'broad-permission': 'error' } })), ['error broad-permission fn']);
  assert.deepEqual(evaluate(facts, { rules: { 'broad-permission': 'off' } }), []);
});

test('ignore は同じルールの同じ ID の指摘だけを外す', () => {
  const facts = grantFacts();
  assert.deepEqual(evaluate(facts, { ignore: [{ rule: 'broad-permission', target: 'fn' }] }), []);
  assert.equal(evaluate(facts, { ignore: [{ rule: 'internet-reachable', target: 'fn' }] }).length, 1);
  assert.equal(evaluate(facts, { ignore: [{ rule: 'broad-permission', target: 'other' }] }).length, 1);
});

test('ignore の target は形式を解釈しない（Terraform 以外の ID でも使える）', () => {
  const id = 'arn:aws:cloudformation:ap-northeast-1:123456789012:stack/app/Fn';
  const facts = { resources: [resource(id), resource('identity')], relations: [relation('runs-as', id, 'identity'), grant('identity', 'any:*', 'all', 'listed')] };
  assert.deepEqual(evaluate(facts, { ignore: [{ rule: 'broad-permission', target: id }] }), []);
});

test('設定の誤りはエラーにする', () => {
  const facts = grantFacts();
  assert.throws(() => evaluate(facts, { rules: { 'broad-permision': 'off' } }), /不明なルール: broad-permision/);
  assert.throws(() => evaluate(facts, { rules: { 'broad-permission': 'info' } }), /重大度が不正/);
  assert.throws(() => evaluate(facts, { ignore: [{ rule: 'nope', target: 'x' }] }), /不明なルール: nope/);
  assert.throws(() => evaluate(facts, { ignore: [{ rule: 'broad-permission' }] }), /target が不正/);
  assert.throws(() => evaluate(facts, { rule: {} }), /不明な項目: rule/);
});

const entryFacts = (targetExtra = {}, ...relations) => ({
  resources: [resource('front', 'any-type', { role: 'entry', displayName: 'front' }), resource('back', 'any-type', targetExtra)],
  relations: [relation('flow', 'front', 'back'), ...relations],
});
const openAccess = relation('internet-access', 'internet', 'back', { detail: { via: 'endpoint', ports: [] } });

test('入口の後ろにあるのに直接も届くものは warning にする', () => {
  const findings = evaluate(entryFacts({ role: 'entry' }, openAccess));
  assert.deepEqual(summary(findings), ['warning entry-bypass back']);
  assert.match(findings[0].message, /入口の迂回（front）/);
});

test('直接は届かない入口の後ろのものは指摘しない', () => {
  assert.deepEqual(evaluate(entryFacts({ exposure: 'private' })), []);
});

test('直接届くかが読めないものは、問題とせず未評価として返す', () => {
  assert.deepEqual(summary(evaluate(entryFacts({ role: 'entry', exposure: 'unknown' }))), ['unevaluated entry-bypass back']);
});

test('入口ではないものの後ろは迂回として扱わない', () => {
  const facts = { resources: [resource('dns'), resource('back', 'any-type', { role: 'entry' })], relations: [relation('flow', 'dns', 'back'), openAccess] };
  assert.deepEqual(evaluate(facts), []);
});
