// 層をまたいで使う、線と確度の小さな道具。IaC やクラウドの知識は持たない。
export const INTERNET_ID = 'internet';

/** 名前の大半に共通する "photo-share-" のような接頭辞を落として、図のラベルを短くする */
export function commonPrefix(names) {
  const counts = names
    .flatMap((n) => [...n.matchAll(/-/g)].map((m) => n.slice(0, m.index + 1)))
    .reduce((acc, p) => acc.set(p, (acc.get(p) ?? 0) + 1), new Map());
  const threshold = names.length / 2;
  return [...counts.entries()]
    .filter(([, c]) => c > threshold)
    .map(([p]) => p)
    .sort((a, b) => b.length - a.length)[0] ?? '';
}

/**
 * 同じ向き・同じ種類のエッジを1本にまとめる。ラベルと根拠は結合する。
 * @param {Array<object>} edges
 */
export function mergeEdges(edges) {
  const merged = edges.reduce((acc, e) => {
    const id = `${e.kind}:${e.source}->${e.target}`;
    const prev = acc.get(id);
    const next = prev
      ? {
          ...prev,
          labels: [...new Set([...prev.labels, ...e.labels])],
          evidence: [...prev.evidence, ...e.evidence],
          actions: [...new Set([...prev.actions, ...e.actions])],
          inferred: prev.inferred && e.inferred,
          basis: strongerBasis(prev.basis, e.basis),
          via: [...new Set([...prev.via, ...e.via])],
        }
      : { ...e, id };
    return new Map(acc).set(id, next);
  }, new Map());
  return [...merged.values()].map(({ labels, ...e }) => ({ ...e, label: labels.join(', ') }));
}

// 確度。declared（書かれている）> resolved（決まった手順で解決した）> inferred（推定した）
const BASIS_RANK = Object.freeze({ declared: 0, resolved: 1, inferred: 2 });

/** 同じ線が別々の根拠から出てきたら、確かなほうに合わせる */
export function strongerBasis(a, b) {
  return BASIS_RANK[a] <= BASIS_RANK[b] ? a : b;
}

/** 2つの事実をつないで作った線は、不確かなほうに合わせる */
export function weakerBasis(a, b) {
  return BASIS_RANK[a] >= BASIS_RANK[b] ? a : b;
}

/**
 * エッジを作る小さなヘルパー（labels は mergeEdges でまとめる前の配列）
 *   basis    : 確度（declared / resolved / inferred）。inferred は basis から決める
 *   via      : 線の根拠になった正本の関係の id
 *   rule     : 推定した線を作った規則の名前
 */
export function edge({ source, target, kind, labels = [], basis = 'declared', via = [], rule = null, evidence = [], actions = [], bidirectional = false }) {
  return { source, target, kind, labels, inferred: basis === 'inferred', evidence, actions, bidirectional, basis, via, ...(rule ? { rule } : {}) };
}

const MAX_LABEL_ACTIONS = 3;

/**
 * 図の線に出すラベル。action が多いと図からはみ出すので、先頭の数件と残りの件数にする（全部は詳細パネルに出す）
 * 例: ["ecs:RunTask", "ecs:DescribeTasks", ...12件] -> "ecs:RunTask/DescribeTasks/StopTask ほか 9 件"
 */
export function actionLabel(actions) {
  if (actions.length <= MAX_LABEL_ACTIONS) return compactActions(actions);
  return `${compactActions(actions.slice(0, MAX_LABEL_ACTIONS))} ほか ${actions.length - MAX_LABEL_ACTIONS} 件`;
}

/** ["dynamodb:PutItem", "dynamodb:UpdateItem"] -> "dynamodb:PutItem/UpdateItem" */
export function compactActions(actions) {
  const byService = actions.reduce((acc, a) => {
    // 「サービス:操作」の形でない権限の名前（ロール名など）は、そのまま出す
    const [svc, op = a === '*' ? '*' : null] = a.split(':');
    return new Map(acc).set(svc, [...(acc.get(svc) ?? []), op]);
  }, new Map());
  return [...byService.entries()].map(([svc, ops]) => (ops.some(Boolean) ? `${svc}:${ops.join('/')}` : svc)).join(', ');
}
