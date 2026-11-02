// 抽出（関係）: 正本の関係の形。どのクラウドの解釈でも同じ形で作る。

// 抽出の時点で推定したもの（plan では値が未確定で、ソースの文字列から読んだ）の規則の名前
export const EXTRACT_RULES = Object.freeze({
  policyInSource: 'policy-in-source', // ポリシーの Resource をソースの文字列から読んだ
  targetInSource: 'target-in-source', // 呼び出し先（ジョブの入力、ワークフローの定義）をソースの文字列から読んだ
  keyNameInAddress: 'key-name-in-address', // 値で決まらず、参照先のインスタンスをキー名の一致で絞った
  valueInAttribute: 'value-in-attribute', // locals や dynamic が読めず、属性の値に書かれた短い識別子で相手を決めた
  soleCandidate: 'sole-candidate', // locals が読めず、求める種類の候補が 1 つだけなので、それを指すと推定した
  nameWithoutOwner: 'name-without-owner', // 名前は一致したが、所属や種類までは読めない
  conditionUnread: 'condition-unread', // 作られる条件が読めないリソースに由来する
});

export function relation({ type, from, to, basis = 'declared', rule = null, detail = {}, evidence = [], key = '' }) {
  return { id: `${type}:${from}->${to}${key ? `@${key}` : ''}`, type, from, to, basis, ...(rule ? { rule } : {}), detail, evidence };
}

/** インターネットから届く経路の関係 */
export function internetRelations(accesses, internetId) {
  return accesses.map((a) => relation({ type: 'internet-access', from: internetId, to: a.target, basis: a.basis, rule: a.rule ?? (a.basis === 'inferred' ? EXTRACT_RULES.policyInSource : null), detail: { via: a.via, ports: a.ports }, evidence: a.evidence, key: a.evidence[0]?.address }));
}
