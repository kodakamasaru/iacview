// plan の全位置を after_unknown に変える機械的な試験。入力は既存の fixture（実際の terraform plan）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extractFacts } from '../facts.mjs';
import { checkAll } from '../iac/unread-invariant.mjs';
import { planPositions } from '../iac/plan-positions.mjs';

const plan = JSON.parse(readFileSync(new URL('../../fixtures/azure/plan.json', import.meta.url), 'utf8'));

test('azure/plan.json の全位置を after_unknown に変えても、落ちず、弱まらない', () => {
  const { count, problems } = checkAll(extractFacts(plan), planPositions(plan, 'after_unknown', extractFacts));
  assert.ok(count > 300);
  assert.deepEqual(problems, []);
});
