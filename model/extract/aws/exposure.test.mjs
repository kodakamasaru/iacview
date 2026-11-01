// 公開の状態: 外部アドレス・経路・SG がそろって初めて「届く」。読めない値があれば unknown
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extractFacts } from '../facts.mjs';

const ref = (address) => ({ references: [`${address}.id`, address] });
const resource = (address, expressions = {}, values = {}, afterUnknown = {}) => {
  const [type, name] = address.split('.');
  return {
    cfg: { address, type, name, mode: 'managed', expressions },
    val: { address, type, name, mode: 'managed', values },
    change: { address, type, name, mode: 'managed', change: { actions: ['create'], after: values, after_unknown: afterUnknown } },
  };
};

const NETWORK = [
  resource('aws_vpc.v', {}, { cidr_block: '10.0.0.0/16' }),
  resource('aws_internet_gateway.i', { vpc_id: ref('aws_vpc.v') }),
  resource('aws_subnet.pub', { vpc_id: ref('aws_vpc.v') }, { map_public_ip_on_launch: true }),
  resource('aws_subnet.priv', { vpc_id: ref('aws_vpc.v') }, { map_public_ip_on_launch: false }),
  resource('aws_route_table.pub', { route: [{ cidr_block: { constant_value: '0.0.0.0/0' }, gateway_id: ref('aws_internet_gateway.i') }] }),
  resource('aws_route_table.priv', {}),
  resource('aws_route_table_association.pub', { subnet_id: ref('aws_subnet.pub'), route_table_id: ref('aws_route_table.pub') }),
  resource('aws_route_table_association.priv', { subnet_id: ref('aws_subnet.priv'), route_table_id: ref('aws_route_table.priv') }),
  resource('aws_security_group.open', { vpc_id: ref('aws_vpc.v') }, { ingress: [{ cidr_blocks: ['0.0.0.0/0'], protocol: 'tcp', from_port: 22, to_port: 22 }] }),
  resource('aws_security_group.closed', { vpc_id: ref('aws_vpc.v') }, { ingress: [{ cidr_blocks: ['10.0.0.0/16'], protocol: 'tcp', from_port: 22, to_port: 22 }] }),
];

function planOf(resources) {
  const all = [...NETWORK, ...resources];
  return {
    configuration: { root_module: { resources: all.map((r) => r.cfg) } },
    planned_values: { root_module: { resources: all.map((r) => r.val) } },
    resource_changes: all.map((r) => r.change),
  };
}

const factsOf = (...resources) => extractFacts(planOf(resources));

const exposureOf = (facts, id) => facts.resources.find((r) => r.id === id).exposure;
const accessesOf = (facts, id) => facts.relations.filter((r) => r.type === 'internet-access' && r.to === id);

const instance = (subnet, sg, values = { associate_public_ip_address: true }, unknown = {}) =>
  resource('aws_instance.a', { subnet_id: ref(`aws_subnet.${subnet}`), vpc_security_group_ids: ref(`aws_security_group.${sg}`) }, values, unknown);

test('外部アドレス・IGW への経路・開いた SG がそろうと届く', () => {
  const facts = factsOf(instance('pub', 'open'));
  assert.equal(exposureOf(facts, 'aws_instance.a'), 'public');
  const [access] = accessesOf(facts, 'aws_instance.a');
  assert.deepEqual(access.detail, { via: 'network', ports: [{ protocol: 'tcp', from: 22, to: 22 }] });
  assert.equal(access.basis, 'declared');
  assert.ok(access.evidence.some((ev) => ev.address === 'aws_security_group.open'));
});

test('経路・SG・外部アドレスのどれかが無ければ届かない', () => {
  [instance('priv', 'open'), instance('pub', 'closed'), instance('pub', 'open', { associate_public_ip_address: false })].forEach((r) => {
    const facts = factsOf(r);
    assert.equal(exposureOf(facts, 'aws_instance.a'), 'private');
    assert.deepEqual(accessesOf(facts, 'aws_instance.a'), []);
  });
});

