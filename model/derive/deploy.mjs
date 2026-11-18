// 導出（デプロイの視点）: 成果物が本番へ届く順（ビルド → イメージ → タスク定義 → 動くもの）。
import { INTERNET_ID } from '../schema.mjs';
import { edge, mergeEdges } from './edges.mjs';

/**
 * 線は、デプロイのためのものが始点の依存と、使う側 → 成果物の事実を逆向きにしたもの。
 * 実行するものがイメージの置き場所を読む依存はイメージの事実の言い換えなので描かない
 * @param {ReturnType<import('../facts/lookup.mjs').lookup>} f 正本の索引
 * @param {{ edges: object[] }} data 依存の視点
 * @param {Set<string>} shownIds 図に出すリソース
 */
export function buildDeployView(f, data, shownIds) {
  const isDelivery = (id) => f.roleOf(id) === 'delivery';
  const repos = new Set(f.relations('uses-image').map((r) => r.to));
  const dependencies = data.edges.filter((e) => e.source !== INTERNET_ID && (isDelivery(e.source) || (isDelivery(e.target) && !repos.has(e.target))));
  const artifact = (r, label) => edge({ source: r.to, target: r.from, kind: 'deploy', labels: [label], basis: r.basis, via: [r.id], evidence: r.evidence });
  const artifacts = mergeEdges([...f.relations('uses-image').map((r) => artifact(r, 'イメージ')), ...f.relations('uses-task-definition').map((r) => artifact(r, 'タスク定義'))]);
  const edges = [...dependencies, ...artifacts].filter((e) => shownIds.has(e.source) && shownIds.has(e.target));
  return { nodes: [...new Set([...[...shownIds].filter(isDelivery), ...edges.flatMap((e) => [e.source, e.target])])], parents: {}, edges };
}
