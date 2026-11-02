// スタックをまたぐ解決と、クラウドが混ざった plan。入力はすべて手書きの中間形で、実ツールの出力ではない。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractFacts } from './facts.mjs';
import { mergeStacks } from './iac/load.mjs';
import { constant, reference, toPlan } from './iac/intermediate.mjs';

const AWS = { aws: { name: 'aws', expressions: { region: constant('ap-northeast-1') } } };
const GOOGLE = { google: { name: 'google', expressions: { project: constant('p'), region: constant('asia-northeast1') } } };

const stack = (name, resources, providers = AWS) => ({ name, plan: toPlan({ resources, generatedFrom: '手書き', providers }), sources: {} });
const factsOf = (stacks) => {
  const { plan, sources, ...scanned } = mergeStacks(stacks);
  return extractFacts(plan, sources, scanned);
};
const grants = (facts) => facts.relations.filter((r) => r.type === 'grant').map((r) => `${r.from} ${r.detail.actions}`).sort();

const policyOf = (action) => JSON.stringify({ Statement: [{ Effect: 'Allow', Action: action, Resource: '*' }] });
const environment = (action, policyValues = {}) => [
  { type: 'aws_iam_role', name: 'r', values: { name: 'app', assume_role_policy: '{}' } },
  { type: 'aws_iam_role_policy', name: 'p', values: { role: 'app', policy: policyOf(action), ...policyValues }, expressions: { role: constant('app') } },
];

test('手書き: 同じ名前のロールでも、権限は同じスタックのロールにだけ付く', () => {
  const facts = factsOf([stack('dev', environment('s3:GetObject')), stack('prod', environment('iam:*'))]);
  assert.deepEqual(grants(facts), ['module.dev.aws_iam_role.r s3:GetObject', 'module.prod.aws_iam_role.r iam:*']);
});

test('手書き: 別のスタックのロールを名前で書いても解決しない', () => {
  const role = { type: 'aws_iam_role', name: 'r', values: { name: 'app', assume_role_policy: '{}' } };
  const policy = { type: 'aws_iam_role_policy', name: 'p', values: { role: 'app', policy: policyOf('iam:*') }, expressions: { role: constant('app') } };
  assert.deepEqual(grants(factsOf([stack('a', [role]), stack('b', [policy])])), []);
});

test('手書き: 別のスタックの ID と ARN は、完全一致なら解決する', () => {
  const ARN = 'arn:aws:iam::123456789012:role/app';
  const role = { type: 'aws_iam_role', name: 'r', values: { name: 'app', arn: ARN, id: 'app', assume_role_policy: '{}' } };
  const attach = { type: 'aws_lambda_function', name: 'f', values: { function_name: 'f', role: ARN }, expressions: { role: constant(ARN) } };
  const vpc = { type: 'aws_vpc', name: 'v', values: { id: 'vpc-0abc1234def567890', cidr_block: '10.0.0.0/16' } };
  const subnet = { type: 'aws_subnet', name: 's', values: { cidr_block: '10.0.0.0/24', vpc_id: 'vpc-0abc1234def567890' }, expressions: { vpc_id: constant('vpc-0abc1234def567890') } };
  const facts = factsOf([stack('base', [role, vpc]), stack('app', [attach, subnet])]);
  const pairs = facts.relations.map((r) => `${r.type} ${r.from} ${r.to}`);
  assert.ok(pairs.includes('runs-as module.app.aws_lambda_function.f module.base.aws_iam_role.r'));
  assert.ok(pairs.includes('in-network module.app.aws_subnet.s module.base.aws_vpc.v'));
});

test('手書き: ARN が別のアカウントのロールなら、同じ名前でも別のスタックのロールにならない', () => {
  const role = { type: 'aws_iam_role', name: 'r', values: { name: 'app', arn: 'arn:aws:iam::111111111111:role/app', assume_role_policy: '{}' } };
  const fn = { type: 'aws_lambda_function', name: 'f', values: { function_name: 'f', role: 'arn:aws:iam::222222222222:role/app' }, expressions: { role: constant('arn:aws:iam::222222222222:role/app') } };
  assert.deepEqual(factsOf([stack('a', [role]), stack('b', [fn])]).relations.filter((r) => r.type === 'runs-as'), []);
});

test('手書き: スタックが 1 つなら、モジュールをまたいでも名前で解決する', () => {
  const role = { address: 'module.a.aws_iam_role.r', type: 'aws_iam_role', name: 'r', mode: 'managed', values: { name: 'app', assume_role_policy: '{}' } };
  const policy = { address: 'module.b.aws_iam_role_policy.p', type: 'aws_iam_role_policy', name: 'p', mode: 'managed', values: { role: 'app', policy: policyOf('iam:*') } };
  const module = (name, resource) => ({ address: `module.${name}`, resources: [resource] });
  const config = (resource, expressions) => ({ module: { resources: [{ address: resource.address.split('.').slice(2).join('.'), type: resource.type, name: resource.name, mode: 'managed', provider_config_key: 'aws', expressions }] } });
  const plan = {
    configuration: { provider_config: AWS, root_module: { module_calls: { a: config(role, {}), b: config(policy, { role: constant('app') }) } } },
    planned_values: { root_module: { child_modules: [module('a', role), module('b', policy)] } },
  };
  assert.deepEqual(extractFacts(plan).relations.filter((r) => r.type === 'grant').map((r) => r.from), ['module.a.aws_iam_role.r']);
});

