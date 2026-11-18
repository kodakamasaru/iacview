import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withoutRemoved } from './diff.js';

const model = {
  nodes: [{ id: 'a', diff: 'unchanged' }, { id: 'b', diff: 'removed' }, { id: 'frame', diff: 'unchanged' }],
  views: {
    index: { nodes: ['a', 'b'], parents: {}, edges: [], removedNodes: ['b'], facets: [{ key: 'diff', label: '差分' }, { key: 'kind', label: '種類' }] },
    flow: { nodes: ['frame', 'a', 'b'], parents: { a: 'frame', b: 'frame' }, edges: [{ id: 'keep', diff: 'added' }, { id: 'gone', diff: 'removed' }], removedNodes: ['b'] },
    permission: {
      nodes: ['a'],
      parents: {},
      edges: [{ id: 'keep', diff: 'unchanged' }, { id: 'gone', diff: 'removed' }],
      table: { rows: [{ id: 'keep', sources: [{ id: 'a' }, { id: 'b' }, { name: 'github' }] }, { id: 'gone', sources: [{ id: 'b' }] }] },
    },
  },
};

test('削除したノードと線を各視点から除き、枠の中の数も合う', () => {
  const { flow } = withoutRemoved(model).views;
  assert.deepEqual(flow.nodes, ['frame', 'a']);
  assert.deepEqual(flow.parents, { a: 'frame' });
  assert.deepEqual(flow.edges.map((e) => e.id), ['keep']);
});

test('リソースが残っていても、その視点から消えるノードは除く', () => {
  const view = { nodes: ['a', 'b'], parents: {}, edges: [], removedNodes: ['a'] };
  const shown = withoutRemoved({ ...model, views: { flow: view } });
  assert.deepEqual(shown.views.flow.nodes, ['b']);
});

test('権限の表から、削除した行と削除した操作者を除く', () => {
  const { rows } = withoutRemoved(model).views.permission.table;
  assert.deepEqual(rows.map((r) => r.id), ['keep']);
  assert.deepEqual(rows[0].sources, [{ id: 'a' }, { name: 'github' }]);
});

test('索引の差分の絞り込みを除く。名前の解決に使うので model.nodes は残す', () => {
  const shown = withoutRemoved(model);
  assert.deepEqual(shown.views.index.facets.map((f) => f.key), ['kind']);
  assert.equal(shown.nodes.length, model.nodes.length);
});
