import { basename, dirname, resolve } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { maskText } from '../../model/extract/config.mjs';
import { sensitiveStrings } from '../../model/extract/secrets/sensitive.mjs';
import { toPlan } from '../intermediate.mjs';
import { arr, defined, toResource } from './resources/attributes.mjs';
import { conditionValue, deployedExpr, evaluate, Expr, knownExpr, NO_VALUE, plain, secretly, summarize, UNKNOWN_PART, unknownExpr } from './intrinsics.mjs';
import { policyAttribute } from './resources/policies.mjs';
import { RESOURCES, shapeResource } from './resources/resources.mjs';
import { expandSam } from './sam/sam.mjs';
import { isSensitive } from './resources/attributes.mjs';
import { isTemplate, maskNamedValues, parseTemplate, writtenForms } from './template.mjs';
import { isResource, LAMBDA_ALIAS, LAMBDA_VERSION, snake, terraformType } from './resources/types.mjs';

const NAME_PROPERTY = Object.freeze({
  'AWS::Athena::WorkGroup': 'Name',
  'AWS::CodeBuild::Project': 'Name',
  'AWS::CodePipeline::Pipeline': 'Name',
  'AWS::DynamoDB::Table': 'TableName',
  'AWS::ECR::Repository': 'RepositoryName',
  'AWS::ECS::Cluster': 'ClusterName',
  'AWS::EKS::Cluster': 'Name',
  'AWS::ElastiCache::CacheCluster': 'ClusterName',
  'AWS::ElastiCache::ReplicationGroup': 'ReplicationGroupId',
  'AWS::ElastiCache::SubnetGroup': 'CacheSubnetGroupName',
  'AWS::Events::EventBus': 'Name',
  'AWS::Events::Rule': 'Name',
  'AWS::Glue::Crawler': 'Name',
  'AWS::Glue::Job': 'Name',
  'AWS::IAM::InstanceProfile': 'InstanceProfileName',
  'AWS::IAM::Role': 'RoleName',
  'AWS::Kinesis::Stream': 'Name',
  'AWS::KinesisFirehose::DeliveryStream': 'DeliveryStreamName',
  'AWS::Lambda::Function': 'FunctionName',
  'AWS::Logs::LogGroup': 'LogGroupName',
  'AWS::OpenSearchService::Domain': 'DomainName',
  'AWS::RDS::DBCluster': 'DBClusterIdentifier',
  'AWS::RDS::DBInstance': 'DBInstanceIdentifier',
  'AWS::RDS::DBProxy': 'DBProxyName',
  'AWS::RDS::DBSubnetGroup': 'DBSubnetGroupName',
  'AWS::Redshift::Cluster': 'ClusterIdentifier',
  'AWS::Redshift::ClusterSubnetGroup': 'ClusterSubnetGroupName',
  'AWS::S3::Bucket': 'BucketName',
  'AWS::SSM::Parameter': 'Name',
});

const PSEUDO = Object.freeze({ 'AWS::Partition': 'aws', 'AWS::URLSuffix': 'amazonaws.com' });
const SSM_PARAMETER = /^AWS::SSM::Parameter::Value</;
const LIST_PARAMETER = /^(List<|CommaDelimitedList|AWS::SSM::Parameter::Value<List<)/;
const NESTED_STACK = 'AWS::CloudFormation::Stack';
const SAM_APPLICATION = 'AWS::Serverless::Application';
const READABLE_TRANSFORMS = new Set(['AWS::Serverless-2016-10-31', 'AWS::LanguageExtensions', 'AWS::CodeDeployBlueGreen']);
const FUNCTION_QUALIFIERS = new Set([LAMBDA_VERSION, LAMBDA_ALIAS]);

class World {
  stacks = [];
  unread = [];
  region;
  resolving = new Set();

  importValue(name) {
    if (this.resolving.has(name)) return unknownExpr();
    this.resolving.add(name);
    const exported = this.stacks.flatMap((stack) => stack.exports());
    this.resolving.delete(name);
    const exact = exported.find((e) => summarize(e.name).known && plain(e.name) === name);
    if (exact) return exact.value();
    const partial = exported.filter((e) => partlyNamed(e.name, name));
    if (partial.length !== 1) return unknownExpr();
    const value = partial[0].value();
    return value instanceof Expr ? new Expr({ ...value, inferred: true }) : unknownExpr();
  }

