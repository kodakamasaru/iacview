// 読めない値の機械的な試験。model/fixtures/arm/ の Bicep の実際の build 結果を、すべての位置で 1 つずつ読めない値に変える。
// 判定は unread-invariant.mjs。乱数は使わず、決まった順に全位置を回す。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { extractFacts } from '../../facts.mjs';
import { summaryOf, weakened } from '../unread-invariant.mjs';
import { arm } from './index.mjs';

const fixture = (name) => fileURLToPath(new URL(`../../../fixtures/arm/${name}`, import.meta.url));
// 既定の無いパラメータ。宣言していないパラメータと同じく Open になる
const UNREAD = "[parameters('unread')]";

// 除外の一覧。理由を 1 行で書く。
const EXCLUDED = [
  // type と apiVersion は ARM が式を許さない位置。name はアドレスの元で、比べる id そのものが変わる
  /\.(?:type|apiVersion|name)$/,
  // dependsOn は読まない。テンプレートの宣言は値ではない
  /\.dependsOn(?:\.|$)|^(?:\$schema|contentVersion|metadata|languageVersion)(?:\.|$)/,
  // copy の項目ごと読めなければ、その項目から作る名前が変わる（modular の variables.servers）
  /\.variables\.servers\.\d+$/,
  // 1vm-2nics はリソースの名前を変数に書くので、name と同じく比べる id そのものが変わる
  /^variables(?:\.(?:virtualMachineName|diagStorageAccountName))?$/,
];
// resources の列と項目は ARM が式を許さない位置。リソースごと消えるので、落ちないことだけを確かめる
const STRUCTURE = /(?:^|\.)resources(?:\.[^.]+)?$/;

/** 種類の名前の違いは、同じ実体の読み替え。kind や osProfile が読めなければ OS や種類も読めない */
const neutral = (id) => id.replace(/^azurerm_(?:linux_|windows_|orchestrated_)?(?:virtual_machine_scale_set|virtual_machine)\./, 'azurerm_vm.').replace(/^azurerm_(?:linux_|windows_)?(?:web_app|function_app)\./, 'azurerm_app.');
const sameEntity = (facts) => ({ meta: facts.meta, resources: facts.resources.map((r) => ({ ...r, id: neutral(r.id) })), relations: facts.relations.map((r) => ({ ...r, from: neutral(r.from) })) });
const grantCount = (facts) => facts.relations.filter((r) => r.type === 'grant').length;

/** 主体の位置が読めないと元の主体とは結び付かない。外部の主体の権限として残るか、未読に残っていればよい */
function lostGrants(found, baseFacts, facts) {
  const accounted = grantCount(facts) >= grantCount(baseFacts) || facts.meta.unreadModules.length > baseFacts.meta.unreadModules.length;
  return accounted ? found.filter((text) => !text.endsWith('権限が消えた')) : found;
}

/** 木のすべての位置を列挙する。値の差し替えは、元の木を複製した上で行う */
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
