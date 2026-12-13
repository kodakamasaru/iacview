import { lookup } from '../facts/lookup.mjs';
import { applyConfig } from './config.mjs';
import { DEFAULT_RULES } from './rules.mjs';

export function evaluate(facts, config = {}, rules = DEFAULT_RULES) {
  const f = lookup(facts);
  const { rules: active, isIgnored } = applyConfig(rules, config);
  return active.flatMap((rule) => rule.check(f).map((finding) => ({ rule: rule.id, severity: rule.severity, ...finding }))).filter((finding) => !isIgnored(finding));
}

export const ruleList = () => DEFAULT_RULES.map(({ id, severity }) => ({ id, severity }));