  providerKey(region) {
    return region === this.region ? 'aws' : `aws.${region}`;
  }
}

const roleArnNamingOnlyAccount = (account) => `arn:aws:iam::${account}:role/stack`;

function providerOperating(region, account) {
  const assumeRole = account ? { assume_role: [{ role_arn: { constant_value: roleArnNamingOnlyAccount(account) } }] } : {};
  return { name: 'aws', expressions: { region: { constant_value: region }, ...assumeRole } };
}

function partlyNamed(exported, name) {
  const { known } = summarize(exported);
  const pieces = String(plain(exported)).split(UNKNOWN_PART);
  if (known || !/[A-Za-z0-9]/.test(pieces.join(''))) return false;
  const pattern = pieces.map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.+');
  return new RegExp(`^${pattern}$`).test(name);
}

class Stack {
  constructor({ world, name, file, parsed, overrides = {}, region, account, stackName, version, conditional = false }) {
    world.region ??= region;
    const { template, unread } = expandSam(parsed.template, dirname(file));
    world.unread.push(...[...parsed.unread, ...unread].map((item) => `${name}: ${item}`));
    Object.assign(this, { world, name, file, template, overrides, region, account, stackName, version, conditional, sources: parsed.sources, mappings: template.Mappings, prefix: '', memo: new Map(), computing: new Set(), children: new Map() });
    world.stacks.push(this);
    const transforms = [...arr(template.Transform), ...(template.Resources?.['Fn::Transform'] ? [template.Resources['Fn::Transform']] : [])];
    transforms.filter((t) => typeof t !== 'string' || !READABLE_TRANSFORMS.has(t)).forEach((t) => world.unread.push(`${name}: Transform ${typeof t === 'string' ? t : (t?.Name ?? '')}`.trim()));
  }

  once(key, compute, onCycle) {
    if (this.computing.has(key)) {
      this.world.unread.push(`${this.name}: 循環 ${key}`);
      return onCycle;
    }
    if (!this.memo.has(key)) {
      this.computing.add(key);
      this.memo.set(key, compute());
      this.computing.delete(key);
    }
    return this.memo.get(key);
  }

  get resources() {
    return this.once('resources', () => Object.fromEntries(Object.entries(this.template.Resources ?? {}).filter(([, r]) => typeof r?.Type === 'string' && (!r.Condition || this.condition(r.Condition) !== false))), {});
  }

  hasParameter(name) {
    return name in (this.template.Parameters ?? {});
  }

  parameter(name) {
    return this.once(`parameter:${name}`, () => {
      const spec = this.template.Parameters[name] ?? {};
      const value = this.parameterValue(name, spec);
      return String(spec.NoEcho).toLowerCase() === 'true' ? secretly(value) : value;
    }, unknownExpr());
  }

  parameterValue(name, spec) {
    if (SSM_PARAMETER.test(spec.Type ?? '')) return unknownExpr();
    const value = name in this.overrides ? this.overrides[name]() : spec.Default;
    if (value === undefined) return unknownExpr();
    return LIST_PARAMETER.test(spec.Type ?? '') && typeof value === 'string' ? value.split(',').map((v) => v.trim()) : value;
  }

  condition(name) {
    if (typeof name !== 'string') return conditionValue(name, this);
    return this.once(`condition:${name}`, () => (name in (this.template.Conditions ?? {}) ? conditionValue(this.template.Conditions[name], this) : null), null);
  }

  pseudo(name) {
    if (name === 'AWS::NoValue') return NO_VALUE;
    if (name in PSEUDO) return PSEUDO[name];
    if (name === 'AWS::Region') return this.region ?? deployedExpr();
    if (name === 'AWS::AccountId') return this.account ?? deployedExpr();
    if (name === 'AWS::StackName' && this.stackName) return this.stackName;
    return unknownExpr();
  }

