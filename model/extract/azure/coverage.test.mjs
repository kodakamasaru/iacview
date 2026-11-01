// Terravision の一覧（model/fixtures/coverage/azure.txt）の全種類が、ノード・部品・理由付きの除外のどれかに入る。
// ノードは表示の行とアイコンのファイルを持つ
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { CONNECTIONS, EXCLUDED, PART_TYPES, SERVICE_NODES } from './services.mjs';
import { AZURE_DISPLAY } from '../../derive/azure/display.mjs';

const listed = readFileSync(new URL('../../fixtures/coverage/azure.txt', import.meta.url), 'utf8').trim().split('\n');
const iconFile = (icon) => new URL(`../../../viewer/public/icons/${icon}.svg`, import.meta.url);

test('一覧の全種類に行き先がある', () => {
  assert.equal(listed.length, 263);
  assert.deepEqual(listed.filter((type) => !(type in SERVICE_NODES) && !PART_TYPES.has(type) && !(type in EXCLUDED)), []);
});

test('ノード・部品・除外は重ならない', () => {
  assert.deepEqual(Object.keys(SERVICE_NODES).filter((type) => PART_TYPES.has(type) || type in EXCLUDED), []);
  assert.deepEqual([...PART_TYPES].filter((type) => type in EXCLUDED), []);
});

test('除外は理由を持つ', () => {
  assert.deepEqual(Object.entries(EXCLUDED).filter(([, reason]) => !reason), []);
});

test('ノードは表示の行とアイコンのファイルを持つ', () => {
  const rows = Object.keys(SERVICE_NODES).map((type) => [type, AZURE_DISPLAY[type]]);
  assert.deepEqual(rows.filter(([, row]) => !row?.kind || !row.category || !row.icon).map(([type]) => type), []);
  assert.deepEqual(rows.filter(([, row]) => !existsSync(iconFile(row.icon))).map(([type]) => type), []);
});

test('アイコンは viewBox と同じ width / height を持つ', () => {
  const icons = [...new Set(Object.keys(SERVICE_NODES).map((type) => AZURE_DISPLAY[type].icon))];
  const unsized = icons.filter((icon) => {
    const head = readFileSync(iconFile(icon), 'utf8').match(/<svg[^>]*>/)[0];
    const [, width, height] = head.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/);
    return !head.includes(`width="${width}"`) || !head.includes(`height="${height}"`);
  });
  assert.deepEqual(unsized, []);
});

test('表の配線はノードか部品の種類に書く', () => {
  assert.deepEqual(CONNECTIONS.filter(({ type }) => !(type in SERVICE_NODES) && !PART_TYPES.has(type)), []);
});
