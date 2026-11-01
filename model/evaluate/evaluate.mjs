// 評価器: 正本（facts）をルールにかけて、指摘（findings）を作る。
// 抽出器の出力だけを入力にし、図の形は知らない。表示器は findings を描くだけで、判定はしない。
// 評価は任意（findings が無くても図は作れる）で、ルールはプロジェクトごとに差し替えられる。
import { lookup } from '../facts/lookup.mjs';
import { applyConfig } from './config.mjs';
import { DEFAULT_RULES } from './rules.mjs';

/**
 * @param {{ resources: object[], relations: object[] }} facts 正本
 * @param {{ rules?: Record<string, string>, ignore?: Array<{ rule: string, target: string }> }} [config] config.mjs
 * @param {Array<{ id: string, severity: 'error' | 'warning', check: Function }>} [rules]
 * @returns {Array<{ rule: string, severity: 'error' | 'warning', target: string, message: string, evidence: object[] }>}
 */
export function evaluate(facts, config = {}, rules = DEFAULT_RULES) {
  const f = lookup(facts);
  const { rules: active, isIgnored } = applyConfig(rules, config);
  return active.flatMap((rule) => rule.check(f).map((finding) => ({ rule: rule.id, severity: rule.severity, ...finding }))).filter((finding) => !isIgnored(finding));
}
