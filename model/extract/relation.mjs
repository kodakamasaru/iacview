export const EXTRACT_RULES = Object.freeze({
  policyInSource: 'policy-in-source',
  targetInSource: 'target-in-source',
  keyNameInAddress: 'key-name-in-address',
  valueInAttribute: 'value-in-attribute',
  soleCandidate: 'sole-candidate',
  nameWithoutOwner: 'name-without-owner',
  conditionUnread: 'condition-unread',
});

export const ID_ARROW = '->';

export function relation({ type, from, to, basis = 'declared', rule = null, detail = {}, evidence = [], key = '' }) {
  return { id: `${type}:${from}${ID_ARROW}${to}${key ? `@${key}` : ''}`, type, from, to, basis, ...(rule ? { rule } : {}), detail, evidence };
}

export function internetRelations(accesses, internetId) {
  return accesses.map((a) => relation({ type: 'internet-access', from: internetId, to: a.target, basis: a.basis, rule: a.rule ?? (a.basis === 'inferred' ? EXTRACT_RULES.policyInSource : null), detail: { via: a.via, ports: a.ports }, evidence: a.evidence, key: a.evidence[0]?.address }));
}
