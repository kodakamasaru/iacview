import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ledgerProblems } from '../../../test/support/references.mjs';

test('cloudflare: ほかのリソースを指す属性は、線になるか、線にしない理由が表にある', () => {
  assert.deepEqual(ledgerProblems('cloudflare'), []);
});