test('EC2 の指定が未確定ならサブネットの既定に従う。EIP があれば外部アドレスあり', () => {
  const unset = { associate_public_ip_address: true };
  assert.equal(exposureOf(factsOf(instance('pub', 'open', {}, unset)), 'aws_instance.a'), 'public');
  const noDefault = resource('aws_subnet.nodefault', { vpc_id: ref('aws_vpc.v') }, {}, { map_public_ip_on_launch: true });
  const assoc = resource('aws_route_table_association.nodefault', { subnet_id: ref('aws_subnet.nodefault'), route_table_id: ref('aws_route_table.pub') });
  assert.equal(exposureOf(factsOf(noDefault, assoc, instance('nodefault', 'open', {}, unset)), 'aws_instance.a'), 'unknown');
  const eip = resource('aws_eip.e', { instance: ref('aws_instance.a') });
  assert.equal(exposureOf(factsOf(eip, instance('pub', 'open', { associate_public_ip_address: false })), 'aws_instance.a'), 'public');
});

const database = (publiclyAccessible, unknown = {}) =>
  resource('aws_db_instance.d', { db_subnet_group_name: ref('aws_db_subnet_group.g'), vpc_security_group_ids: ref('aws_security_group.open') }, { publicly_accessible: publiclyAccessible }, unknown);
const subnetGroup = resource('aws_db_subnet_group.g', { subnet_ids: ref('aws_subnet.pub') });

test('外部公開を切った DB は、public サブネットにあっても届かない', () => {
  assert.equal(exposureOf(factsOf(subnetGroup, database(false)), 'aws_db_instance.d'), 'private');
  assert.equal(exposureOf(factsOf(subnetGroup, database(true)), 'aws_db_instance.d'), 'public');
});

test('未確定の値があり決まらなければ unknown にする。ほかの条件で届かないと分かれば private', () => {
  assert.equal(exposureOf(factsOf(subnetGroup, database(undefined, { publicly_accessible: true })), 'aws_db_instance.d'), 'unknown');
});

test('外部アドレスの読み方を知らない種類は unknown、持たない種類は private', () => {
  const placed = (address) => resource(address, { vpc_config: [{ subnet_ids: ref('aws_subnet.pub'), security_group_ids: ref('aws_security_group.open') }], network_configuration: [{ subnet_ids: ref('aws_subnet.pub'), security_group_ids: ref('aws_security_group.open') }] });
  assert.equal(exposureOf(factsOf(placed('aws_mwaa_environment.m')), 'aws_mwaa_environment.m'), 'unknown');
  assert.equal(exposureOf(factsOf(placed('aws_lambda_function.f')), 'aws_lambda_function.f'), 'private');
});

test('MSK は公開アクセスの設定で外部アドレスを読む', () => {
  const broker = (type) => resource('aws_msk_cluster.m', { broker_node_group_info: [{ client_subnets: ref('aws_subnet.pub'), security_groups: ref('aws_security_group.open') }] }, { broker_node_group_info: [{ connectivity_info: [{ public_access: [{ type }] }] }] });
  assert.equal(exposureOf(factsOf(broker('SERVICE_PROVIDED_EIPS')), 'aws_msk_cluster.m'), 'public');
  assert.equal(exposureOf(factsOf(broker('DISABLED')), 'aws_msk_cluster.m'), 'private');
});

test('入口の実体には role が付く', () => {
  const lb = resource('aws_lb.l', { subnets: ref('aws_subnet.pub'), security_groups: ref('aws_security_group.open') }, { internal: false });
  const facts = factsOf(lb, instance('pub', 'open'));
  assert.equal(facts.resources.find((r) => r.id === 'aws_lb.l').role, 'entry');
  assert.equal(facts.resources.find((r) => r.id === 'aws_instance.a').role, undefined);
});

const bucket = resource('aws_s3_bucket.b', {}, { bucket: 'b' });
const bucketPolicy = (statement) => resource('aws_s3_bucket_policy.p', { bucket: ref('aws_s3_bucket.b') }, { policy: JSON.stringify({ Statement: [statement] }) });
const allowAll = { Effect: 'Allow', Principal: '*', Action: 's3:GetObject', Resource: '*' };

