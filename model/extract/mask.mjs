// 正本の出口で sensitive の文字列を伏せる。経路によらず残らないよう、まず全部の値を伏せて、語彙の位置だけを元に戻す。
// 語彙は後段が値を比べて分岐する言葉で、plan の値ではない。属性の中に同じ名前のキーがあっても（attrs.role など）値として伏せる。
//   アドレス : ブロック名はコードの名前で、関係のつなぎ目なので変えない。添字は値が入るので伏せ、伏せた形が重なれば番号で分ける
//   端点     : any:*、インターネット、全アドレスの CIDR は語彙。cidr:、principal:、external:、preset: は語彙を残して値だけ伏せる
import { INTERNET_ID } from '../common.mjs';
import { maskText } from './config.mjs';

const RESOURCE_VOCABULARY = Object.freeze(['type', 'service', 'role', 'variant', 'exposure']);
const RELATION_VOCABULARY = Object.freeze(['type', 'basis', 'rule']);
const DETAIL_VOCABULARY = Object.freeze(['scope', 'services', 'access', 'known']);
// via は経路ではアドレス、公開の経路では語彙
const VIA_WORDS = new Set(['network', 'policy', 'acl', 'endpoint']);
const WORD_ENDPOINTS = new Set(['any:*', 'cidr:0.0.0.0/0', 'cidr:::/0']);
const WORD_CIDRS = new Set(['0.0.0.0/0', '::/0']);
const VALUE_ENDPOINT = /^(cidr|principal|external|preset):(.*)$/s;
const ACTION = /^(?:\*|[\w-]+:[\w*-]+)$/;
// 添字。キーは ] を含むことがある
const INDEX = /\[(?:"(?:[^"\\]|\\.)*"|[^\]]*)\]/g;
const RULE = /^(.*)(#\d+)$/s;

const pick = (object, keys) => Object.fromEntries(keys.filter((k) => object?.[k] !== undefined).map((k) => [k, object[k]]));

function addressAliases(addresses, secrets) {
  const taken = new Set();
  return new Map(
    [...addresses].map((address) => {
      const masked = address.replace(INDEX, (index) => maskText(index, secrets));
      let alias = masked;
      for (let n = 2; taken.has(alias); n += 1) alias = `${masked}~${n}`;
      taken.add(alias);
      return [address, alias];
    }),
  );
}

/**
 * @param {object} facts
 * @param {string[]} secrets
 * @param {Iterable<string>} addresses インスタンスとブロックのアドレス
 * @returns {object}
 */
export function maskFacts(facts, secrets, addresses) {
  const aliases = addressAliases(addresses, secrets);
  const text = (value) => aliases.get(value) ?? maskText(value, secrets);
  const deep = (value) => {
    if (typeof value === 'string') return text(value);
    if (Array.isArray(value)) return value.map(deep);
    if (value == null || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, deep(v)]));
  };
  const keyed = (map) => Object.fromEntries(Object.entries(map).map(([k, v]) => [text(k), deep(v)]));
  const endpoint = (id) => {
    if (id === INTERNET_ID || WORD_ENDPOINTS.has(id)) return id;
    const [, kind, value] = id.match(VALUE_ENDPOINT) ?? [];
    return kind ? `${kind}:${maskText(value, secrets)}` : text(id);
  };
  // ルールの番号はアドレスに付く。別のリソースのルールが同じ形にならないよう、別名で書く
  const ruleKey = (key) => {
    const [, address, number] = String(key).match(RULE) ?? [];
    return address ? `${text(address)}${number}` : text(key);
  };
  const detailOf = (r) => ({
    ...deep(r.detail),
    ...pick(r.detail, DETAIL_VOCABULARY),
    ...(VIA_WORDS.has(r.detail?.via) ? { via: r.detail.via } : {}),
    ...(WORD_CIDRS.has(r.detail?.cidr) ? { cidr: r.detail.cidr } : {}),
    ...(typeof r.detail?.rule === 'string' ? { rule: ruleKey(r.detail.rule) } : {}),
    ...(Array.isArray(r.detail?.actions) ? { actions: r.detail.actions.map((action) => (ACTION.test(action) ? action : text(action))) } : {}),
  });
  return {
    ...deep(facts),
    schema: facts.schema,
    meta: { ...deep(facts.meta), accounts: keyed(facts.meta.accounts) },
    resources: facts.resources.map((r) => ({ ...deep(r), ...pick(r, RESOURCE_VOCABULARY) })),
    relations: facts.relations.map((r) => ({ ...deep(r), ...pick(r, RELATION_VOCABULARY), from: endpoint(r.from), to: endpoint(r.to), detail: detailOf(r) })),
    sources: keyed(facts.sources),
    sourceAliases: keyed(facts.sourceAliases),
    configs: Object.fromEntries(Object.entries(facts.configs).map(([address, config]) => [text(address), { ...deep(config), type: config.type }])),
  };
}
