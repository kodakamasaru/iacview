import { test } from 'node:test';
import assert from 'node:assert/strict';
import { factsWithSource, refsIn } from '../../../../test/support/inputs/terraform.mjs';

const resource = (address, expressions = {}, values = {}) => {
  const [type, name] = address.split('.');
  return { cfg: { address, type, name, mode: 'managed', expressions }, val: { address, type, name, mode: 'managed', values } };
};

const planOf = (...resources) => ({
  configuration: { root_module: { resources: resources.map((r) => r.cfg) } },
  planned_values: { root_module: { resources: resources.map((r) => r.val) } },
});

test('別のクラウドの文字列も、そのクラウドの規則で相手に解決する', () => {
  const member = 'serviceAccount:app@demo.iam.gserviceaccount.com';
  const facts = factsWithSource(planOf(
    resource('google_service_account.app', {}, { account_id: 'app', project: 'demo', email: 'app@demo.iam.gserviceaccount.com' }),
    resource('google_storage_bucket_iam_member.m', { member: { constant_value: member } }, { member }),
  ));
  assert.deepEqual(refsIn(facts, 'google_storage_bucket_iam_member.m'), ['google_service_account.app']);
});
