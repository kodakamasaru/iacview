// 抽出（AWS の下ごしらえ）: 中間形の索引を、AWS の解釈で読みやすい形にそろえる。
import { refsOfType, resourcesOfType } from '../plan.mjs';
import { withManagedTwins } from './twins.mjs';
import { withAwsLiteralRefs } from './literals.mjs';

// 旧名・同じ形の別リソースは、同じ種類として扱う（aws_alb は aws_lb の旧名、デフォルトのルートテーブルも route の形は同じ）
export const TYPE_ALIASES = Object.freeze({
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

/**
 * ECS のタスク定義に「サービスが使っているか」を付ける。サービスが使うものはサービスの中身として扱い、
 * 使われていないもの（バッチ、マイグレーションなど Scheduler や Step Functions から単発で起動するタスク）だけを図のノードにする
 */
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

/** 種類の別名をそろえ、タスク定義の使われ方を付ける */
export const normalizeAws = (index) => withServiceUsage(withTypeAliases(index));

/** @param {Map<string, object>} index indexPlan() の結果 */
export const prepareAws = (index) => withAwsLiteralRefs(normalizeAws(index));
