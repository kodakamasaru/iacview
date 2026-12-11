import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cidrRelation } from '../model/cidr.mjs';
import { subnetRanges } from '../model/extract/subnet-ranges.mjs';

test('CIDR と範囲の重なりを 4 つに分ける', () => {
  assert.equal(cidrRelation('10.0.0.0/8', ['10.0.1.0/24', '10.2.0.0/16']), 'covers');
  assert.equal(cidrRelation('0.0.0.0/0', ['192.168.0.0/24']), 'covers');
  assert.equal(cidrRelation('172.16.0.0/12', ['10.0.1.0/24']), 'apart');
  assert.equal(cidrRelation('10.0.1.0/25', ['10.0.1.0/24']), 'partial');
  assert.equal(cidrRelation('10.0.0.0/16', ['10.0.1.0/24', '10.1.0.0/24']), 'partial');
  assert.equal(cidrRelation('10.0.1.5', ['10.0.1.0/24']), 'partial');
});

test('読めない値は unknown にする', () => {
  assert.equal(cidrRelation('Storage', ['10.0.1.0/24']), 'unknown');
  assert.equal(cidrRelation('::/0', ['10.0.1.0/24']), 'unknown');
  assert.equal(cidrRelation('10.0.0.0/8', []), 'unknown');
  assert.equal(cidrRelation('10.0.0.0/8', ['fd00::/8']), 'unknown');
});

test('実体の範囲は、置かれたサブネットからたどる', () => {
  const rangesOf = subnetRanges([{ type: 'in-subnet', from: 'vm', to: 'a' }, { type: 'in-subnet', from: 'vm', to: 'b' }], (s) => ({ a: ['10.0.1.0/24'], b: ['10.0.2.0/24'] })[s]);
  assert.deepEqual(rangesOf('vm'), ['10.0.1.0/24', '10.0.2.0/24']);
  assert.deepEqual(rangesOf('other'), []);
});

test('範囲として正しくない値は unknown にする', () => {
  assert.equal(cidrRelation('10.0.0.0/33', ['10.0.1.0/24']), 'unknown');
  assert.equal(cidrRelation('300.0.0.0/8', ['10.0.1.0/24']), 'unknown');
});

test('読めないサブネットがあれば、全体を比べない', () => {
  const rangesOf = subnetRanges([{ type: 'in-subnet', from: 'vm', to: 'a' }, { type: 'in-subnet', from: 'vm', to: 'lost' }], (s) => (s === 'a' ? ['10.0.1.0/24'] : []));
  assert.equal(cidrRelation('172.16.0.0/12', rangesOf('vm')), 'unknown');
});
