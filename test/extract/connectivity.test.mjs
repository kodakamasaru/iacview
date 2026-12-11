import { test } from 'node:test';
import assert from 'node:assert/strict';
import { indexPlan } from '../../model/extract/plan.mjs';
import { explicitFlows } from '../../model/extract/aws/wiring.mjs';
import { CATALOG } from '../../model/extract/aws/catalog.mjs';
import { ROLE_ATTRIBUTES, roleBindings } from '../../model/extract/aws/iam.mjs';

const ref = (address) => ({ references: [`${address}.id`, address] });
const resource = (address, expressions = {}, values = {}) => {
  const [type, name] = address.split('.');
  return { cfg: { address, type, name, mode: 'managed', expressions }, val: { address, type, name, mode: 'managed', values } };
};

function flows(...resources) {
  const index = indexPlan({
    configuration: { root_module: { resources: resources.map((r) => r.cfg) } },
    planned_values: { root_module: { resources: resources.map((r) => r.val) } },
  });
  return explicitFlows(index, {}).map((e) => [e.source, e.target]);
}

const has = (edges, source, target) => edges.some(([s, t]) => s === source && t === target);

test('Transit Gateway のアタッチメントは、VPC と Transit Gateway の線になる', () => {
  const edges = flows(resource('aws_vpc.a'), resource('aws_ec2_transit_gateway.t'), resource('aws_ec2_transit_gateway_vpc_attachment.x', { vpc_id: ref('aws_vpc.a'), transit_gateway_id: ref('aws_ec2_transit_gateway.t') }));
  assert.ok(has(edges, 'aws_vpc.a', 'aws_ec2_transit_gateway.t'));
});

test('VPC ピアリングは、2 つの VPC の線になる', () => {
  const edges = flows(resource('aws_vpc.a'), resource('aws_vpc.b'), resource('aws_vpc_peering_connection.p', { vpc_id: ref('aws_vpc.a'), peer_vpc_id: ref('aws_vpc.b') }));
  assert.ok(has(edges, 'aws_vpc.a', 'aws_vpc.b'));
});

test('VPN 接続は、カスタマーゲートウェイから VPN ゲートウェイへの線になる', () => {
  const edges = flows(resource('aws_vpn_gateway.g'), resource('aws_customer_gateway.c'), resource('aws_vpn_connection.v', { vpn_gateway_id: ref('aws_vpn_gateway.g'), customer_gateway_id: ref('aws_customer_gateway.c') }));
  assert.ok(has(edges, 'aws_customer_gateway.c', 'aws_vpn_gateway.g'));
});

test('Direct Connect ゲートウェイの関連付けは、VPN ゲートウェイへの線になる', () => {
  const edges = flows(resource('aws_vpn_gateway.g'), resource('aws_dx_gateway.d'), resource('aws_dx_gateway_association.a', { dx_gateway_id: ref('aws_dx_gateway.d'), associated_gateway_id: ref('aws_vpn_gateway.g') }));
  assert.ok(has(edges, 'aws_dx_gateway.d', 'aws_vpn_gateway.g'));
});

test('PrivateLink は、VPC エンドポイントからエンドポイントサービスの NLB への線になる', () => {
  const edges = flows(
    resource('aws_lb.n'),
    resource('aws_vpc_endpoint_service.s', { network_load_balancer_arns: ref('aws_lb.n') }),
    resource('aws_vpc_endpoint.e', { service_name: ref('aws_vpc_endpoint_service.s') }),
  );
  assert.ok(has(edges, 'aws_vpc_endpoint.e', 'aws_lb.n'));
});

test('API Gateway の統合が ALB のリスナーを指すときは、ALB への線になる', () => {
  const edges = flows(
    resource('aws_apigatewayv2_api.a'),
    resource('aws_lb.l'),
    resource('aws_lb_listener.x', { load_balancer_arn: ref('aws_lb.l') }),
    resource('aws_apigatewayv2_integration.i', { api_id: ref('aws_apigatewayv2_api.a'), integration_uri: ref('aws_lb_listener.x') }),
  );
  assert.ok(has(edges, 'aws_apigatewayv2_api.a', 'aws_lb.l'));
});

test('Route 53 のレコードは、ゾーンから向き先のリソースへの線になる', () => {
  const edges = flows(resource('aws_route53_zone.z'), resource('aws_lb.l'), resource('aws_route53_record.r', { zone_id: ref('aws_route53_zone.z'), records: ref('aws_lb.l') }));
  assert.ok(has(edges, 'aws_route53_zone.z', 'aws_lb.l'));
  assert.ok(has(edges, 'internet', 'aws_route53_zone.z'));
});

