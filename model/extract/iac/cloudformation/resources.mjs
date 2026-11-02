// 入口（CloudFormation）: 種類ごとの Properties の読み方。model/extract/aws/ が読む属性を、Terraform で書いたときと同じ形にそろえる。
//   rename : 名前だけが既定の snake_case と違う属性
//   omit   : shape で読むので、既定の変換に回さない属性
//   shape  : 属性の組み立て。(properties, 文脈) → 属性。null なら本体を作らない
//   defaults : 書かなかったときに AWS が決める値。Terraform の plan には値として現れるので、同じ値を入れる
//   インラインで書くもの（S3 の公開ブロック、ロールのポリシーなど）は、文脈の emit で別のリソースにする
import { arr, at, attrsOf, block, blocks, defined, findIn, isObject, mapValue, toAttrs, toBlocks, Whole } from './attributes.mjs';
import { concat, Expr, jsonOf, plain, unknownExpr } from './intrinsics.mjs';
import { snake } from './types.mjs';

const lowerFirst = (key) => `${key[0].toLowerCase()}${key.slice(1)}`;

/** コンテナ定義は JSON の中のキーが camelCase */
function camelKeys(tree) {
  if (Array.isArray(tree)) return tree.map(camelKeys);
  return isObject(tree) ? Object.fromEntries(Object.entries(tree).map(([k, v]) => [lowerFirst(k), camelKeys(v)])) : tree;
}

const ACL = Object.freeze({ Private: 'private', PublicRead: 'public-read', PublicReadWrite: 'public-read-write', AuthenticatedRead: 'authenticated-read', LogDeliveryWrite: 'log-delivery-write', AwsExecRead: 'aws-exec-read', BucketOwnerRead: 'bucket-owner-read', BucketOwnerFullControl: 'bucket-owner-full-control' });

// ---------- ネットワーク ----------

// SecurityGroupEgress を書かない SG には、AWS の既定の全許可が残る
const DEFAULT_EGRESS = Object.freeze({ IpProtocol: '-1', CidrIp: '0.0.0.0/0' });

/** SG のインラインのルール */
function firewallRule(rule) {
  const blocks = defined({
    protocol: rule.IpProtocol,
    from_port: rule.FromPort ?? 0,
    to_port: rule.ToPort ?? 0,
    cidr_blocks: rule.CidrIp === undefined ? [] : [rule.CidrIp],
    ipv6_cidr_blocks: rule.CidrIpv6 === undefined ? [] : [rule.CidrIpv6],
    security_groups: arr(rule.SourceSecurityGroupId ?? rule.DestinationSecurityGroupId),
    prefix_list_ids: arr(rule.SourcePrefixListId ?? rule.DestinationPrefixListId),
    description: rule.Description,
  });
  return Object.fromEntries(Object.entries(blocks).map(([k, v]) => [k, ['from_port', 'to_port'].includes(k) ? mapValue(v, Number) : v]));
}

function instanceShape(p) {
  const interfaces = arr(p.NetworkInterfaces);
  const primary = findIn(interfaces, (n) => plain(n?.DeviceIndex) == 0) ?? interfaces[0];
  return {
    subnet_id: p.SubnetId ?? at(primary, 'SubnetId'),
    vpc_security_group_ids: p.SecurityGroupIds ?? at(primary, 'GroupSet'),
    associate_public_ip_address: at(primary, 'AssociatePublicIpAddress'),
  };
}

// ---------- ロードバランサー ----------

const ACTION_NAMES = Object.freeze({ RedirectConfig: 'redirect', ForwardConfig: 'forward', FixedResponseConfig: 'fixed_response', AuthenticateCognitoConfig: 'authenticate_cognito', AuthenticateOidcConfig: 'authenticate_oidc' });
const LB_ATTRIBUTES = Object.freeze({ 'idle_timeout.timeout_seconds': 'idle_timeout', 'deletion_protection.enabled': 'enable_deletion_protection', 'routing.http.drop_invalid_header_fields.enabled': 'drop_invalid_header_fields' });

function loadBalancerAttributes(list) {
  const written = Object.fromEntries(arr(list).filter((a) => LB_ATTRIBUTES[plain(a?.Key)]).map((a) => [LB_ATTRIBUTES[plain(a.Key)], a.Value]));
  // 読めない項目があれば、どの属性を書いたかも読めない
  return { ...attrsOf(arr(list).find((a) => a instanceof Expr), Object.values(LB_ATTRIBUTES)), ...written };
}

function targetGroupShape(p, x) {
  arr(p.Targets).forEach((target, i) => x.emit('aws_lb_target_group_attachment', `${x.id}_${i}`, { target_group_arn: x.self('arn'), target_id: at(target, 'Id'), port: at(target, 'Port') }));
  const health = defined({
    path: p.HealthCheckPath,
    protocol: p.HealthCheckProtocol,
    port: p.HealthCheckPort,
    interval: p.HealthCheckIntervalSeconds,
    timeout: p.HealthCheckTimeoutSeconds,
    healthy_threshold: p.HealthyThresholdCount,
    unhealthy_threshold: p.UnhealthyThresholdCount,
    matcher: at(p.Matcher, 'HttpCode') ?? at(p.Matcher, 'GrpcCode'),
    enabled: p.HealthCheckEnabled,
  });
  return Object.keys(health).length ? { health_check: [health] } : {};
}

