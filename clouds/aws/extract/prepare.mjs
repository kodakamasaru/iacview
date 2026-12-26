import { refsOfType, resourcesOfType } from '../../../model/extract/plan/plan.mjs';
import { withManagedTwins } from './twins.mjs';
import { withAwsLiteralRefs } from './connections/literals.mjs';

const TYPE_ALIASES = Object.freeze({
  aws_alb: 'aws_lb',
  aws_alb_listener: 'aws_lb_listener',
  aws_alb_listener_rule: 'aws_lb_listener_rule',
  aws_alb_target_group: 'aws_lb_target_group',
  aws_alb_target_group_attachment: 'aws_lb_target_group_attachment',
  aws_default_route_table: 'aws_route_table',
});
function withTypeAliases(index) {
  return new Map([...index.entries()].map(([address, r]) => [address, TYPE_ALIASES[r.type] ? Object.freeze({ ...r, type: TYPE_ALIASES[r.type] }) : r]));
}

function withServiceUsage(index) {
  const used = new Set(
    resourcesOfType(index, 'aws_ecs_service').flatMap((svc) => withManagedTwins(refsOfType(svc.expressions.task_definition, index, 'aws_ecs_task_definition'), index)),
  );
  return new Map(
    [...index.entries()].map(([address, r]) =>
      r.type === 'aws_ecs_task_definition' && r.mode === 'managed' ? [address, Object.freeze({ ...r, usedByService: used.has(address) })] : [address, r],
    ),
  );
}

const normalizeAws = (index) => withServiceUsage(withTypeAliases(index));

function withTargetsOf(expr, targets) {
  if (Array.isArray(expr)) return expr.map((e) => withTargetsOf(e, targets));
  if (expr == null || typeof expr !== 'object') return expr;
  return Object.fromEntries(Object.entries(expr).map(([k, v]) => [k, k === 'resolved' ? [...new Set(v.flatMap((a) => [a, ...(targets.get(a) ?? [])]))] : withTargetsOf(v, targets)]));
}

function withLambdaAliases(index) {
  const aliases = resourcesOfType(index, 'aws_lambda_alias');
  if (!aliases.length) return index;
  const targets = new Map(aliases.map((a) => [a.address, refsOfType(a.expressions.function_name, index, 'aws_lambda_function')]));
  return new Map([...index.entries()].map(([address, r]) => [address, Object.freeze({ ...r, expressions: withTargetsOf(r.expressions, targets) })]));
}

export const prepareAws = (index) => withLambdaAliases(withAwsLiteralRefs(normalizeAws(index)));
