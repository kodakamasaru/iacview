// 正本の値の呼び方。評価器の文言と表示器の線の両方が使うので、層をまたぐ置き場所に置く
import { isAllPorts } from './schema.mjs';

const MAX_LABEL_ACTIONS = 3;

/**
 * action が多いと読めないので、先頭の数件と残りの件数にする（全部は詳細パネルに出す）
 * 例: ["svc:Run", "svc:Describe", ...12件] -> "svc:Run/Describe/Stop ほか 9 件"
 */
export function actionLabel(actions) {
  if (actions.length <= MAX_LABEL_ACTIONS) return compactActions(actions);
  return `${compactActions(actions.slice(0, MAX_LABEL_ACTIONS))} ほか ${actions.length - MAX_LABEL_ACTIONS} 件`;
}

/** ["svc:Put", "svc:Update"] -> "svc:Put/Update" */
export function compactActions(actions) {
  const byService = actions.reduce((acc, a) => {
    // 「サービス:操作」の形でない権限の名前（ロール名など）は、そのまま出す
    const [svc, op = a === '*' ? '*' : null] = a.split(':');
    return new Map(acc).set(svc, [...(acc.get(svc) ?? []), op]);
  }, new Map());
  return [...byService.entries()].map(([svc, ops]) => (ops.some(Boolean) ? `${svc}:${ops.join('/')}` : svc)).join(', ');
}

/** tcp/443、tcp/8000-8080。すべてのプロトコルは allLabel */
export function portLabel(ports, allLabel = 'all') {
  if (isAllPorts(ports)) return allLabel;
  const { protocol, from, to } = ports;
  return from === to ? `${protocol}/${from}` : `${protocol}/${from}-${to}`;
}
