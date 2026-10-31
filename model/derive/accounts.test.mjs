// 複数アカウントの構成で、アカウント → リージョン → VPC の枠になること
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildModel } from '../model.mjs';

const REGION = { region: { constant_value: 'ap-northeast-1' } };
const assumeRole = (arn) => ({ ...REGION, assume_role: [{ role_arn: { constant_value: arn } }] });

const cfg = (type, name, provider, expressions = {}) => ({ address: `${type}.${name}`, type, name, mode: 'managed', provider_config_key: provider, expressions });
const val = (type, name, values = {}) => ({ address: `${type}.${name}`, type, name, mode: 'managed', values });
const bucket = (name, provider) => [cfg('aws_s3_bucket', name, provider), val('aws_s3_bucket', name, { bucket: name })];

function planOf(resources, providers, variables = {}) {
  return {
    configuration: { provider_config: providers, root_module: { resources: resources.map(([c]) => c) } },
    planned_values: { root_module: { resources: resources.map(([, v]) => v) } },
    variables,
  };
}

const TWO_ACCOUNTS = {
  aws: { name: 'aws', expressions: REGION },
  'aws.network': { name: 'aws', alias: 'network', expressions: assumeRole('arn:aws:iam::111111111111:role/terraform') },
  'aws.workload': { name: 'aws', alias: 'workload', expressions: assumeRole('arn:aws:iam::222222222222:role/terraform') },
};

test('assume_role の先のアカウントごとに枠ができ、その中にリージョンの枠が入る', () => {
  const model = buildModel(planOf([bucket('net', 'aws.network'), bucket('app', 'aws.workload')], TWO_ACCOUNTS));
  const { parents } = model.views.unified;
  const netRegion = parents['aws_s3_bucket.net'];
  const appRegion = parents['aws_s3_bucket.app'];
  assert.notEqual(netRegion, appRegion);
  assert.equal(parents[netRegion], 'account:111111111111');
  assert.equal(parents[appRegion], 'account:222222222222');
  assert.ok(model.views.unified.nodes.includes('account:111111111111'));
  assert.equal(parents['account:111111111111'], undefined);
});

test('アカウントの枠の名前には provider の alias と ID を出し、リージョンの枠はリージョン名のまま', () => {
  const model = buildModel(planOf([bucket('net', 'aws.network'), bucket('app', 'aws.workload')], TWO_ACCOUNTS));
  const account = model.nodes.find((n) => n.id === 'account:111111111111');
  assert.equal(account.type, 'account');
  assert.equal(account.category, 'group');
  assert.equal(account.name, 'network (111111111111)');
  const region = model.nodes.find((n) => n.id === model.views.unified.parents['aws_s3_bucket.net']);
  assert.equal(region.name, 'ap-northeast-1');
});

test('role_arn が変数でも、その値からアカウントを読む', () => {
  const providers = {
    ...TWO_ACCOUNTS,
    'aws.network': { name: 'aws', alias: 'network', expressions: { ...REGION, assume_role: [{ role_arn: { references: ['var.network_role'] } }] } },
  };
  const model = buildModel(planOf([bucket('net', 'aws.network'), bucket('app', 'aws.workload')], providers, { network_role: { value: 'arn:aws:iam::333333333333:role/x' } }));
  assert.ok(model.nodes.some((n) => n.id === 'account:333333333333'));
});

test('role_arn を読み取れないときは alias をアカウントの名前にする', () => {
  const providers = {
    ...TWO_ACCOUNTS,
    'aws.network': { name: 'aws', alias: 'network', expressions: { ...REGION, assume_role: [{ role_arn: { references: ['local.role'] } }] } },
  };
  const model = buildModel(planOf([bucket('net', 'aws.network'), bucket('app', 'aws.workload')], providers));
  assert.equal(model.nodes.find((n) => n.id === 'account:network').name, 'network');
});

test('assume_role の無い provider のリソースは、既定のアカウントの枠に入る', () => {
  const model = buildModel(planOf([bucket('own', 'aws'), bucket('app', 'aws.workload')], TWO_ACCOUNTS));
  const region = model.views.unified.parents['aws_s3_bucket.own'];
  assert.equal(model.views.unified.parents[region], 'account:default');
  assert.equal(model.nodes.find((n) => n.id === 'account:default').name, '既定のアカウント');
});

test('アカウントが1つなら枠を足さず、リージョンの ID も変えない', () => {
  const model = buildModel(planOf([bucket('a', 'aws.workload')], TWO_ACCOUNTS));
  assert.deepEqual(model.nodes.filter((n) => n.type === 'account'), []);
  assert.equal(model.views.unified.parents['aws_s3_bucket.a'], 'region:ap-northeast-1');
});

test('リソースではないノード（AWS 管理ポリシーなど）があっても、すべての枠がモデルにある', () => {
  const role = [cfg('aws_iam_role', 'r', 'aws.workload'), val('aws_iam_role', 'r', { name: 'r' })];
  const attachment = [
    cfg('aws_iam_role_policy_attachment', 'a', 'aws.workload', { role: { references: ['aws_iam_role.r.name', 'aws_iam_role.r'] }, policy_arn: { constant_value: 'arn:aws:iam::aws:policy/ReadOnlyAccess' } }),
    val('aws_iam_role_policy_attachment', 'a', { policy_arn: 'arn:aws:iam::aws:policy/ReadOnlyAccess' }),
  ];
  const model = buildModel(planOf([bucket('net', 'aws.network'), bucket('app', 'aws.workload'), role, attachment], TWO_ACCOUNTS));
  const known = new Set(model.nodes.map((n) => n.id));
  assert.deepEqual(Object.values(model.views).flatMap((v) => v.nodes).filter((id) => !known.has(id)), []);
  assert.deepEqual(Object.values(model.views).flatMap((v) => Object.values(v.parents)).filter((id) => !known.has(id)), []);
});

test('VPC 同士の線しかない視点も、空として扱わない', () => {
  const vpc = (name) => [cfg('aws_vpc', name, 'aws'), val('aws_vpc', name, { cidr_block: '10.0.0.0/16' })];
  const ref = (address) => ({ references: [`${address}.id`, address] });
  const peering = [cfg('aws_vpc_peering_connection', 'p', 'aws', { vpc_id: ref('aws_vpc.a'), peer_vpc_id: ref('aws_vpc.b') }), val('aws_vpc_peering_connection', 'p')];
  const model = buildModel(planOf([vpc('a'), vpc('b'), peering], TWO_ACCOUNTS));
  assert.ok(model.views.data.edges.some((e) => e.source === 'aws_vpc.a' && e.target === 'aws_vpc.b'));
});
