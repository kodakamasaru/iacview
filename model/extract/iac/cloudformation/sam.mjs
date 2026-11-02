// 入口（CloudFormation）: SAM の種類を、展開後の CloudFormation の種類にする。論理 ID は SAM の変換と同じ決まりにそろえる
// （関数 Fn の暗黙のロールは FnRole、イベント E のルールは FnE、許可は FnEPermission）。
// sam-policy-templates.json は aws-sam-translator（Apache-2.0）の policy_templates.json の Definition だけを抜いたもの。
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { expandConnectors, hasConnectors } from './sam-connectors.mjs';
import { parseTemplate } from './template.mjs';

const TEMPLATES = JSON.parse(readFileSync(new URL('./sam-policy-templates.json', import.meta.url), 'utf8'));
const PREFIX = 'AWS::Serverless::';
const SAM_APPLICATION = `${PREFIX}Application`;
const CONNECTOR = 'Connector';
const IMPLICIT_REST_API = 'ServerlessRestApi';
const IMPLICIT_HTTP_API = 'ServerlessHttpApi';
// エッジ最適化のドメインの別名の先（CloudFront のホストゾーン）
const CLOUDFRONT_ZONE = 'Z2FDTNDATAQYW2';

const arr = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
const isObject = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const defined = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
const ref = (id) => ({ Ref: id });
const arnOf = (id) => ({ 'Fn::GetAtt': [id, 'Arn'] });
const managedArn = (name) => ({ 'Fn::Sub': `arn:\${AWS::Partition}:iam::aws:policy/${name}` });
const invocationUri = (id) => ({ 'Fn::Sub': `arn:\${AWS::Partition}:apigateway:\${AWS::Region}:lambda:path/2015-03-31/functions/\${${id}.Arn}/invocations` });

/** Globals の値を種類の値に重ねる。map は混ぜ、リストはつなぐ */
function merge(base, override) {
  if (isObject(base) && isObject(override) && !isIntrinsic(override)) {
    return Object.fromEntries([...new Set([...Object.keys(base), ...Object.keys(override)])].map((k) => [k, k in base && k in override ? merge(base[k], override[k]) : (override[k] ?? base[k])]));
  }
  if (Array.isArray(base) && Array.isArray(override)) return [...base, ...override];
  return override;
}

const isIntrinsic = (v) => isObject(v) && Object.keys(v).length === 1 && (Object.keys(v)[0] === 'Ref' || Object.keys(v)[0].startsWith('Fn::'));

/** 木の中の値を読む。途中が組み込み関数なら展開の時点では中身が読めないので、その先はすべて同じ関数になる */
const at = (tree, ...path) => path.reduce((node, key) => (isIntrinsic(node) ? node : node?.[key]), tree);

const NO_VALUE = ref('AWS::NoValue');
const isNoValue = (v) => v?.Ref === 'AWS::NoValue';
const ifOf = (condition, whenTrue, whenFalse) => ({ 'Fn::If': [condition, whenTrue, whenFalse] });

/** ポリシーのテンプレートの中の { Ref: パラメータ } を、渡された値にする */
function fillTemplate(node, values) {
  if (Array.isArray(node)) return node.map((item) => fillTemplate(item, values));
  if (!isObject(node)) return node;
  if (typeof node.Ref === 'string' && node.Ref in values) return values[node.Ref];
  return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, fillTemplate(v, values)]));
}

const managedNamed = (name) => (name.startsWith('arn:') ? name : managedArn(name));

/** 1 つのポリシーを管理ポリシーと文書に分ける。Fn::If は枝ごとに分け、同じ条件の If のまま残す（SAM の変換と同じ） */
function readPolicy(policy, unread) {
  if (isNoValue(policy)) return {};
  if (policy?.['Fn::If']) {
    const [condition, ...branches] = policy['Fn::If'];
    const [whenTrue, whenFalse] = branches.map((branch) => readPolicy(branch, unread));
    const wrapped = (kind) => (whenTrue[kind] || whenFalse[kind] ? ifOf(condition, whenTrue[kind] ?? NO_VALUE, whenFalse[kind] ?? NO_VALUE) : undefined);
    return { managed: wrapped('managed'), document: wrapped('document') };
  }
  if (typeof policy === 'string') return { managed: managedNamed(policy) };
  if (isIntrinsic(policy)) return { managed: policy };
  if (isObject(policy) && policy.Statement) return { document: policy };
  if (isObject(policy) && TEMPLATES[Object.keys(policy)[0]]) {
    const [name, values] = Object.entries(policy)[0];
    return { document: fillTemplate(TEMPLATES[name], isObject(values) ? values : {}) };
  }
  unread.push(`SAM ポリシー ${isObject(policy) ? Object.keys(policy)[0] : policy}`);
  return {};
}

