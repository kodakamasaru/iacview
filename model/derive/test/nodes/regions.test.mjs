import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildModel } from '../../../../test/support/inputs/input.mjs';

const TOKYO = 'region:ap-northeast-1';
const OSAKA = 'region:ap-northeast-3';

const cfg = (type, name, provider, expressions = {}) => ({ address: `${type}.${name}`, type, name, mode: 'managed', provider_config_key: provider, expressions });
const val = (type, name, values = {}) => ({ address: `${type}.${name}`, type, name, mode: 'managed', values });

function planOf(resources, providers) {
  return {
    configuration: {
      provider_config: {
        aws: { name: 'aws', expressions: { region: { constant_value: 'ap-northeast-1' } } },
        'aws.osaka': { name: 'aws', alias: 'osaka', expressions: { region: { constant_value: 'ap-northeast-3' } } },
        ...providers,
      },
      root_module: { resources: resources.map(([c]) => c) },
    },
    planned_values: { root_module: { resources: resources.map(([, v]) => v) } },
    variables: { dr_region: { value: 'ap-southeast-1' } },
  };
}

const resource = (type, name, provider, values = {}, expressions = {}) => [cfg(type, name, provider, expressions), val(type, name, values)];

const vpcWithInstance = (name, provider, values = {}) => [
  resource('aws_vpc', name, provider, { cidr_block: '10.0.0.0/16', ...values }),
  resource('aws_subnet', name, provider, { cidr_block: '10.0.0.0/24', availability_zone: 'a' }, { vpc_id: { references: [`aws_vpc.${name}.id`, `aws_vpc.${name}`] } }),
  resource('aws_instance', name, provider, {}, { subnet_id: { references: [`aws_subnet.${name}.id`, `aws_subnet.${name}`] } }),
];

test('別のリージョンの provider で作った VPC は、そのリージョンの枠に入る', () => {
  const model = buildModel(planOf([...vpcWithInstance('tokyo', 'aws'), ...vpcWithInstance('osaka', 'aws.osaka')]));
  assert.equal(model.views.network.parents['aws_vpc.tokyo'], TOKYO);
  assert.equal(model.views.network.parents['aws_vpc.osaka'], OSAKA);
  assert.deepEqual(model.nodes.filter((n) => n.type === 'region').map((n) => n.name).sort(), ['ap-northeast-1', 'ap-northeast-3']);
});

test('VPC の外のリソースも、依存と統合の視点で自分のリージョンの枠に入る', () => {
  const model = buildModel(planOf([
    resource('aws_s3_bucket', 'tokyo', 'aws', { bucket: 't' }),
    resource('aws_s3_bucket', 'osaka', 'aws.osaka', { bucket: 'o' }),
  ]));
  assert.equal(model.views.unified.parents['aws_s3_bucket.tokyo'], TOKYO);
  assert.equal(model.views.unified.parents['aws_s3_bucket.osaka'], OSAKA);
  assert.ok(model.views.unified.nodes.includes(OSAKA));
});

test('グローバルなサービスは、別のリージョンの provider で作っても主リージョンの枠に置く', () => {
  const model = buildModel(planOf([
    resource('aws_cloudfront_distribution', 'cdn', 'aws.osaka', {}),
    resource('aws_wafv2_web_acl', 'edge', 'aws.osaka', { scope: 'CLOUDFRONT' }),
    resource('aws_wafv2_web_acl', 'regional', 'aws.osaka', { scope: 'REGIONAL' }),
  ]));
  assert.equal(model.views.unified.parents['aws_cloudfront_distribution.cdn'], TOKYO);
  assert.equal(model.views.unified.parents['aws_wafv2_web_acl.edge'], TOKYO);
  assert.equal(model.views.unified.parents['aws_wafv2_web_acl.regional'], OSAKA);
});

test('provider の region が変数でも、その値のリージョンの枠に入る', () => {
  const dr = { name: 'aws', alias: 'dr', expressions: { region: { references: ['var.dr_region'] } } };
  const model = buildModel(planOf(vpcWithInstance('dr', 'aws.dr'), { 'aws.dr': dr }));
  assert.equal(model.views.network.parents['aws_vpc.dr'], 'region:ap-southeast-1');
});

test('リソースの region 属性（AWS プロバイダ v6）は provider より優先する', () => {
  const model = buildModel(planOf(vpcWithInstance('v6', 'aws', { region: 'us-west-2' })));
  assert.equal(model.views.network.parents['aws_vpc.v6'], 'region:us-west-2');
});

test('リージョンが1つの構成では、枠は1つのまま', () => {
  const model = buildModel(planOf(vpcWithInstance('tokyo', 'aws')));
  assert.deepEqual(model.nodes.filter((n) => n.type === 'region').map((n) => n.id), [TOKYO]);
});

test('統合の視点で、中に何も置かないリージョンは枠にしない（主リージョンでも）', () => {
  const model = buildModel(planOf(vpcWithInstance('osaka', 'aws.osaka')));
  assert.ok(model.views.unified.nodes.includes(OSAKA));
  assert.ok(!model.views.unified.nodes.includes(TOKYO));
});

test('統合の視点で、リソースが 1 つも無ければリージョンの枠だけを置く', () => {
  const model = buildModel(planOf([]));
  assert.equal(model.views.unified.nodes.length, 1);
  assert.ok(model.views.unified.nodes.every((id) => id.startsWith('region:')));
});

test('S3 のレプリケーションは、リージョンをまたぐ依存の線になる', () => {
  const model = buildModel(planOf([
    resource('aws_s3_bucket', 'tokyo', 'aws', { bucket: 't' }),
    resource('aws_s3_bucket', 'osaka', 'aws.osaka', { bucket: 'o' }),
    resource('aws_s3_bucket_replication_configuration', 'r', 'aws', {}, {
      bucket: { references: ['aws_s3_bucket.tokyo.id', 'aws_s3_bucket.tokyo'] },
      rule: [{ destination: [{ bucket: { references: ['aws_s3_bucket.osaka.arn', 'aws_s3_bucket.osaka'] } }] }],
    }),
  ]));
  const edges = model.views.data.edges.filter((e) => e.source === 'aws_s3_bucket.tokyo' && e.target === 'aws_s3_bucket.osaka');
  assert.equal(edges.length, 1);
  assert.match(edges[0].label, /レプリケーション/);
});
