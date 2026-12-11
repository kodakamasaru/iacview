import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { extractFacts } from '../../../../model/extract/facts.mjs';
import { summaryOf, weakened } from '../../../support/unread-invariant.mjs';
import { arm } from '../../../../model/extract/iac/arm/index.mjs';

const fixture = (name) => fileURLToPath(new URL(`../../../fixtures/arm/${name}`, import.meta.url));
const UNREAD = "[parameters('unread')]";

const EXCLUDED = [
  /\.(?:type|apiVersion|name)$/,
  /\.dependsOn(?:\.|$)|^(?:\$schema|contentVersion|metadata|languageVersion)(?:\.|$)/,
  /\.variables\.servers\.\d+$/,
  /^variables(?:\.(?:virtualMachineName|diagStorageAccountName))?$/,
];
const STRUCTURE = /(?:^|\.)resources(?:\.[^.]+)?$/;

const neutral = (id) => id.replace(/^azurerm_(?:linux_|windows_|orchestrated_)?(?:virtual_machine_scale_set|virtual_machine)\./, 'azurerm_vm.').replace(/^azurerm_(?:linux_|windows_)?(?:web_app|function_app)\./, 'azurerm_app.');
const sameEntity = (facts) => ({ meta: facts.meta, resources: facts.resources.map((r) => ({ ...r, id: neutral(r.id) })), relations: facts.relations.map((r) => ({ ...r, from: neutral(r.from) })) });
const grantCount = (facts) => facts.relations.filter((r) => r.type === 'grant').length;

function lostGrants(found, baseFacts, facts) {
  const accounted = grantCount(facts) >= grantCount(baseFacts) || facts.meta.unreadModules.length > baseFacts.meta.unreadModules.length;
  return accounted ? found.filter((text) => !text.endsWith('権限が消えた')) : found;
}

function positions(tree, path = []) {
  if (tree === null || typeof tree !== 'object') return [path];
  return [path, ...Object.entries(tree).flatMap(([key, value]) => positions(value, [...path, key]))];
}

function replaced(tree, path, value) {
  if (!path.length) return value;
  const [key, ...rest] = path;
  const copy = Array.isArray(tree) ? [...tree] : { ...tree };
  copy[key] = replaced(tree[key], rest, value);
  return copy;
}

function factsOf(doc) {
  const { plan, sources, unreadModules } = arm.read({ path: 'main.json', doc });
  return sameEntity(extractFacts(plan, sources, { unreadModules }));
}

for (const [name, atLeast] of [['main.json', 200], ['paas.json', 200], ['modular/main.json', 200], ['../review/fix6-azure/1vm-2nics.json', 100]]) {
  test(`実 Bicep の build ${name}: どの位置を読めなくしても落ちず、結果が弱まらない`, () => {
    const doc = JSON.parse(readFileSync(fixture(name), 'utf8'));
    const baseFacts = factsOf(doc);
    const base = summaryOf(baseFacts);
    assert.ok(base.exposure.size > 0);
    const targets = positions(doc).filter((path) => path.length > 0 && !EXCLUDED.some((rule) => rule.test(path.join('.'))));
    assert.ok(targets.length > atLeast, `${targets.length} か所`);
    const failures = targets.flatMap((path) => {
      const at = path.join('.');
      try {
        const facts = factsOf(replaced(doc, path, UNREAD));
        return STRUCTURE.test(at) ? [] : lostGrants(weakened(base, facts), baseFacts, facts).map((text) => `${at}: ${text}`);
      } catch (error) {
        return [`${at}: 例外 ${error.message}`];
      }
    });
    assert.deepEqual(failures, []);
  });
}
