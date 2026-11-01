// レビューで見つかった読み違いの回帰テスト。入力はすべて手書きの中間形で、実ツールの出力ではない。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractFacts } from '../facts.mjs';
import { constant, reference, toPlan } from '../iac/intermediate.mjs';

const factsOf = (resources) => extractFacts(toPlan({ resources, generatedFrom: '手書き', providers: { google: { name: 'google', expressions: { project: constant('here') } } } }));
const grants = (facts) => facts.relations.filter((r) => r.type === 'grant');

const account = (values = { project: 'here' }) => ({ type: 'google_service_account', name: 'sa', values: { account_id: 'deployer', ...values } });
const email = (project) => `serviceAccount:deployer@${project}.iam.gserviceaccount.com`;
const projectGrant = (member) => ({ type: 'google_project_iam_member', name: 'm', values: { project: 'here', role: 'roles/owner', member }, expressions: { role: constant('roles/owner'), member: constant(member) } });

test('手書き: 別のプロジェクトの同名のサービスアカウントへの権限は、plan の中のアカウントに付かない', () => {
  const [grant, ...rest] = grants(factsOf([account(), projectGrant(email('other'))]));
  assert.deepEqual(rest, []);
  assert.equal(grant.from, `principal:${email('other')}`);
});

test('手書き: 同じプロジェクトのサービスアカウントは確定', () => {
  const [grant] = grants(factsOf([account(), projectGrant(email('here'))]));
  assert.equal(grant.from, 'google_service_account.sa');
  assert.equal(grant.basis, 'resolved');
});

test('手書き: アカウントのプロジェクトが読めなければ、推定にする', () => {
  const [grant] = grants(factsOf([account({}), projectGrant(email('here'))]));
  assert.equal(grant.from, 'google_service_account.sa');
  assert.equal(grant.basis, 'inferred');
  assert.equal(grant.rule, 'name-without-owner');
});

test('手書き: ファイアウォールの送信元のアカウントも、プロジェクトまで比べる', () => {
  const network = { type: 'google_compute_network', name: 'n', values: { name: 'n', project: 'here' } };
  const firewall = {
    type: 'google_compute_firewall',
    name: 'f',
    values: { name: 'f', project: 'here', direction: 'INGRESS', source_service_accounts: [email('other').replace('serviceAccount:', '')], allow: [{ protocol: 'tcp', ports: ['22'] }] },
    expressions: { network: reference('google_compute_network.n.id') },
  };
  const facts = factsOf([network, account(), firewall]);
  assert.deepEqual(facts.relations.filter((r) => r.type === 'firewall-allow' && r.from === 'google_service_account.sa'), []);
});

test('手書き: パスのプロジェクトが違えば、同名のネットワークに解決しない', () => {
  const network = { type: 'google_compute_network', name: 'n', values: { name: 'shared', project: 'here' } };
  const subnet = (name, path) => ({ type: 'google_compute_subnetwork', name, values: { name, project: 'here', network: path }, expressions: { network: constant(path) } });
  const facts = factsOf([network, subnet('a', 'projects/other/global/networks/shared'), subnet('b', 'projects/here/global/networks/shared')]);
  const placed = facts.relations.filter((r) => r.type === 'in-network').map((r) => r.from);
  assert.deepEqual(placed, ['google_compute_subnetwork.b']);
});

test('手書き: 名前で書いた IAM の対象は、別のプロジェクトの同名のサービスに付かない', () => {
  const iam = { type: 'google_cloud_run_v2_service_iam_member', name: 'i', values: { name: 'projects/other/locations/asia/services/run', role: 'roles/run.invoker', member: 'allUsers' } };
  const run = { type: 'google_cloud_run_v2_service', name: 'r', values: { name: 'run', project: 'here', location: 'asia', ingress: 'INGRESS_TRAFFIC_ALL' } };
  const facts = factsOf([run, iam]);
  assert.equal(facts.resources.find((r) => r.id === 'google_cloud_run_v2_service.r').exposure, 'private');
});

test('手書き: 別のプロジェクトの同じ ID のカスタムロールの中身を使わない', () => {
  const role = { type: 'google_project_iam_custom_role', name: 'c', values: { role_id: 'deploy', project: 'here', permissions: ['storage.objects.get'] } };
  const binding = { ...projectGrant(email('here')), values: { project: 'here', role: 'projects/other/roles/deploy', member: email('here') }, expressions: {} };
  const [grant] = grants(factsOf([account(), role, binding]));
  assert.deepEqual(grant.detail.actions, []);
});

test('手書き: BigQuery のグループとドメインへの権限が消えない', () => {
  const dataset = { type: 'google_bigquery_dataset', name: 'd', values: { dataset_id: 'd', access: [{ role: 'READER', group_by_email: 'team@example.com' }, { role: 'READER', domain: 'example.com' }] } };
  const separate = { type: 'google_bigquery_dataset_access', name: 'a', values: { role: 'WRITER', group_by_email: 'ops@example.com' }, expressions: { dataset_id: reference('google_bigquery_dataset.d.dataset_id') } };
  assert.deepEqual(grants(factsOf([dataset, separate])).map((g) => g.from).sort(), ['principal:domain:example.com', 'principal:group:ops@example.com', 'principal:group:team@example.com']);
});

test('手書き: BigQuery のメールで書いたサービスアカウントも、プロジェクトまで比べる', () => {
  const dataset = (project) => ({ type: 'google_bigquery_dataset', name: 'd', values: { dataset_id: 'd', access: [{ role: 'READER', user_by_email: `deployer@${project}.iam.gserviceaccount.com` }] } });
  assert.equal(grants(factsOf([account(), dataset('here')]))[0].from, 'google_service_account.sa');
  assert.equal(grants(factsOf([account(), dataset('other')]))[0].from, 'principal:user:deployer@other.iam.gserviceaccount.com');
});
