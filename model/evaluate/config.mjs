// 評価の設定。ルールの重大度を変え、指摘を個別に外す。ファイルは読まない（読むのは入口の CLI）。
// どの IaC から来た正本でも同じ形で使う。ignore の target は正本のリソース ID で、形式を解釈せず完全一致で比べる。
//
// config = {
//   rules:  { [ruleId]: 'error' | 'warning' | 'off' },   書かないルールは既定の重大度
//   ignore: [{ rule: ruleId, target: resourceId }],
// }
const SEVERITIES = new Set(['error', 'warning', 'off']);
const CONFIG_KEYS = new Set(['rules', 'ignore']);

function validate({ rules = {}, ignore = [], ...others }, knownIds) {
  const unknownKey = Object.keys(others).find((key) => !CONFIG_KEYS.has(key));
  if (unknownKey) throw new Error(`設定に不明な項目: ${unknownKey}`);
  for (const [id, severity] of Object.entries(rules)) {
    if (!knownIds.has(id)) throw new Error(`設定に不明なルール: ${id}`);
    if (!SEVERITIES.has(severity)) throw new Error(`設定の重大度が不正: ${id}: ${severity}`);
  }
  for (const entry of ignore) {
    if (!knownIds.has(entry.rule)) throw new Error(`ignore に不明なルール: ${entry.rule}`);
    if (typeof entry.target !== 'string') throw new Error(`ignore の target が不正: ${entry.rule}`);
  }
}

/**
 * @param {Array<{ id: string, severity: string, check: Function }>} rules
 * @param {{ rules?: Record<string, string>, ignore?: Array<{ rule: string, target: string }> }} config
 * @returns {{ rules: object[], isIgnored: (finding: { rule: string, target: string }) => boolean }}
 */
export function applyConfig(rules, config) {
  validate(config, new Set(rules.map((rule) => rule.id)));
  const severities = config.rules ?? {};
  const ignored = new Set((config.ignore ?? []).map(({ rule, target }) => JSON.stringify([rule, target])));
  return {
    rules: rules.map((rule) => ({ ...rule, severity: severities[rule.id] ?? rule.severity })).filter((rule) => rule.severity !== 'off'),
    isIgnored: ({ rule, target }) => ignored.has(JSON.stringify([rule, target])),
  };
}
