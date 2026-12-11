import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderHtml, ICONS_SLOT, MODEL_SLOT } from '../../model/derive/html.mjs';

const TEMPLATE = `<!doctype html><head><title>t</title></head><body>${MODEL_SLOT}${ICONS_SLOT}<script>const $x = "$&";</script></body>`;

const embeddedText = (html) => html.match(/id="infralens-model">([\s\S]*?)<\/script>/)[1];

test('モデルを埋め込み、読み出すと同じ値に戻る', () => {
  const model = { nodes: [{ id: 'a', name: "$& $' 日本語" }] };
  assert.deepEqual(JSON.parse(embeddedText(renderHtml(TEMPLATE, model))), model);
});

test('値に </script> や <!-- があっても script 要素を閉じない', () => {
  const name = '</script><img src=x onerror=alert(1)><!--<script>';
  const html = renderHtml(TEMPLATE, { nodes: [{ name }] });
  assert.ok(!html.includes('<img'));
  assert.equal(html.match(/<\/script>/g).length, 3);
  assert.equal(JSON.parse(embeddedText(html)).nodes[0].name, name);
});

test('ブラウザの側でも外への通信を止める', () => {
  const html = renderHtml(TEMPLATE, {});
  const csp = html.match(/Content-Security-Policy" content="([^"]+)"/)[1];
  assert.match(csp, /default-src 'none'/);
  assert.ok(html.indexOf('Content-Security-Policy') < html.indexOf('<title>'));
});

test('アイコンは、モデルが使うものだけを入れる', () => {
  const model = { nodes: [{ icon: 'a' }], views: { x: { groups: [{ icon: 'b' }] } }, other: { icon: 'missing' } };
  const html = renderHtml(TEMPLATE, model, { a: 'data:a', b: 'data:b', unused: 'data:unused' });
  assert.deepEqual(JSON.parse(html.match(/id="infralens-icons">([\s\S]*?)<\/script>/)[1]), { a: 'data:a', b: 'data:b' });
});

test('埋め込み先の無いビューアはエラーにする', () => {
  assert.throws(() => renderHtml('<html></html>', {}), /埋め込み先なし/);
});