// ---------- コンピュート ----------

function ecsServiceShape(p) {
  const vpc = at(p.NetworkConfiguration, 'AwsvpcConfiguration');
  return {
    network_configuration: vpc ? [defined({ subnets: at(vpc, 'Subnets'), security_groups: at(vpc, 'SecurityGroups'), assign_public_ip: mapValue(at(vpc, 'AssignPublicIp'), (v) => v === 'ENABLED') })] : undefined,
    load_balancer: p.LoadBalancers === undefined ? undefined : toBlocks(p.LoadBalancers),
    deployment_circuit_breaker: block(at(p.DeploymentConfiguration, 'DeploymentCircuitBreaker')),
    deployment_maximum_percent: at(p.DeploymentConfiguration, 'MaximumPercent'),
    deployment_minimum_healthy_percent: at(p.DeploymentConfiguration, 'MinimumHealthyPercent'),
  };
}

function lambdaShape(p) {
  const code = attrsOf(p.Code, ['s3_bucket'], ({ ZipFile, ...rest }) => toAttrs(rest));
  return { ...code, environment: p.Environment ? [{ variables: at(p.Environment, 'Variables') }] : undefined };
}

// ---------- データ ----------

function dynamoShape(p) {
  const keyOf = (kind) => at(findIn(p.KeySchema, (k) => plain(k?.KeyType) === kind), 'AttributeName');
  return {
    hash_key: keyOf('HASH'),
    range_key: keyOf('RANGE'),
    attribute: p.AttributeDefinitions && toBlocks(p.AttributeDefinitions, { AttributeName: 'name', AttributeType: 'type' }),
    read_capacity: at(p.ProvisionedThroughput, 'ReadCapacityUnits'),
    write_capacity: at(p.ProvisionedThroughput, 'WriteCapacityUnits'),
    point_in_time_recovery: p.PointInTimeRecoverySpecification ? [{ enabled: at(p.PointInTimeRecoverySpecification, 'PointInTimeRecoveryEnabled') }] : undefined,
    server_side_encryption: p.SSESpecification ? [defined({ enabled: at(p.SSESpecification, 'SSEEnabled'), kms_key_arn: at(p.SSESpecification, 'KMSMasterKeyId') })] : undefined,
    stream_enabled: mapValue(p.StreamSpecification, () => true),
    stream_view_type: at(p.StreamSpecification, 'StreamViewType'),
  };
}

/** S3 のイベント通知。Terraform では別のリソースのブロック */
function notificationBlocks(list, attr, target) {
  const read = blocks(list, (item) => {
    const rule = (name) => at(findIn(at(item, 'Filter', 'S3Key', 'Rules'), (r) => String(plain(r.Name)).toLowerCase() === name), 'Value');
    return defined({ [attr]: item[target], events: [item.Event], filter_prefix: rule('prefix'), filter_suffix: rule('suffix') });
  });
  return read.length === 0 ? undefined : read;
}

const PUBLIC_ACCESS_BLOCKS = Object.freeze(['block_public_acls', 'block_public_policy', 'ignore_public_acls', 'restrict_public_buckets']);

function bucketShape(p, x) {
  const bucket = x.self('bucket');
  const part = (type, attrs) => x.emit(type, x.id, { bucket, ...attrs });
  if (p.PublicAccessBlockConfiguration) part('aws_s3_bucket_public_access_block', attrsOf(p.PublicAccessBlockConfiguration, PUBLIC_ACCESS_BLOCKS));
  if (p.VersioningConfiguration) part('aws_s3_bucket_versioning', { versioning_configuration: block(p.VersioningConfiguration) });
  if (p.BucketEncryption) {
    part('aws_s3_bucket_server_side_encryption_configuration', {
      rule: blocks(at(p.BucketEncryption, 'ServerSideEncryptionConfiguration'), (rule) => ({
        apply_server_side_encryption_by_default: block(rule.ServerSideEncryptionByDefault ?? {}, (byDefault) => toAttrs(byDefault, { SSEAlgorithm: 'sse_algorithm', KMSMasterKeyID: 'kms_master_key_id' })),
        bucket_key_enabled: rule.BucketKeyEnabled,
      })),
    });
  }
  if (p.LifecycleConfiguration) part('aws_s3_bucket_lifecycle_configuration', { rule: toBlocks(at(p.LifecycleConfiguration, 'Rules')) });
  if (p.NotificationConfiguration) {
    const n = p.NotificationConfiguration;
    part('aws_s3_bucket_notification', {
      queue: notificationBlocks(at(n, 'QueueConfigurations'), 'queue_arn', 'Queue'),
      topic: notificationBlocks(at(n, 'TopicConfigurations'), 'topic_arn', 'Topic'),
      lambda_function: notificationBlocks(at(n, 'LambdaConfigurations'), 'lambda_function_arn', 'Function'),
    });
  }
  if (p.ReplicationConfiguration) part('aws_s3_bucket_replication_configuration', { role: at(p.ReplicationConfiguration, 'Role'), rule: toBlocks(at(p.ReplicationConfiguration, 'Rules')) });
  return { acl: mapValue(p.AccessControl, (v) => ACL[v] ?? v) };
}

