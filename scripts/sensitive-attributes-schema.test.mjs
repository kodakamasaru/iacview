import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const SCHEMA = process.env.INFRALENS_AWS_SCHEMA;
test('表: sensitive-attributes.json は AWS プロバイダのスキーマの sensitive と一致する', { skip: !(SCHEMA && existsSync(SCHEMA)) && 'INFRALENS_AWS_SCHEMA がありません' }, () => {
  const provider = Object.values(JSON.parse(readFileSync(SCHEMA, 'utf8')).provider_schemas)[0];
  const sensitive = (block) => [...Object.entries(block.attributes ?? {}).filter(([, a]) => a.sensitive).map(([name]) => name), ...Object.values(block.block_types ?? {}).flatMap((nested) => sensitive(nested.block))];
  const expected = Object.fromEntries(Object.entries(provider.resource_schemas).map(([type, schema]) => [type, [...new Set(sensitive(schema.block))].sort()]).filter(([, attrs]) => attrs.length));
  assert.deepEqual(JSON.parse(readFileSync(new URL('../model/extract/iac/cloudformation/sensitive-attributes.json', import.meta.url), 'utf8')), expected);
});
