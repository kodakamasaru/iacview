// 入口（CloudFormation）: SAM の Connector（AWS::Serverless::Connector と、リソースに埋め込む Connectors）を、展開後の権限のリソースにする。
// 論理 ID は SAM の変換と同じ決まりにそろえる（コネクタ C は CPolicy、Fn に埋め込んだコネクタ C は FnCPolicy）。
// sam-connector-profiles.json は aws-sam-translator（Apache-2.0）の profiles.json から、種類の組ごとの権限と論理 ID からの参照だけを抜いたもの。
import { readFileSync } from 'node:fs';

const PROFILES = JSON.parse(readFileSync(new URL('./sam-connector-profiles.json', import.meta.url), 'utf8'));
const CONNECTOR = 'AWS::Serverless::Connector';
const SAM_TYPES = Object.freeze({
  'AWS::Serverless::Function': 'AWS::Lambda::Function',
  'AWS::Serverless::StateMachine': 'AWS::StepFunctions::StateMachine',
  'AWS::Serverless::Api': 'AWS::ApiGateway::RestApi',
  'AWS::Serverless::HttpApi': 'AWS::ApiGatewayV2::Api',
  'AWS::Serverless::SimpleTable': 'AWS::DynamoDB::Table',
});

const arr = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const VARIABLE = /%\{([\w.]+)\}/g;

/** 文字列の %{名前} を埋める。全体が変数なら値そのもの、一部なら Fn::Sub にする。値が無い変数は残す */
function fillText(text, values) {
  const whole = text.match(/^%\{([\w.]+)\}$/)?.[1];
  if (whole) return values[whole] ?? text;
  const names = [...text.matchAll(VARIABLE)].map(([, name]) => name).filter((name) => values[name] !== undefined);
  if (!names.length) return text;
  const variable = (name) => name.replace(/\W/g, '');
  const template = names.reduce((s, name) => s.replaceAll(`%{${name}}`, `\${${variable(name)}}`), text);
  return { 'Fn::Sub': [template, Object.fromEntries(names.map((name) => [variable(name), values[name]]))] };
}

function fill(node, values) {
  if (typeof node === 'string') return fillText(node, values);
  if (Array.isArray(node)) return node.map((item) => fill(item, values));
  return isMap(node) ? Object.fromEntries(Object.entries(node).map(([k, v]) => [k, fill(v, values)])) : node;
}

const unfilled = (tree) => /%\{[\w.]+\}/.test(JSON.stringify(tree));

/** 組み込み関数が指す論理 ID */
function logicalIdOf(value) {
  const getAtt = value?.['Fn::GetAtt'];
  return value?.Ref ?? (typeof getAtt === 'string' ? getAtt.split('.')[0] : getAtt?.[0]);
}

/** ルールが相手を呼ぶときのロール */
function eventsRuleRole(properties, other) {
  const target = arr(properties.Targets).find((t) => (other.Id !== undefined && logicalIdOf(t.Arn) === other.Id) || (other.Arn !== undefined && JSON.stringify(t.Arn) === JSON.stringify(other.Arn)));
  return target?.RoleArn;
}

function roleName(input, properties = {}, other = {}) {
  const role = typeof input === 'string' ? properties[input] : input?.Function ? eventsRuleRole(properties, other) : undefined;
  const id = logicalIdOf(role);
  return id ? { Ref: id } : undefined;
}

/** Source や Destination の指すリソース。読めなければ null */
function endpointOf(reference, resources, other) {
  if (!isMap(reference)) return null;
  if (reference.Id === undefined) return { ...reference, type: SAM_TYPES[reference.Type] ?? reference.Type };
  const resource = resources[reference.Id];
  if (!resource) return null;
  const { Inputs, Outputs = {} } = fill(PROFILES.CfnResourceProperties[resource.Type] ?? {}, { logicalId: reference.Id });
  return { type: resource.Type, Arn: Outputs.Arn, RoleName: roleName(Inputs?.Role, resource.Properties, other), QueueUrl: Outputs.Url, ResourceId: Outputs.Id, Name: Outputs.Name, Qualifier: reference.Qualifier ?? Outputs.Qualifier };
}

const variablesOf = (name, end) => Object.fromEntries(['Arn', 'ResourceId', 'Name', 'Qualifier'].map((field) => [`${name}.${field}`, end[field]]));

