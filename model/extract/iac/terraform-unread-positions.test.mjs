// Terraform の plan の全位置を、after_unknown と sensitive に 1 つずつ変える機械的な試験。入力は既存の fixture（実際の terraform plan）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { extractFacts } from '../facts.mjs';
import { terraform } from './terraform.mjs';
import { PLAN_MUTATIONS, planPositions } from './plan-positions.mjs';
import { checkAll } from './unread-invariant.mjs';

const fixture = (name) => fileURLToPath(new URL(`../../fixtures/${name}`, import.meta.url));

const factsOf = (doc) => {
  const { plan, sources } = terraform.read({ doc });
  return extractFacts(plan, sources);
};

for (const name of ['style/base/plan.json', 'cloudformation/services/plan.json', 'review/fix4-policy/tf1/plan.json', 'review/fix4-policy/tf2/plan.json']) {
  for (const kind of Object.keys(PLAN_MUTATIONS)) {
    test(`${name} の全位置を ${kind} に変えても、落ちず、弱まらない`, () => {
      const doc = JSON.parse(readFileSync(fixture(name), 'utf8'));
      const { count, problems } = checkAll(factsOf(doc), planPositions(doc, kind, factsOf), { targets: true });
      assert.ok(count > 100);
      assert.deepEqual(problems, []);
    });
  }
}
