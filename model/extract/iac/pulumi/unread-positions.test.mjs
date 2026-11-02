// Pulumi の export の全位置を、未確定と秘密に 1 つずつ変える機械的な試験。入力は既存の fixture（実際の pulumi stack export）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { extractFacts } from '../../facts.mjs';
import { checkAll, positions, setAt, valueOf } from '../unread-invariant.mjs';
import { pulumi } from './index.mjs';

const fixture = fileURLToPath(new URL('../../../fixtures/pulumi/base/export.json', import.meta.url));
const SIGNATURE = '4dabf18193072939515e22adb298388d';
const REPLACEMENTS = Object.freeze({
  未確定: '04da6b54-80e4-46f7-96ec-b56ff0331ba9',
  秘密: { [SIGNATURE]: '1b47061264138c4ac30d75fd1eb44270', ciphertext: 'v1:x' },
});

const factsOf = (doc) => {
  const { plan, sources } = pulumi.read({ doc });
  return extractFacts(plan, sources);
};

const isMarker = (node) => SIGNATURE in node;

function* everyPosition(doc, kind) {
  for (const [i, resource] of doc.deployment.resources.entries()) {
    if (!resource.custom || resource.type.startsWith('pulumi:')) continue;
    const paths = new Map(['inputs', 'outputs'].flatMap((side) => [...positions(resource[side], isMarker)].map((path) => [JSON.stringify(path), path])));
    for (const path of paths.values()) {
      yield {
        label: `${kind} ${resource.urn.split('::').at(-1)}.${path.join('.')}`,
        extract() {
          const copy = structuredClone(doc);
          for (const side of ['inputs', 'outputs']) {
            const tree = copy.deployment.resources[i][side];
            if (valueOf(tree, path) !== undefined) setAt(tree, path, REPLACEMENTS[kind]);
          }
          return factsOf(copy);
        },
      };
    }
  }
}

for (const kind of Object.keys(REPLACEMENTS)) {
  test(`pulumi stack export の全位置を${kind}に変えても、落ちず、弱まらない`, () => {
    const doc = JSON.parse(readFileSync(fixture, 'utf8'));
    const { count, problems } = checkAll(factsOf(doc), everyPosition(doc, kind));
    assert.ok(count > 100);
    assert.deepEqual(problems, []);
  });
}
