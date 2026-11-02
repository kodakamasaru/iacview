// 抽出（文字列の参照、AWS）: 文字列のどれを相手とみなすか。たどる仕組みは ../literals.mjs
//   ID   : 一意なので、どの属性でも解決する。適用済みのスタックの outputs は、別のスタックの plan ではこの文字列になる
//   ARN  : 一意なので、どの属性でも解決する（ワイルドカードは複数を指すので解決しない）
//   名前 : 偶然一致しうるので、相手の名前を書く属性（NAME_ATTRS）だけで解決する
//   別のスタックの相手は、ID と ARN の完全一致だけで解決する（exactTargets）。同じ名前は別の環境の別の実体
import { resourcesForArn, resourcesForValue } from './arn.mjs';
import { withLiteralRefs } from '../literals.mjs';
import { isNodeResource, isSupportedType, STRUCTURAL_TYPES } from './catalog.mjs';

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

// ARN の形をした値の中で、相手を別の形で指すもの
const LAMBDA_INVOKE_URI = /:lambda:path\/[^/]+\/functions\/(arn:[^/]+)\/invocations$/;
const ROLE_ARN = /^arn:aws[\w-]*:iam::\d*:role\/(?:.*\/)?([^/]+)$/;
const S3_DOMAIN = /^(.+)\.s3[.-]/;
// vpc-0abc...、subnet-0abc...、sg-0abc... など。名前とは偶然一致しない形だけを ID として比べる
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

/** 値が ID か ARN そのものである相手 */
function exactTargets(value, candidates) {
  const id = RESOURCE_ID.test(value);
  const arn = value.match(LAMBDA_INVOKE_URI)?.[1] ?? value;
  return candidates.filter((c) => (id && c.values.id === value) || (arn.startsWith('arn:') && c.values.arn === arn)).map((c) => c.address);
}

/** @param {Map<string, object>} index indexPlan() の結果 */
export const withAwsLiteralRefs = (index) => withLiteralRefs(index, { isSource: (r) => isSupportedType(r.type), isCandidate: (r) => isNodeResource(r) || STRUCTURAL_TYPES.has(r.type), nameAttrs: NAME_ATTRS, targetsOfValue, exactTargets });
