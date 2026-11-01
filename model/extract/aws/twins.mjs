// 抽出（AWS）: データソースを、同じスタックで作っている本体のリソースに置き換える。
import { resourcesOfType } from '../plan.mjs';

// データソースで「同じスタックで作っているリソースの最新版」を引く書き方（GitHub Actions でデプロイするタスク定義など）。
// データソースの検索キー → 本体のリソースの名前の属性
const DATA_LOOKUP = Object.freeze({
  aws_ecs_task_definition: ['task_definition', 'family'],
  aws_batch_job_definition: ['name', 'name'],
});

/** アドレスのうち、データソースを同じ名前の本体のリソースに置き換える（見つからなければそのまま） */
export function withManagedTwins(addresses, index) {
  return [...new Set(addresses.flatMap((a) => {
    const r = index.get(a);
    const lookup = r?.mode === 'data' ? DATA_LOOKUP[r.type] : null;
    if (!lookup) return [a];
    const key = r.values?.[lookup[0]];
    const twins = resourcesOfType(index, r.type).filter((m) => typeof key === 'string' && m.values?.[lookup[1]] === key).map((m) => m.address);
    return twins.length ? twins : [a];
  }))];
}
