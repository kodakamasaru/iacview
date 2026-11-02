// 入口（CloudFormation）: テンプレートの読み取り。JSON と YAML を読み、短縮形（!Ref など）を完全形にそろえる。
import { isMap, isPair, isScalar, Pair, parseDocument, Scalar, visit, YAMLMap } from 'yaml';
import { isSecretName, isSecretValue } from '../../config.mjs';

// !Ref と !Condition 以外の短縮形は Fn:: を付けた完全形になる
const fullName = (tag) => (tag === 'Ref' || tag === 'Condition' ? tag : `Fn::${tag}`);

function expandShortTags(doc) {
  visit(doc, {
    Node(_, node) {
      if (!node.tag?.startsWith('!')) return undefined;
      const key = fullName(node.tag.slice(1));
      node.tag = undefined;
      const full = new YAMLMap(doc.schema);
      full.add(new Pair(new Scalar(key), node));
      return full;
    },
  });
}

const FOR_EACH = 'Fn::ForEach::';
// 1 つのテンプレートの Fn::ForEach の繰り返しの総数の上限。CloudFormation のリソースの上限（500）より大きい
const MAX_LOOP_ITEMS = 1000;

function replaceLoopVariable(node, name, value) {
  const text = (s) => s.replaceAll(`\${${name}}`, value).replaceAll(`&{${name}}`, value.replace(/[^A-Za-z0-9]/g, ''));
  if (typeof node === 'string') return text(node);
  if (Array.isArray(node)) return node.map((item) => replaceLoopVariable(item, name, value));
  if (node == null || typeof node !== 'object') return node;
  if (node.Ref === name) return value;
  return Object.fromEntries(Object.entries(node).map(([k, v]) => [text(k), replaceLoopVariable(v, name, value)]));
}

/** 繰り返す値の一覧。書かれたリストかパラメータの既定値。読めなければ null */
function loopItems(collection, parameters) {
  const fromParameter = parameters?.[collection?.Ref]?.Default;
  const items = Array.isArray(collection) ? collection : typeof fromParameter === 'string' ? fromParameter.split(',').filter(Boolean) : fromParameter;
  return Array.isArray(items) && items.every((item) => typeof item !== 'object') ? items.map((item) => String(item).trim()) : null;
}

/** Fn::ForEach をリソースに展開する（入れ子も）。読めない集まりと上限を超えた集まりは unread に記録する */
function expandForEach(entries, parameters, unread, budget = { left: MAX_LOOP_ITEMS }) {
  return entries.flatMap(([key, value]) => {
    if (!key.startsWith(FOR_EACH)) return [[key, value]];
    const [name, collection, body] = Array.isArray(value) ? value : [];
    const items = loopItems(collection, parameters);
    if (!items || body == null || items.length > budget.left) {
      if (!unread.includes(key)) unread.push(key);
      return [];
    }
    budget.left -= items.length;
    return items.flatMap((item) => expandForEach(Object.entries(replaceLoopVariable(body, name, item)), parameters, unread, budget));
  });
}

/** リソースごとのソースのコード片。行の頭から切り出す */
function resourceSources(doc, text) {
  const items = doc.get('Resources', true)?.items ?? [];
  return Object.fromEntries(
    items.filter((item) => item.key?.range && item.value?.range).map((item) => {
      const start = text.lastIndexOf('\n', item.key.range[0]) + 1;
      return [item.key.value, { line: text.slice(0, start).split('\n').length, code: text.slice(start, item.value.range[1]).trimEnd() }];
    }),
  );
}

/** 値が secrets に当たるスカラーの、書かれたままの文字列（引用符、エスケープ、複数行を含む） */
export function writtenForms(code, secrets) {
  const forms = [];
  visit(parseDocument(code, { logLevel: 'silent', uniqueKeys: false }), {
    Scalar(_, node) {
      if (node.range && secrets.includes(String(node.value))) forms.push(code.slice(node.range[0], node.range[1]));
    },
  });
  return forms;
}

