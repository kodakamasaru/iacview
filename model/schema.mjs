// 正本の形と語彙。抽出器が作り、評価器と表示器が読む、層の間の約束。IaC やクラウドの知識は持たない。
export const FACTS_SCHEMA = 'infralens.facts/3';

// 関係の端点のうち、リソースではないもの
export const INTERNET_ID = 'internet';
export const ANY_TARGET = 'any:*';

/** 値を持つ端点は <種類>:<値> の形。形の解釈はここだけに置く */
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
export const VALUE_ENDPOINTS = Object.freeze([CIDR, PRINCIPAL, PRESET, EXTERNAL]);

/** 端点の値。リソースの ID はそのまま */
export function endpointValue(id) {
  if (id === ANY_TARGET) return '*';
  const kind = VALUE_ENDPOINTS.find((k) => k.matches(id));
  return kind ? kind.valueOf(id) : id;
}

// どこからでも、を表す CIDR（IPv4 と IPv6）
const EVERYWHERE = Object.freeze(['0.0.0.0/0', '::/0']);
export const isEverywhere = (cidr) => EVERYWHERE.includes(cidr);

// すべてのプロトコル。クラウドごとの書き方（-1、* など）は抽出器がこの値にそろえる
export const ALL_PROTOCOLS = 'all';
export const isAllPorts = ({ protocol }) => protocol === ALL_PROTOCOLS;

// 確度。declared（書かれている）> resolved（決まった手順で解決した）> inferred（推定した）
const BASIS_RANK = Object.freeze({ declared: 0, resolved: 1, inferred: 2 });

/** 同じ線が別々の根拠から出てきたら、確かなほうに合わせる */
export function strongerBasis(a, b) {
  return BASIS_RANK[a] <= BASIS_RANK[b] ? a : b;
}

/** 2つの事実をつないで作った線は、不確かなほうに合わせる */
export function weakerBasis(a, b) {
  return BASIS_RANK[a] >= BASIS_RANK[b] ? a : b;
}
