import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { WORKER, closeBrowser, clickNode, edgesOf, openViewer, press, workerPlan } from '../../../test/support/screens/viewer.mjs';
import { factsOf, factsOfPath, modelOf } from '../../../test/support/inputs/input.mjs';

after(closeBrowser);

const WORKER_FRAME = 'svc:region:リージョン不明:aws_sqs_queue';

test('線種は事実か推定かだけを表す。推定の線は破線、まとめた線は全部が推定のときだけ破線', async () => {
  const model = modelOf(factsOf(workerPlan()));
  const { page, close } = await openViewer(model, { hash: 'view=unified' });
  await press(page, ']');
  await press(page, 'Shift+Digit3');
  const opened = (await edgesOf(page)).filter((e) => e.visible);
  const inferred = opened.filter((e) => e.target === WORKER && ['aws_sqs_queue.left', 'aws_sqs_queue.right'].includes(e.source));
  assert.equal(inferred.length, 2);
  assert.ok(inferred.every((e) => e.lineStyle === 'dashed'));
  assert.ok(opened.filter((e) => !inferred.includes(e)).every((e) => e.lineStyle === 'solid'));

  await press(page, '[');
  const merged = (await edgesOf(page)).find((e) => e.classes.includes('layer-data') && [e.source, e.target].sort().join() === [WORKER, WORKER_FRAME].sort().join());
  assert.equal(merged.lineStyle, 'solid', '事実の線とまとめた推定の線は実線');

  await press(page, '3');
  const flow = await edgesOf(page);
  assert.deepEqual(flow.filter((e) => e.lineStyle === 'dashed').map((e) => e.source).sort(), ['aws_sqs_queue.left', 'aws_sqs_queue.right']);
  assert.ok(flow.filter((e) => e.lineStyle !== 'dashed').every((e) => e.lineStyle === 'solid'));
  await close();
});

test('事実の線はどのレイヤーでも実線。線の太さは、選んだ線もつながる線も 1 種類だけ', async () => {
  const model = modelOf(factsOfPath(new URL('../../../infra/plan.json', import.meta.url).pathname, new URL('../../../infra/', import.meta.url).pathname));
  const { page, close } = await openViewer(model, { hash: 'view=unified' });
  await press(page, ']');
  await press(page, 'Shift+Digit3');
  await clickNode(page, 'aws_ecs_service.api');
  const edges = await edgesOf(page);
  assert.ok(edges.some((e) => e.classes.includes('neighbor')) && edges.some((e) => e.classes.includes('faded')));
  assert.deepEqual([...new Set(edges.map((e) => e.width))], ['1.3px']);
  const layers = new Set(edges.filter((e) => e.visible).flatMap((e) => e.classes.filter((c) => c.startsWith('layer-'))));
  assert.deepEqual([...layers].sort(), ['layer-data', 'layer-network', 'layer-permission']);
  assert.deepEqual([...new Set(edges.map((e) => e.lineStyle))], ['solid']);
  await close();
});

test('矢じりの形は線の種類で変えない（権限の図の、利用・許可・全リソース許可・リソース側の許可）', async () => {
  const base = new URL('../../../test/fixtures/style/base/', import.meta.url).pathname;
  const model = modelOf(factsOfPath(`${base}plan.json`, base));
  const kinds = new Set(model.views.permission.edges.map((e) => e.kind));
  assert.deepEqual([...kinds].sort(), ['allow', 'allow-broad', 'resource-policy', 'runs-as']);
  const edges = [];
  for (const [axis, item] of [['role', 'aws_iam_role.web'], ['role', 'aws_iam_role.fn'], ['target', 'aws_s3_bucket.b']]) {
    const viewer = await openViewer(model, { hash: `view=permission&mode=graph&axis=${axis}&item=${item}` });
    edges.push(...(await edgesOf(viewer.page)));
    await viewer.close();
  }
  assert.ok(new Set(edges.flatMap((e) => e.classes.filter((c) => kinds.has(c)))).size >= 3);
  assert.deepEqual([...new Set(edges.map((e) => e.targetArrow))], ['triangle']);
  assert.deepEqual([...new Set(edges.map((e) => e.width))], ['1.3px']);
});

const CYTOSCAPE_SVG_DATA_URI = 'data:image/svg+xml;utf8,%3C%3Fxml%20version%3D%221.0%22%20encoding%3D%22UTF-8%22%3F%3E%3C!DOCTYPE%20svg%3E%3Csvg';

test('アイコンは Cytoscape の勧める形の SVG の data URI で埋め込まれ、画像として読める', async () => {
  const { page, close } = await openViewer(modelOf(factsOf(workerPlan())), { hash: 'view=unified' });
  const icons = await page.evaluate(async () => {
    const uris = [...new Set(window.__iacview.cy.nodes('[icon]').map((n) => n.data('icon')))];
    const readable = async (uri) => {
      const image = new Image();
      image.src = uri;
      return image.decode().then(
        () => image.naturalWidth > 0,
        () => false,
      );
    };
    return Promise.all(uris.map(async (uri) => ({ uri: uri.slice(0, 160), readable: await readable(uri) })));
  });
  assert.ok(icons.length > 1);
  assert.deepEqual(icons.filter((icon) => !icon.uri.startsWith(CYTOSCAPE_SVG_DATA_URI)), []);
  assert.deepEqual(icons.filter((icon) => !icon.readable), []);
  await close();
});