test('Global Accelerator は、リスナーとエンドポイントグループをたどって向き先への線になる', () => {
  const edges = flows(
    resource('aws_globalaccelerator_accelerator.g'),
    resource('aws_lb.l'),
    resource('aws_globalaccelerator_listener.x', { accelerator_arn: ref('aws_globalaccelerator_accelerator.g') }),
    resource('aws_globalaccelerator_endpoint_group.e', { listener_arn: ref('aws_globalaccelerator_listener.x'), endpoint_configuration: [{ endpoint_id: ref('aws_lb.l') }] }),
  );
  assert.ok(has(edges, 'aws_globalaccelerator_accelerator.g', 'aws_lb.l'));
  assert.ok(has(edges, 'internet', 'aws_globalaccelerator_accelerator.g'));
});

test('EKS のノードグループは、クラスターから線がつながる', () => {
  const edges = flows(resource('aws_eks_cluster.c'), resource('aws_eks_node_group.n', { cluster_name: ref('aws_eks_cluster.c') }));
  assert.ok(has(edges, 'aws_eks_cluster.c', 'aws_eks_node_group.n'));
});

test('Glue のクローラーと Athena は、参照している S3 への線になる', () => {
  const edges = flows(
    resource('aws_s3_bucket.b'),
    resource('aws_glue_crawler.c', { s3_target: [{ path: ref('aws_s3_bucket.b') }] }),
    resource('aws_athena_workgroup.w', { configuration: [{ result_configuration: [{ output_location: ref('aws_s3_bucket.b') }] }] }),
  );
  assert.ok(has(edges, 'aws_glue_crawler.c', 'aws_s3_bucket.b'));
  assert.ok(has(edges, 'aws_athena_workgroup.w', 'aws_s3_bucket.b'));
});

test('追加したサービスがカタログに入っていて、VPC に置くものは置き場所を読める', () => {
  ['aws_eks_cluster', 'aws_eks_node_group', 'aws_redshift_cluster', 'aws_emr_cluster', 'aws_mwaa_environment', 'aws_opensearch_domain', 'aws_msk_cluster', 'aws_redshiftserverless_workgroup', 'aws_ec2_client_vpn_endpoint'].forEach((type) => assert.ok(CATALOG[type]?.placement, type));
  ['aws_glue_job', 'aws_glue_crawler', 'aws_athena_workgroup', 'aws_quicksight_data_source', 'aws_route53_zone', 'aws_globalaccelerator_accelerator', 'aws_vpn_gateway', 'aws_customer_gateway', 'aws_dx_gateway'].forEach((type) => assert.ok(CATALOG[type], type));
});

test('EKS のノードと Redshift のロールを、使う側の属性として読む', () => {
  assert.ok(ROLE_ATTRIBUTES.node_role_arn);
  assert.ok(ROLE_ATTRIBUTES.iam_roles);
});

test('Redshift Serverless のロールは namespace に付くので、workgroup が使う側になる', () => {
  const plan = [
    resource('aws_iam_role.r'),
    resource('aws_redshiftserverless_namespace.n', { iam_roles: ref('aws_iam_role.r') }),
    resource('aws_redshiftserverless_workgroup.w', { namespace_name: ref('aws_redshiftserverless_namespace.n') }),
  ];
  const index = indexPlan({ configuration: { root_module: { resources: plan.map((r) => r.cfg) } }, planned_values: { root_module: { resources: plan.map((r) => r.val) } } });
  assert.ok(roleBindings(index).some((b) => b.compute === 'aws_redshiftserverless_workgroup.w' && b.role === 'aws_iam_role.r'));
});

test('既定のエンドポイントを切った API には、インターネットからの線を引かない', () => {
  const api = { address: 'aws_apigatewayv2_api.a', type: 'aws_apigatewayv2_api', name: 'a', mode: 'managed' };
  const plan = (disable) => ({
    configuration: { root_module: { resources: [{ ...api, expressions: {} }] } },
    planned_values: { root_module: { resources: [{ ...api, values: { protocol_type: 'HTTP', disable_execute_api_endpoint: disable } }] } },
  });
  const inbound = (disable) => explicitFlows(indexPlan(plan(disable))).filter((e) => e.source === 'internet').length;
  assert.equal(inbound(false), 1);
  assert.equal(inbound(true), 0);
});
