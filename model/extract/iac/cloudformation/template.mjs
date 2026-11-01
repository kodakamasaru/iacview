// 入口（CloudFormation）: テンプレートの読み取り。JSON と YAML を読み、短縮形（!Ref など）を完全形にそろえる。
import { Pair, parseDocument, Scalar, visit, YAMLMap } from 'yaml';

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

function replaceLoopVariable(node, name, value) {
  const text = (s) => s.replaceAll(`\${${name}}`, value).replaceAll(`&{${name}}`, value.replace(/[^A-Za-z0-9]/g, ''));
  if (typeof node === 'string') return text(node);
  if (Array.isArray(node)) return node.map((item) => replaceLoopVariable(item, name, value));
  if (node == null || typeof node !== 'object') return node;
  if (node.Ref === name) return value;
  return Object.fromEntries(Object.entries(node).map(([k, v]) => [text(k), replaceLoopVariable(v, name, value)]));
}

/** Fn::ForEach の集まりが、書かれたリストかパラメータの既定値のとき、リソースに展開する */
function expandForEach(template) {
  const entries = Object.entries(template.Resources ?? {});
  if (!entries.some(([key]) => key.startsWith(FOR_EACH))) return template;
  const expanded = entries.flatMap(([key, value]) => {
    if (!key.startsWith(FOR_EACH)) return [[key, value]];
    const [name, collection, body] = value;
    const fromParameter = template.Parameters?.[collection?.Ref]?.Default;
    const items = Array.isArray(collection) ? collection : String(fromParameter ?? '').split(',').filter(Boolean);
    return items.flatMap((item) => Object.entries(replaceLoopVariable(body, name, String(item).trim())));
  });
  return { ...template, Resources: Object.fromEntries(expanded) };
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

/**
 * @param {string} text テンプレートの中身
 * @returns {{ template: object, sources: Record<string, { line: number, code: string }> } | null} YAML として読めなければ null
 */
export function parseTemplate(text) {
  try {
    const doc = parseDocument(text, { logLevel: 'silent', uniqueKeys: false });
    if (doc.errors.length) return null;
    expandShortTags(doc);
    return { template: expandForEach(doc.toJS()), sources: resourceSources(doc, text) };
  } catch {
    return null;
  }
}

/** テンプレートの形か。Terraform の plan や、ほかの YAML と取り違えない */
export function isTemplate(doc) {
  if (doc == null || typeof doc !== 'object' || Array.isArray(doc) || doc.format_version) return false;
  if (doc.Resources == null || typeof doc.Resources !== 'object') return false;
  const resources = Object.entries(doc.Resources).filter(([key]) => !key.startsWith('Fn::')).map(([, r]) => r);
  return resources.length ? resources.every((r) => typeof r?.Type === 'string' && r.Type.includes('::')) : doc.AWSTemplateFormatVersion != null;
}
