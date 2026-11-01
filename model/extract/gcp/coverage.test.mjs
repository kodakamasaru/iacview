// 種類の網羅: Terravision の一覧のすべてが、ノード・部品・理由付きの除外のどれかに入る
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resourceDisplay, withDisplay } from '../../derive/display.mjs';
import { CONNECTIONS, EXCLUDED, PART_TYPES, SERVICE_NODES } from './services.mjs';

const listed = readFileSync(new URL('../../fixtures/coverage/gcp.txt', import.meta.url), 'utf8').trim().split('\n');
const iconFile = (icon) => new URL(`../../../viewer/public/icons/${icon}.svg`, import.meta.url);

test('一覧のすべての種類が、ノード・部品・除外のどれか 1 つに入る', () => {
  const places = (type) => [type in SERVICE_NODES, PART_TYPES.has(type), type in EXCLUDED].filter(Boolean).length;
  assert.deepEqual(listed.filter((type) => places(type) !== 1), []);
});

test('除外には理由がある', () => {
  Object.entries(EXCLUDED).forEach(([type, reason]) => assert.ok(reason.length > 0, type));
  assert.deepEqual(Object.keys(EXCLUDED).filter((type) => !listed.includes(type)), []);
});

test('ノードは表示の行とアイコンのファイルを持つ', () => {
  Object.keys(SERVICE_NODES).forEach((type) => {
    assert.notEqual(resourceDisplay({ type }).kind, type, type);
    const { icon } = withDisplay({ type });
    assert.ok(icon?.startsWith('gcp-'), type);
    assert.ok(existsSync(iconFile(icon)), `${type} ${icon}`);
  });
});

test('アイコンは viewBox と同じ width / height を持つ', () => {
  Object.keys(SERVICE_NODES).forEach((type) => {
    const svg = readFileSync(iconFile(withDisplay({ type }).icon), 'utf8');
    const [, w, h] = svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/);
    assert.ok(svg.includes(`width="${w}"`) && svg.includes(`height="${h}"`), type);
  });
});

test('配線の表は、ノードの種類だけを読む', () => {
  CONNECTIONS.forEach(({ type }) => assert.ok(type in SERVICE_NODES, type));
});
