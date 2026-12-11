import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CATALOG } from '../../../model/extract/aws/catalog.mjs';
import { PART_TYPES, SERVICE_NODES } from '../../../model/extract/aws/services.mjs';
import { TYPE_ALIASES } from '../../../model/extract/aws/prepare.mjs';
import { AWS_DISPLAY } from '../../../model/derive/aws/display.mjs';
import { INDEX_SECTIONS } from '../../../model/derive/display.mjs';

const path = (relative) => fileURLToPath(new URL(relative, import.meta.url));
const LISTED = readFileSync(path('../../fixtures/coverage/aws.txt'), 'utf8').trim().split('\n');
const { aliases, excluded } = JSON.parse(readFileSync(path('../../fixtures/coverage/aws-exclusions.json'), 'utf8'));

const isNode = (type) => type in CATALOG;
const isPart = (type) => PART_TYPES.has(type);

test('一覧のすべての種類が、ノード・部品・別名・除外のどれかに入る', () => {
  const unclassified = LISTED.filter((t) => !isNode(t) && !isPart(t) && !(t in aliases) && !(t in excluded));
  assert.deepEqual(unclassified, []);
});

test('種類はノードと部品の両方には入らず、除外と別名にも重ならない', () => {
  assert.deepEqual([...PART_TYPES].filter(isNode), []);
  const handled = [...Object.keys(aliases), ...Object.keys(excluded)];
  assert.deepEqual(handled.filter((t) => isNode(t) || isPart(t)), []);
});

test('別名の行き先はノードか部品で、除外には理由がある', () => {
  assert.deepEqual(Object.entries(aliases).filter(([, type]) => !isNode(type) && !isPart(type)), []);
  assert.deepEqual(Object.entries(excluded).filter(([, reason]) => !reason), []);
});

test('別名と除外に、一覧に無い種類を残さない', () => {
  assert.deepEqual([...Object.keys(aliases), ...Object.keys(excluded)].filter((t) => !LISTED.includes(t)), []);
});

test('provider の別名を持つ種類は、plan の別名と同じ行き先になる', () => {
  assert.equal(aliases.aws_alb, TYPE_ALIASES.aws_alb);
});

test('ノードの種類には、表示の行とアイコンのファイルがある', () => {
  const nodes = Object.keys(CATALOG).filter((t) => !['aws_lb'].includes(t));
  const withoutRow = nodes.filter((t) => !AWS_DISPLAY[t]);
  const withoutIcon = nodes.filter((t) => !existsSync(path(`../../../viewer/public/icons/${AWS_DISPLAY[t]?.icon}.svg`)));
  assert.deepEqual(withoutRow, []);
  assert.deepEqual(withoutIcon, []);
});

test('ロードバランサーの variant は、それぞれ表示の行とアイコンのファイルがある', () => {
  ['aws_lb.application', 'aws_lb.network', 'aws_lb.gateway'].forEach((t) => {
    assert.ok(existsSync(path(`../../../viewer/public/icons/${AWS_DISPLAY[t].icon}.svg`)), t);
  });
});

test('表示の行は、ノードの種類と variant の分だけで、索引の機能は定義したものだけ', () => {
  const stale = Object.keys(AWS_DISPLAY).filter((t) => !(t.split('.')[0] in CATALOG));
  assert.deepEqual(stale, []);
  const sections = new Set(INDEX_SECTIONS.map((s) => s.key));
  assert.deepEqual(Object.entries(AWS_DISPLAY).filter(([, row]) => row.section && !sections.has(row.section)), []);
});

test('運用の表示の種類は、実行時のリクエストの経路に入らない', () => {
  const offPathMissing = Object.entries(AWS_DISPLAY).filter(([t, row]) => row.category === 'operations' && SERVICE_NODES[t]?.offPath !== true);
  assert.deepEqual(offPathMissing, []);
});