/** 枝がリストの If は、項目ごとの If にする */
function policyItems(policies) {
  const [condition, ...branches] = policies?.['Fn::If'] ?? [];
  if (!branches.some(Array.isArray)) return arr(policies);
  const [whenTrue, whenFalse] = branches.map((branch) => (isNoValue(branch) ? [] : arr(branch)));
  return [...whenTrue.map((item) => ifOf(condition, item, NO_VALUE)), ...whenFalse.map((item) => ifOf(condition, NO_VALUE, item))];
}

/** SAM の Policies を、ロールの ManagedPolicyArns と Policies に分ける */
function readPolicies(policies, unread) {
  const parts = policyItems(policies).map((policy) => readPolicy(policy, unread));
  return { managed: parts.flatMap((p) => p.managed ?? []), documents: parts.flatMap((p) => p.document ?? []) };
}

/** 文書に名前を付ける。If は枝ごとに付ける */
function namedPolicy(document, PolicyName) {
  if (isNoValue(document)) return document;
  if (!document['Fn::If']) return { PolicyName, PolicyDocument: document };
  const [condition, ...branches] = document['Fn::If'];
  return { 'Fn::If': [condition, ...branches.map((branch) => namedPolicy(branch, PolicyName))] };
}

function implicitRole(id, service, { managed, documents }, p = {}) {
  return {
    Type: 'AWS::IAM::Role',
    Properties: defined({
      AssumeRolePolicyDocument: p.AssumeRolePolicyDocument ?? { Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: ['sts:AssumeRole'], Principal: { Service: [service] } }] },
      ManagedPolicyArns: [...new Map(managed.map((arn) => [JSON.stringify(arn), arn])).values()],
      Policies: documents.map((document, i) => namedPolicy(document, `${id}Policy${i}`)),
      PermissionsBoundary: p.PermissionsBoundary,
      Path: p.RolePath,
    }),
  };
}

function codeOf(p) {
  if (p.InlineCode !== undefined) return { ZipFile: p.InlineCode };
  if (p.ImageUri !== undefined) return { ImageUri: p.ImageUri };
  const uri = p.CodeUri;
  if (isObject(uri) && !isIntrinsic(uri)) return defined({ S3Bucket: uri.Bucket, S3Key: uri.Key, S3ObjectVersion: uri.Version });
  const s3 = typeof uri === 'string' ? uri.match(/^s3:\/\/([^/]+)\/(.+)$/) : null;
  return s3 ? { S3Bucket: s3[1], S3Key: s3[2] } : {};
}

const permission = (FunctionName, Principal, extra = {}) => ({ Type: 'AWS::Lambda::Permission', Properties: { Action: 'lambda:InvokeFunction', FunctionName, Principal, ...extra } });

/** Schedule の Enabled は、ルールの State になる */
function stateOf(enabled) {
  if (typeof enabled === 'boolean') return enabled ? 'ENABLED' : 'DISABLED';
  return enabled;
}

const ruleOf = (p, target) => ({
  Type: 'AWS::Events::Rule',
  Properties: defined({ Name: p.Name, Description: p.Description, State: p.State ?? stateOf(p.Enabled), EventBusName: p.EventBusName, ScheduleExpression: p.Schedule, EventPattern: p.Pattern, Targets: [target] }),
});

/** メソッドの認証。イベントの指定、API の既定の順。名前のオーソライザーは定義から種類を読む */
function authorizationOf(p, auth) {
  const name = at(p, 'Auth', 'Authorizer') ?? at(auth, 'DefaultAuthorizer') ?? 'NONE';
  if (isIntrinsic(name) || ['NONE', 'AWS_IAM'].includes(name)) return name;
  return at(auth, 'Authorizers', name, 'UserPoolArn') ? 'COGNITO_USER_POOLS' : 'CUSTOM';
}

/** HTTP API のルートの認証。イベントの指定、API の既定の順。名前のオーソライザーは定義から種類を読む */
function routeAuthorizationOf(p, auth) {
  const name = at(p, 'Auth', 'Authorizer') ?? at(auth, 'DefaultAuthorizer') ?? 'NONE';
  if (isIntrinsic(name) || ['NONE', 'AWS_IAM'].includes(name)) return name;
  return at(auth, 'Authorizers', name, 'JwtConfiguration') ? 'JWT' : 'CUSTOM';
}

