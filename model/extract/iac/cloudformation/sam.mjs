// 入口（CloudFormation）: SAM の種類を、展開後の CloudFormation の種類にする。論理 ID は SAM の変換と同じ決まりにそろえる
// （関数 Fn の暗黙のロールは FnRole、イベント E のルールは FnE、許可は FnEPermission）。
// sam-policy-templates.json は aws-sam-translator（Apache-2.0）の policy_templates.json の Definition だけを抜いたもの。
import { readFileSync } from 'node:fs';

const TEMPLATES = JSON.parse(readFileSync(new URL('./sam-policy-templates.json', import.meta.url), 'utf8'));
const PREFIX = 'AWS::Serverless::';
const SAM_APPLICATION = `${PREFIX}Application`;
const IMPLICIT_REST_API = 'ServerlessRestApi';
const IMPLICIT_HTTP_API = 'ServerlessHttpApi';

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

/** ポリシーのテンプレートの中の { Ref: パラメータ } を、渡された値にする */
function fillTemplate(node, values) {
  if (Array.isArray(node)) return node.map((item) => fillTemplate(item, values));
  if (!isObject(node)) return node;
  if (typeof node.Ref === 'string' && node.Ref in values) return values[node.Ref];
  return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, fillTemplate(v, values)]));
}

const managedNamed = (name) => (name.startsWith('arn:') ? name : managedArn(name));

/** SAM の Policies を、ロールの ManagedPolicyArns と Policies に分ける */
function readPolicies(policies, unread) {
  const managed = [];
  const documents = [];
  arr(policies).forEach((policy) => {
    if (typeof policy === 'string') managed.push(managedNamed(policy));
    else if (isIntrinsic(policy)) managed.push(policy);
    else if (isObject(policy) && policy.Statement) documents.push(policy);
    else if (isObject(policy) && TEMPLATES[Object.keys(policy)[0]]) {
      const [name, values] = Object.entries(policy)[0];
      documents.push(fillTemplate(TEMPLATES[name], isObject(values) ? values : {}));
    } else unread.push(`SAM ポリシー ${isObject(policy) ? Object.keys(policy)[0] : policy}`);
  });
  return { managed, documents };
}

function implicitRole(id, service, { managed, documents }) {
  return {
    Type: 'AWS::IAM::Role',
    Properties: {
      AssumeRolePolicyDocument: { Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: ['sts:AssumeRole'], Principal: { Service: [service] } }] },
      ManagedPolicyArns: managed,
      Policies: documents.map((PolicyDocument, i) => ({ PolicyName: `${id}Policy${i}`, PolicyDocument })),
    },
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

const ruleOf = (p, target) => ({
  Type: 'AWS::Events::Rule',
  Properties: defined({ Name: p.Name, Description: p.Description, State: p.State, EventBusName: p.EventBusName, ScheduleExpression: p.Schedule, EventPattern: p.Pattern, Targets: [target] }),
});

function apiEvent(id, name, p, out) {
  const api = p.RestApiId ?? out.useImplicitApi(IMPLICIT_REST_API);
  const apiId = isObject(api) ? api : ref(api);
  out.add(`${id}${name}Method`, { Type: 'AWS::ApiGateway::Method', Properties: { RestApiId: apiId, HttpMethod: String(p.Method).toUpperCase(), Path: p.Path, AuthorizationType: 'NONE', Integration: { Type: 'AWS_PROXY', IntegrationHttpMethod: 'POST', Uri: invocationUri(id) } } });
  out.add(`${id}${name}Permission`, permission(ref(id), 'apigateway.amazonaws.com', { SourceArn: { 'Fn::Sub': ['arn:${AWS::Partition}:execute-api:${AWS::Region}:${AWS::AccountId}:${Api}/*', { Api: apiId }] } }));
}

