export const FACTS_SCHEMA = 'infralens.facts/3';

export const INTERNET_ID = 'internet';
export const ANY_TARGET = 'any:*';

function endpointKind(kind) {
  const prefix = `${kind}:`;
  return Object.freeze({
    of: (value) => `${prefix}${value}`,
    matches: (id) => id.startsWith(prefix),
    valueOf: (id) => id.slice(prefix.length),
  });
}

export const CIDR = endpointKind('cidr');
export const PRINCIPAL = endpointKind('principal');
export const PRESET = endpointKind('preset');
export const EXTERNAL = endpointKind('external');
export const LABEL_GROUP = endpointKind('labeled');
export const VALUE_ENDPOINTS = Object.freeze([CIDR, PRINCIPAL, PRESET, EXTERNAL, LABEL_GROUP]);

export function endpointValue(id) {
  if (id === ANY_TARGET) return '*';
  const kind = VALUE_ENDPOINTS.find((k) => k.matches(id));
  return kind ? kind.valueOf(id) : id;
}

const EVERYWHERE = Object.freeze(['0.0.0.0/0', '::/0']);
export const isEverywhere = (cidr) => EVERYWHERE.includes(cidr);

export const ALL_PROTOCOLS = 'all';
export const isAllPorts = ({ protocol }) => protocol === ALL_PROTOCOLS;

const BASIS_RANK = Object.freeze({ declared: 0, resolved: 1, inferred: 2 });

export function strongerBasis(a, b) {
  return BASIS_RANK[a] <= BASIS_RANK[b] ? a : b;
}

export function weakerBasis(a, b) {
  return BASIS_RANK[a] >= BASIS_RANK[b] ? a : b;
}