  properties(id) {
    return this.once(`properties:${id}`, () => evaluate(this.resources[id].Properties ?? {}, this), {});
  }

  typeOf(id) {
    const r = this.resources[id];
    return terraformType(r.Type, r.Properties);
  }

  address(id) {
    return `${this.prefix}${this.typeOf(id)}.${id}`;
  }

  nameOf(id) {
    const property = NAME_PROPERTY[this.resources[id].Type];
    return property ? this.properties(id)[property] : undefined;
  }

  functionOf(id) {
    return this.properties(id).FunctionName ?? unknownExpr();
  }

  reference(id, attr = 'id') {
    if (!this.resources[id]) return unknownExpr();
    if (FUNCTION_QUALIFIERS.has(this.resources[id].Type)) return this.functionOf(id);
    const refs = [`${this.address(id)}.${attr}`];
    const name = this.nameOf(id);
    if (name === undefined) return unknownExpr(refs);
    if (name instanceof Expr) return new Expr({ ...name, refs: [...refs, ...name.refs], open: false });
    return typeof name === 'string' ? knownExpr(name, refs) : unknownExpr(refs);
  }

  attribute(id, attr) {
    if (!this.resources[id]) return unknownExpr();
    if (FUNCTION_QUALIFIERS.has(this.resources[id].Type)) return this.functionOf(id);
    const child = this.children.get(id);
    if (child && attr.startsWith('Outputs.')) return child.output(attr.slice('Outputs.'.length));
    return unknownExpr([`${this.address(id)}.${snake(attr)}`]);
  }

  output(name) {
    const spec = this.template.Outputs?.[name];
    return spec ? this.once(`output:${name}`, () => evaluate(spec.Value, this), unknownExpr()) : unknownExpr();
  }

  importValue(name) {
    return this.world.importValue(name);
  }

  exports() {
    return Object.entries(this.template.Outputs ?? {}).filter(([, spec]) => spec.Export).map(([output, spec]) => ({ name: evaluate(spec.Export.Name, this), value: () => this.output(output) }));
  }

  loadChildren(ancestors = [resolve(this.file)]) {
    Object.entries(this.resources).forEach(([id, r]) => {
      if (r.Type !== NESTED_STACK && r.Type !== SAM_APPLICATION) return;
      const url = r.Metadata?.['aws:asset:path'] ?? r.Properties?.TemplateURL ?? r.Properties?.Location;
      const path = typeof url === 'string' && !/^(https?|s3):/.test(url) ? resolve(dirname(this.file), url) : null;
      const parsed = path && existsSync(path) && !ancestors.includes(path) ? parseTemplate(readFileSync(path, 'utf8')) : null;
      if (!parsed || !isTemplate(parsed.template)) {
        this.world.unread.push(`${this.name}/${id}`);
        return;
      }
      const parameters = r.Properties?.Parameters ?? {};
      const overrides = Object.fromEntries(Object.keys(parameters).map((key) => [key, () => evaluate(parameters[key], this)]));
      const child = new Stack({ world: this.world, name: moduleName(`${this.name}-${id}`), file: path, parsed, overrides, region: this.region, account: this.account, conditional: this.isConditional(r) });
      this.children.set(id, child);
      child.loadChildren([...ancestors, path]);
    });
  }

  isConditional(r) {
    return this.conditional || (r.Condition != null && this.condition(r.Condition) === null);
  }

  convert() {
    const output = [];
    const providerKey = this.region ? this.world.providerKey(this.region) : undefined;
    Object.entries(this.resources).filter(([id, r]) => isResource(r.Type) && !this.children.has(id)).forEach(([id, r]) => {
      const common = { providerKey, ...(this.isConditional(r) ? { conditional: true } : {}) };
      const add = (data) => output.push({ ...data, ...common });
      const emit = (type, name, attrs) => output.push({ type, name, attrs: defined(attrs), ...common });
      const context = {
        id,
        emit,
        self: (attr) => this.reference(id, attr),
        policy: (doc, name) => policyAttribute(doc, name, (data) => {
          add(data);
          return `${this.prefix}data.${data.type}.${data.name}`;
        }),
        emitted: (type, name) => unknownExpr([`${this.prefix}${type}.${name}.id`]),
        unread: (item) => this.world.unread.push(`${this.name}: ${item}`),
        zoneNamed: (name) => this.zoneNamed(name),
      };
      const properties = this.properties(id);
      const attrs = shapeResource(r.Type, properties, context);
      if (attrs) emit(this.typeOf(id), id, attrs);
    });
    return foldGatewayAttachments(output).map((r) => (r.attrs ? toResource(r) : r));
  }