function apiEvent(id, name, p, out) {
  const api = p.RestApiId ?? out.useImplicitApi(IMPLICIT_REST_API);
  const apiId = isObject(api) ? api : ref(api);
  if (at(p, 'Auth', 'ResourcePolicy') !== undefined) out.unread.push(`SAM ${id}.${name}.Auth.ResourcePolicy`);
  out.add(`${id}${name}Method`, { Type: 'AWS::ApiGateway::Method', Properties: { RestApiId: apiId, HttpMethod: String(p.Method).toUpperCase(), Path: p.Path, AuthorizationType: authorizationOf(p, out.apiAuth(api, 'Api')), Integration: { Type: 'AWS_PROXY', IntegrationHttpMethod: 'POST', Uri: invocationUri(id) } } });
  out.add(`${id}${name}Permission`, permission(ref(id), 'apigateway.amazonaws.com', { SourceArn: { 'Fn::Sub': ['arn:${AWS::Partition}:execute-api:${AWS::Region}:${AWS::AccountId}:${Api}/*', { Api: apiId }] } }));
}

function httpApiEvent(id, name, p, out) {
  const api = p.ApiId ?? out.useImplicitApi(IMPLICIT_HTTP_API);
  const apiId = isObject(api) ? api : ref(api);
  const integration = `${id}${name}Integration`;
  const routeKey = p.Method && p.Path ? `${p.Method === 'any' || p.Method === 'ANY' ? 'ANY' : String(p.Method).toUpperCase()} ${p.Path}` : '$default';
  out.add(integration, { Type: 'AWS::ApiGatewayV2::Integration', Properties: { ApiId: apiId, IntegrationType: 'AWS_PROXY', IntegrationUri: invocationUri(id), PayloadFormatVersion: p.PayloadFormatVersion ?? '2.0' } });
  out.add(`${id}${name}Route`, { Type: 'AWS::ApiGatewayV2::Route', Properties: { ApiId: apiId, RouteKey: routeKey, AuthorizationType: routeAuthorizationOf(p, out.apiAuth(api, 'HttpApi')), Target: { 'Fn::Join': ['/', ['integrations', ref(integration)]] } } });
  out.add(`${id}${name}Permission`, permission(ref(id), 'apigateway.amazonaws.com', { SourceArn: { 'Fn::Sub': ['arn:${AWS::Partition}:execute-api:${AWS::Region}:${AWS::AccountId}:${Api}/*', { Api: apiId }] } }));
}

function ruleEvent(id, name, p, out) {
  const rule = `${id}${name}`;
  out.add(rule, ruleOf(p, defined({ Arn: arnOf(id), Id: `${rule}LambdaTarget`, Input: p.Input, InputPath: p.InputPath })));
  out.add(`${rule}Permission`, permission(ref(id), 'events.amazonaws.com', { SourceArn: arnOf(rule) }));
}

function s3Event(id, name, p, out) {
  const bucket = p.Bucket?.Ref;
  if (!bucket) return out.unread.push(`SAM イベント ${id}.${name}`);
  arr(p.Events).forEach((Event) => out.addNotification(bucket, defined({ Event, Function: arnOf(id), Filter: p.Filter })));
  return out.add(`${id}${name}Permission`, permission(ref(id), 's3.amazonaws.com', { SourceAccount: ref('AWS::AccountId') }));
}

const SQS_EXECUTION_POLICY = 'AWSLambdaSQSQueueExecutionRole';

/** SNS → SQS → 関数。キューを書かなければ SAM が作る */
function snsThroughQueue(id, name, p, out, role) {
  const rule = `${id}${name}`;
  const existing = isObject(p.SqsSubscription) ? p.SqsSubscription : {};
  const queue = `${rule}Queue`;
  if (!existing.QueueArn) out.add(queue, { Type: 'AWS::SQS::Queue', Properties: {} });
  const queueArn = existing.QueueArn ?? arnOf(queue);
  out.add(`${rule}QueuePolicy`, {
    Type: 'AWS::SQS::QueuePolicy',
    Properties: {
      Queues: [existing.QueueUrl ?? ref(queue)],
      PolicyDocument: { Version: '2012-10-17', Statement: [{ Action: 'sqs:SendMessage', Effect: 'Allow', Principal: '*', Resource: queueArn, Condition: { ArnEquals: { 'aws:SourceArn': p.Topic } } }] },
    },
  });
  out.add(rule, { Type: 'AWS::SNS::Subscription', Properties: defined({ Endpoint: queueArn, Protocol: 'sqs', TopicArn: p.Topic, FilterPolicy: p.FilterPolicy, Region: p.Region }) });
  out.add(`${rule}EventSourceMapping`, { Type: 'AWS::Lambda::EventSourceMapping', Properties: defined({ BatchSize: existing.BatchSize ?? 10, Enabled: existing.Enabled ?? true, EventSourceArn: queueArn, FunctionName: ref(id) }) });
  role.managed.push(managedArn(`service-role/${SQS_EXECUTION_POLICY}`));
}