// ---------- 権限 ----------

/** 持ち主のポリシー。Terraform の aws_iam_role_policy などと同じ種類にする。読めない項目はポリシーの未読の経路に渡し、権限があったことを残す */
function ownedPolicies(p, x, kind) {
  const owner = x.self('name');
  const inline = (name, attrs, document) => x.emit(`aws_iam_${kind}_policy`, name, { [kind]: owner, ...attrs, policy: x.policy(document, name) });
  arr(p.Policies).forEach((policy, i) => inline(`${x.id}_${i}`, { name: at(policy, 'PolicyName') }, at(policy, 'PolicyDocument')));
  arr(p.ManagedPolicyArns).forEach((arn, i) => x.emit(`aws_iam_${kind}_policy_attachment`, `${x.id}_managed_${i}`, { [kind]: owner, policy_arn: arn }));
}

const identityPolicies = (kind) => (p, x) => {
  ownedPolicies(p, x, kind);
  return {};
};

function roleShape(p, x) {
  ownedPolicies(p, x, 'role');
  return { assume_role_policy: x.policy(p.AssumeRolePolicyDocument, `${x.id}_trust`) };
}

const PRINCIPAL_POLICIES = Object.freeze([
  ['Roles', 'aws_iam_role_policy', 'role'],
  ['Users', 'aws_iam_user_policy', 'user'],
  ['Groups', 'aws_iam_group_policy', 'group'],
]);

function inlinePolicyShape(p, x) {
  const policy = x.policy(p.PolicyDocument, x.id);
  PRINCIPAL_POLICIES.forEach(([property, type, attr]) => {
    arr(p[property]).forEach((principal, i) => x.emit(type, i ? `${x.id}_${i}` : x.id, { [attr]: principal, name: p.PolicyName, policy }));
  });
  return null;
}

function managedPolicyShape(p, x) {
  arr(p.Roles).forEach((role, i) => x.emit('aws_iam_role_policy_attachment', `${x.id}_${i}`, { role, policy_arn: x.self('arn') }));
  arr(p.Users).forEach((user, i) => x.emit('aws_iam_user_policy_attachment', `${x.id}_${i}`, { user, policy_arn: x.self('arn') }));
  arr(p.Groups).forEach((group, i) => x.emit('aws_iam_group_policy_attachment', `${x.id}_${i}`, { group, policy_arn: x.self('arn') }));
  return { policy: x.policy(p.PolicyDocument, x.id) };
}

/** 1 つのポリシーを複数の相手に付ける種類（SQS、SNS）は、相手ごとに別のリソースにする */
function perOwner(type, ownersProperty, ownerAttr) {
  return (p, x) => {
    const policy = x.policy(p.PolicyDocument, x.id);
    arr(p[ownersProperty]).forEach((owner, i) => x.emit(type, i ? `${x.id}_${i}` : x.id, { [ownerAttr]: owner, policy }));
    return null;
  };
}

// ---------- イベント・API ----------

function ruleShape(p, x) {
  arr(p.Targets).forEach((target, i) => {
    x.emit('aws_cloudwatch_event_target', `${x.id}_${plain(target.Id) ?? i}`, {
      ...attrsOf(target, ['arn'], ({ EcsParameters, ...rest }) => ({ ...toAttrs(rest, { Id: 'target_id' }), ecs_target: block(EcsParameters) })),
      rule: x.self('name'),
    });
  });
  return { event_pattern: p.EventPattern === undefined ? undefined : jsonOf(p.EventPattern) };
}

function topicShape(p, x) {
  arr(p.Subscription).forEach((subscription, i) => x.emit('aws_sns_topic_subscription', `${x.id}_${i}`, { topic_arn: x.self('arn'), endpoint: at(subscription, 'Endpoint'), protocol: at(subscription, 'Protocol') }));
  return {};
}

const upper = (tree) => mapValue(tree, (v) => String(v).toUpperCase());