// 値を書かず別の場所を指す短縮形
const POINTERS = new Set(['!Ref', '!GetAtt', '!ImportValue']);
const isLiteral = (node) => isScalar(node) && !POINTERS.has(node.tag);

/** !Ref や { Ref: x } のように、値を持たず相手を指すだけの式 */
const isPointer = (node) => (isScalar(node) ? POINTERS.has(node.tag) : isMap(node) && node.items.length === 1 && ['Ref', 'Fn::GetAtt'].includes(node.items[0].key?.value));

/** 名前から見て、伏せる値か。リテラルは値の形も見る。!Sub や !Join で組み立てた値は式ごと伏せる。!Ref などの参照は残す */
function isSecretNode(name, node, isSensitiveKey) {
  if (isLiteral(node) && isSecretValue(name, node.value)) return true;
  return Boolean(node) && !isPointer(node) && isSensitiveKey(String(name));
}

/** { Name: DB_PASSWORD, Value: ... } の形（コンテナの環境変数など）の、値の位置 */
function namedPairValue(map, isSensitiveKey) {
  const find = (key) => map.items.find((item) => String(item.key?.value).toLowerCase() === key)?.value;
  const [name, value] = [find('name'), find('value')];
  return isScalar(name) && isSecretNode(name.value, value, isSensitiveKey) ? [value] : [];
}

/**
 * 名前が機密の値（DB_PASSWORD: ...、{ Name: DB_PASSWORD, Value: ... }）を、コード片の中で伏せる。
 * JSON は YAML として読めるので、書き方によらず同じ規則になる。!Ref などの参照は値ではないので残す
 * isSensitiveKey は機密の属性か。!Sub や !Join で組み立てた値も式ごと伏せる
 */
export function maskNamedValues(code, isSensitiveKey = isSecretName) {
  const nodes = [];
  visit(parseDocument(code, { logLevel: 'silent', uniqueKeys: false }), {
    Pair(_, pair) {
      if (!isPair(pair)) return;
      if (isSecretNode(pair.key?.value, pair.value, isSensitiveKey)) nodes.push(pair.value);
    },
    Map(_, map) {
      if (isMap(map)) nodes.push(...namedPairValue(map, isSensitiveKey));
    },
  });
  return [...new Map(nodes.filter((node) => node.range).map((node) => [node.range[0], node.range])).values()]
    .toSorted((a, b) => b[0] - a[0])
    .reduce((text, [start, end]) => `${text.slice(0, start)}"********"${text.slice(end)}`, code);
}

/**
 * @param {string} text テンプレートの中身
 * @returns {{ template: object, sources: Record<string, { line: number, code: string }>, unread: string[] } | null} YAML として読めなければ null
 */
export function parseTemplate(text) {
  try {
    const doc = parseDocument(text, { logLevel: 'silent', uniqueKeys: false });
    if (doc.errors.length) return null;
    expandShortTags(doc);
    const template = doc.toJS();
    const unread = [];
    const resources = expandForEach(Object.entries(template?.Resources ?? {}), template?.Parameters, unread);
    return { template: template?.Resources ? { ...template, Resources: Object.fromEntries(resources) } : template, sources: resourceSources(doc, text), unread };
  } catch {
    return null;
  }
}

/** テンプレートの形か。Terraform の plan や、ほかの YAML と取り違えない */
export function isTemplate(doc) {
  if (doc == null || typeof doc !== 'object' || Array.isArray(doc) || doc.format_version) return false;
  if (doc.Resources == null || typeof doc.Resources !== 'object') return false;
  const resources = Object.entries(doc.Resources).filter(([key]) => !key.startsWith('Fn::')).map(([, r]) => r);
  return resources.length ? resources.every((r) => typeof r?.Type === 'string' && r.Type.includes('::')) : doc.AWSTemplateFormatVersion != null || doc.Transform != null;
}
