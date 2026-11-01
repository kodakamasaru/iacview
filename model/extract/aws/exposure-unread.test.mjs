// 読めない値は「届かない」ではなく unknown。すべて手書きの入力で、実際の plan やテンプレートの出力ではない。
//   Terraform  : terraform show -json の形を手で書いたもの
//   CloudFormation : このファイルの中で組み立てたテンプレート
//   Pulumi     : model/fixtures/review/fix-aws/ の手書きのスタック
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractFacts } from '../facts.mjs';
import { readStack } from '../iac/load.mjs';

const OPEN_RULE = { IpProtocol: 'tcp', FromPort: 22, ToPort: 22, CidrIp: '0.0.0.0/0' };
const Ref = (name) => ({ Ref: name });
const ifOpen = (whenTrue, whenFalse) => ({ 'Fn::If': ['Open', whenTrue, whenFalse] });

/** IGW への経路と外部アドレスがある CloudFormation のネットワーク。公開が SG だけで決まる形 */
const cfnNetwork = ({ gateway = { GatewayId: Ref('Igw') }, ingress = [OPEN_RULE] } = {}) => ({
  Vpc: { Type: 'AWS::EC2::VPC', Properties: { CidrBlock: '10.0.0.0/16' } },
  Igw: { Type: 'AWS::EC2::InternetGateway' },
  Rt: { Type: 'AWS::EC2::RouteTable', Properties: { VpcId: Ref('Vpc') } },
  R: { Type: 'AWS::EC2::Route', Properties: { RouteTableId: Ref('Rt'), DestinationCidrBlock: '0.0.0.0/0', ...gateway } },
  Sn: { Type: 'AWS::EC2::Subnet', Properties: { VpcId: Ref('Vpc'), CidrBlock: '10.0.0.0/24', MapPublicIpOnLaunch: true } },
  A: { Type: 'AWS::EC2::SubnetRouteTableAssociation', Properties: { SubnetId: Ref('Sn'), RouteTableId: Ref('Rt') } },
  Sg: { Type: 'AWS::EC2::SecurityGroup', Properties: { GroupDescription: 'x', VpcId: Ref('Vpc'), SecurityGroupIngress: ingress } },
});

const EC2 = { I: { Type: 'AWS::EC2::Instance', Properties: { ImageId: 'ami-1', SubnetId: Ref('Sn'), SecurityGroupIds: [Ref('Sg')] } } };