const HTTP_METHODS = new Set(['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'any', 'x-amazon-apigateway-any-method']);

// OpenAPI の定義の中で、既定のエンドポイントを切る拡張
const OPENAPI_ENDPOINT = 'x-amazon-apigateway-endpoint-configuration';

/** map の項目。式は項目が読めないので、すべてに合う 1 項目にする */
const entriesOf = (tree, all) => (tree instanceof Expr ? [[all, tree]] : Object.entries(isObject(tree) ? tree : {}));

/** OpenAPI の定義に書かれた統合。REST API では aws_api_gateway_integration、HTTP API では aws_apigatewayv2_integration と同じ事実 */
function openApiIntegrations(body) {
  return entriesOf(at(body, 'paths'), '$default').flatMap(([path, methods]) =>
    entriesOf(methods, 'any')
      .map(([method, spec]) => [method, at(spec, 'x-amazon-apigateway-integration')])
      .filter(([method, integration]) => HTTP_METHODS.has(method.toLowerCase()) && (integration instanceof Expr || isObject(integration)))
      .map(([method, integration]) => ({ path: path.replace('/$default', '$default'), method: method.toUpperCase().replace('X-AMAZON-APIGATEWAY-ANY-METHOD', 'ANY'), integration })),
  );
}

function restApiShape(p, x) {
  openApiIntegrations(p.Body).forEach(({ path, method, integration }, i) => {
    x.emit('aws_api_gateway_integration', `${x.id}_${i}`, { rest_api_id: x.self('id'), http_method: method, resource_path: path, type: upper(at(integration, 'type')), uri: at(integration, 'uri') });
  });
  return { disable_execute_api_endpoint: p.DisableExecuteApiEndpoint ?? at(p.Body, OPENAPI_ENDPOINT, 'disableExecuteApiEndpoint') };
}

function httpApiShape(p, x) {
  const api = x.self('id');
  openApiIntegrations(p.Body).forEach(({ path, method, integration }, i) => {
    x.emit('aws_apigatewayv2_integration', `${x.id}_${i}`, { api_id: api, integration_type: upper(at(integration, 'type')), integration_uri: at(integration, 'uri') });
    x.emit('aws_apigatewayv2_route', `${x.id}_${i}`, { api_id: api, route_key: `${method} ${path}`.replace('ANY $default', '$default'), target: x.emitted('aws_apigatewayv2_integration', `${x.id}_${i}`) });
  });
  if (p.Target !== undefined) x.emit('aws_apigatewayv2_integration', `${x.id}_target`, { api_id: api, integration_type: 'AWS_PROXY', integration_uri: p.Target });
  // Body で定義する API は HTTP API
  const server = at(p.Body, 'servers');
  return { protocol_type: p.Body === undefined ? undefined : (p.ProtocolType ?? 'HTTP'), disable_execute_api_endpoint: p.DisableExecuteApiEndpoint ?? at(server instanceof Expr ? server : arr(server)[0], OPENAPI_ENDPOINT, 'disableExecuteApiEndpoint') };
}

function methodShape(p, x) {
  if (p.Integration) {
    x.emit('aws_api_gateway_integration', x.id, {
      ...attrsOf(p.Integration, ['type', 'uri'], (integration) => toAttrs(integration, { IntegrationHttpMethod: 'integration_http_method' })),
      rest_api_id: p.RestApiId,
      resource_id: p.ResourceId,
      http_method: p.HttpMethod,
    });
  }
  return {};
}

/** 定義の ${名前} を DefinitionSubstitutions で埋める */
function substitute(definition, substitutions) {
  // 埋める値が読めなければ、定義も読めない
  if (substitutions instanceof Expr && definition !== undefined) return substitutions;
  if (!isObject(substitutions) || typeof definition !== 'string') return definition;
  return concat(definition.split(/(\$\{[^}]+\})/).filter(Boolean).map((part) => {
    const name = part.match(/^\$\{(.+)\}$/)?.[1];
    return name && name in substitutions ? substitutions[name] : part;
  }));
}

function stateMachineShape(p, x) {
  const text = p.Definition === undefined ? p.DefinitionString : jsonOf(p.Definition);
  const raw = text instanceof Expr && text.known ? text.value : text;
  const filled = substitute(raw, p.DefinitionSubstitutions);
  if (filled === undefined) {
    // 定義が S3 にあれば、配線が読めない
    if (p.DefinitionS3Location !== undefined) x.unread(`${x.id}.DefinitionS3Location`);
    return {};
  }
  // Definition の中の参照は値が確定しなくても、ステートマシンの配線として読む
  return { definition: filled instanceof Expr || typeof filled === 'string' ? filled : jsonOf(filled) };
}

function recordAttrs(record, x) {
  const zone = record.HostedZoneId ?? x.zoneNamed(plain(record.HostedZoneName));
  return defined({
    name: record.Name,
    type: record.Type,
    ttl: mapValue(record.TTL, Number),
    zone_id: zone,
    zone_name: zone === undefined ? record.HostedZoneName : undefined,
    records: record.ResourceRecords,
    alias: record.AliasTarget ? [{ name: at(record.AliasTarget, 'DNSName'), zone_id: at(record.AliasTarget, 'HostedZoneId'), evaluate_target_health: at(record.AliasTarget, 'EvaluateTargetHealth') }] : undefined,
  });
}

function recordSetGroupShape(p, x) {
  const zone = { HostedZoneId: p.HostedZoneId, HostedZoneName: p.HostedZoneName };
  const fields = (record) => (record instanceof Expr ? { Name: record, ResourceRecords: record, AliasTarget: record } : record);
  arr(p.RecordSets).forEach((record, i) => x.emit('aws_route53_record', `${x.id}_${i}`, recordAttrs({ ...zone, ...fields(record) }, x)));
  return null;
}

function distributionShape(p) {
  const config = p.DistributionConfig;
  const cacheBehaviors = at(config, 'CacheBehaviors');
  return {
    ...attrsOf(config, ['enabled', 'viewer_certificate'], ({ Origins, CacheBehaviors, DefaultCacheBehavior, WebACLId, Logging, ...rest }) => toAttrs(rest)),
    origin: toBlocks(at(config, 'Origins'), { Id: 'origin_id' }),
    default_cache_behavior: block(at(config, 'DefaultCacheBehavior')),
    ordered_cache_behavior: cacheBehaviors && toBlocks(cacheBehaviors),
    web_acl_id: at(config, 'WebACLId'),
    logging_config: block(at(config, 'Logging')),
  };
}

function codeBuildShape(p) {
  return { environment: block(p.Environment, ({ EnvironmentVariables, ...rest }) => ({ ...toAttrs(rest), environment_variable: toBlocks(EnvironmentVariables) })) };
}

function emrShape(p) {
  const i = p.Instances;
  return {
    ec2_attributes: [defined({
      subnet_id: at(i, 'Ec2SubnetId'),
      emr_managed_master_security_group: at(i, 'EmrManagedMasterSecurityGroup'),
      emr_managed_slave_security_group: at(i, 'EmrManagedSlaveSecurityGroup'),
      additional_master_security_groups: at(i, 'AdditionalMasterSecurityGroups'),
      instance_profile: p.JobFlowRole,
    })],
  };
}

function crawlerShape(p) {
  const targets = (name) => {
    const list = at(p.Targets, name);
    return list && toBlocks(list);
  };
  return { s3_target: targets('S3Targets'), dynamodb_target: targets('DynamoDBTargets'), jdbc_target: targets('JdbcTargets') };
}

const TOPIC_RULE_ACTIONS = Object.freeze({ DynamoDB: 'dynamodb', DynamoDBv2: 'dynamodbv2' });

/** IoT ルールの Actions は、Terraform では行き先ごとのブロック */
function topicRuleShape(p) {
  const payload = p.TopicRulePayload;
  const actions = arr(at(payload, 'Actions')).flatMap((action) => (action instanceof Expr ? [['action', action]] : Object.entries(action).map(([key, value]) => [TOPIC_RULE_ACTIONS[key] ?? snake(key), value instanceof Expr ? value : toAttrs(value)])));
  const blocks = Map.groupBy(actions, ([attr]) => attr);
  return { sql: at(payload, 'Sql'), sql_version: at(payload, 'AwsIotSqlVersion'), enabled: mapValue(at(payload, 'RuleDisabled'), (v) => !v), ...Object.fromEntries([...blocks].map(([attr, list]) => [attr, list.map(([, block]) => block)])) };
}

function dataSourceShape(p) {
  return {
    lambda_config: p.LambdaConfig ? [{ function_arn: at(p.LambdaConfig, 'LambdaFunctionArn') }] : undefined,
    relational_database_config: block(p.RelationalDatabaseConfig, ({ RdsHttpEndpointConfig, ...database }) => ({ ...toAttrs(database), http_endpoint_config: block(RdsHttpEndpointConfig) })),
  };
}

const DB_INSTANCE_NAMES = Object.freeze({
  DBInstanceIdentifier: 'identifier',
  DBClusterIdentifier: 'cluster_identifier',
  DBInstanceClass: 'instance_class',
  DBName: 'db_name',
  DBParameterGroupName: 'parameter_group_name',
  MasterUsername: 'username',
  MasterUserPassword: 'password',
  VPCSecurityGroups: 'vpc_security_group_ids',
  EnablePerformanceInsights: 'performance_insights_enabled',
  EnableIAMDatabaseAuthentication: 'iam_database_authentication_enabled',
  EnableCloudwatchLogsExports: 'enabled_cloudwatch_logs_exports',
});
const DB_CLUSTER_NAMES = Object.freeze({ MasterUserPassword: 'master_password', DBClusterIdentifier: 'cluster_identifier', EnableIAMDatabaseAuthentication: 'iam_database_authentication_enabled', EnableCloudwatchLogsExports: 'enabled_cloudwatch_logs_exports' });

// 書かなければ VPC の構成で AWS が決める。Terraform の plan で未確定の値と同じ形にする
const AWS_DECIDES_ACCESS = Object.freeze({ publicly_accessible: unknownExpr() });

const ELASTICACHE_SUBNET = Object.freeze({ CacheSubnetGroupName: 'subnet_group_name' });

export const RESOURCES = Object.freeze({
  // ネットワーク
  'AWS::EC2::VPC': { defaults: { enable_dns_support: true, enable_dns_hostnames: false } },
  'AWS::EC2::NatGateway': { defaults: { connectivity_type: 'public' } },
  'AWS::EC2::SecurityGroup': {
    rename: { GroupName: 'name', GroupDescription: 'description' },
    omit: ['SecurityGroupIngress', 'SecurityGroupEgress'],
    shape: (p) => ({ ingress: new Whole(blocks(p.SecurityGroupIngress, firewallRule)), egress: new Whole(blocks(p.SecurityGroupEgress?.length === 0 ? [DEFAULT_EGRESS] : (p.SecurityGroupEgress ?? [DEFAULT_EGRESS]), firewallRule)) }),
  },
  'AWS::EC2::SecurityGroupIngress': { rename: { GroupId: 'security_group_id', CidrIp: 'cidr_ipv4', CidrIpv6: 'cidr_ipv6', SourceSecurityGroupId: 'referenced_security_group_id', SourcePrefixListId: 'prefix_list_id' } },
  'AWS::EC2::SecurityGroupEgress': { rename: { GroupId: 'security_group_id', CidrIp: 'cidr_ipv4', CidrIpv6: 'cidr_ipv6', DestinationSecurityGroupId: 'referenced_security_group_id', DestinationPrefixListId: 'prefix_list_id' } },
  'AWS::EC2::Route': { rename: { InstanceId: 'network_interface_id', EgressOnlyInternetGatewayId: 'egress_only_gateway_id' } },
  'AWS::EC2::Instance': { rename: { ImageId: 'ami', PrivateIpAddress: 'private_ip' }, omit: ['NetworkInterfaces', 'SubnetId', 'SecurityGroupIds'], shape: instanceShape },
  'AWS::EC2::EIP': { rename: { InstanceId: 'instance' } },
  'AWS::EC2::VPCEndpoint': { rename: { PolicyDocument: 'policy' } },
  'AWS::EC2::VPCGatewayAttachment': {
    shape: (p, x) => {
      if (p.VpnGatewayId === undefined) return {};
      x.emit('aws_vpn_gateway_attachment', x.id, { vpc_id: p.VpcId, vpn_gateway_id: p.VpnGatewayId });
      return null;
    },
  },
  'AWS::Route53::HostedZone': { rename: { VPCs: 'vpc' } },
  'AWS::Route53::RecordSet': { omit: 'all', shape: recordAttrs },
  'AWS::Route53::RecordSetGroup': { omit: 'all', shape: recordSetGroupShape },
  'AWS::GlobalAccelerator::EndpointGroup': { rename: { EndpointConfigurations: 'endpoint_configuration' } },
  'AWS::DirectConnect::DirectConnectGateway': { rename: { DirectConnectGatewayName: 'name' } },
  'AWS::DirectConnect::DirectConnectGatewayAssociation': { rename: { DirectConnectGatewayId: 'dx_gateway_id' } },
  'AWS::CloudFront::Distribution': { omit: 'all', shape: distributionShape },

  // ロードバランサー
  'AWS::ElasticLoadBalancingV2::LoadBalancer': {
    rename: { SubnetMappings: 'subnet_mapping', Type: 'load_balancer_type' },
    omit: ['Scheme', 'LoadBalancerAttributes'],
    defaults: { idle_timeout: 60, drop_invalid_header_fields: false, enable_deletion_protection: false },
    shape: (p) => ({ internal: mapValue(p.Scheme, (v) => v === 'internal'), ...loadBalancerAttributes(p.LoadBalancerAttributes) }),
  },
  'AWS::ElasticLoadBalancing::LoadBalancer': { omit: ['Scheme'], shape: (p) => ({ internal: mapValue(p.Scheme, (v) => v === 'internal') }) },
  'AWS::ElasticLoadBalancingV2::Listener': { omit: ['DefaultActions'], shape: (p) => ({ default_action: toBlocks(p.DefaultActions, ACTION_NAMES) }) },
  'AWS::ElasticLoadBalancingV2::ListenerRule': { rename: { Conditions: 'condition' }, omit: ['Actions'], shape: (p) => ({ action: toBlocks(p.Actions, ACTION_NAMES) }) },
  'AWS::ElasticLoadBalancingV2::TargetGroup': {
    omit: ['Targets', 'HealthCheckPath', 'HealthCheckProtocol', 'HealthCheckPort', 'HealthCheckIntervalSeconds', 'HealthCheckTimeoutSeconds', 'HealthyThresholdCount', 'UnhealthyThresholdCount', 'Matcher', 'HealthCheckEnabled'],
    shape: targetGroupShape,
  },

  // コンピュート
  'AWS::ECS::Cluster': { rename: { ClusterName: 'name' } },
  'AWS::ECS::Service': {
    rename: { ServiceName: 'name', Role: 'iam_role' },
    defaults: { enable_execute_command: false },
    omit: ['NetworkConfiguration', 'LoadBalancers', 'DeploymentConfiguration'],
    shape: ecsServiceShape,
  },
  'AWS::ECS::TaskDefinition': {
    omit: ['ContainerDefinitions'],
    shape: (p) => ({ container_definitions: p.ContainerDefinitions === undefined ? undefined : jsonOf(camelKeys(p.ContainerDefinitions)) }),
  },
  'AWS::Lambda::Function': { rename: { FileSystemConfigs: 'file_system_config' }, omit: ['Code', 'Environment'], defaults: { memory_size: 128, timeout: 3 }, shape: lambdaShape },
  'AWS::Lambda::Url': { rename: { TargetFunctionArn: 'function_name', AuthType: 'authorization_type' } },
  'AWS::EKS::Cluster': { rename: { ResourcesVpcConfig: 'vpc_config' } },
  'AWS::EKS::Nodegroup': { rename: { Subnets: 'subnet_ids', NodeRole: 'node_role_arn', NodegroupName: 'node_group_name' } },
  'AWS::EKS::FargateProfile': { rename: { Subnets: 'subnet_ids', FargateProfileName: 'fargate_profile_name' } },
  'AWS::EMR::Cluster': { omit: ['Instances', 'JobFlowRole'], shape: emrShape },
  'AWS::Batch::JobQueue': { rename: { JobQueueName: 'name' } },
  'AWS::Batch::ComputeEnvironment': { rename: { ComputeEnvironmentName: 'name' } },
  'AWS::Glue::Job': { rename: { Role: 'role_arn' } },
  'AWS::Glue::Crawler': { omit: ['Targets'], shape: crawlerShape },
  'AWS::AutoScaling::AutoScalingGroup': { rename: { LoadBalancerNames: 'load_balancers' } },
  'AWS::Transfer::Server': { defaults: { endpoint_type: 'PUBLIC' } },
  'AWS::Athena::WorkGroup': { rename: { WorkGroupConfiguration: 'configuration' } },

  // データ
  'AWS::RDS::DBInstance': { rename: DB_INSTANCE_NAMES, defaults: AWS_DECIDES_ACCESS },
  'AWS::DMS::ReplicationInstance': { rename: { ReplicationSubnetGroupIdentifier: 'replication_subnet_group_id' }, defaults: AWS_DECIDES_ACCESS },
  'AWS::RDS::DBCluster': { rename: DB_CLUSTER_NAMES },
  'AWS::DocDB::DBCluster': { rename: DB_CLUSTER_NAMES },
  'AWS::DocDB::DBInstance': { rename: DB_INSTANCE_NAMES },
  'AWS::Neptune::DBCluster': { rename: DB_CLUSTER_NAMES },
  'AWS::Redshift::Cluster': { rename: { MasterUserPassword: 'master_password', MasterUsername: 'master_username' } },
  'AWS::Neptune::DBInstance': { rename: DB_INSTANCE_NAMES },
  'AWS::RDS::DBSubnetGroup': { rename: { DBSubnetGroupName: 'name', DBSubnetGroupDescription: 'description' } },
  'AWS::DocDB::DBSubnetGroup': { rename: { DBSubnetGroupName: 'name', DBSubnetGroupDescription: 'description' } },
  'AWS::Neptune::DBSubnetGroup': { rename: { DBSubnetGroupName: 'name', DBSubnetGroupDescription: 'description' } },
  'AWS::RDS::DBProxy': { rename: { DBProxyName: 'name' } },
  'AWS::RDS::DBProxyTargetGroup': { rename: { DBClusterIdentifiers: 'db_cluster_identifier', DBInstanceIdentifiers: 'db_instance_identifier' } },
  'AWS::ElastiCache::ReplicationGroup': { rename: { ...ELASTICACHE_SUBNET, ReplicationGroupDescription: 'description', CacheNodeType: 'node_type' } },
  'AWS::ElastiCache::CacheCluster': { rename: { ...ELASTICACHE_SUBNET, VpcSecurityGroupIds: 'security_group_ids', ClusterName: 'cluster_id', CacheNodeType: 'node_type' } },
  'AWS::ElastiCache::SubnetGroup': { rename: { CacheSubnetGroupName: 'name' } },
  'AWS::DynamoDB::Table': {
    rename: { TableName: 'name', GlobalSecondaryIndexes: 'global_secondary_index', LocalSecondaryIndexes: 'local_secondary_index' },
    omit: ['KeySchema', 'AttributeDefinitions', 'ProvisionedThroughput', 'PointInTimeRecoverySpecification', 'SSESpecification', 'StreamSpecification'],
    shape: dynamoShape,
  },
  'AWS::S3::Bucket': {
    rename: { BucketName: 'bucket' },
    omit: ['AccessControl', 'PublicAccessBlockConfiguration', 'VersioningConfiguration', 'BucketEncryption', 'LifecycleConfiguration', 'NotificationConfiguration', 'ReplicationConfiguration'],
    shape: bucketShape,
  },
  'AWS::S3::BucketPolicy': { omit: ['PolicyDocument'], shape: (p, x) => ({ policy: x.policy(p.PolicyDocument, x.id) }) },
  'AWS::ECR::Repository': {
    omit: ['RepositoryPolicyText'],
    rename: { RepositoryName: 'name' },
    shape(p, x) {
      if (p.RepositoryPolicyText !== undefined) x.emit('aws_ecr_repository_policy', x.id, { repository: x.self('name'), policy: x.policy(p.RepositoryPolicyText, x.id) });
      return {};
    },
  },
  'AWS::Logs::LogGroup': { rename: { LogGroupName: 'name' } },
  'AWS::Logs::LogStream': { rename: { LogStreamName: 'name' } },

  // 権限
  'AWS::IAM::Role': { rename: { RoleName: 'name' }, omit: ['AssumeRolePolicyDocument', 'Policies', 'ManagedPolicyArns'], defaults: { max_session_duration: 3600 }, shape: roleShape },
  'AWS::IAM::Policy': { omit: 'all', shape: inlinePolicyShape },
  'AWS::IAM::ManagedPolicy': { rename: { ManagedPolicyName: 'name' }, omit: ['PolicyDocument', 'Roles', 'Users', 'Groups'], shape: managedPolicyShape },
  'AWS::IAM::InstanceProfile': { rename: { InstanceProfileName: 'name' }, omit: ['Roles'], shape: (p) => ({ role: arr(p.Roles)[0] }) },
  'AWS::IAM::User': { rename: { UserName: 'name' }, omit: ['Policies', 'ManagedPolicyArns'], shape: identityPolicies('user') },
  'AWS::IAM::Group': { rename: { GroupName: 'name' }, omit: ['Policies', 'ManagedPolicyArns'], shape: identityPolicies('group') },
  'AWS::KMS::Key': { rename: { KeyPolicy: 'policy', Enabled: 'is_enabled', PendingWindowInDays: 'deletion_window_in_days' } },
  'AWS::KMS::Alias': { rename: { AliasName: 'name' } },
  'AWS::SecretsManager::Secret': { defaults: { recovery_window_in_days: 30 } },
  'AWS::SecretsManager::ResourcePolicy': { omit: ['ResourcePolicy'], rename: { SecretId: 'secret_arn' }, shape: (p, x) => ({ policy: x.policy(p.ResourcePolicy, x.id) }) },
  'AWS::ApiGateway::BasePathMapping': { rename: { RestApiId: 'api_id' } },
  'AWS::ApiGateway::BasePathMappingV2': { rename: { RestApiId: 'api_id', DomainNameArn: 'domain_name' } },
  'AWS::ApiGatewayV2::DomainName': { rename: { DomainNameConfigurations: 'domain_name_configuration' } },
  'AWS::SecretsManager::RotationSchedule': { rename: { RotationLambdaARN: 'rotation_lambda_arn' } },

  'AWS::WAFv2::WebACL': { rename: { Rules: 'rule' } },

  // メッセージ・イベント
  'AWS::SQS::Queue': {
    rename: { QueueName: 'name', VisibilityTimeout: 'visibility_timeout_seconds', MessageRetentionPeriod: 'message_retention_seconds', ReceiveMessageWaitTimeSeconds: 'receive_wait_time_seconds', MaximumMessageSize: 'max_message_size' },
    defaults: { visibility_timeout_seconds: 30, message_retention_seconds: 345600 },
  },
  'AWS::SQS::QueuePolicy': { omit: 'all', shape: perOwner('aws_sqs_queue_policy', 'Queues', 'queue_url') },
  'AWS::SNS::Topic': { rename: { TopicName: 'name' }, omit: ['Subscription'], shape: topicShape },
  'AWS::SNS::TopicPolicy': { omit: 'all', shape: perOwner('aws_sns_topic_policy', 'Topics', 'arn') },
  'AWS::Events::Rule': { omit: ['Targets', 'EventPattern'], shape: ruleShape },
  'AWS::Kinesis::Stream': { rename: { RetentionPeriodHours: 'retention_period' } },
  'AWS::KinesisFirehose::DeliveryStream': { rename: { DeliveryStreamName: 'name' } },
  'AWS::StepFunctions::StateMachine': {
    rename: { StateMachineName: 'name', StateMachineType: 'type' },
    omit: ['Definition', 'DefinitionString', 'DefinitionSubstitutions'],
    shape: stateMachineShape,
  },

  'AWS::IoT::TopicRule': { rename: { RuleName: 'name' }, omit: ['TopicRulePayload'], shape: topicRuleShape },

  // API
  'AWS::AppSync::DataSource': {
    rename: { DynamoDBConfig: 'dynamodb_config', OpenSearchServiceConfig: 'opensearchservice_config' },
    omit: ['LambdaConfig', 'RelationalDatabaseConfig'],
    shape: dataSourceShape,
  },
  'AWS::ApiGateway::RestApi': { omit: ['Body'], shape: restApiShape },
  'AWS::ApiGateway::Method': { rename: { AuthorizationType: 'authorization' }, omit: ['Integration'], shape: methodShape },
  'AWS::ApiGatewayV2::Api': { omit: ['Body', 'Target'], shape: httpApiShape },
  'AWS::Cognito::UserPool': { rename: { UserPoolName: 'name' } },
  'AWS::Cognito::UserPoolClient': { rename: { ClientName: 'name' } },

  // デリバリー
  'AWS::CodeBuild::Project': { omit: ['Environment'], shape: codeBuildShape },
  'AWS::CodePipeline::Pipeline': { rename: { Stages: 'stage', ArtifactStores: 'artifact_store' } },
});

/** Properties を Terraform の属性にする。shape が null を返したら本体は作らない */
export function shapeResource(cfnType, properties, context) {
  const row = RESOURCES[cfnType] ?? {};
  const omitted = row.omit === 'all' ? Object.keys(properties) : (row.omit ?? []);
  const rest = Object.fromEntries(Object.entries(properties).filter(([key]) => !omitted.includes(key)));
  const shaped = row.shape ? row.shape(properties, context) : {};
  return shaped === null ? null : { ...row.defaults, ...toAttrs(rest, row.rename), ...defined(shaped) };
}
