import { test } from 'node:test';
import assert from 'node:assert/strict';
import { facetRows, indexMatches, sortedIndex } from '../../viewer/src/indexTable.js';

const model = {
  nodes: [{ id: 'a', name: 'orders', kind: 'S3' }, { id: 'b', name: 'users', kind: 'S3' }, { id: 'c', name: 'orders', kind: 'RDS' }],
  views: {
    index: {
      nodes: ['a', 'b', 'c'],
      facets: [
        { key: 'kind', label: '種類', order: ['S3', 'RDS'], values: { a: ['S3'], b: ['S3'], c: ['RDS'] } },
        { key: 'place', label: '置き場所', order: ['app', '外'], values: { a: ['外'], b: ['外'], c: ['app'] } },
        { key: 'region', label: 'リージョン', order: ['tokyo'], values: { a: ['tokyo'], b: ['tokyo'], c: ['tokyo'] } },
        { key: 'role', label: 'ロール', order: ['r1', 'r2'], values: { a: ['r1', 'r2'], b: ['r2'], c: ['r1'] } },
      ],
    },
  },
};
const none = { filters: {}, query: '' };

test('軸の中は「または」、軸どうしは「かつ」で絞る', () => {
  assert.deepEqual(indexMatches(model, { filters: { kind: ['S3', 'RDS'] }, query: '' }), ['a', 'b', 'c']);
  assert.deepEqual(indexMatches(model, { filters: { kind: ['S3'], role: ['r1'] }, query: '' }), ['a']);
});

test('文字はすべての語を含むものに絞り、絞り込みの値も対象にする', () => {
  assert.deepEqual(indexMatches(model, { filters: {}, query: 'orders' }), ['a', 'c']);
  assert.deepEqual(indexMatches(model, { filters: {}, query: 'ORDERS app' }), ['c']);
});

test('値が 1 つの軸は出さず、件数はほかの軸で絞った数にする', () => {
  assert.deepEqual(facetRows(model, none).map((f) => f.key), ['kind', 'place', 'role']);
  const kinds = facetRows(model, { filters: { kind: ['S3'], place: ['app'] }, query: '' }).find((f) => f.key === 'kind');
  assert.deepEqual(kinds.values, [{ label: 'S3', count: 0, selected: true }, { label: 'RDS', count: 1, selected: false }]);
});

test('値が 1 つでも、値の無いリソースと分けられる軸は出す', () => {
  const finding = (values) => ({ key: 'finding', label: '問題', order: [...new Set(Object.values(values).flat())], values });
  const nodes = [{ id: 'a', name: 'a', kind: 'S3' }, { id: 'b', name: 'b', kind: 'S3' }];
  const withFacet = (f) => ({ nodes, views: { index: { nodes: ['a', 'b'], facets: [f] } } });
  assert.deepEqual(facetRows(withFacet(finding({ a: ['警告'], b: [] })), none)[0].values, [{ label: '警告', count: 1, selected: false }]);
  assert.deepEqual(facetRows(withFacet(finding({ a: [], b: [] })), none), []);
  assert.deepEqual(indexMatches(withFacet(finding({ a: ['警告'], b: [] })), { filters: { finding: ['警告'] }, query: '' }), ['a']);
});

test('表は名前と置き場所で並べ替えられ、種類は導出した順のまま', () => {
  assert.deepEqual(sortedIndex(['b', 'a', 'c'], 'kind', model), ['b', 'a', 'c']);
  assert.deepEqual(sortedIndex(['b', 'c', 'a'], 'place', model), ['c', 'a', 'b']);
});