function cfnFacts(Resources, Parameters = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'infralens-exposure-'));
  try {
    const path = join(dir, 'template.json');
    const Conditions = { Open: { 'Fn::Equals': [Ref('Flag'), '1'] } };
    writeFileSync(path, JSON.stringify({ Parameters: { Flag: { Type: 'String' }, P: { Type: 'String' }, ...Parameters }, Conditions, Resources }));
    const { plan, sources, ...rest } = readStack(path);
    return extractFacts(plan, sources, rest);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const exposureIn = (facts, id) => facts.resources.find((r) => r.id === id)?.exposure;
const cfnEc2 = (network, parameters) => exposureIn(cfnFacts({ ...cfnNetwork(network), ...EC2 }, parameters), 'aws_instance.I');

test('CloudFormation（手書き）: 送信元が既定値の無いパラメータなら unknown。既定値があれば値で決める', () => {
  const rule = { ...OPEN_RULE, CidrIp: Ref('P') };
  assert.equal(cfnEc2({ ingress: [rule] }), 'unknown');
  assert.equal(cfnEc2({ ingress: [rule] }, { P: { Type: 'String', Default: '0.0.0.0/0' } }), 'public');
  assert.equal(cfnEc2({ ingress: [rule] }, { P: { Type: 'String', Default: '10.0.0.0/8' } }), 'private');
  const { CidrIp, ...v6 } = OPEN_RULE;
  assert.equal(cfnEc2({ ingress: [{ ...v6, CidrIpv6: Ref('P') }] }), 'unknown');
  assert.equal(cfnEc2({ ingress: [{ ...v6, CidrIpv6: '::/0' }] }), 'public');
});

test('CloudFormation（手書き）: ルールの !If は、列ごとでも要素ごとでも unknown。条件が決まれば値で決める', () => {
  const NoValue = Ref('AWS::NoValue');
  assert.equal(cfnEc2({ ingress: ifOpen([OPEN_RULE], NoValue) }), 'unknown');
  assert.equal(cfnEc2({ ingress: [ifOpen(OPEN_RULE, NoValue)] }), 'unknown');
  assert.equal(cfnEc2({ ingress: [{ ...OPEN_RULE, CidrIp: '10.0.0.0/8' }, ifOpen(OPEN_RULE, NoValue)] }), 'unknown');
  assert.equal(cfnEc2({ ingress: [OPEN_RULE, ifOpen(OPEN_RULE, NoValue)] }), 'public');
  const flagged = { Flag: { Type: 'String', Default: '1' } };
  assert.equal(cfnEc2({ ingress: ifOpen([OPEN_RULE], NoValue) }, flagged), 'public');
  assert.equal(cfnEc2({ ingress: [ifOpen({ ...OPEN_RULE, CidrIp: '10.0.0.0/8' }, NoValue)] }, flagged), 'private');
});

test('CloudFormation（手書き）: 別リソースの SG ルールも、読めない送信元なら unknown', () => {
  const standalone = (rule) => exposureIn(cfnFacts({ ...cfnNetwork({ ingress: [] }), ...EC2, In: { Type: 'AWS::EC2::SecurityGroupIngress', Properties: { GroupId: Ref('Sg'), IpProtocol: 'tcp', FromPort: 22, ToPort: 22, ...rule } } }), 'aws_instance.I');
  assert.equal(standalone({ CidrIp: Ref('P') }), 'unknown');
  assert.equal(standalone({ CidrIpv6: Ref('P') }), 'unknown');
  assert.equal(standalone({ SourcePrefixListId: 'pl-1' }), 'unknown');
  assert.equal(standalone({ CidrIp: '10.0.0.0/8' }), 'private');
  assert.equal(standalone({ CidrIpv6: '::/0' }), 'public');
});

test('CloudFormation（手書き）: ルートのゲートウェイがパラメータなら unknown。NAT なら IGW ではない', () => {
  assert.equal(cfnEc2({ gateway: { GatewayId: Ref('P') } }), 'unknown');
  assert.equal(cfnEc2({ gateway: { GatewayId: 'igw-0abc' } }), 'unknown');
  assert.equal(cfnEc2({ gateway: { NatGatewayId: Ref('P') } }), 'private');
  assert.equal(cfnEc2({ gateway: { GatewayId: { Ref: 'Igw' } } }), 'public');
});

test('CloudFormation（手書き）: SG の ID が plan の外なら、中の SG が閉じていても unknown', () => {
  const closed = { ingress: [{ ...OPEN_RULE, CidrIp: '10.0.0.0/8' }] };
  const withGroups = (groups) => exposureIn(cfnFacts({ ...cfnNetwork(closed), I: { Type: 'AWS::EC2::Instance', Properties: { ImageId: 'ami-1', SubnetId: Ref('Sn'), SecurityGroupIds: groups } } }), 'aws_instance.I');
  assert.equal(withGroups([Ref('Sg')]), 'private');
  assert.equal(withGroups([Ref('Sg'), 'sg-0abc']), 'unknown');
  assert.equal(withGroups(Ref('P')), 'unknown');
});

const dbProperties = { Engine: 'postgres', DBInstanceClass: 'db.t3.micro', DBSubnetGroupName: Ref('Sng'), VPCSecurityGroups: [Ref('Sg')], MasterUsername: 'u' };
const dmsProperties = { ReplicationInstanceClass: 'dms.t3.micro', ReplicationSubnetGroupIdentifier: Ref('Dg'), VpcSecurityGroupIds: [Ref('Sg')] };
const subnetGroups = {
  Sng: { Type: 'AWS::RDS::DBSubnetGroup', Properties: { DBSubnetGroupDescription: 'x', SubnetIds: [Ref('Sn')] } },
  Dg: { Type: 'AWS::DMS::ReplicationSubnetGroup', Properties: { ReplicationSubnetGroupDescription: 'x', SubnetIds: [Ref('Sn')] } },
};

test('CloudFormation（手書き）: PubliclyAccessible を省くと AWS が決めるので、経路と SG がそろえば unknown', () => {
  const db = (extra, network) => exposureIn(cfnFacts({ ...cfnNetwork(network), ...subnetGroups, Db: { Type: 'AWS::RDS::DBInstance', Properties: { ...dbProperties, ...extra } } }), 'aws_db_instance.Db');
  const dms = (extra, network) => exposureIn(cfnFacts({ ...cfnNetwork(network), ...subnetGroups, Dm: { Type: 'AWS::DMS::ReplicationInstance', Properties: { ...dmsProperties, ...extra } } }), 'aws_dms_replication_instance.Dm');
  [db, dms].forEach((read) => {
    assert.equal(read({}), 'unknown');
    assert.equal(read({ PubliclyAccessible: false }), 'private');
    assert.equal(read({ PubliclyAccessible: Ref('P') }), 'unknown');
    assert.equal(read({ PubliclyAccessible: true }), 'public');
    assert.equal(read({}, { ingress: [{ ...OPEN_RULE, CidrIp: '10.0.0.0/8' }] }), 'private');
    assert.equal(read({}, { gateway: { NatGatewayId: 'nat-0abc' } }), 'private');
  });
});

test('CloudFormation（手書き）: 公開の設定がパラメータなら unknown（MQ、Transfer、関数 URL、EKS、S3）', () => {
  const facts = cfnFacts({
    Mq: { Type: 'AWS::AmazonMQ::Broker', Properties: { BrokerName: 'm', PubliclyAccessible: Ref('P') } },
    Tf: { Type: 'AWS::Transfer::Server', Properties: { EndpointType: Ref('P') } },
    TfDefault: { Type: 'AWS::Transfer::Server' },
    Fn: { Type: 'AWS::Lambda::Function', Properties: { Role: 'arn:aws:iam::1:role/r', Runtime: 'nodejs20.x', Handler: 'a.b', Code: { S3Bucket: 'x', S3Key: 'y' } } },
    Url: { Type: 'AWS::Lambda::Url', Properties: { TargetFunctionArn: { 'Fn::GetAtt': ['Fn', 'Arn'] }, AuthType: Ref('P') } },
    Eks: { Type: 'AWS::EKS::Cluster', Properties: { Name: 'e', RoleArn: 'arn:aws:iam::1:role/r', ResourcesVpcConfig: { SubnetIds: ['subnet-1'], PublicAccessCidrs: [Ref('P')] } } },
    EksDefault: { Type: 'AWS::EKS::Cluster', Properties: { Name: 'd', RoleArn: 'arn:aws:iam::1:role/r', ResourcesVpcConfig: { SubnetIds: ['subnet-1'] } } },
    B: { Type: 'AWS::S3::Bucket', Properties: { AccessControl: Ref('P') } },
    Blocked: { Type: 'AWS::S3::Bucket', Properties: { AccessControl: 'PublicRead', PublicAccessBlockConfiguration: { BlockPublicAcls: Ref('P') } } },
  });
  assert.deepEqual(Object.fromEntries(facts.resources.filter((r) => r.exposure).map((r) => [r.id, r.exposure])), {
    'aws_mq_broker.Mq': 'unknown',
    'aws_transfer_server.Tf': 'unknown',
    'aws_transfer_server.TfDefault': 'public',
    'aws_lambda_function.Fn': 'unknown',
    'aws_eks_cluster.Eks': 'unknown',
    'aws_eks_cluster.EksDefault': 'public',
    'aws_s3_bucket.B': 'unknown',
    'aws_s3_bucket.Blocked': 'unknown',
  });
  assert.deepEqual(facts.relations.filter((r) => r.type === 'internet-access').map((r) => r.to), ['aws_transfer_server.TfDefault', 'aws_eks_cluster.EksDefault']);
});

// ---------- Terraform ----------

const ref = (...addresses) => ({ references: addresses });
const resource = (address, expressions = {}, values = {}, unknown = {}) => {
  const parts = address.split('.');
  const [type, name] = parts[0] === 'data' ? parts.slice(1) : parts;
  const mode = parts[0] === 'data' ? 'data' : 'managed';
  return { address, type, name, mode, expressions, values, unknown };
};

/** 外部アドレスのある EC2。サブネットは IGW への経路を持つ */
const NETWORK = [
  resource('aws_vpc.v', {}, { cidr_block: '10.0.0.0/16' }),
  resource('aws_internet_gateway.i', { vpc_id: ref('aws_vpc.v.id') }),
  resource('aws_subnet.s', { vpc_id: ref('aws_vpc.v.id') }, { map_public_ip_on_launch: true }),
  resource('aws_route_table_association.a', { subnet_id: ref('aws_subnet.s.id'), route_table_id: ref('aws_route_table.rt.id') }),
];
const ROUTE_TABLE = resource('aws_route_table.rt', { route: [{ cidr_block: { constant_value: '0.0.0.0/0' }, gateway_id: ref('aws_internet_gateway.i.id') }] });
const instance = (sgs = ref('aws_security_group.g.id'), values = {}, unknown = {}) => resource('aws_instance.m', { subnet_id: ref('aws_subnet.s.id'), vpc_security_group_ids: sgs }, values, unknown);
const closedSg = resource('aws_security_group.g', {}, { ingress: [{ cidr_blocks: ['10.0.0.0/8'], protocol: 'tcp', from_port: 22, to_port: 22 }] });

function tfFacts(resources) {
  // 同じアドレスは後に書いたものを使う
  const all = [...new Map(resources.map((r) => [r.address, r])).values()];
  const entry = ({ address, type, name, mode }) => ({ address, type, name, mode });
  return extractFacts({
    configuration: { root_module: { resources: all.map((r) => ({ ...entry(r), expressions: r.expressions })) } },
    planned_values: { root_module: { resources: all.map((r) => ({ ...entry(r), values: r.values })) } },
    resource_changes: all.filter((r) => r.mode === 'managed').map((r) => ({ ...entry(r), change: { actions: ['create'], after: r.values, after_unknown: r.unknown } })),
  });
}

const tfEc2 = (...resources) => exposureIn(tfFacts([...NETWORK, ...resources]), 'aws_instance.m');

test('Terraform（手書き）: インラインの送信元が未確定なら unknown。書いていない ingress の未確定は読めないとは言わない', () => {
  const sg = (unknownIngress, values = {}, expressions = {}) => resource('aws_security_group.g', expressions, values, { ingress: unknownIngress });
  const entry = { protocol: 'tcp', from_port: 22, to_port: 22 };
  assert.equal(tfEc2(ROUTE_TABLE, instance(), sg([{ cidr_blocks: true }], { ingress: [entry] })), 'unknown');
  assert.equal(tfEc2(ROUTE_TABLE, instance(), sg([{ cidr_blocks: [true] }], { ingress: [entry] })), 'unknown');
  assert.equal(tfEc2(ROUTE_TABLE, instance(), sg([{ ipv6_cidr_blocks: true }], { ingress: [entry] })), 'unknown');
  assert.equal(tfEc2(ROUTE_TABLE, instance(), sg(true, {}, { ingress: ref('var.rules') })), 'unknown');
  assert.equal(tfEc2(ROUTE_TABLE, instance(), sg(true)), 'private');
  assert.equal(tfEc2(ROUTE_TABLE, instance(), sg([{ cidr_blocks: [false, true] }], { ingress: [{ ...entry, cidr_blocks: ['0.0.0.0/0'] }] })), 'public');
  assert.equal(tfEc2(ROUTE_TABLE, instance(), sg([{ security_groups: true }], { ingress: [entry] })), 'private');
});

test('Terraform（手書き）: 別リソースのルールも未確定なら unknown。IPv6 の全開放は届く。プレフィックスリストは読めない', () => {
  const rule = (values = {}, unknown = {}) => resource('aws_vpc_security_group_ingress_rule.r', { security_group_id: ref('aws_security_group.g.id') }, { ip_protocol: 'tcp', from_port: 22, to_port: 22, ...values }, unknown);
  const legacy = (values = {}, unknown = {}) => resource('aws_security_group_rule.r', { security_group_id: ref('aws_security_group.g.id') }, { type: 'ingress', protocol: 'tcp', from_port: 22, to_port: 22, ...values }, unknown);
  const sg = resource('aws_security_group.g');
  assert.equal(tfEc2(ROUTE_TABLE, instance(), sg, rule({}, { cidr_ipv4: true })), 'unknown');
  assert.equal(tfEc2(ROUTE_TABLE, instance(), sg, rule({}, { cidr_ipv6: true })), 'unknown');
  assert.equal(tfEc2(ROUTE_TABLE, instance(), sg, rule({ cidr_ipv6: '::/0' })), 'public');
  assert.equal(tfEc2(ROUTE_TABLE, instance(), sg, rule({ prefix_list_id: 'pl-1' })), 'unknown');
  assert.equal(tfEc2(ROUTE_TABLE, instance(), sg, rule({ cidr_ipv4: '10.0.0.0/8' })), 'private');
  assert.equal(tfEc2(ROUTE_TABLE, instance(), sg, legacy({}, { cidr_blocks: true })), 'unknown');
  assert.equal(tfEc2(ROUTE_TABLE, instance(), sg, legacy({ cidr_blocks: [] }, { cidr_blocks: [true] })), 'unknown');
  assert.equal(tfEc2(ROUTE_TABLE, instance(), sg, legacy({ ipv6_cidr_blocks: ['::/0'] })), 'public');
  assert.equal(tfEc2(ROUTE_TABLE, instance(), sg, legacy({ prefix_list_ids: ['pl-1'] })), 'unknown');
  assert.equal(tfEc2(ROUTE_TABLE, instance(), sg, legacy({ cidr_blocks: ['10.0.0.0/8'] })), 'private');
  assert.equal(tfEc2(ROUTE_TABLE, instance(), sg, legacy({ cidr_blocks: ['0.0.0.0/0'] }, { type: true })), 'public');
});

test('Terraform（手書き）: ルートのゲートウェイが plan の外なら unknown。route ブロックでも aws_route でも同じ', () => {
  const open = resource('aws_security_group.g', {}, { ingress: [{ cidr_blocks: ['0.0.0.0/0'], protocol: 'tcp', from_port: 22, to_port: 22 }] });
  const table = (expressions, values, unknown) => resource('aws_route_table.rt', expressions, values, unknown);
  const route = (expressions, values = {}, unknown = {}) => resource('aws_route.r', { route_table_id: ref('aws_route_table.rt.id'), ...expressions }, values, unknown);
  // aws_route
  assert.equal(tfEc2(table(), route({ gateway_id: ref('var.igw') }, { gateway_id: 'igw-1' }), instance(), open), 'unknown');
  assert.equal(tfEc2(table(), route({ gateway_id: ref('var.igw') }, {}, { gateway_id: true }), instance(), open), 'unknown');
  assert.equal(tfEc2(table(), route({ gateway_id: ref('aws_internet_gateway.i.id') }, {}, { gateway_id: true }), instance(), open), 'public');
  assert.equal(tfEc2(table(), route({ nat_gateway_id: ref('var.nat') }, {}, { nat_gateway_id: true }), instance(), open), 'private');
  // route ブロック。式が 1 つにまとまる形も読む
  assert.equal(tfEc2(table({ route: [{ gateway_id: ref('var.igw') }] }), instance(), open), 'unknown');
  assert.equal(tfEc2(table({ route: [{ gateway_id: { constant_value: 'igw-1' } }] }), instance(), open), 'unknown');
  assert.equal(tfEc2(table({ route: [{ gateway_id: { constant_value: 'local' } }] }), instance(), open), 'private');
  assert.equal(tfEc2(table({ route: ref('var.igw') }, { route: [{ cidr_block: '0.0.0.0/0', gateway_id: 'igw-1' }] }), instance(), open), 'unknown');
  assert.equal(tfEc2(table({ route: ref('var.routes') }, {}, { route: true }), instance(), open), 'unknown');
  assert.equal(tfEc2(table({}, { route: [{ cidr_block: '0.0.0.0/0', gateway_id: 'igw-1' }] }), instance(), open), 'unknown');
  assert.equal(tfEc2(table({}, { route: [{ cidr_block: '10.0.0.0/16', gateway_id: 'local' }, { cidr_block: '0.0.0.0/0', gateway_id: '' }] }), instance(), open), 'private');
  // 書いていない route は plan で未確定になるだけ
  assert.equal(tfEc2(table({}, {}, { route: true }), instance(), open), 'private');
});

test('Terraform（手書き）: 関連付けの先が plan の外なら、メインルートテーブルを使わず unknown', () => {
  const [vpc, igw, subnet] = NETWORK;
  const main = resource('aws_route_table.main', { default_route_table_id: ref('aws_vpc.v.default_route_table_id') });
  const association = resource('aws_route_table_association.a', { subnet_id: ref('aws_subnet.s.id'), route_table_id: ref('var.rt') }, {}, { route_table_id: true });
  const open = resource('aws_security_group.g', {}, { ingress: [{ cidr_blocks: ['0.0.0.0/0'] }] });
  assert.equal(exposureIn(tfFacts([vpc, igw, subnet, main, association, instance(), open]), 'aws_instance.m'), 'unknown');
});

test('Terraform（手書き）: plan の外の SG があれば、中の SG が閉じていても unknown。開いていれば届く', () => {
  assert.equal(tfEc2(ROUTE_TABLE, closedSg, instance()), 'private');
  assert.equal(tfEc2(ROUTE_TABLE, closedSg, instance(ref('aws_security_group.g.id', 'var.extra'), { vpc_security_group_ids: ['sg-outside'] })), 'unknown');
  assert.equal(tfEc2(ROUTE_TABLE, closedSg, instance(ref('var.extra'), {}, { vpc_security_group_ids: true })), 'unknown');
  const open = resource('aws_security_group.g', {}, { ingress: [{ cidr_blocks: ['0.0.0.0/0'] }] });
  assert.equal(tfEc2(ROUTE_TABLE, open, instance(ref('aws_security_group.g.id'), { vpc_security_group_ids: ['sg-outside'] })), 'public');
  // 適用済みなら ID で plan の中と分かる
  const applied = resource('aws_security_group.g', {}, { id: 'sg-1', ingress: [] });
  assert.equal(tfEc2(ROUTE_TABLE, applied, instance(ref('aws_security_group.g.id'), { vpc_security_group_ids: ['sg-1'] })), 'private');
  // データソースの SG はルールが plan に無い
  assert.equal(tfEc2(ROUTE_TABLE, resource('data.aws_security_group.g', {}, { id: 'sg-2' }), instance(ref('data.aws_security_group.g.id'), { vpc_security_group_ids: ['sg-2'] })), 'unknown');
});

test('Terraform（手書き）: plan の外のサブネットがあれば、中のサブネットに経路が無くても unknown', () => {
  const [vpc] = NETWORK;
  const inner = resource('aws_subnet.s', { vpc_id: ref('aws_vpc.v.id') });
  const association = resource('aws_route_table_association.a', { subnet_id: ref('aws_subnet.s.id'), route_table_id: ref('aws_route_table.rt.id') });
  const open = resource('aws_security_group.g', {}, { ingress: [{ cidr_blocks: ['0.0.0.0/0'] }] });
  const lb = (subnets, values) => resource('aws_lb.l', { subnets, security_groups: ref('aws_security_group.g.id') }, values);
  const read = (balancer) => exposureIn(tfFacts([vpc, inner, association, resource('aws_route_table.rt'), open, balancer]), 'aws_lb.l');
  assert.equal(read(lb(ref('aws_subnet.s.id'), {})), 'private');
  assert.equal(read(lb(ref('aws_subnet.s.id', 'var.extra'), { subnets: ['subnet-outside'] })), 'unknown');
});

test('Terraform（手書き）: RDS は plan の値に従う。既定の false は確定、未確定は unknown', () => {
  const open = resource('aws_security_group.g', {}, { ingress: [{ cidr_blocks: ['0.0.0.0/0'] }] });
  const group = resource('aws_db_subnet_group.g', { subnet_ids: ref('aws_subnet.s.id') });
  const db = (values, unknown) => resource('aws_db_instance.d', { db_subnet_group_name: ref('aws_db_subnet_group.g.name'), vpc_security_group_ids: ref('aws_security_group.g.id') }, values, unknown);
  const read = (database) => exposureIn(tfFacts([...NETWORK, ROUTE_TABLE, open, group, database]), 'aws_db_instance.d');
  assert.equal(read(db({ publicly_accessible: false })), 'private');
  assert.equal(read(db({ publicly_accessible: true })), 'public');
  assert.equal(read(db({}, { publicly_accessible: true })), 'unknown');
});

// 種類ごとの、公開を決める属性。true は書いたときの plan の未確定の形
const ENDPOINT_SETTINGS = [
  ['aws_opensearch_domain.x', { vpc_options: ref('var.x') }, { vpc_options: true }],
  ['aws_elasticsearch_domain.x', { vpc_options: ref('var.x') }, { vpc_options: true }],
  ['aws_eks_cluster.x', { vpc_config: [{ endpoint_public_access: ref('var.x') }] }, { vpc_config: [{ endpoint_public_access: true }] }],
  ['aws_eks_cluster.x', { vpc_config: [{ public_access_cidrs: ref('var.x') }] }, { vpc_config: [{ public_access_cidrs: true }] }],
  ['aws_eks_cluster.x', { vpc_config: ref('var.x') }, { vpc_config: true }],
  ['aws_apigatewayv2_api.x', { disable_execute_api_endpoint: ref('var.x') }, { disable_execute_api_endpoint: true }],
  ['aws_api_gateway_rest_api.x', { disable_execute_api_endpoint: ref('var.x') }, { disable_execute_api_endpoint: true }],
  ['aws_api_gateway_rest_api.x', { endpoint_configuration: [{ types: ref('var.x') }] }, { endpoint_configuration: [{ types: true }] }],
  ['aws_appsync_graphql_api.x', { visibility: ref('var.x') }, { visibility: true }],
  ['aws_apprunner_service.x', { network_configuration: [{ ingress_configuration: [{ is_publicly_accessible: ref('var.x') }] }] }, { network_configuration: [{ ingress_configuration: [{ is_publicly_accessible: true }] }] }],
  ['aws_lightsail_database.x', { publicly_accessible: ref('var.x') }, { publicly_accessible: true }],
  ['aws_mq_broker.x', { publicly_accessible: ref('var.x') }, { publicly_accessible: true }],
  ['aws_neptunegraph_graph.x', { public_connectivity: ref('var.x') }, { public_connectivity: true }],
  ['aws_transfer_server.x', { endpoint_type: ref('var.x') }, { endpoint_type: true }],
];

test('Terraform（手書き）: 公開エンドポイントの表の全行で、書いた設定が未確定なら unknown', () => {
  ENDPOINT_SETTINGS.forEach(([address, expressions, unknown]) => {
    assert.equal(exposureIn(tfFacts([resource(address, expressions, {}, unknown)]), address), 'unknown', `${address} ${JSON.stringify(expressions)}`);
  });
});

test('Terraform（手書き）: 書いていない属性の未確定は AWS の既定として読む', () => {
  const defaults = [
    ['aws_api_gateway_rest_api.x', { endpoint_configuration: true }, 'public'],
    ['aws_eks_cluster.x', { vpc_config: [{ public_access_cidrs: true }] }, 'public'],
    ['aws_apprunner_service.x', { network_configuration: true }, 'public'],
    ['aws_opensearch_domain.x', { vpc_options: true }, 'public'],
  ];
  defaults.forEach(([address, unknown, state]) => assert.equal(exposureIn(tfFacts([resource(address, {}, {}, unknown)]), address), state, address));
});

test('Terraform（手書き）: Transfer は読めない種別でも Elastic IP があれば届く', () => {
  const server = resource('aws_transfer_server.x', { endpoint_type: ref('var.x') }, { endpoint_details: [{ address_allocation_ids: ['eipalloc-1'] }] }, { endpoint_type: true });
  assert.equal(exposureIn(tfFacts([server]), 'aws_transfer_server.x'), 'public');
  assert.equal(exposureIn(tfFacts([resource('aws_transfer_server.x', {}, { endpoint_type: 'VPC' })]), 'aws_transfer_server.x'), 'private');
});

test('Terraform（手書き）: LB の internal、MSK の公開設定が書かれて未確定なら unknown。書いていなければ既定', () => {
  const open = resource('aws_security_group.g', {}, { ingress: [{ cidr_blocks: ['0.0.0.0/0'] }] });
  const lb = (expressions, unknown) => resource('aws_lb.l', { subnets: ref('aws_subnet.s.id'), security_groups: ref('aws_security_group.g.id'), ...expressions }, {}, unknown);
  const read = (balancer) => exposureIn(tfFacts([...NETWORK, ROUTE_TABLE, open, balancer]), 'aws_lb.l');
  assert.equal(read(lb({ internal: ref('var.x') }, { internal: true })), 'unknown');
  assert.equal(read(lb({}, { internal: true })), 'public');
  const msk = (expressions, unknown) => resource('aws_msk_cluster.m', { broker_node_group_info: [{ client_subnets: ref('aws_subnet.s.id'), security_groups: ref('aws_security_group.g.id'), ...expressions }] }, {}, unknown);
  const readMsk = (cluster) => exposureIn(tfFacts([...NETWORK, ROUTE_TABLE, open, cluster]), 'aws_msk_cluster.m');
  assert.equal(readMsk(msk({ connectivity_info: ref('var.x') }, { broker_node_group_info: [{ connectivity_info: true }] })), 'unknown');
  assert.equal(readMsk(msk({}, { broker_node_group_info: [{ connectivity_info: true }] })), 'private');
});

test('Terraform（手書き）: 関数 URL の認証、S3 の ACL、パブリックアクセスブロックが未確定なら unknown', () => {
  const fn = resource('aws_lambda_function.f');
  const url = resource('aws_lambda_function_url.u', { function_name: ref('aws_lambda_function.f.arn'), authorization_type: ref('var.x') }, {}, { authorization_type: true });
  assert.equal(exposureIn(tfFacts([fn, url]), 'aws_lambda_function.f'), 'unknown');

  const bucket = resource('aws_s3_bucket.b', {}, { bucket: 'b' });
  const acl = (expressions, values, unknown) => resource('aws_s3_bucket_acl.a', { bucket: ref('aws_s3_bucket.b.id'), ...expressions }, values, unknown);
  const block = (expressions, unknown) => resource('aws_s3_bucket_public_access_block.x', { bucket: ref('aws_s3_bucket.b.id'), ...expressions }, {}, unknown);
  const read = (...resources) => exposureIn(tfFacts([bucket, ...resources]), 'aws_s3_bucket.b');
  assert.equal(read(acl({ acl: ref('var.x') }, {}, { acl: true })), 'unknown');
  assert.equal(read(acl({}, { acl: 'public-read' }), block({ ignore_public_acls: ref('var.x') }, { ignore_public_acls: true })), 'unknown');
  assert.equal(exposureIn(tfFacts([resource('aws_s3_bucket.b', {}, {}, { acl: true })]), 'aws_s3_bucket.b'), undefined);
  const policy = resource('aws_s3_bucket_policy.p', { bucket: ref('aws_s3_bucket.b.id') }, { policy: JSON.stringify({ Statement: [{ Effect: 'Allow', Principal: '*', Action: 's3:GetObject', Resource: '*' }] }) });
  assert.equal(read(policy, block({ block_public_policy: ref('var.x') }, { block_public_policy: true })), 'unknown');
});

test('Terraform（手書き）: ネットワークで届くものは、読めないポリシーがあっても public のまま', () => {
  const lbOpen = resource('aws_security_group.g', {}, { ingress: [{ cidr_blocks: ['0.0.0.0/0'] }] });
  const fn = resource('aws_lambda_function.f', { vpc_config: [{ subnet_ids: ref('aws_subnet.s.id') }] });
  const open = resource('aws_lambda_function_url.u', { function_name: ref('aws_lambda_function.f.arn') }, { authorization_type: 'NONE' });
  const unread = resource('aws_lambda_function_url.v', { function_name: ref('aws_lambda_function.f.arn'), authorization_type: ref('var.x') }, {}, { authorization_type: true });
  assert.equal(exposureIn(tfFacts([...NETWORK, ROUTE_TABLE, lbOpen, fn, open, unread]), 'aws_lambda_function.f'), 'public');
});

// ---------- Pulumi ----------

const pulumiFixture = fileURLToPath(new URL('../../fixtures/review/fix-aws/pulumi-unknown-cidr.json', import.meta.url));

function pulumiExposure(change) {
  const stack = JSON.parse(readFileSync(pulumiFixture, 'utf8'));
  change(stack.deployment.resources);
  const dir = mkdtempSync(join(tmpdir(), 'infralens-exposure-'));
  try {
    const path = join(dir, 'stack.json');
    writeFileSync(path, JSON.stringify(stack));
    const { plan, sources, ...rest } = readStack(path);
    return exposureIn(extractFacts(plan, sources, rest), 'aws_instance.m');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const groupOf = (resources) => resources.find((r) => r.urn.endsWith('::g'));
const setCidrs = (cidrs) => (resources) => {
  [groupOf(resources).inputs, groupOf(resources).outputs].forEach((props) => {
    props.ingress[0].cidrBlocks = cidrs;
  });
};

test('Pulumi（手書き）: 未確定の cidrBlocks は unknown。値が読めれば決まる', () => {
  assert.equal(pulumiExposure(() => {}), 'unknown');
  assert.equal(pulumiExposure(setCidrs(['0.0.0.0/0'])), 'public');
  assert.equal(pulumiExposure(setCidrs(['10.0.0.0/8'])), 'private');
});

test('Pulumi（手書き）: ルートのゲートウェイがスタックの外なら unknown', () => {
  const outside = (resources) => {
    setCidrs(['0.0.0.0/0'])(resources);
    const table = resources.find((r) => r.urn.endsWith('::rt'));
    delete table.propertyDependencies.routes;
    [table.inputs, table.outputs].forEach((props) => {
      props.routes[0].gatewayId = 'igw-outside';
    });
  };
  assert.equal(pulumiExposure(outside), 'unknown');
});