test('誰にでも許可したリソースポリシーは、条件があっても届く。パブリックアクセスブロックは除く', () => {
  const open = factsOf(bucket, bucketPolicy(allowAll));
  assert.equal(exposureOf(open, 'aws_s3_bucket.b'), 'public');
  assert.deepEqual(accessesOf(open, 'aws_s3_bucket.b')[0].detail, { via: 'policy', ports: [] });
  assert.equal(accessesOf(factsOf(bucket, bucketPolicy({ ...allowAll, Principal: { AWS: '*' } })), 'aws_s3_bucket.b').length, 1);
  // 条件は読まない。組織内限定などの正常な例は ignore で外す
  assert.equal(accessesOf(factsOf(bucket, bucketPolicy({ ...allowAll, Condition: { Bool: { 'aws:SecureTransport': 'true' } } })), 'aws_s3_bucket.b').length, 1);
  const block = resource('aws_s3_bucket_public_access_block.x', { bucket: ref('aws_s3_bucket.b') }, { restrict_public_buckets: true });
  assert.deepEqual(accessesOf(factsOf(bucket, bucketPolicy(allowAll), block), 'aws_s3_bucket.b'), []);
});

test('公開 ACL の S3 は届く。別リソースの ACL もバケットの属性も読み、パブリックアクセスブロックがあれば除く', () => {
  const acl = resource('aws_s3_bucket_acl.a', { bucket: ref('aws_s3_bucket.b') }, { acl: 'public-read' });
  assert.equal(exposureOf(factsOf(bucket, acl), 'aws_s3_bucket.b'), 'public');
  assert.equal(exposureOf(factsOf(resource('aws_s3_bucket.b', {}, { acl: 'public-read-write' })), 'aws_s3_bucket.b'), 'public');
  assert.equal(exposureOf(factsOf(bucket, resource('aws_s3_bucket_acl.a', { bucket: ref('aws_s3_bucket.b') }, { acl: 'private' })), 'aws_s3_bucket.b'), undefined);
  const block = resource('aws_s3_bucket_public_access_block.x', { bucket: ref('aws_s3_bucket.b') }, { ignore_public_acls: true });
  assert.deepEqual(accessesOf(factsOf(bucket, acl, block), 'aws_s3_bucket.b'), []);
});

test('認証なしの関数 URL は届く。IAM 認証の URL は届かない', () => {
  const fn = resource('aws_lambda_function.f');
  const url = (authorization_type) => resource('aws_lambda_function_url.u', { function_name: ref('aws_lambda_function.f') }, { authorization_type });
  const facts = factsOf(fn, url('NONE'));
  assert.equal(exposureOf(facts, 'aws_lambda_function.f'), 'public');
  assert.deepEqual(accessesOf(facts, 'aws_lambda_function.f')[0].detail, { via: 'endpoint', ports: [] });
  assert.deepEqual(accessesOf(factsOf(fn, url('AWS_IAM')), 'aws_lambda_function.f'), []);
});

// jsonencode の中で ARN を参照すると、plan では値が未確定になる
const unknownPolicy = () => resource('aws_s3_bucket_policy.p', { bucket: ref('aws_s3_bucket.b'), policy: { references: ['aws_s3_bucket.b.arn', 'aws_s3_bucket.b'] } }, {}, { policy: true });
const withCode = (code) => extractFacts(planOf([bucket, unknownPolicy()]), { 'aws_s3_bucket_policy.p': { file: 'main.tf', line: 1, code } });

test('未確定のポリシーは、ソースに誰にでも許可と書かれていれば推定で届く', () => {
  const facts = withCode('policy = jsonencode({ Statement = [{ Effect = "Allow", Principal = "*", Action = "s3:GetObject", Resource = "${aws_s3_bucket.b.arn}/*" }] })');
  assert.equal(exposureOf(facts, 'aws_s3_bucket.b'), 'public');
  const [access] = accessesOf(facts, 'aws_s3_bucket.b');
  assert.equal(access.basis, 'inferred');
  assert.equal(access.rule, 'policy-in-source');
});

test('未確定のポリシーでも、相手が限られていれば届かない', () => {
  const limited = withCode('policy = jsonencode({ Statement = [{ Principal = { AWS = aws_iam_role.r.arn }, Action = "s3:GetObject" }] })');
  assert.deepEqual(accessesOf(limited, 'aws_s3_bucket.b'), []);
  assert.equal(exposureOf(limited, 'aws_s3_bucket.b'), undefined);
});

