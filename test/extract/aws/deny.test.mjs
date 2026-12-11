import { test } from 'node:test';
import assert from 'node:assert/strict';
import { denyApplies, withDenies } from '../../../model/extract/aws/deny.mjs';

const deny = (extra) => ({ to: 'any:*', actions: [], excludedActions: [], excludedTargets: [], ...extra });
const grant = (to, actions) => ({ from: 'role', to, detail: { actions } });

test('操作が重なる Deny だけが効く', () => {
  assert.ok(denyApplies(deny({ actions: ['s3:DeleteObject'] }), grant('any:*', ['s3:*'])));
  assert.ok(denyApplies(deny({ actions: ['s3:*'] }), grant('any:*', ['s3:GetObject'])));
  assert.ok(!denyApplies(deny({ actions: ['s3:Delete*'] }), grant('any:*', ['s3:GetObject'])));
  assert.ok(denyApplies(deny({ actions: ['s3:*Object'] }), grant('any:*', ['s3:Delete*'])), '両方がワイルドカードならサービスで比べる');
  assert.ok(denyApplies(deny({ actions: ['s3:Get?bject'] }), grant('any:*', ['s3:GetObject'])));
});

test('NotAction の Deny は、除く操作に含まれない操作に効く', () => {
  const mfa = deny({ excludedActions: ['iam:ChangePassword'] });
  assert.ok(denyApplies(mfa, grant('any:*', ['*'])));
  assert.ok(denyApplies(deny({ excludedActions: ['s3:GetObject'] }), grant('any:*', ['s3:*'])));
  assert.ok(!denyApplies(deny({ excludedActions: ['s3:*'] }), grant('any:*', ['s3:GetObject'])));
});

test('対象の違う Deny は効かない。全リソースの許可と定義済みの権限には効くかもしれない', () => {
  const onBucket = deny({ to: 'a', actions: ['s3:*'] });
  assert.ok(!denyApplies(onBucket, grant('b', ['s3:GetObject'])));
  assert.ok(denyApplies(onBucket, grant('a', ['s3:GetObject'])));
  assert.ok(denyApplies(onBucket, grant('any:*', ['s3:GetObject'])));
  assert.ok(denyApplies(onBucket, grant('preset:X', [])));
});

test('内容の読めない Deny は、どの許可にも効くかもしれない', () => {
  assert.ok(denyApplies(deny({ unread: true }), grant('any:*', ['s3:GetObject'])));
});

test('グループの Deny はメンバーの許可に添える。リソースの Deny はそのリソースへの許可にだけ添える', () => {
  const groupDeny = { from: 'group', to: 'any:*', detail: deny({ actions: ['s3:*'] }) };
  const [user] = withDenies([{ from: 'user', to: 'a', detail: { actions: ['s3:GetObject'] } }], [groupDeny], [], () => ['group']);
  assert.equal(user.detail.denies.length, 1);
  const onBucket = { to: 'a', detail: deny({ actions: ['s3:*'] }) };
  const [other, same] = withDenies([grant('any:*', ['s3:GetObject']), grant('a', ['s3:GetObject'])], [], [onBucket], () => []);
  assert.equal(other.detail.denies, undefined);
  assert.equal(same.detail.denies.length, 1);
});
