import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { extractFacts } from '../../../model/extract/facts.mjs';
import { toPlan } from '../../../model/extract/iac/intermediate.mjs';
import { modelOf } from '../../support/input.mjs';

const path = (relative) => fileURLToPath(new URL(relative, import.meta.url));
const LISTED = readFileSync(path('../../fixtures/coverage/aws.txt'), 'utf8').trim().split('\n');
const { aliases, excluded } = JSON.parse(readFileSync(path('../../fixtures/coverage/aws-exclusions.json'), 'utf8'));
const factsOfTypes = (types) => extractFacts(toPlan({ resources: types.map((type) => ({ type, name: 'x', values: {} })), generatedFrom: 'test' }), {});
const facts = factsOfTypes(LISTED);
const model = modelOf(facts);
const unsupported = new Set(Object.keys(facts.meta.unsupported));
const iconExists = (icon) => existsSync(path(`../../../viewer/public/icons/${icon}.svg`));

test('一覧の種類は、別名と除外を除いて、すべてノードか部品として読む', () => {
  assert.deepEqual(LISTED.filter((t) => unsupported.has(t) && !(t in aliases) && !(t in excluded)), []);
});

test('除外と、provider の別名の無い別名は、読まずに未対応として残す', () => {
  const unread = [...Object.keys(aliases).filter((t) => t !== 'aws_alb'), ...Object.keys(excluded)];
  assert.deepEqual(unread.filter((t) => !unsupported.has(t)), []);
});

test('別名の行き先はノードか部品で、除外には理由がある', () => {
  assert.deepEqual(Object.keys(factsOfTypes(Object.values(aliases)).meta.unsupported), []);
  assert.deepEqual(Object.entries(excluded).filter(([, reason]) => !reason), []);
});

test('別名と除外に、一覧に無い種類を残さない', () => {
  assert.deepEqual([...Object.keys(aliases), ...Object.keys(excluded)].filter((t) => !LISTED.includes(t)), []);
});

test('provider の別名を持つ種類は、plan の別名と同じ行き先になる', () => {
  assert.equal(facts.resources.find((r) => r.id === 'aws_alb.x').type, aliases.aws_alb);
});

test('ノードには、表示の行とアイコンのファイルがある', () => {
  const nodes = model.nodes.filter((n) => facts.resources.some((r) => r.id === n.id && r.node));
  assert.ok(nodes.length > 200);
  assert.deepEqual(nodes.filter((n) => n.kind === n.type).map((n) => n.type), []);
  assert.deepEqual(nodes.filter((n) => !iconExists(n.icon)).map((n) => `${n.type} ${n.icon}`), []);
});

test('ロードバランサーの variant は、それぞれ表示の行とアイコンのファイルがある', () => {
  const types = ['application', 'network', 'gateway'];
  const lbs = extractFacts(toPlan({ resources: types.map((t) => ({ type: 'aws_lb', name: t, values: { load_balancer_type: t } })), generatedFrom: 'test' }), {});
  const icons = types.map((t) => modelOf(lbs).nodes.find((n) => n.id === `aws_lb.${t}`).icon);
  assert.equal(new Set(icons).size, 3);
  icons.forEach((icon) => assert.ok(iconExists(icon), icon));
});

test('索引の機能は、定義した機能の並びの中だけに入る', () => {
  const section = model.views.index.facets.find((f) => f.key === 'section');
  const outside = Object.entries(section.values).filter(([, values]) => values.some((v) => !section.order.includes(v)));
  assert.deepEqual(outside, []);
  assert.deepEqual(model.nodes.filter((n) => n.section && model.views.index.nodes.includes(n.id) && !section.values[n.id]).map((n) => n.id), []);
});

test('運用の表示の種類は、実行時のリクエストの経路に入らない', () => {
  const offPathMissing = model.nodes.filter((n) => n.category === 'operations' && facts.resources.find((r) => r.id === n.id)?.offPath !== true);
  assert.deepEqual(offPathMissing.map((n) => n.type), []);
});
