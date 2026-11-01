import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cyStyle } from './cyStyle.js';
import { VIEW_NAMES } from './views.js';

const color = 'rgb(0, 0, 0)';
const TOKENS = Object.freeze({
  canvas: color,
  ink: color,
  inkSoft: color,
  edge: color,
  font: 'sans-serif',
  views: { network: color, permission: color, data: color, unified: color },
  diff: { added: 'rgb(0, 128, 0)', removed: 'rgb(200, 0, 0)', changed: 'rgb(200, 140, 0)', unchanged: 'rgb(180, 180, 180)' },
  aws: { region: color, vpc: color, publicLine: color, publicFill: color, privateLine: color, privateFill: color, warning: color },
});

const edgeRules = (view, options) => cyStyle(TOKENS, view, options).filter((r) => r.selector.split(',').some((s) => s.trim().startsWith('edge')));

test('線種（実線/破線）は事実か推定かだけを表し、依存の種類やレイヤーでは変えない', () => {
  for (const [view, options] of [...VIEW_NAMES, 'network', 'data'].flatMap((v) => [[v, {}], [v, { diff: true }]])) {
    const dashedBy = edgeRules(view, options).filter((r) => 'line-style' in r.style && r.style['line-style'] !== 'solid');
    assert.deepEqual(
      dashedBy.filter((r) => !r.selector.includes('.inferred')).map((r) => r.selector),
      [],
      `${view}: 推定以外のセレクタが線種を変えている`,
    );
    assert.ok(dashedBy.some((r) => r.selector === 'edge.inferred'), `${view}: 推定の辺が破線になっていない`);
  }
});

test('依存の細分類は矢じりの形で見分ける', () => {
  const heads = Object.fromEntries(
    edgeRules('permission')
      .filter((r) => r.style['target-arrow-shape'])
      .map((r) => [r.selector, r.style['target-arrow-shape']]),
  );
  assert.equal(heads.edge, 'triangle');
  assert.equal(heads['edge.assume'], 'circle');
  assert.equal(heads['edge.resource-policy'], 'diamond');
  assert.equal(heads['edge.route'], 'vee');
});

test('差分モードでは色を差分の状態に使い、後ろに置いてレイヤーの色より優先する。選んでいないものは薄くしたまま', () => {
  const rules = cyStyle(TOKENS, 'unified', { diff: true });
  const colorOf = (selector) => rules.findLast((r) => r.selector === selector)?.style['line-color'];
  assert.equal(colorOf('edge.diff-added'), TOKENS.diff.added);
  assert.equal(colorOf('edge.diff-removed'), TOKENS.diff.removed);
  assert.equal(colorOf('edge.diff-changed'), TOKENS.diff.changed);
  const index = (selector) => rules.findLastIndex((r) => r.selector === selector);
  assert.ok(index('edge.diff-added') > index('edge.layer-data.neighbor'), 'レイヤーの色が差分の色を上書きしてしまう');
  assert.ok(index('.faded') > index('edge.diff-unchanged'), '選択したときに、ほかの線が薄くならない');
  assert.ok(cyStyle(TOKENS, 'unified').every((r) => !r.selector.includes('diff-')), '差分モードでないのに差分のスタイルがある');
});

test('全リソース許可は IAM 許可と同じ色・同じレイヤーで、太さだけ違う（選んだときも太いまま）', () => {
  const rules = cyStyle(TOKENS, 'unified');
  const widthOf = (selector) => rules.findLast((r) => r.selector === selector)?.style.width;
  const index = (selector) => rules.findLastIndex((r) => r.selector === selector);
  assert.ok(widthOf('edge.layer-permission.allow-broad') > widthOf('edge.layer-permission'), 'IAM の線より太い');
  assert.ok(index('edge.layer-permission.allow-broad') > index('edge.layer-permission'), 'IAM のレイヤーの太さに上書きされる');
  assert.ok(index('edge.allow-broad.neighbor') > index('edge.neighbor'), '選んだときに細くなる');
  assert.ok(rules.every((r) => !r.selector.includes('layer-broad')), '全リソース許可のレイヤーは無い');
});
