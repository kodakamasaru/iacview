// 文字列の参照をたどる仕組みは、クラウドの知識を持たない。規則を渡せば別のクラウドでも動く
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { indexPlan, refsOf } from './plan.mjs';
import { withLiteralRefs } from './literals.mjs';

const resource = (address, expressions = {}, values = {}) => {
  const [type, name] = address.split('.');
  return { cfg: { address, type, name, mode: 'managed', expressions }, val: { address, type, name, mode: 'managed', values } };
};

test('渡された規則で、別のクラウドの文字列も解決する', () => {
  const resources = [
    resource('google_service_account.app', {}, { email: 'app@demo.iam.gserviceaccount.com' }),
    resource('google_storage_bucket_iam_member.m', { member: { constant_value: 'serviceAccount:app@demo.iam.gserviceaccount.com' } }, { member: 'serviceAccount:app@demo.iam.gserviceaccount.com' }),
  ];
  const index = withLiteralRefs(
    indexPlan({ configuration: { root_module: { resources: resources.map((r) => r.cfg) } }, planned_values: { root_module: { resources: resources.map((r) => r.val) } } }),
    {
      isSource: () => true,
      isCandidate: (r) => r.type === 'google_service_account',
      nameAttrs: {},
      targetsOfValue: (value, candidates) => candidates.filter((c) => value === `serviceAccount:${c.values.email}`).map((c) => c.address),
    },
  );
  assert.deepEqual(refsOf(index.get('google_storage_bucket_iam_member.m').expressions.member, index), ['google_service_account.app']);
});