test('手書き: Azure の親の名前も、同じスタックの中で探す', () => {
  const azure = { azurerm: { name: 'azurerm', expressions: {} } };
  const network = (name) => [
    { type: 'azurerm_virtual_network', name: 'v', values: { name: 'v', resource_group_name: 'rg' } },
    { type: 'azurerm_subnet', name: 's', values: { name, resource_group_name: 'rg', virtual_network_name: 'v' } },
  ];
  const placed = factsOf([stack('dev', network('a'), azure), stack('prod', network('b'), azure)]).relations.filter((r) => r.type === 'in-network').map((r) => `${r.from} ${r.to}`).sort();
  assert.deepEqual(placed, ['module.dev.azurerm_subnet.s module.dev.azurerm_virtual_network.v', 'module.prod.azurerm_subnet.s module.prod.azurerm_virtual_network.v']);
});

test('手書き: GCP の別のスタックのサービスアカウントは、メールの完全一致で解決する', () => {
  const EMAIL = 'app@p.iam.gserviceaccount.com';
  const account = { type: 'google_service_account', name: 'sa', values: { account_id: 'app', project: 'p', email: EMAIL, member: `serviceAccount:${EMAIL}` } };
  const iam = { type: 'google_project_iam_member', name: 'm', values: { project: 'p', role: 'roles/owner', member: `serviceAccount:${EMAIL}` }, expressions: { member: constant(`serviceAccount:${EMAIL}`) } };
  const facts = factsOf([stack('a', [account], GOOGLE), stack('b', [iam], GOOGLE)]);
  assert.deepEqual(facts.relations.filter((r) => r.type === 'grant').map((r) => r.from), ['module.a.google_service_account.sa']);
});

const buckets = (name, count) => Array.from({ length: count }, (_, i) => ({ type: 'aws_s3_bucket', name: `${name}${i}`, values: { bucket: `${name}${i}` } }));
const googleBucket = { type: 'google_storage_bucket', name: 'b', values: { name: 'g', location: 'ASIA' } };

test('手書き: GCP のスタックが先頭でも、AWS が多ければ主リージョンは AWS の provider のもの', () => {
  assert.equal(factsOf([stack('g', [googleBucket], GOOGLE), stack('a', buckets('x', 3))]).meta.region, 'ap-northeast-1');
});

test('手書き: AWS のスタックが先頭でも、GCP が多ければ主リージョンは GCP のもの', () => {
  const many = Array.from({ length: 3 }, (_, i) => ({ type: 'google_storage_bucket', name: `b${i}`, values: { name: `g${i}`, location: 'asia-northeast1' } }));
  assert.equal(factsOf([stack('a', buckets('x', 1)), stack('g', many, GOOGLE)]).meta.region, 'asia-northeast1');
});

test('手書き: 混ざった plan で、別のクラウドの同名のリソースに解決しない', () => {
  const resources = [
    { type: 'aws_ecs_cluster', name: 'c', values: { name: 'prod' } },
    { type: 'aws_ecs_service', name: 'sv', values: { name: 's', cluster: 'prod' }, expressions: { cluster: constant('prod') } },
    { type: 'google_container_cluster', name: 'k', values: { name: 'prod', location: 'asia-northeast1' } },
    { type: 'aws_s3_bucket_notification', name: 'n', values: { bucket: 'shared' }, expressions: { bucket: constant('shared') } },
    { type: 'google_storage_bucket', name: 'gb', values: { name: 'shared', location: 'ASIA' } },
  ];
  const facts = extractFacts(toPlan({ resources, generatedFrom: '手書き', providers: { ...AWS, ...GOOGLE } }));
  assert.deepEqual(facts.resources.find((r) => r.id === 'google_storage_bucket.gb').related, []);
  assert.deepEqual(facts.resources.find((r) => r.id === 'google_container_cluster.k').related, []);
});

test('手書き: ARN が同じ名前を指すなら、ポリシーと同じスタックのものにする', () => {
  const stack = (name) => {
    const policy = JSON.stringify({ Statement: [{ Effect: 'Allow', Action: 'dynamodb:GetItem', Resource: 'arn:aws:dynamodb:*:*:table/orders' }] });
    return {
      name,
      plan: toPlan({
        generatedFrom: 'test',
        resources: [
          { type: 'aws_dynamodb_table', name: 'orders', values: { name: 'orders' } },
          { type: 'aws_iam_role', name: 'app', values: { name: `${name}-app` } },
          { type: 'aws_iam_role_policy', name: 'p', values: { policy }, expressions: { role: reference('aws_iam_role.app.id', 'aws_iam_role.app'), policy: { constant_value: policy } } },
        ],
      }),
    };
  };
  const { plan, sources, ...scanned } = mergeStacks([stack('dev'), stack('prod')]);
  const grants = extractFacts(plan, sources, scanned).relations.filter((r) => r.type === 'grant').map((r) => `${r.from} -> ${r.to}`);
  assert.deepEqual(grants.toSorted(), ['module.dev.aws_iam_role.app -> module.dev.aws_dynamodb_table.orders', 'module.prod.aws_iam_role.app -> module.prod.aws_dynamodb_table.orders']);
});

test('手書き: 目印の無い機密の属性は、attrs でも伏せる', () => {
  const facts = factsOf([stack('a', [{ type: 'aws_db_instance', name: 'db', values: { identifier: 'db', password: 'plain-text-1' } }])]);
  assert.equal(JSON.stringify(facts).includes('plain-text-1'), false);
});
