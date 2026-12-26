import { blocksOf, refsOf, refsOfType, resourcesOfType, allRefsOf, valueAt } from '../../../../model/extract/plan/plan.mjs';
import { resourcesForValue } from '../arn.mjs';
import { policyContext } from '../permissions/policy.mjs';
import { isNodeResource } from '../types/catalog.mjs';

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function envValuesOf(resource, index) {
  if (resource.type === 'aws_lambda_function') return Object.values(resource.values.environment?.[0]?.variables ?? {});
  const td = index.get(refsOfType(resource.expressions.task_definition, index, 'aws_ecs_task_definition')[0]);
  const defs = td ? valueAt(td, 'container_definitions') : null;
  const parsed = typeof defs === 'string' ? parseJson(defs) ?? [] : [];
  return parsed.flatMap((c) => [...(c.environment ?? []).map((e) => e.value), ...(c.secrets ?? []).map((s) => s.valueFrom)]);
}

function codeBuildEnvValues(resource) {
  return blocksOf(resource.values.environment?.[0]?.environment_variable).map((e) => e.value);
}

const ENVIRONMENT_DATA = new Set(['aws_region', 'aws_caller_identity', 'aws_partition', 'aws_availability_zones', 'aws_default_tags']);

const OWNER_OF = Object.freeze({
  aws_secretsmanager_secret_version: { ownerAttr: 'secret_id', ownerType: 'aws_secretsmanager_secret' },
  aws_s3_bucket_policy: { ownerAttr: 'bucket', ownerType: 'aws_s3_bucket' },
});

const CONNECTION_VALUE = Object.freeze({ aws_secretsmanager_secret_version: 'secret_string' });

function normalizeTarget(address, index) {
  const r = index.get(address);
  if (!r) return [];
  if (r.mode === 'data' && ENVIRONMENT_DATA.has(r.type)) return [];
  if (r.type === 'aws_iam_role') return [];
  const owner = OWNER_OF[r.type];
  if (!owner) return [address];
  const connected = CONNECTION_VALUE[r.type] ? allRefsOf(r.expressions?.[CONNECTION_VALUE[r.type]], index).filter((a) => a !== address && isNodeResource(index.get(a))).flatMap((a) => normalizeTarget(a, index)) : [];
  return [...refsOfType(r.expressions?.[owner.ownerAttr], index, owner.ownerType).slice(0, 1), ...connected];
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
