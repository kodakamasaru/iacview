import { UNKNOWN, valueAt } from '../../../model/extract/plan/plan.mjs';

const str = (v) => (typeof v === 'string' ? v : null);

// https://github.com/awsdocs/aws-secrets-manager-docs/blob/master/doc_source/auth-and-access_examples.md
const SECRET_SUFFIX = '??????';

const IDENTITY = Object.freeze({
  aws_s3_bucket: (v) => ({ service: 's3', parts: [v.bucket, v.bucket && `${v.bucket}/*`] }),
  aws_dynamodb_table: (v) => ({ service: 'dynamodb', parts: [v.name && `table/${v.name}`] }),
  aws_sqs_queue: (v) => ({ service: 'sqs', parts: [v.name] }),
  aws_sns_topic: (v) => ({ service: 'sns', parts: [v.name] }),
  aws_lambda_function: (v) => ({ service: 'lambda', parts: [v.function_name && `function:${v.function_name}`] }),
  aws_secretsmanager_secret: (v) => ({ service: 'secretsmanager', parts: [v.name && `secret:${v.name}-${SECRET_SUFFIX}`] }),
  aws_kinesis_stream: (v) => ({ service: 'kinesis', parts: [v.name && `stream/${v.name}`] }),
  aws_kinesis_firehose_delivery_stream: (v) => ({ service: 'firehose', parts: [v.name && `deliverystream/${v.name}`] }),
  aws_sfn_state_machine: (v) => ({ service: 'states', parts: [v.name && `stateMachine:${v.name}`] }),
  aws_cloudwatch_event_bus: (v) => ({ service: 'events', parts: [v.name && `event-bus/${v.name}`] }),
  aws_cloudwatch_event_rule: (v) => ({ service: 'events', parts: [v.name && `rule/${v.name}`] }),
  aws_ecr_repository: (v) => ({ service: 'ecr', parts: [v.name && `repository/${v.name}`] }),
  aws_codebuild_project: (v) => ({ service: 'codebuild', parts: [v.name && `project/${v.name}`] }),
  aws_db_instance: (v) => ({ service: 'rds', parts: [v.identifier && `db:${v.identifier}`], connectId: v.resource_id }),
  aws_rds_cluster: (v) => ({ service: 'rds', parts: [v.cluster_identifier && `cluster:${v.cluster_identifier}`], connectId: v.cluster_resource_id }),
  aws_ecs_service: (v) => ({ service: 'ecs', parts: [v.name && `service/*/${v.name}`] }),
  aws_ecs_task_definition: (v) => ({ service: 'ecs', parts: [v.family && `task-definition/${v.family}`, v.family && `task-definition/${v.family}:*`] }),
  aws_iam_role: (v) => ({ service: 'iam', parts: [v.name && `role/${v.name}`] }),
  aws_ssm_parameter: (v) => ({ service: 'ssm', parts: [v.name && `parameter${v.name.startsWith('/') ? '' : '/'}${v.name}`] }),
});

export function iamServiceOf(type) {
  return IDENTITY[type]?.({}).service ?? null;
}

function globToRegExp(glob) {
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`);
}

function parseArn(arn) {
  const parts = typeof arn === 'string' ? arn.split(':') : [];
  if (parts[0] !== 'arn' || parts.length < 6) return null;
  const resource = parts.slice(5).join(':');
  return { service: parts[2], resource: parts[2] === 'lambda' ? resource.replace(/^(function:[^:]+):.*$/, '$1') : resource };
}

function connectsTo(resourcePart, identity) {
  const id = str(identity.connectId);
  const pattern = resourcePart.match(/^dbuser:([^/]+)\//)?.[1];
  return Boolean(id && id !== UNKNOWN && pattern) && globToRegExp(pattern).test(id);
}

function arnMatches(arnPattern, resource) {
  const known = str(valueAt(resource, 'arn'));
  if (known && known !== UNKNOWN && globToRegExp(arnPattern).test(known)) return true;
  const parsed = parseArn(arnPattern);
  const identity = IDENTITY[resource.type]?.(resource.values ?? {});
  if (!parsed || !identity) return false;
  if (parsed.service === 'rds-db') return connectsTo(parsed.resource, identity);
  if (parsed.service !== identity.service) return false;
  const pattern = globToRegExp(parsed.resource);
  return identity.parts.filter(Boolean).some((part) => pattern.test(part) || globToRegExp(part).test(parsed.resource));
}

export function resourcesForArn(arnPattern, candidates) {
  if (arnPattern === '*' || !parseArn(arnPattern)) return [];
  return candidates.filter((r) => arnMatches(arnPattern, r)).map((r) => r.address);
}

function namesOf(r) {
  const v = r.values ?? {};
  return [v.name, v.bucket, v.function_name, v.identifier, v.cluster_identifier, v.url, v.id].map(str).filter(Boolean);
}

export function resourcesForValue(value, candidates) {
  if (typeof value !== 'string') return [];
  const byArn = value.startsWith('arn:') ? resourcesForArn(value, candidates) : [];
  const byName = candidates
    .filter((r) => namesOf(r).some((n) => n === value || (r.type === 'aws_sqs_queue' && value.endsWith(`/${n}`))))
    .map((r) => r.address);
  return [...new Set([...byArn, ...byName])];
}

const MIN_PATTERN_LITERAL = 4;

export function resourcesForPattern(pattern, candidates) {
  if (typeof pattern !== 'string' || pattern.replaceAll('*', '').length < MIN_PATTERN_LITERAL) return [];
  if (pattern.startsWith('arn:')) return resourcesForArn(pattern, candidates);
  if (!pattern.includes('*')) return resourcesForValue(pattern, candidates);
  const re = globToRegExp(pattern);
  return candidates.filter((r) => namesOf(r).some((n) => re.test(n))).map((r) => r.address);
}
