import { resourcesForArn, resourcesForValue } from '../arn.mjs';
import { withLiteralRefs } from '../../../../model/extract/relations/literals.mjs';
import { isNodeResource, isSupportedType, STRUCTURAL_TYPES } from '../types/catalog.mjs';

const NAME_ATTRS = Object.freeze({
  aws_lambda_alias: ['function_name'],
  aws_lambda_event_source_mapping: ['function_name'],
  aws_lambda_permission: ['function_name'],
  aws_lambda_function_url: ['function_name'],
  aws_cloudwatch_event_target: ['rule'],
  aws_s3_bucket_notification: ['bucket'],
  aws_s3_bucket_policy: ['bucket'],
  aws_s3_bucket_acl: ['bucket'],
  aws_s3_bucket_public_access_block: ['bucket'],
  aws_sqs_queue_policy: ['queue_url'],
  aws_iam_role_policy: ['role'],
  aws_iam_role_policy_attachment: ['role'],
  aws_iam_user_policy: ['user'],
  aws_iam_user_policy_attachment: ['user'],
  aws_iam_group_policy: ['group'],
  aws_iam_group_policy_attachment: ['group'],
  aws_iam_instance_profile: ['role'],
  aws_ecs_service: ['task_definition'],
  aws_ecr_repository_policy: ['repository'],
  aws_kms_key_policy: ['key_id'],
  aws_secretsmanager_secret_policy: ['secret_arn'],
});

const LAMBDA_INVOKE_URI = /:lambda:path\/[^/]+\/functions\/(arn:[^/]+)\/invocations$/;
const ROLE_ARN = /^arn:aws[\w-]*:iam::\d*:role\/(?:.*\/)?([^/]+)$/;
const S3_DOMAIN = /^(.+)\.s3[.-]/;
const RESOURCE_ID = /^[a-z]+(?:-[a-z]+)*-[0-9a-f]{8,}$/;

function targetsOfValue(value, candidates, byName) {
  if (value.includes('*')) return [];
  const byId = RESOURCE_ID.test(value) ? candidates.filter((c) => c.values.id === value).map((c) => c.address) : [];
  if (byId.length) return byId;
  const nodes = candidates.filter(isNodeResource);
  const invoked = value.match(LAMBDA_INVOKE_URI)?.[1];
  if (invoked) return resourcesForArn(invoked, nodes);
  const role = value.match(ROLE_ARN)?.[1];
  if (role) return nodes.filter((c) => c.type === 'aws_iam_role' && c.values.name === role).map((c) => c.address);
  if (value.startsWith('arn:')) {
    const exact = nodes.filter((c) => c.values.arn === value).map((c) => c.address);
    return exact.length ? exact : resourcesForArn(value, nodes);
  }
  const bucket = value.match(S3_DOMAIN)?.[1];
  if (bucket) return nodes.filter((c) => c.type === 'aws_s3_bucket' && c.values.bucket === bucket).map((c) => c.address);
  return byName ? resourcesForValue(value, nodes) : [];
}

function exactTargets(value, candidates) {
  const id = RESOURCE_ID.test(value);
  const arn = value.match(LAMBDA_INVOKE_URI)?.[1] ?? value;
  return candidates.filter((c) => (id && c.values.id === value) || (arn.startsWith('arn:') && c.values.arn === arn)).map((c) => c.address);
}

export const withAwsLiteralRefs = (index) => withLiteralRefs(index, { isSource: (r) => isSupportedType(r.type), isCandidate: (r) => isNodeResource(r) || STRUCTURAL_TYPES.has(r.type), nameAttrs: NAME_ATTRS, targetsOfValue, exactTargets });
