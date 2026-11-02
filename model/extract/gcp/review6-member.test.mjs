// サービスアカウント以外を指す member の権限が消えない。入力は model/fixtures/review/fix6-azure/gcp-member/ の実際の terraform plan。手書きの入力はテスト名に書く。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extractFacts } from '../facts.mjs';
import { reference, toPlan } from '../iac/intermediate.mjs';
import { summaryOf, weakened } from '../iac/unread-invariant.mjs';
import { planPositions } from '../iac/plan-positions.mjs';

const plan = JSON.parse(readFileSync(new URL('../../fixtures/review/fix6-azure/gcp-member/plan.json', import.meta.url), 'utf8'));
const facts = extractFacts(plan);
const grantsTo = (f, target) => f.relations.filter((r) => r.type === 'grant' && r.to === target).map((r) => [r.from, r.detail.actions[0]]);
const IDENTITY = 'principal:google_project_service_identity.run';

test('binding の members が別のリソースの属性なら、その主体の権限が残る', () => {
  assert.deepEqual(grantsTo(facts, 'google_kms_crypto_key.main'), [[IDENTITY, 'roles/cloudkms.cryptoKeyDecrypter']]);
});

test('member が別のリソースの属性なら、その主体の権限が残る', () => {
  assert.deepEqual(grantsTo(facts, 'google_storage_bucket.assets'), [[IDENTITY, 'roles/storage.objectViewer']]);
});

test('参照先の属性は誰でも（allUsers）にならないので、公開は読めないにしない', () => {
  assert.deepEqual(grantsTo(facts, 'google_cloud_run_v2_service.api'), [[IDENTITY, 'roles/run.invoker']]);
  assert.equal(facts.resources.find((r) => r.id === 'google_cloud_run_v2_service.api').exposure, 'private');
});

test('BigQuery の別のリソースの access も、値の読めない主体の権限が残る', () => {
  assert.deepEqual(grantsTo(facts, 'google_bigquery_dataset.events').toSorted(), [['google_service_account.worker', 'WRITER'], [IDENTITY, 'READER']].toSorted());
});

const handWritten = (member) => [
  { type: 'google_storage_bucket', name: 'b', values: { name: 'b', project: 'here' } },
  { type: 'google_storage_bucket_iam_member', name: 'm', values: { bucket: 'b', role: 'roles/storage.admin' }, unknown: { member: true }, expressions: { bucket: reference('google_storage_bucket.b.name'), ...member } },
];
const handFacts = (resources) => extractFacts(toPlan({ resources, generatedFrom: '手書き' }));

test('手書き: 値も参照も読めない主体は、未確定の主体で権限を残す', () => {
  assert.deepEqual(grantsTo(handFacts(handWritten({ member: { references: [] } })), 'google_storage_bucket.b'), [['principal:未確定', 'roles/storage.admin']]);
});

test('手書き: 値が読めず参照がサービスアカウントなら、アカウントの権限にする。参照先を主体に重ねない', () => {
  const account = { type: 'google_service_account', name: 'sa', values: { account_id: 'sa', project: 'here' } };
  const facts = handFacts([account, ...handWritten({ member: reference('google_service_account.sa.email') })]);
  assert.deepEqual(grantsTo(facts, 'google_storage_bucket.b'), [['google_service_account.sa', 'roles/storage.admin']]);
});

test('手書き: 値が確定していれば、参照は主体にしない（値が主体の名前）', () => {
  const project = { type: 'google_project', name: 'p', values: { project_id: 'p', number: '123' } };
  const [bucket, iam] = handWritten({ member: reference('google_project.p.number') });
  const facts = handFacts([project, bucket, { ...iam, values: { ...iam.values, member: 'serviceAccount:123@example.com' }, unknown: undefined }]);
  assert.deepEqual(grantsTo(facts, 'google_storage_bucket.b'), [['principal:serviceAccount:123@example.com', 'roles/storage.admin']]);
});

test('手書き: BigQuery のブロックの access も、値の読めない主体の権限が残る', () => {
  const identity = { type: 'google_project_service_identity', name: 'i', values: { service: 'run.googleapis.com' } };
  const dataset = {
    type: 'google_bigquery_dataset',
    name: 'd',
    values: { dataset_id: 'd', access: [{ role: 'READER' }] },
    unknown: { access: [{ user_by_email: true }] },
    expressions: { access: [{ role: { constant_value: 'READER' }, user_by_email: reference('google_project_service_identity.i.email') }] },
  };
  assert.deepEqual(grantsTo(handFacts([identity, dataset]), 'google_bigquery_dataset.d'), [['principal:google_project_service_identity.i', 'READER']]);
});

/** 主体の名前そのものを読めなくした位置では、主体の id が変わる。読めない主体の権限として残ることは targets で見ない */
const namedByValue = (found, value) => JSON.stringify(value).includes(found.match(/^principal:(?:user:)?(.+): 権限が消えた$/)?.[1] ?? '\0');

test('gcp-member の plan の全位置を after_unknown に変えても、落ちず、弱まらない', () => {
  const base = summaryOf(facts);
  const positions = [...planPositions(plan, 'after_unknown', extractFacts)];
  assert.ok(positions.length > 100, `${positions.length} か所`);
  assert.deepEqual(positions.flatMap(({ label, value, extract }) => weakened(base, extract()).filter((found) => !namedByValue(found, value)).map((found) => `${label}: ${found}`)), []);
});
