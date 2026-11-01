// Terraform の plan の全位置を、after_unknown と sensitive に 1 つずつ変える機械的な試験。入力は既存の fixture（実際の terraform plan）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { extractFacts } from '../facts.mjs';
import { terraform } from './terraform.mjs';
import { checkAll, positions, setAt, valueOf } from './unread-invariant.mjs';

const fixture = (name) => fileURLToPath(new URL(`../../fixtures/${name}`, import.meta.url));

const factsOf = (doc) => {
  const { plan, sources } = terraform.read({ doc });
  return extractFacts(plan, sources);
};

function* resourcesIn(mod) {
  if (!mod) return;
  yield* mod.resources ?? [];
  for (const child of mod.child_modules ?? []) yield* resourcesIn(child);
}

/** 式の中でそのパスを含む定数を、値の読めない式にする。plan では未確定の値に定数は書かれない */
function forgetConstant(expressions, path) {
  let node = expressions;
  for (const key of path) {
    if (node == null || typeof node !== 'object') return;
    if ('constant_value' in node) break;
    node = node[key];
  }
  if (node != null && 'constant_value' in node) {
    delete node.constant_value;
    node.references ??= [];
  }
}

const configOf = (doc, address) => doc.configuration.root_module.resources.find((r) => r.address === address.replace(/\[.*?\]/g, ''));

/** 同じパスに true を書く。親が true なら何もしない */
const mark = (tree, path) => {
  if (!path.some((_, i) => valueOf(tree, path.slice(0, i)) === true)) setAt(tree, path, true);
};

const MUTATIONS = Object.freeze({
  after_unknown(resource, change, path) {
    const removed = typeof path.at(-1) === 'number' ? null : undefined;
    setAt(resource.values, path, removed);
    setAt(change.change.after, path, removed);
    mark(change.change.after_unknown, path);
  },
  sensitive(resource, change, path) {
    mark((resource.sensitive_values ??= {}), path);
    mark((change.change.after_sensitive ||= {}), path);
  },
});

/** 書かれていない属性の null は、値が無いと決まっている。読めなくなることがない */
const canBeUnread = (resource, config, path) => valueOf(resource.values, path) != null || config?.expressions?.[path[0]] !== undefined;

function* everyPosition(doc, kind) {
  for (const resource of resourcesIn(doc.planned_values.root_module)) {
    const { address } = resource;
    const config = configOf(doc, address);
    for (const path of positions(resource.values)) {
      if (!canBeUnread(resource, config, path)) continue;
      yield {
        label: `${kind} ${address}.${path.join('.')}`,
        extract() {
          const copy = structuredClone(doc);
          const target = [...resourcesIn(copy.planned_values.root_module)].find((r) => r.address === address);
          MUTATIONS[kind](target, copy.resource_changes.find((c) => c.address === address), path);
          forgetConstant(configOf(copy, address)?.expressions, path);
          return factsOf(copy);
        },
      };
    }
  }
}

for (const name of ['style/base/plan.json', 'cloudformation/services/plan.json', 'review/fix4-policy/tf1/plan.json', 'review/fix4-policy/tf2/plan.json']) {
  for (const kind of Object.keys(MUTATIONS)) {
    test(`${name} の全位置を ${kind} に変えても、落ちず、弱まらない`, () => {
      const doc = JSON.parse(readFileSync(fixture(name), 'utf8'));
      const { count, problems } = checkAll(factsOf(doc), everyPosition(doc, kind), { targets: true });
      assert.ok(count > 100);
      assert.deepEqual(problems, []);
    });
  }
}