function snsEvent(id, name, p, out, role) {
  if (p.SqsSubscription) return snsThroughQueue(id, name, p, out, role);
  out.add(`${id}${name}`, { Type: 'AWS::SNS::Subscription', Properties: defined({ Endpoint: arnOf(id), Protocol: 'lambda', TopicArn: p.Topic, FilterPolicy: p.FilterPolicy, Region: p.Region }) });
  return out.add(`${id}${name}Permission`, permission(ref(id), 'sns.amazonaws.com', { SourceArn: p.Topic }));
}

function sourceEvent(sourceProperty, policy) {
  return (id, name, p, out, role) => {
    const { [sourceProperty]: source, Enabled, Type, ...rest } = p;
    out.add(`${id}${name}`, { Type: 'AWS::Lambda::EventSourceMapping', Properties: defined({ ...rest, EventSourceArn: source, FunctionName: ref(id), Enabled }) });
    role.managed.push(managedArn(`service-role/${policy}`));
  };
}

function logsEvent(id, name, p, out) {
  out.add(`${id}${name}Permission`, permission(ref(id), { 'Fn::Sub': 'logs.${AWS::Region}.amazonaws.com' }));
  out.add(`${id}${name}`, { Type: 'AWS::Logs::SubscriptionFilter', Properties: { DestinationArn: arnOf(id), FilterPattern: p.FilterPattern, LogGroupName: p.LogGroupName } });
}

const FUNCTION_EVENTS = Object.freeze({
  Api: apiEvent,
  HttpApi: httpApiEvent,
  Schedule: ruleEvent,
  CloudWatchEvent: ruleEvent,
  EventBridgeRule: ruleEvent,
  S3: s3Event,
  SNS: snsEvent,
  SQS: sourceEvent('Queue', SQS_EXECUTION_POLICY),
  Kinesis: sourceEvent('Stream', 'AWSLambdaKinesisExecutionRole'),
  DynamoDB: sourceEvent('Stream', 'AWSLambdaDynamoDBExecutionRole'),
  CloudWatchLogs: logsEvent,
});

function deadLetterStatement(queue) {
  if (!queue) return [];
  const action = queue.Type === 'SNS' ? 'sns:Publish' : 'sqs:SendMessage';
  return [{ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: action, Resource: at(queue, 'TargetArn') }] }];
}

// EventInvokeConfig の宛先に送るために、SAM がロールへ足す権限
const DESTINATION_ACTIONS = Object.freeze({ SQS: 'sqs:SendMessage', SNS: 'sns:publish', EventBridge: 'events:PutEvents', Lambda: 'lambda:InvokeFunction' });

function destinationStatements(type, Resource) {
  if (type === 'S3Bucket') return [{ Action: 's3:ListBucket', Effect: 'Allow', Resource }, { Action: 's3:PutObject', Effect: 'Allow', Resource: { 'Fn::Sub': ['${Bucket}/*', { Bucket: Resource }] } }];
  return DESTINATION_ACTIONS[type] ? [{ Action: DESTINATION_ACTIONS[type], Effect: 'Allow', Resource }] : [];
}

/** 宛先。Destination を書かない SQS と SNS は SAM が作る */
function destinationOf(config, logicalId, out) {
  if (config.Destination !== undefined) return config.Destination;
  if (config.Type === 'SQS') out.add(`${logicalId}Queue`, { Type: 'AWS::SQS::Queue', Properties: {} });
  if (config.Type === 'SNS') out.add(`${logicalId}Topic`, { Type: 'AWS::SNS::Topic', Properties: {} });
  return { SQS: arnOf(`${logicalId}Queue`), SNS: ref(`${logicalId}Topic`) }[config.Type];
}

function eventInvokeConfig(id, config, out, role) {
  const logicalId = `${id}EventInvokeConfig`;
  const destinations = Object.entries(at(config, 'DestinationConfig') ?? {}).flatMap(([event, destination]) => {
    if (!isObject(destination) || isIntrinsic(destination)) {
      out.unread.push(`SAM ${logicalId}.${event}`);
      return [];
    }
    const Destination = destinationOf(destination, `${logicalId}${event}`, out);
    const Statement = destinationStatements(destination.Type, Destination);
    if (Statement.length) role.documents.push({ Version: '2012-10-17', Statement });
    return [[event, { Destination }]];
  });
  out.add(logicalId, {
    Type: 'AWS::Lambda::EventInvokeConfig',
    Properties: defined({ FunctionName: ref(id), Qualifier: '$LATEST', MaximumEventAgeInSeconds: config.MaximumEventAgeInSeconds, MaximumRetryAttempts: config.MaximumRetryAttempts, DestinationConfig: destinations.length ? Object.fromEntries(destinations) : undefined }),
  });
}

