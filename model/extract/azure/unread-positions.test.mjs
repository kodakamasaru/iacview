// plan の全位置を after_unknown に変える機械的な試験。入力は既存の fixture（実際の terraform plan）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extractFacts } from '../facts.mjs';
import { summaryOf, weakened } from '../iac/unread-invariant.mjs';
import { unknownPositions } from '../iac/plan-positions.mjs';

const plan = JSON.parse(readFileSync(new URL('../../fixtures/azure/plan.json', import.meta.url), 'utf8'));

test('azure/plan.json の全位置を after_unknown に変えても、落ちず、弱まらない', () => {
  const base = summaryOf(extractFacts(plan));
  const positions = [...unknownPositions(plan)];
  assert.ok(positions.length > 800);
  assert.deepEqual(positions.flatMap(({ label, plan: changed }) => weakened(base, extractFacts(changed)).map((found) => `${label}: ${found}`)), []);
});