function httpApiEvent(id, name, p, out) {
  const api = p.ApiId ?? out.useImplicitApi(IMPLICIT_HTTP_API);
  const apiId = isObject(api) ? api : ref(api);
  const integration = `${id}${name}Integration`;
  const routeKey = p.Method && p.Path ? `${p.Method === 'any' || p.Method === 'ANY' ? 'ANY' : String(p.Method).toUpperCase()} ${p.Path}` : '$default';
  out.add(integration, { Type: 'AWS::ApiGatewayV2::Integration', Properties: { ApiId: apiId, IntegrationType: 'AWS_PROXY', IntegrationUri: invocationUri(id), PayloadFormatVersion: p.PayloadFormatVersion ?? '2.0' } });
  out.add(`${id}${name}Route`, { Type: 'AWS::ApiGatewayV2::Route', Properties: { ApiId: apiId, RouteKey: routeKey, Target: { 'Fn::Join': ['/', ['integrations', ref(integration)]] } } });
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

function snsEvent(id, name, p, out) {
  out.add(`${id}${name}`, { Type: 'AWS::SNS::Subscription', Properties: defined({ Endpoint: arnOf(id), Protocol: 'lambda', TopicArn: p.Topic, FilterPolicy: p.FilterPolicy, Region: p.Region }) });
  out.add(`${id}${name}Permission`, permission(ref(id), 'sns.amazonaws.com', { SourceArn: p.Topic }));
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
  SQS: sourceEvent('Queue', 'AWSLambdaSQSQueueExecutionRole'),
  Kinesis: sourceEvent('Stream', 'AWSLambdaKinesisExecutionRole'),
  DynamoDB: sourceEvent('Stream', 'AWSLambdaDynamoDBExecutionRole'),
  CloudWatchLogs: logsEvent,
});

function deadLetterStatement(queue) {
  if (!queue) return [];
  const action = queue.Type === 'SNS' ? 'sns:Publish' : 'sqs:SendMessage';
  return [{ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: action, Resource: queue.TargetArn }] }];
}

function expandFunction(id, p, out) {
  const role = readPolicies(p.Policies, out.unread);
  role.managed.unshift(managedArn('service-role/AWSLambdaBasicExecutionRole'));
  if (p.VpcConfig) role.managed.push(managedArn('service-role/AWSLambdaVPCAccessExecutionRole'));
  if (p.Tracing === 'Active') role.managed.push(managedArn('AWSXRayDaemonWriteAccess'));
  role.documents.push(...deadLetterStatement(p.DeadLetterQueue));
  Object.entries(p.Events ?? {}).forEach(([name, event]) => {
    const expand = FUNCTION_EVENTS[event.Type];
    if (expand) expand(id, name, event.Properties ?? {}, out, role);
    else out.unread.push(`SAM イベント ${event.Type}`);
  });
  if (p.FunctionUrlConfig) {
    out.add(`${id}Url`, { Type: 'AWS::Lambda::Url', Properties: defined({ TargetFunctionArn: ref(id), AuthType: p.FunctionUrlConfig.AuthType, Cors: p.FunctionUrlConfig.Cors }) });
    if (p.FunctionUrlConfig.AuthType === 'NONE') out.add(`${id}UrlPublicPermissions`, { Type: 'AWS::Lambda::Permission', Properties: { Action: 'lambda:InvokeFunctionUrl', FunctionName: ref(id), Principal: '*', FunctionUrlAuthType: 'NONE' } });
  }
  if (p.Role === undefined) out.add(`${id}Role`, implicitRole(id, 'lambda.amazonaws.com', role));
  const { CodeUri, InlineCode, Events, Policies, Tracing, DeadLetterQueue, FunctionUrlConfig, AutoPublishAlias, DeploymentPreference, ProvisionedConcurrencyConfig, EventInvokeConfig, RolePath, PermissionsBoundary, AssumeRolePolicyDocument, Role, ...rest } = p;
  out.add(id, {
    Type: 'AWS::Lambda::Function',
    Properties: defined({ ...rest, ImageUri: undefined, Code: codeOf(p), Role: Role ?? arnOf(`${id}Role`), TracingConfig: Tracing ? { Mode: Tracing } : undefined, DeadLetterConfig: DeadLetterQueue ? { TargetArn: DeadLetterQueue.TargetArn } : undefined }),
  });
}