function expandFunction(id, p, out) {
  const role = readPolicies(p.Policies, out.unread);
  role.managed.unshift(managedArn('service-role/AWSLambdaBasicExecutionRole'));
  if (p.VpcConfig) role.managed.push(managedArn('service-role/AWSLambdaVPCAccessExecutionRole'));
  if (p.Tracing && p.Tracing !== 'Disabled') role.managed.push(managedArn('AWSXrayWriteOnlyAccess'));
  role.documents.push(...deadLetterStatement(p.DeadLetterQueue));
  if (p.EventInvokeConfig) eventInvokeConfig(id, p.EventInvokeConfig, out, role);
  Object.entries(p.Events ?? {}).forEach(([name, event]) => {
    const expand = FUNCTION_EVENTS[event.Type];
    if (expand) expand(id, name, event.Properties ?? {}, out, role);
    else out.unread.push(`SAM イベント ${event.Type}`);
  });
  if (p.FunctionUrlConfig) {
    const authType = at(p.FunctionUrlConfig, 'AuthType');
    out.add(`${id}Url`, { Type: 'AWS::Lambda::Url', Properties: defined({ TargetFunctionArn: ref(id), AuthType: authType, Cors: at(p.FunctionUrlConfig, 'Cors') }) });
    if (authType === 'NONE') {
      out.add(`${id}UrlPublicPermissions`, { Type: 'AWS::Lambda::Permission', Properties: { Action: 'lambda:InvokeFunctionUrl', FunctionName: ref(id), Principal: '*', FunctionUrlAuthType: 'NONE' } });
      out.add(`${id}URLInvokeAllowPublicAccess`, { Type: 'AWS::Lambda::Permission', Properties: { Action: 'lambda:InvokeFunction', FunctionName: ref(id), Principal: '*', InvokedViaFunctionUrl: true } });
    }
  }
  if (p.Role === undefined) out.add(`${id}Role`, implicitRole(id, 'lambda.amazonaws.com', role, p));
  const { CodeUri, InlineCode, Events, Policies, Tracing, DeadLetterQueue, FunctionUrlConfig, AutoPublishAlias, DeploymentPreference, ProvisionedConcurrencyConfig, EventInvokeConfig, RolePath, PermissionsBoundary, AssumeRolePolicyDocument, Role, ...rest } = p;
  out.add(id, {
    Type: 'AWS::Lambda::Function',
    Properties: defined({ ...rest, ImageUri: undefined, Code: codeOf(p), Role: Role ?? arnOf(`${id}Role`), TracingConfig: Tracing ? { Mode: Tracing } : undefined, DeadLetterConfig: DeadLetterQueue ? { TargetArn: at(DeadLetterQueue, 'TargetArn') } : undefined }),
  });
}

/** DefinitionUri。ローカルのファイルは定義として読む。読めなければ未読に記録する */
function definitionFrom(id, uri, out) {
  if (uri === undefined || isObject(uri)) return { DefinitionS3Location: uri };
  const s3 = typeof uri === 'string' ? uri.match(/^s3:\/\/([^/]+)\/(.+)$/) : null;
  if (s3) return { DefinitionS3Location: { Bucket: s3[1], Key: s3[2] } };
  const path = typeof uri === 'string' && out.dir ? resolve(out.dir, uri) : null;
  const definition = path && existsSync(path) && statSync(path).isFile() ? parseTemplate(readFileSync(path, 'utf8'))?.template : null;
  if (isObject(definition)) return { Definition: definition };
  out.unread.push(`SAM ${id}.DefinitionUri`);
  return {};
}

