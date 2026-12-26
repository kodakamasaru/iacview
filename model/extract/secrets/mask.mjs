import { maskText } from '../config.mjs';
import { ANY_TARGET, CIDR, INTERNET_ID, VALUE_ENDPOINTS, isEverywhere } from '../../schema.mjs';

const RESOURCE_VOCABULARY = Object.freeze(['type', 'service', 'role', 'variant', 'exposure']);
const RELATION_VOCABULARY = Object.freeze(['type', 'basis', 'rule']);
const DETAIL_VOCABULARY = Object.freeze(['scope', 'services', 'access', 'known', 'rule', 'ports']);
const VIA_WORDS = new Set(['network', 'policy', 'acl', 'endpoint']);
const ACTION = /^(?:\*|[\w-]+:[\w*-]+)$/;

const pick = (object, keys) => Object.fromEntries(keys.filter((k) => object?.[k] !== undefined).map((k) => [k, object[k]]));

export function maskFacts(facts, secrets, addresses) {
  const text = (value) => (addresses.has(value) ? value : maskText(value, secrets));
  const deep = (value) => {
    if (typeof value === 'string') return text(value);
    if (Array.isArray(value)) return value.map(deep);
    if (value == null || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, deep(v)]));
  };
  const endpoint = (id) => {
    if (id === INTERNET_ID || id === ANY_TARGET || (CIDR.matches(id) && isEverywhere(CIDR.valueOf(id)))) return id;
    const kind = VALUE_ENDPOINTS.find((k) => k.matches(id));
    return kind ? kind.of(maskText(kind.valueOf(id), secrets)) : text(id);
  };
  const detailOf = (r) => ({
    ...deep(r.detail),
    ...pick(r.detail, DETAIL_VOCABULARY),
    ...(VIA_WORDS.has(r.detail?.via) ? { via: r.detail.via } : {}),
    ...(isEverywhere(r.detail?.cidr) ? { cidr: r.detail.cidr } : {}),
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