function expandStateMachine(id, p, out) {
  const role = readPolicies(p.Policies, out.unread);
  if (p.Role === undefined) out.add(`${id}Role`, implicitRole(id, 'states.amazonaws.com', role));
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
    Properties: defined({ StateMachineName: p.Name, StateMachineType: p.Type, Definition: p.Definition, DefinitionSubstitutions: p.DefinitionSubstitutions, DefinitionS3Location: isObject(p.DefinitionUri) ? p.DefinitionUri : undefined, RoleArn: p.Role ?? arnOf(`${id}Role`), LoggingConfiguration: p.Logging, TracingConfiguration: p.Tracing, Tags: p.Tags }),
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

function expandApi(id, p, out) {
  const types = isObject(p.EndpointConfiguration) ? p.EndpointConfiguration.Type : p.EndpointConfiguration;
  out.add(id, { Type: 'AWS::ApiGateway::RestApi', Properties: defined({ Name: p.Name, Body: p.DefinitionBody, EndpointConfiguration: types ? { Types: arr(types) } : undefined, Tags: p.Tags }) });
}

function expandHttpApi(id, p, out) {
  out.add(id, { Type: 'AWS::ApiGatewayV2::Api', Properties: defined({ Name: p.Name, ProtocolType: 'HTTP', Body: p.DefinitionBody, Tags: p.Tags }) });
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

/** 暗黙の API は、イベントが使うときだけ作る */
const IMPLICIT_APIS = Object.freeze({
  [IMPLICIT_REST_API]: { Type: 'AWS::ApiGateway::RestApi', Properties: {} },
  [IMPLICIT_HTTP_API]: { Type: 'AWS::ApiGatewayV2::Api', Properties: { ProtocolType: 'HTTP' } },
});

/**
 * @param {object} template テンプレート
 * @returns {{ template: object, unread: string[] }} SAM の種類を展開したテンプレートと、読めなかった SAM の記述
 */
export function expandSam(template) {
  const entries = Object.entries(template.Resources ?? {});
  const isSam = ([, r]) => r.Type?.startsWith(PREFIX) && r.Type !== SAM_APPLICATION;
  if (!entries.some(isSam)) return { template, unread: [] };
  const resources = Object.fromEntries(entries.filter((entry) => !isSam(entry)));
  const unread = [];
  entries.filter(isSam).forEach(([id, r]) => {
    const kind = r.Type.slice(PREFIX.length);
    const [globals, expand] = EXPANSIONS[kind] ?? [];
    if (!expand) {
      resources[id] = r;
      return;
    }
    const inherit = (resource) => ({ ...(r.Condition ? { Condition: r.Condition } : {}), ...resource });
    const out = {
      unread,
      add: (logicalId, resource) => {
        resources[logicalId] = inherit(resource);
      },
      useImplicitApi: (logicalId) => {
        resources[logicalId] ??= IMPLICIT_APIS[logicalId];
        return logicalId;
      },
      addNotification: (bucket, notification) => {
        const target = resources[bucket] ?? template.Resources[bucket];
        const config = target?.Properties?.NotificationConfiguration ?? {};
        resources[bucket] = { ...target, Properties: { ...target?.Properties, NotificationConfiguration: { ...config, LambdaConfigurations: [...(config.LambdaConfigurations ?? []), notification] } } };
      },
    };
    expand(id, merge(template.Globals?.[globals] ?? {}, r.Properties ?? {}), out);
  });
  return { template: { ...template, Resources: resources }, unread };
}
