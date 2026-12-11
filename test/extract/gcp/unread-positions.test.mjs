import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extractFacts } from '../../../model/extract/facts.mjs';
import { summaryOf, weakened } from '../../support/unread-invariant.mjs';
import { planPositions } from '../../support/plan-positions.mjs';

const plan = JSON.parse(readFileSync(new URL('../../fixtures/gcp/deep/plan.json', import.meta.url), 'utf8'));

const isEmpty = (value) => value == null || value === false || value === '' || (Array.isArray(value) && value.length === 0);

function representatives(positions) {
  const seen = new Set();
  return positions.filter(({ label, value }) => {
    const key = label.replace(/^after_unknown (?:data\.)?([a-z0-9_]+)\.[^.]+/, '$1');
    if (isEmpty(value) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const namedByValue = (found, value) => JSON.stringify(value).includes(found.match(/^principal:(.+): 権限が消えた$/)?.[1] ?? '\0');

test('gcp/deep/plan.json の位置を after_unknown に変えても、落ちず、弱まらない', () => {
  const base = summaryOf(extractFacts(plan));
  const all = [...planPositions(plan, 'after_unknown', extractFacts)];
  const positions = process.env.UNREAD_ALL_POSITIONS ? all : representatives(all);
  assert.ok(positions.length > 400);
  assert.deepEqual(positions.flatMap(({ label, value, extract }) => weakened(base, extract()).filter((found) => !namedByValue(found, value)).map((found) => `${label}: ${found}`)), []);
});
