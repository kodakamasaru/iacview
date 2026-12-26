import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summaryOf, weakened } from '../../test/support/unread/unread-invariant.mjs';

const facts = (resources, relations = [], unreadModules = []) => ({ resources, relations, meta: { unreadModules } });
const vm = (exposure) => ({ id: 'vm', exposure });
const grant = { type: 'grant', from: 'role' };

test('公開が private や無しに弱まると見つける。unknown への変化は弱まりではない', () => {
  const base = summaryOf(facts([vm('public')]));
  assert.deepEqual(weakened(base, facts([vm('unknown')])), []);
  assert.deepEqual(weakened(base, facts([vm('private')])), ['vm: public → private']);
  assert.deepEqual(weakened(base, facts([{ id: 'vm' }])), ['vm: public → 無し']);
});

test('権限が 0 件になると見つける', () => {
  assert.deepEqual(weakened(summaryOf(facts([], [grant])), facts([], [])), ['role: 権限が消えた']);
});

test('targets を指定すると、対象ごとの権限の消失を見つける。対象を問わない権限が残れば消えていない', () => {
  const to = (target, targets = 'listed') => ({ ...grant, to: target, detail: { scope: { targets } } });
  const base = summaryOf(facts([], [to('a'), to('b')]));
  assert.deepEqual(weakened(base, facts([], [to('a')])), []);
  assert.deepEqual(weakened(base, facts([], [to('a')]), { targets: true }), ['role → b: 権限が消えた']);
  assert.deepEqual(weakened(base, facts([], [to('a'), to('any', 'unknown')]), { targets: true }), []);
});

test('リソースごと読めなくなっても、未読に残っていれば問わない', () => {
  const base = summaryOf(facts([vm('public')]));
  assert.deepEqual(weakened(base, facts([], [], ['x'])), []);
  assert.deepEqual(weakened(base, facts([])), ['vm: public → 無し']);
});
