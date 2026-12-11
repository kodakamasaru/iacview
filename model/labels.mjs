import { isAllPorts } from './schema.mjs';

const MAX_LABEL_ACTIONS = 3;

export function actionLabel(actions) {
  if (actions.length <= MAX_LABEL_ACTIONS) return compactActions(actions);
  return `${compactActions(actions.slice(0, MAX_LABEL_ACTIONS))} ほか ${actions.length - MAX_LABEL_ACTIONS} 件`;
}

export function compactActions(actions) {
  const byService = actions.reduce((acc, a) => {
    const [svc, op = a === '*' ? '*' : null] = a.split(':');
    return new Map(acc).set(svc, [...(acc.get(svc) ?? []), op]);
  }, new Map());
  return [...byService.entries()].map(([svc, ops]) => (ops.some(Boolean) ? `${svc}:${ops.join('/')}` : svc)).join(', ');
}

export function portLabel(ports, allLabel = 'all') {
  if (isAllPorts(ports)) return allLabel;
  const { protocol, from, to } = ports;
  return from === to ? `${protocol}/${from}` : `${protocol}/${from}-${to}`;
}
