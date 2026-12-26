import { findingCounts } from './graph/graph.js';
import { h } from './dom.js';

export function findingMarks(ids, findings) {
  const { errors, warnings } = findingCounts(ids, findings);
  return [errors ? h('span', { class: 'finding-error' }, `✕ ${errors}`) : null, warnings ? h('span', { class: 'finding-warning' }, `▲ ${warnings}`) : null];
}
