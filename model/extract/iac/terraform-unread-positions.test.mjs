// Terraform の plan の全位置を、after_unknown と sensitive に 1 つずつ変える機械的な試験。入力は既存の fixture（実際の terraform plan）
// 計算される値の読み方は plan だけのときとソースがあるときで違うので、ソースが手元にある fixture は両方を回す。モジュールの中のリソースも回す
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractFacts } from '../facts.mjs';
import { terraform } from './terraform.mjs';
import { PLAN_MUTATIONS, planPositions } from './plan-positions.mjs';
import { checkAll } from './unread-invariant.mjs';

const fixture = (name) => fileURLToPath(new URL(`../../fixtures/${name}`, import.meta.url));

const factsOf = (dir) => (doc) => {
  const { plan, sources, ...scanned } = terraform.read({ doc, dir });
  return extractFacts(plan, sources, scanned);
};

const CASES = [
  ['style/base/plan.json', false],
  ['style/base/plan.json', true],
  ['style/module-split/plan.json', true],
  ['style/module-wrap/plan.json', true],
  ['cloudformation/services/plan.json', false],
  ['review/fix4-policy/tf1/plan.json', false],
  ['review/fix4-policy/tf1/plan.json', true],
  ['review/fix4-policy/tf2/plan.json', false],
  ['review/fix4-policy/tf2/plan.json', true],
];

for (const [name, withSource] of CASES) {
  for (const kind of Object.keys(PLAN_MUTATIONS)) {
    test(`${name}${withSource ? '（ソース付き）' : ''} の全位置を ${kind} に変えても、落ちず、弱まらない`, () => {
      const dir = withSource ? dirname(fixture(name)) : undefined;
      assert.ok(!dir || existsSync(dir));
      const doc = JSON.parse(readFileSync(fixture(name), 'utf8'));
      const read = factsOf(dir);
      const { count, problems } = checkAll(read(doc), planPositions(doc, kind, read), { targets: true });
      assert.ok(count > 100);
      assert.deepEqual(problems, []);
    });
  }
}

test('モジュールの中のリソースは、モジュールの設定の定数も読めない値にする', () => {
  const doc = JSON.parse(readFileSync(fixture('style/module-wrap/plan.json'), 'utf8'));
  const constants = (node) => (node == null || typeof node !== 'object' ? 0 : ('constant_value' in node ? 1 : 0) + Object.values(node).reduce((sum, value) => sum + constants(value), 0));
  const before = constants(doc.configuration.root_module.module_calls);
  const changed = [];
  for (const { label, extract } of planPositions(doc, 'after_unknown', (plan) => plan)) {
    if (label.includes('module.') && constants(extract().configuration.root_module.module_calls) < before) changed.push(label);
    if (changed.length) break;
  }
  assert.equal(changed.length, 1);
  assert.equal(constants(doc.configuration.root_module.module_calls), before);
});
