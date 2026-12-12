import { readFileSync } from 'node:fs';
import { Pair, parseDocument, Scalar, visit, YAMLMap } from 'yaml';
import { factsOf, readInput } from './input.mjs';

export const PULUMI_SECRET = Object.freeze({ '4dabf18193072939515e22adb298388d': '1b47061264138c4ac30d75fd1eb44270', ciphertext: 'v1:x' });
export const PULUMI_UNKNOWN = '04da6b54-80e4-46f7-96ec-b56ff0331ba9';

export const pulumiExport = (resources) => ({ version: 3, deployment: { manifest: { version: '3' }, resources } });
export const pulumiRead = (doc) => readInput(doc, { name: 'stack.json' });
export const pulumiFacts = (doc) => factsOf(doc, { name: 'stack.json' });

export const templateRead = (text, name = 'template.yaml') => readInput(text, { name });
export const templateFacts = (text, name = 'template.yaml') => factsOf(text, { name });

const fullName = (tag) => (tag === 'Ref' || tag === 'Condition' ? tag : `Fn::${tag}`);

export function templateObject(path) {
  const doc = parseDocument(readFileSync(path, 'utf8'), { logLevel: 'silent' });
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
  return doc.toJS();
}
