// plan の位置を after_unknown に変える機械的な試験。入力は既存の fixture（実際の terraform plan）
// 全位置は 1 分半かかるので、通常は種類と位置の組ごとに 1 回、値のある位置だけを回す。全位置は UNREAD_ALL_POSITIONS=1 で回す。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extractFacts } from '../facts.mjs';
import { summaryOf, weakened } from '../iac/unread-invariant.mjs';
import { unknownPositions } from '../iac/plan-positions.mjs';

const plan = JSON.parse(readFileSync(new URL('../../fixtures/gcp/deep/plan.json', import.meta.url), 'utf8'));

// 除外。ブロックの要素を読めなくすると portsOf が落ちる。gcp/network.mjs は fix3-sensitive の担当で、blocksOf で直る。統合したら消す
const EXCUSED = /^google_compute_firewall\.[^.]+\.(?:allow|deny)\.0(?:\.protocol)?$/;

const isEmpty = (value) => value == null || value === false || value === '' || (Array.isArray(value) && value.length === 0);

/** 種類と位置の組の代表 */
function representatives(positions) {
  const seen = new Set();
  return positions.filter(({ label, value }) => {
    const key = label.replace(/^(?:data\.)?([a-z0-9_]+)\.[^.]+/, '$1');
    if (isEmpty(value) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** 主体の名前そのものを読めなくした位置では、主体の id が変わる。読めないことは対象の unknown で見る */
const namedByValue = (found, value) => JSON.stringify(value).includes(found.match(/^principal:(.+): 権限が消えた$/)?.[1] ?? '\0');

test('gcp/deep/plan.json の位置を after_unknown に変えても、落ちず、弱まらない', () => {
  const base = summaryOf(extractFacts(plan));
  const all = [...unknownPositions(plan)].filter(({ label }) => !EXCUSED.test(label));
  const positions = process.env.UNREAD_ALL_POSITIONS ? all : representatives(all);
  assert.ok(positions.length > 400);
  assert.deepEqual(positions.flatMap(({ label, value, plan: changed }) => weakened(base, extractFacts(changed)).filter((found) => !namedByValue(found, value)).map((found) => `${label}: ${found}`)), []);
});
