// 抽出（文字列の参照、AWS）: 文字列のどれを相手とみなすか。たどる仕組みは ../literals.mjs
//   ARN  : 一意なので、どの属性でも解決する（ワイルドカードは複数を指すので解決しない）
//   名前 : 偶然一致しうるので、相手の名前を書く属性（NAME_ATTRS）だけで解決する
import { resourcesForArn, resourcesForValue } from '../arn.mjs';
import { withLiteralRefs } from '../literals.mjs';
import { isNodeResource } from './catalog.mjs';

const NAME_ATTRS = Object.freeze({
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
  aws_iam_instance_profile: ['role'],
  aws_ecs_service: ['task_definition'],
});

// ARN の形をした値の中で、相手を別の形で指すもの
const LAMBDA_INVOKE_URI = /:lambda:path\/[^/]+\/functions\/(arn:[^/]+)\/invocations$/;
const ROLE_ARN = /^arn:aws[\w-]*:iam::\d*:role\/(?:.*\/)?([^/]+)$/;
const S3_DOMAIN = /^(.+)\.s3[.-]/;

function targetsOfValue(value, candidates, byName) {
  if (value.includes('*')) return [];
  const invoked = value.match(LAMBDA_INVOKE_URI)?.[1];
  if (invoked) return resourcesForArn(invoked, candidates);
  const role = value.match(ROLE_ARN)?.[1];
  if (role) return candidates.filter((c) => c.type === 'aws_iam_role' && c.values.name === role).map((c) => c.address);
  if (value.startsWith('arn:')) return resourcesForArn(value, candidates);
  const bucket = value.match(S3_DOMAIN)?.[1];
  if (bucket) return candidates.filter((c) => c.type === 'aws_s3_bucket' && c.values.bucket === bucket).map((c) => c.address);
  return byName ? resourcesForValue(value, candidates) : [];
}

/** @param {Map<string, object>} index indexPlan() の結果 */
export const withAwsLiteralRefs = (index) => withLiteralRefs(index, { isCandidate: isNodeResource, nameAttrs: NAME_ATTRS, targetsOfValue });