function expandStateMachine(id, p, out) {
  const role = readPolicies(p.Policies, out.unread);
  if (p.Role === undefined) out.add(`${id}Role`, implicitRole(id, 'states.amazonaws.com', role, p));
  Object.entries(p.Events ?? {}).forEach(([name, event]) => {
    const properties = event.Properties ?? {};
    if (!['Schedule', 'CloudWatchEvent', 'EventBridgeRule'].includes(event.Type)) {
      out.unread.push(`SAM イベント ${event.Type}`);
      return;
    }
    const rule = `${id}${name}`;
    const eventRole = `${rule}Role`;
    out.add(eventRole, implicitRole(eventRole, 'events.amazonaws.com', { managed: [], documents: [{ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: 'states:StartExecution', Resource: ref(id) }] }] }));
    out.add(rule, ruleOf(properties, defined({ Arn: ref(id), Id: `${rule}StepFunctionsTarget`, RoleArn: arnOf(eventRole), Input: properties.Input })));
  });
  out.add(id, {
    Type: 'AWS::StepFunctions::StateMachine',
    Properties: defined({ StateMachineName: p.Name, StateMachineType: p.Type, Definition: p.Definition, DefinitionSubstitutions: p.DefinitionSubstitutions, ...definitionFrom(id, p.DefinitionUri, out), RoleArn: p.Role ?? arnOf(`${id}Role`), LoggingConfiguration: p.Logging, TracingConfiguration: p.Tracing, Tags: p.Tags }),
  });
}

function expandTable(id, p, out) {
  const key = p.PrimaryKey ?? { Name: 'id', Type: 'String' };
  const attributeType = { String: 'S', Number: 'N', Binary: 'B' }[key.Type] ?? key.Type;
  out.add(id, {
    Type: 'AWS::DynamoDB::Table',
    Properties: defined({
      TableName: p.TableName,
      KeySchema: [{ AttributeName: key.Name, KeyType: 'HASH' }],
      AttributeDefinitions: [{ AttributeName: key.Name, AttributeType: attributeType }],
      ProvisionedThroughput: p.ProvisionedThroughput,
      BillingMode: p.ProvisionedThroughput ? undefined : 'PAY_PER_REQUEST',
      SSESpecification: p.SSESpecification,
      Tags: p.Tags,
    }),
  });
}

/** 論理 ID の末尾（SAM の LogicalIdGenerator と同じ） */
const hashOf = (data) => createHash('sha1').update(typeof data === 'string' ? data : JSON.stringify(data)).digest('hex').slice(0, 10);

/** Domain.BasePath の、論理 ID に使う形と値。書かなければ 1 つの対応づけになる */
function basePathsOf(domain) {
  const paths = at(domain, 'BasePath');
  if (!paths || isIntrinsic(paths)) return [{ suffix: '' }];
  return arr(paths).map((path) => ({ suffix: String(path).replace(/[^\p{L}\p{N}]/gu, ''), path: String(path).replace(/[^\p{L}\p{N}]/gu, '') }));
}

/** Domain.Route53 の別名のレコード。同じゾーンのレコードは 1 つのグループに入る */
function addDomainRecords(domain, AliasTarget, out) {
  const route53 = at(domain, 'Route53');
  if (!route53) return;
  const [HostedZoneId, HostedZoneName] = [at(route53, 'HostedZoneId'), at(route53, 'HostedZoneName')];
  const logicalId = `RecordSetGroup${hashOf(HostedZoneId ?? HostedZoneName)}`;
  const records = ['A', ...(at(route53, 'IpV6') === true ? ['AAAA'] : [])].map((Type) => ({ Name: at(domain, 'DomainName'), Type, AliasTarget }));
  out.add(logicalId, { Type: 'AWS::Route53::RecordSetGroup', Properties: defined({ HostedZoneId, HostedZoneName, RecordSets: [...(out.existing(logicalId)?.Properties.RecordSets ?? []), ...records] }) });
}

/** Domain は読める形のオブジェクトだけ SAM が受け付ける。組み込み関数なら未読に残す */
function domainOf(id, p, out) {
  if (isIntrinsic(p.Domain)) out.unread.push(`SAM ${id}.Domain`);
  return p.Domain;
}