const documentOf = (categories) => ({ Version: '2012-10-17', Statement: categories.flatMap((c) => c.Statement) });

const BUILDERS = Object.freeze({
  AWS_IAM_ROLE_MANAGED_POLICY: (id, suffix, owner, categories) => [[`${id}Policy${suffix}`, { Type: 'AWS::IAM::ManagedPolicy', Properties: { PolicyDocument: documentOf(categories), Roles: [owner.RoleName] } }]],
  AWS_SQS_QUEUE_POLICY: (id, suffix, owner, categories) => [[`${id}QueuePolicy${suffix}`, { Type: 'AWS::SQS::QueuePolicy', Properties: { PolicyDocument: documentOf(categories), Queues: [owner.QueueUrl] } }]],
  AWS_SNS_TOPIC_POLICY: (id, suffix, owner, categories) => [[`${id}TopicPolicy${suffix}`, { Type: 'AWS::SNS::TopicPolicy', Properties: { PolicyDocument: documentOf(categories), Topics: [owner.Arn] } }]],
  AWS_LAMBDA_PERMISSION: (id, suffix, owner, categories, names) => categories.map((c, i) => [`${id}${names[i]}LambdaPermission${suffix}`, { Type: 'AWS::Lambda::Permission', Properties: { ...c, FunctionName: owner.Arn } }]),
});

const OWNER_FIELD = Object.freeze({ AWS_IAM_ROLE_MANAGED_POLICY: 'RoleName', AWS_SQS_QUEUE_POLICY: 'QueueUrl', AWS_SNS_TOPIC_POLICY: 'Arn', AWS_LAMBDA_PERMISSION: 'Arn' });

/** 1 つの Destination の権限のリソース。[論理 ID, リソース] の列。読めなければ null */
function connect(id, suffix, source, destination, permissions) {
  const profile = PROFILES.Permissions[source.type]?.[destination.type];
  if (!profile) return null;
  const owner = profile.SourcePolicy ? source : destination;
  const names = Object.keys(profile.AccessCategories).filter((name) => permissions.includes(name));
  if (!owner[OWNER_FIELD[profile.Type]] || !names.length || !permissions.every((name) => name in profile.AccessCategories)) return null;
  const values = { ...variablesOf('Source', source), ...variablesOf('Destination', destination) };
  const categories = names.map((name) => fill(profile.AccessCategories[name], values));
  return unfilled(categories) ? null : BUILDERS[profile.Type](id, suffix, owner, categories, names);
}

/** 1 つのコネクタの展開 */
function expandConnector(id, { Source, Destination, Permissions }, condition, resources, unread) {
  const destinations = arr(Destination);
  const generated = destinations.map((target, i) => {
    const source = endpointOf(Source, resources, target);
    const destination = endpointOf(target, resources, Source);
    return source && destination ? connect(id, Array.isArray(Destination) ? `Destination${i}` : '', source, destination, arr(Permissions)) : null;
  });
  if (!destinations.length || generated.includes(null)) unread.push(`SAM コネクタ ${id}`);
  generated.flatMap((list) => list ?? []).forEach(([logicalId, resource]) => {
    resources[logicalId] = { ...(condition ? { Condition: condition } : {}), ...resource };
  });
}

/** 埋め込みの Connectors は Source が書かれたリソースになる */
function embedded(id, { Properties = {} }) {
  const { SourceReference, ...rest } = Properties;
  return { ...rest, Source: { Id: id, ...SourceReference } };
}

export const hasConnectors = (entries) => entries.some(([, r]) => r?.Connectors);

/**
 * @param {Array<[string, object]>} entries 展開前のリソース
 * @param {object} resources 展開後のリソース。コネクタの権限を足す
 * @param {string[]} unread 読めなかった記述
 */
export function expandConnectors(entries, resources, unread) {
  entries.forEach(([id, r]) => {
    if (r?.Type === CONNECTOR) expandConnector(id, r.Properties ?? {}, r.Condition, resources, unread);
    Object.entries(isMap(r?.Connectors) ? r.Connectors : {}).forEach(([name, connector]) => {
      expandConnector(`${id}${name}`, embedded(id, connector), r.Condition, resources, unread);
    });
  });
}
