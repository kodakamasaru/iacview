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

export function applyConfig(rules, config) {
  validate(config, new Set(rules.map((rule) => rule.id)));
  const severities = config.rules ?? {};
  const ignored = new Set((config.ignore ?? []).map(({ rule, target }) => JSON.stringify([rule, target])));
  return {
    rules: rules.map((rule) => ({ ...rule, severity: severities[rule.id] ?? rule.severity })).filter((rule) => rule.severity !== 'off'),
    isIgnored: ({ rule, target }) => ignored.has(JSON.stringify([rule, target])),
  };
}