/** REST API のカスタムドメイン。PRIVATE のドメインは別の種類になる */
function expandRestDomain(id, domain, out) {
  const endpoint = at(domain, 'EndpointConfiguration') ?? 'REGIONAL';
  const isPrivate = endpoint === 'PRIVATE';
  const DomainName = at(domain, 'DomainName');
  const certificate = at(domain, 'CertificateArn');
  const logicalId = `${isPrivate ? 'ApiGatewayDomainNameV2' : 'ApiGatewayDomainName'}${hashOf(DomainName)}`;
  out.add(logicalId, {
    Type: isPrivate ? 'AWS::ApiGateway::DomainNameV2' : 'AWS::ApiGateway::DomainName',
    Properties: defined({ DomainName, EndpointConfiguration: { Types: [endpoint] }, [endpoint === 'REGIONAL' ? 'RegionalCertificateArn' : 'CertificateArn']: certificate, MutualTlsAuthentication: at(domain, 'MutualTlsAuthentication'), SecurityPolicy: at(domain, 'SecurityPolicy'), Policy: at(domain, 'Policy') }),
  });
  basePathsOf(domain).forEach(({ suffix, path }) => {
    const target = isPrivate ? { DomainNameArn: ref(logicalId) } : { DomainName: ref(logicalId) };
    out.add(`${id}${suffix}BasePathMapping`, { Type: `AWS::ApiGateway::BasePathMapping${isPrivate ? 'V2' : ''}`, Properties: defined({ ...target, RestApiId: ref(id), BasePath: path }) });
  });
  if (isPrivate) return;
  const regional = endpoint === 'REGIONAL';
  addDomainRecords(domain, { HostedZoneId: regional ? { 'Fn::GetAtt': [logicalId, 'RegionalHostedZoneId'] } : CLOUDFRONT_ZONE, DNSName: { 'Fn::GetAtt': [logicalId, regional ? 'RegionalDomainName' : 'DistributionDomainName'] } }, out);
}

function expandHttpDomain(id, domain, out) {
  const DomainName = at(domain, 'DomainName');
  const logicalId = `ApiGatewayDomainNameV2${hashOf(DomainName)}`;
  const configuration = defined({ CertificateArn: at(domain, 'CertificateArn'), EndpointType: at(domain, 'EndpointConfiguration') ?? 'REGIONAL', SecurityPolicy: at(domain, 'SecurityPolicy') });
  out.add(logicalId, { Type: 'AWS::ApiGatewayV2::DomainName', Properties: defined({ DomainName, DomainNameConfigurations: [configuration], MutualTlsAuthentication: at(domain, 'MutualTlsAuthentication') }) });
  basePathsOf(domain).forEach(({ suffix, path }) => {
    out.add(`${id}${suffix}ApiMapping`, { Type: 'AWS::ApiGatewayV2::ApiMapping', Properties: defined({ ApiId: ref(id), DomainName: ref(logicalId), ApiMappingKey: path, Stage: '$default' }) });
  });
  addDomainRecords(domain, { HostedZoneId: { 'Fn::GetAtt': [logicalId, 'RegionalHostedZoneId'] }, DNSName: { 'Fn::GetAtt': [logicalId, 'RegionalDomainName'] } }, out);
}

/** API の定義。DefinitionUri はローカルのファイルだけ読める。読めなければ未読に残す */
function apiBody(id, p, out) {
  if (p.DefinitionBody !== undefined || p.DefinitionUri === undefined) return p.DefinitionBody;
  const { Definition, DefinitionS3Location } = definitionFrom(id, p.DefinitionUri, out);
  if (DefinitionS3Location) out.unread.push(`SAM ${id}.DefinitionUri`);
  return Definition;
}

/** リソースポリシーは公開の範囲を変えるが、読み方を持たない。書かれていれば未読に残す */
function noteResourcePolicies(id, p, out) {
  if (p.Policy !== undefined) out.unread.push(`SAM ${id}.Policy`);
  if (at(p, 'Auth', 'ResourcePolicy') !== undefined) out.unread.push(`SAM ${id}.Auth.ResourcePolicy`);
}

/** Type と VPCEndpointIds を、CloudFormation の形にする */
function restEndpoint(configuration) {
  const types = isObject(configuration) ? at(configuration, 'Type') : configuration;
  return types ? defined({ Types: arr(types), VpcEndpointIds: at(configuration, 'VPCEndpointIds') }) : undefined;
}

function expandApi(id, p, out) {
  noteResourcePolicies(id, p, out);
  const domain = domainOf(id, p, out);
  if (domain) expandRestDomain(id, domain, out);
  out.add(id, { Type: 'AWS::ApiGateway::RestApi', Properties: defined({ Name: p.Name, Body: apiBody(id, p, out), EndpointConfiguration: restEndpoint(p.EndpointConfiguration), DisableExecuteApiEndpoint: p.DisableExecuteApiEndpoint, Tags: p.Tags }) });
}

function expandHttpApi(id, p, out) {
  const domain = domainOf(id, p, out);
  if (domain) expandHttpDomain(id, domain, out);
  out.add(id, { Type: 'AWS::ApiGatewayV2::Api', Properties: defined({ Name: p.Name, ProtocolType: 'HTTP', Body: apiBody(id, p, out), DisableExecuteApiEndpoint: p.DisableExecuteApiEndpoint, Tags: p.Tags }) });
}

