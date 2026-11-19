// 抽出（参照）: コンピュートが設定の中で参照しているリソース（環境変数・コンテナ定義・パイプラインのステージ）
import { blocksOf, refsOf, refsOfType, resourcesOfType, allRefsOf, valueAt } from '../plan.mjs';
import { resourcesForValue } from './arn.mjs';
import { policyContext } from './policy.mjs';
import { isNodeResource } from './catalog.mjs';

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** 環境変数の「値」を集める（参照では繋がっていなくても、名前や ARN の文字列で突き合わせられる） */
function envValuesOf(resource, index) {
  if (resource.type === 'aws_lambda_function') return Object.values(resource.values.environment?.[0]?.variables ?? {});
  const td = index.get(refsOfType(resource.expressions.task_definition, index, 'aws_ecs_task_definition')[0]);
  const defs = td ? valueAt(td, 'container_definitions') : null;
  const parsed = typeof defs === 'string' ? parseJson(defs) ?? [] : [];
  return parsed.flatMap((c) => [...(c.environment ?? []).map((e) => e.value), ...(c.secrets ?? []).map((s) => s.valueFrom)]);
}

/** CodeBuild の環境変数は environment.environment_variable に1件ずつ入る */
function codeBuildEnvValues(resource) {
  return blocksOf(resource.values.environment?.[0]?.environment_variable).map((e) => e.value);
}

/** コンピュートが設定として「知っている」リソース（環境変数やコンテナ定義、パイプラインのステージで参照・記載しているもの） */
// 実行環境を表すデータソース（リージョン・アカウント ID など）。リソースへの依存ではないので参照に入れない
const ENVIRONMENT_DATA = new Set(['aws_region', 'aws_caller_identity', 'aws_partition', 'aws_availability_zones', 'aws_default_tags']);

// 本体ではなく付属物を参照しているときは、本体に付け替える（権限は本体に付くので、突き合わせられるようにする）
//   [付属物の種類, 本体を指す属性, 本体の種類]
const OWNER_OF = Object.freeze({
  aws_secretsmanager_secret_version: ['secret_id', 'aws_secretsmanager_secret'],
  aws_s3_bucket_policy: ['bucket', 'aws_s3_bucket'],
});

// 値に接続先（ホスト・エンドポイント）を入れて渡す付属物と、その値の属性。値の式が参照しているリソースにも、読んだ側がつなぐ
const CONNECTION_VALUE = Object.freeze({ aws_secretsmanager_secret_version: 'secret_string' });

/**
 * 参照先を、依存として意味のあるものにそろえる。
 *   - 実行環境のデータソースと IAM ロール（ロールを使うことは assume の関係として別に持つ）は外す
 *   - 付属物は本体に付け替える（本体が分からなければ外す）
 *   - 接続先を値に入れて渡す付属物（シークレットのホスト など）は、値の式が参照している図のリソースも足す
 */
function normalizeTarget(address, index) {
  const r = index.get(address);
  if (!r) return [];
  if (r.mode === 'data' && ENVIRONMENT_DATA.has(r.type)) return [];
  if (r.type === 'aws_iam_role') return [];
  const owner = OWNER_OF[r.type];
  if (!owner) return [address];
  // 値の参照も、直接の参照と同じくそろえる（ロールや実行環境のデータソースは外す）
  const connected = CONNECTION_VALUE[r.type] ? allRefsOf(r.expressions?.[CONNECTION_VALUE[r.type]], index).filter((a) => a !== address && isNodeResource(index.get(a))).flatMap((a) => normalizeTarget(a, index)) : [];
  return [...refsOfType(r.expressions?.[owner[0]], index, owner[1]).slice(0, 1), ...connected];
}

export function knownTargets(index, ctx = policyContext(index)) {
  const fromValues = (values) => values.flatMap((v) => resourcesForValue(v, ctx.candidates));
  const lambdas = resourcesOfType(index, 'aws_lambda_function').map((c) => ({
    compute: c.address,
    targets: [...allRefsOf(c.expressions.environment, index), ...fromValues(envValuesOf(c, index))],
    evidence: c.address,
  }));
  const ecs = resourcesOfType(index, 'aws_ecs_service').map((c) => {
    const td = refsOfType(c.expressions.task_definition, index, 'aws_ecs_task_definition')[0];
    return { compute: c.address, targets: [...(td ? refsOf(index.get(td).expressions.container_definitions, index) : []), ...fromValues(envValuesOf(c, index))], evidence: td ?? c.address };
  });
  const codebuild = resourcesOfType(index, 'aws_codebuild_project').map((c) => ({
    compute: c.address,
    targets: [...allRefsOf(c.expressions.environment, index), ...fromValues(codeBuildEnvValues(c))],
    evidence: c.address,
  }));
  const pipelines = resourcesOfType(index, 'aws_codepipeline').map((c) => ({
    compute: c.address,
    targets: allRefsOf(c.expressions, index),
    evidence: c.address,
  }));
  return [...lambdas, ...ecs, ...codebuild, ...pipelines].map((k) => ({
    ...k,
    targets: [...new Set(k.targets.flatMap((a) => normalizeTarget(a, index)))].filter((a) => a !== k.compute),
  }));
}
