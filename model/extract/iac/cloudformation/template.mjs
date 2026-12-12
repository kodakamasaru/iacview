import { isMap, isPair, isScalar, Pair, parseDocument, Scalar, visit, YAMLMap } from 'yaml';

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
// https://github.com/awsdocs/aws-cloudformation-user-guide/blob/main/doc_source/cloudformation-limits.md
const MAX_RESOURCES_PER_TEMPLATE = 500;
const LOOP_ITEMS_PER_RESOURCE = 2;
const MAX_LOOP_ITEMS = MAX_RESOURCES_PER_TEMPLATE * LOOP_ITEMS_PER_RESOURCE;

function replaceLoopVariable(node, name, value) {
  const text = (s) => s.replaceAll(`\${${name}}`, value).replaceAll(`&{${name}}`, value.replace(/[^A-Za-z0-9]/g, ''));
  if (typeof node === 'string') return text(node);
  if (Array.isArray(node)) return node.map((item) => replaceLoopVariable(item, name, value));
  if (node == null || typeof node !== 'object') return node;
  if (node.Ref === name) return value;
  return Object.fromEntries(Object.entries(node).map(([k, v]) => [text(k), replaceLoopVariable(v, name, value)]));
}

function loopItems(collection, parameters) {
  const fromParameter = parameters?.[collection?.Ref]?.Default;
  const items = Array.isArray(collection) ? collection : typeof fromParameter === 'string' ? fromParameter.split(',').filter(Boolean) : fromParameter;
  return Array.isArray(items) && items.every((item) => typeof item !== 'object') ? items.map((item) => String(item).trim()) : null;
}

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

function resourceSources(doc, text) {
  const items = doc.get('Resources', true)?.items ?? [];
  return Object.fromEntries(
    items.filter((item) => item.key?.range && item.value?.range).map((item) => {
      const lineStart = text.lastIndexOf('\n', item.key.range[0]) + 1;
      const start = text.slice(lineStart, item.key.range[0]).trim() ? item.key.range[0] : lineStart;
      return [item.key.value, { line: text.slice(0, start).split('\n').length, code: text.slice(start, item.value.range[1]).trimEnd() }];
    }),
  );
}

export function writtenForms(code, secrets) {
  const forms = [];
  visit(parseDocument(code, { logLevel: 'silent', uniqueKeys: false }), {
    Scalar(_, node) {
      if (node.range && secrets.includes(String(node.value))) forms.push(code.slice(node.range[0], node.range[1]));
    },
  });
  return forms;
}

const POINTERS = new Set(['!Ref', '!GetAtt', '!ImportValue']);

const isPointer = (node) => (isScalar(node) ? POINTERS.has(node.tag) : isMap(node) && node.items.length === 1 && ['Ref', 'Fn::GetAtt'].includes(node.items[0].key?.value));

export function maskNamedValues(code, isSensitiveKey) {
  const nodes = [];
  visit(parseDocument(code, { logLevel: 'silent', uniqueKeys: false }), {
    Pair(_, pair) {
      if (isPair(pair) && pair.value && !isPointer(pair.value) && isSensitiveKey(String(pair.key?.value))) nodes.push(pair.value);
    },
  });
  return [...new Map(nodes.filter((node) => node.range).map((node) => [node.range[0], node.range])).values()]
    .toSorted((a, b) => b[0] - a[0])
    .reduce((text, [start, end]) => `${text.slice(0, start)}"********"${text.slice(end)}`, code);
}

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

export function isTemplate(doc) {
  if (doc == null || typeof doc !== 'object' || Array.isArray(doc) || doc.format_version) return false;
  if (doc.Resources == null || typeof doc.Resources !== 'object') return false;
  const resources = Object.entries(doc.Resources).filter(([key]) => !key.startsWith('Fn::')).map(([, r]) => r);
  return resources.length ? resources.every((r) => typeof r?.Type === 'string' && r.Type.includes('::')) : doc.AWSTemplateFormatVersion != null || doc.Transform != null;
}
