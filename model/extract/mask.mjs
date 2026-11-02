// 正本の出口で sensitive の文字列を伏せる。経路によらず残らないよう、まず全部の値を伏せて、語彙の位置だけを元に戻す。
// 語彙は後段が値を比べて分岐する言葉で、plan の値ではない。属性の中に同じ名前のキーがあっても（attrs.role など）値として伏せる。
//   アドレス : コードの名前で、関係のつなぎ目なので変えない
//   端点     : any:*、インターネット、全アドレスの CIDR は語彙。cidr:、principal:、external:、preset: は語彙を残して値だけ伏せる
import { INTERNET_ID } from '../common.mjs';
import { maskText } from './config.mjs';

const RESOURCE_VOCABULARY = Object.freeze(['type', 'service', 'role', 'variant', 'exposure']);
const RELATION_VOCABULARY = Object.freeze(['type', 'basis', 'rule']);
const DETAIL_VOCABULARY = Object.freeze(['scope', 'services', 'access', 'known', 'rule', 'ports']);
// via は経路ではアドレス、公開の経路では語彙
const VIA_WORDS = new Set(['network', 'policy', 'acl', 'endpoint']);
const WORD_ENDPOINTS = new Set(['any:*', 'cidr:0.0.0.0/0', 'cidr:::/0']);
const WORD_CIDRS = new Set(['0.0.0.0/0', '::/0']);
const VALUE_ENDPOINT = /^(cidr|principal|external|preset):(.*)$/s;
const ACTION = /^(?:\*|[\w-]+:[\w*-]+)$/;

const pick = (object, keys) => Object.fromEntries(keys.filter((k) => object?.[k] !== undefined).map((k) => [k, object[k]]));

/**
 * @param {object} facts
 * @param {string[]} secrets
 * @param {Set<string>} addresses インスタンスとブロックのアドレス
 * @returns {object}
 */
export function maskFacts(facts, secrets, addresses) {
  const text = (value) => (addresses.has(value) ? value : maskText(value, secrets));
  const deep = (value) => {
    if (typeof value === 'string') return text(value);
    if (Array.isArray(value)) return value.map(deep);
    if (value == null || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, deep(v)]));
  };
  const endpoint = (id) => {
    if (id === INTERNET_ID || WORD_ENDPOINTS.has(id)) return id;
    const [, kind, value] = id.match(VALUE_ENDPOINT) ?? [];
    return kind ? `${kind}:${maskText(value, secrets)}` : text(id);
  };
  const detailOf = (r) => ({
    ...deep(r.detail),
    ...pick(r.detail, DETAIL_VOCABULARY),
    ...(VIA_WORDS.has(r.detail?.via) ? { via: r.detail.via } : {}),
    ...(WORD_CIDRS.has(r.detail?.cidr) ? { cidr: r.detail.cidr } : {}),
    ...(Array.isArray(r.detail?.actions) ? { actions: r.detail.actions.map((action) => (ACTION.test(action) ? action : text(action))) } : {}),
  });
  return {
    ...deep(facts),
    schema: facts.schema,
    meta: { ...deep(facts.meta), accounts: Object.fromEntries(Object.entries(facts.meta.accounts).map(([k, v]) => [maskText(k, secrets), deep(v)])) },
    resources: facts.resources.map((r) => ({ ...deep(r), ...pick(r, RESOURCE_VOCABULARY) })),
    relations: facts.relations.map((r) => ({ ...deep(r), ...pick(r, RELATION_VOCABULARY), from: endpoint(r.from), to: endpoint(r.to), detail: detailOf(r) })),
    configs: Object.fromEntries(Object.entries(facts.configs).map(([address, config]) => [address, { ...deep(config), type: config.type }])),
  };
}