  zoneNamed(name) {
    if (typeof name !== 'string') return undefined;
    const bare = (text) => text.replace(/\.$/, '');
    const id = Object.keys(this.resources).find((key) => this.resources[key].Type === 'AWS::Route53::HostedZone' && bare(String(plain(this.properties(key).Name))) === bare(name));
    return id ? this.reference(id) : undefined;
  }

  toStack() {
    const providers = this.region ? { [this.world.providerKey(this.region)]: providerOperating(this.region, this.account) } : {};
    const resources = this.convert();
    const plan = toPlan({ resources: resources.map((r) => withLocalRefs(r, this.prefix)), generatedFrom: 'cloudformation', version: this.version ?? this.template.AWSTemplateFormatVersion, providers });
    const secrets = sensitiveStrings(plan);
    const attrOf = (name, key) => RESOURCES[this.template.Resources?.[name]?.Type]?.rename?.[key] ?? snake(key);
    const maskedCode = (code, type, name) => maskText(maskNamedValues(code, (key) => isSensitive(type, attrOf(name, key))), [...writtenForms(code, secrets), ...secrets]);
    const sourceOf = (r) => ({ file: basename(this.file), ...this.sources[r.name], code: maskedCode(this.sources[r.name].code, r.type, r.name) });
    const sources = Object.fromEntries(resources.filter((r) => this.sources[r.name] && r.mode !== 'data').map((r) => [`${r.type}.${r.name}`, sourceOf(r)]));
    return { name: this.name, plan, sources };
  }
}

function foldGatewayAttachments(resources) {
  const attachments = resources.filter((r) => r.type === 'aws_internet_gateway_attachment');
  const folded = new Set(attachments.filter((a) => {
    const target = summarize(a.attrs.internet_gateway_id).refs[0]?.split('.').slice(-3, -1).join('.');
    const gateway = resources.find((r) => `${r.type}.${r.name}` === target);
    if (gateway) gateway.attrs = { ...gateway.attrs, vpc_id: a.attrs.vpc_id };
    return gateway;
  }));
  return resources.filter((r) => !folded.has(r));
}

function localLeaf(leaf, prefix) {
  const refs = leaf.references;
  if (refs.every((r) => r.startsWith(prefix) && !(prefix === '' && r.startsWith('module.')))) return { ...leaf, references: refs.map((r) => r.slice(prefix.length)) };
  const { references, ...rest } = leaf;
  return { ...rest, resolved: [...new Set(references.map((r) => r.slice(0, r.lastIndexOf('.'))))] };
}

function withLocalExpressions(expression, prefix) {
  if (Array.isArray(expression)) return expression.map((e) => withLocalExpressions(e, prefix));
  if (expression == null || typeof expression !== 'object') return expression;
  if (Array.isArray(expression.references)) return localLeaf(expression, prefix);
  return Object.fromEntries(Object.entries(expression).map(([k, v]) => [k, k === 'constant_value' ? v : withLocalExpressions(v, prefix)]));
}

const withLocalRefs = (resource, prefix) => ({ ...resource, expressions: withLocalExpressions(resource.expressions, prefix) });

const moduleName = (name) => name.replace(/[^\w-]/g, '-');

export function buildStacks(inputs) {
  const world = new World();
  inputs.map((input) => new Stack({ ...input, name: moduleName(input.name), world })).forEach((stack) => stack.loadChildren());
  const multiple = world.stacks.length > 1;
  world.stacks.forEach((stack) => {
    stack.prefix = multiple ? `module.${stack.name}.` : '';
    stack.memo.clear();
  });
  return { stacks: world.stacks.map((stack) => stack.toStack()), unread: [...new Set(world.unread)] };
}
