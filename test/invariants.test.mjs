import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { factsOfPath } from './support/input.mjs';

const FIXTURES = new URL('./fixtures/', import.meta.url).pathname;
const BASES = new Set(['declared', 'resolved', 'inferred']);

function* plans(dir) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) yield* plans(path);
    else if (entry === 'plan.json') yield path;
  }
}

for (const path of plans(FIXTURES)) {
  const name = path.slice(FIXTURES.length);
  test(`正本の確度: ${name}`, () => {
    const facts = factsOfPath(path, dirname(path));
    const unknownBasis = facts.relations.filter((r) => !BASES.has(r.basis)).map((r) => `${r.id}: ${r.basis}`);
    const inferredWithoutRule = facts.relations.filter((r) => r.basis === 'inferred' && !r.rule).map((r) => r.id);
    assert.deepEqual(unknownBasis, []);
    assert.deepEqual(inferredWithoutRule, []);
  });
}
