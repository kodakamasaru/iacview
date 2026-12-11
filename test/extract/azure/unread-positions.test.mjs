import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extractFacts } from '../../../model/extract/facts.mjs';
import { checkAll } from '../../support/unread-invariant.mjs';
import { planPositions } from '../../support/plan-positions.mjs';

const plan = JSON.parse(readFileSync(new URL('../../fixtures/azure/plan.json', import.meta.url), 'utf8'));

test('azure/plan.json の全位置を after_unknown に変えても、落ちず、弱まらない', () => {
  const { count, problems } = checkAll(extractFacts(plan), planPositions(plan, 'after_unknown', extractFacts));
  assert.ok(count > 300);
  assert.deepEqual(problems, []);
});