function expandLayer(id, p, out) {
  const content = typeof p.ContentUri === 'string' ? p.ContentUri.match(/^s3:\/\/([^/]+)\/(.+)$/) : null;
  const Content = isObject(p.ContentUri) ? { S3Bucket: p.ContentUri.Bucket, S3Key: p.ContentUri.Key } : content ? { S3Bucket: content[1], S3Key: content[2] } : {};
  out.add(id, { Type: 'AWS::Lambda::LayerVersion', Properties: defined({ LayerName: p.LayerName, Description: p.Description, CompatibleRuntimes: p.CompatibleRuntimes, CompatibleArchitectures: p.CompatibleArchitectures, LicenseInfo: p.LicenseInfo, Content }) });
}

const EXPANSIONS = Object.freeze({
  Function: ['Function', expandFunction],
  StateMachine: ['StateMachine', expandStateMachine],
  SimpleTable: ['SimpleTable', expandTable],
  Api: ['Api', expandApi],
  HttpApi: ['HttpApi', expandHttpApi],
  LayerVersion: ['LayerVersion', expandLayer],
});

/** 暗黙の API は、イベントが使うときだけ作る。Globals は書かれた API と同じように効く */
const IMPLICIT_APIS = Object.freeze({
  [IMPLICIT_REST_API]: ['Api', expandApi],
  [IMPLICIT_HTTP_API]: ['HttpApi', expandHttpApi],
});

/** 暗黙の API の条件。すべてのイベントに条件があるときだけ、そのどれかが成り立つときに作る（SAM の変換と同じ） */
function implicitCondition(conditions) {
  if (conditions.some((c) => c === undefined)) return {};
  const unique = [...new Set(conditions)];
  return { Condition: unique.length === 1 ? unique[0] : { 'Fn::Or': unique.map((Condition) => ({ Condition })) } };
}

/**
 * @param {object} template テンプレート
 * @param {string} [dir] テンプレートのディレクトリ。ローカルの DefinitionUri を読む
 * @returns {{ template: object, unread: string[] }} SAM の種類を展開したテンプレートと、読めなかった SAM の記述
 */
export function expandSam(template, dir) {
  const entries = Object.entries(template.Resources ?? {});
  const isSam = ([, r]) => r?.Type?.startsWith(PREFIX) && r.Type !== SAM_APPLICATION;
  if (!entries.some(isSam) && !hasConnectors(entries)) return { template, unread: [] };
  const resources = Object.fromEntries(entries.filter((entry) => !isSam(entry)));
  const unread = [];
  const implicitApis = new Map();
  const shared = { unread, dir, existing: (logicalId) => resources[logicalId] };
  const propertiesOf = (r, globals) => merge(template.Globals?.[globals] ?? {}, r.Properties ?? {});
  entries.filter(isSam).forEach(([id, r]) => {
    const kind = r.Type.slice(PREFIX.length);
    if (kind === CONNECTOR) return;
    const [globals, expand] = EXPANSIONS[kind] ?? [];
    if (!expand) {
      resources[id] = r;
      return;
    }
    const inherit = (resource) => ({ ...(r.Condition ? { Condition: r.Condition } : {}), ...resource });
    const out = {
      ...shared,
      add: (logicalId, resource) => {
        resources[logicalId] = inherit(resource);
      },
      useImplicitApi: (logicalId) => {
        implicitApis.set(logicalId, [...(implicitApis.get(logicalId) ?? []), r.Condition]);
        return logicalId;
      },
      /** API の Auth。暗黙の API は Globals だけ、書かれた API はその定義に重ねる */
      apiAuth: (api, globals) => {
        const target = template.Resources[api?.Ref ?? api];
        return propertiesOf(target?.Type === `${PREFIX}${globals}` ? target : {}, globals).Auth;
      },
      addNotification: (bucket, notification) => {
        const target = resources[bucket] ?? template.Resources[bucket];
        const config = target?.Properties?.NotificationConfiguration ?? {};
        resources[bucket] = { ...target, Properties: { ...target?.Properties, NotificationConfiguration: { ...config, LambdaConfigurations: [...(config.LambdaConfigurations ?? []), notification] } } };
      },
    };
    expand(id, propertiesOf(r, globals), out);
  });
  implicitApis.forEach((conditions, id) => {
    if (resources[id]) return;
    const [globals, expand] = IMPLICIT_APIS[id];
    expand(id, propertiesOf({}, globals), { ...shared, add: (logicalId, resource) => { resources[logicalId] = { ...implicitCondition(conditions), ...resource }; } });
  });
  expandConnectors(entries, resources, unread);
  return { template: { ...template, Resources: resources }, unread };
}