test('未確定のポリシーの相手を読めなければ unknown にする。パブリックアクセスブロックがあれば読めなくてもよい', () => {
  assert.equal(exposureOf(factsOf(bucket, unknownPolicy()), 'aws_s3_bucket.b'), 'unknown');
  const fromVariable = withCode('policy = var.policy');
  assert.equal(exposureOf(fromVariable, 'aws_s3_bucket.b'), 'unknown');
  const block = resource('aws_s3_bucket_public_access_block.x', { bucket: ref('aws_s3_bucket.b') }, { block_public_policy: true });
  assert.equal(exposureOf(factsOf(bucket, unknownPolicy(), block), 'aws_s3_bucket.b'), undefined);
});

test('同じ対象を公開する文が複数あっても 1 件にする', () => {
  const doc = JSON.stringify({ Statement: [allowAll, { ...allowAll, Action: 's3:ListBucket' }] });
  const policy = resource('aws_s3_bucket_policy.p', { bucket: ref('aws_s3_bucket.b') }, { policy: doc });
  assert.equal(accessesOf(factsOf(bucket, policy), 'aws_s3_bucket.b').length, 1);
});

test('添字で受けたサブネットは、apply 後の値で 1 つに絞る。値が未確定なら候補のまま', () => {
  const inSubnets = (facts) => facts.relations.filter((r) => r.type === 'in-subnet').map((r) => r.to).sort();
  const known = (value) => resource('aws_instance.a', { subnet_id: { references: ['aws_subnet.pub.id', 'aws_subnet.pub', 'aws_subnet.priv.id', 'aws_subnet.priv'] } }, value);
  const withIds = planOf([known({ subnet_id: 'subnet-2' })]);
  const subnets = withIds.planned_values.root_module.resources;
  subnets.find((r) => r.address === 'aws_subnet.pub').values.id = 'subnet-1';
  subnets.find((r) => r.address === 'aws_subnet.priv').values.id = 'subnet-2';
  assert.deepEqual(inSubnets(extractFacts(withIds)), ['aws_subnet.priv']);
  assert.deepEqual(inSubnets(extractFacts(planOf([known({})]))), ['aws_subnet.priv', 'aws_subnet.pub']);
});

test('API は既定のエンドポイントを切るか PRIVATE にしない限り公開', () => {
  const api = (name, type, values) => ({ address: `${type}.${name}`, type, name, mode: 'managed', values });
  const resources = [
    api('open', 'aws_apigatewayv2_api', {}),
    api('off', 'aws_apigatewayv2_api', { disable_execute_api_endpoint: true }),
    api('rest', 'aws_api_gateway_rest_api', {}),
    api('private', 'aws_api_gateway_rest_api', { endpoint_configuration: [{ types: ['PRIVATE'] }] }),
  ];
  const plan = { configuration: { root_module: { resources: resources.map(({ values, ...r }) => ({ ...r, expressions: {} })) } }, planned_values: { root_module: { resources } } };
  const states = Object.fromEntries(extractFacts(plan).resources.map((r) => [r.id, r.exposure]));
  assert.deepEqual(states, {
    'aws_apigatewayv2_api.open': 'public',
    'aws_apigatewayv2_api.off': 'private',
    'aws_api_gateway_rest_api.rest': 'public',
    'aws_api_gateway_rest_api.private': 'private',
  });
});

test('公開エンドポイントの CIDR が空のリストなら、指定が無いのと同じで全開放', () => {
  const plan = JSON.parse(readFileSync(new URL('../../fixtures/endpoints/plan.json', import.meta.url), 'utf8'));
  const cluster = plan.planned_values.root_module.resources.find((r) => r.address === 'aws_eks_cluster.limited');
  cluster.values.vpc_config[0].public_access_cidrs = [];
  assert.equal(extractFacts(plan).resources.find((r) => r.id === 'aws_eks_cluster.limited').exposure, 'public');
});

test('設定で公開エンドポイントを持つ種類を読む（実際の plan）', () => {
  const facts = extractFacts(JSON.parse(readFileSync(new URL('../../fixtures/endpoints/plan.json', import.meta.url), 'utf8')));
  const states = Object.fromEntries(facts.resources.filter((r) => r.exposure).map((r) => [r.id, r.exposure]));
  assert.deepEqual(states, {
    'aws_eks_cluster.default': 'public',
    'aws_eks_cluster.limited': 'private',
    'aws_eks_cluster.private': 'private',
    'aws_opensearch_domain.public': 'public',
    'aws_opensearch_domain.vpc': 'private',
  });
  assert.deepEqual(accessesOf(facts, 'aws_eks_cluster.default')[0].detail, { via: 'endpoint', ports: [] });
});
