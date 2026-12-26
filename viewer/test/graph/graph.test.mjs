import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { JOBS, WORKER, closeBrowser, click, clickEdge, clickNode, contains, edgesOf, hashOf, nodeIds, openViewer, press, renderedBoxes, settled, texts, workerPlan } from '../../../test/support/screens/viewer.mjs';
import { factsOf, factsOfPath, modelOf } from '../../../test/support/inputs/input.mjs';
import { deriveModel } from '../../../model/derive/model.mjs';

after(closeBrowser);

const INFRA = new URL('../../../infra/', import.meta.url).pathname;
const S3_FRAME = 'svc:region:ap-northeast-1:aws_s3_bucket';
const API = 'aws_ecs_service.api';
let infra;

before(() => {
  infra = modelOf(factsOfPath(`${INFRA}plan.json`, INFRA));
});

const between = (edges, a, b) => edges.filter((e) => [e.source, e.target].sort().join() === [a, b].sort().join());

test('NW の図: 畳んだサービスの枠に中の線を付け替え、開くと中身が枠の中に収まる', async () => {
  const { page, errors, close } = await openViewer(infra, { hash: 'view=unified', width: 2400, height: 1400 });
  const shown = await nodeIds(page);
  assert.ok(shown.includes(S3_FRAME) && !shown.includes('aws_s3_bucket.uploads'));
  const edges = await edgesOf(page);
  assert.ok(edges.some((e) => e.source === API && e.target === S3_FRAME && e.visible));
  assert.ok(edges.every((e) => e.source !== e.target));

  await click(page, '.ov-toggle[aria-label="S3 2 個 を開く"]');
  assert.equal((await hashOf(page)).node, S3_FRAME);
  const boxes = await renderedBoxes(page);
  assert.ok(contains(boxes[S3_FRAME], boxes['aws_s3_bucket.uploads']));
  assert.ok(contains(boxes[S3_FRAME], boxes['aws_s3_bucket.thumbnails']));
  const opened = await edgesOf(page);
  assert.ok(opened.some((e) => e.source === API && e.target === 'aws_s3_bucket.uploads'));
  assert.ok(!opened.some((e) => e.target === S3_FRAME || e.source === S3_FRAME));

  await click(page, '.ov-toggle[aria-label="S3 2 個 を畳む"]');
  assert.ok(!(await nodeIds(page)).includes('aws_s3_bucket.uploads'));
  assert.deepEqual(errors, []);
  await close();
});

test('NW の図: 縮めた画面でも、畳んだ枠には開くボタンを、アイコンの右の見出しの幅の中に出す', async () => {
  const { page, close } = await openViewer(infra, { hash: 'view=unified', width: 1280, height: 800 });
  const toggle = page.locator('.ov-toggle[aria-label="S3 2 個 を開く"]');
  assert.ok(await toggle.isVisible());
  const button = await toggle.boundingBox();
  const { icon, caption } = await page.evaluate((id) => {
    const node = window.__iacview.cy.getElementById(id);
    const bb = node.renderedBoundingBox({ includeLabels: false });
    const caption = document.querySelector('.ov-caption').getBoundingClientRect().width;
    const container = window.__iacview.cy.container().getBoundingClientRect();
    return { icon: { x1: bb.x1 + container.left, x2: bb.x2 + container.left, y1: bb.y1 + container.top, cx: (bb.x1 + bb.x2) / 2 + container.left }, caption };
  }, S3_FRAME);
  assert.ok(button.x >= icon.x2);
  assert.ok(button.x + button.width <= icon.cx + caption / 2 + 0.5);
  await toggle.click();
  await settled(page);
  assert.ok((await nodeIds(page)).includes('aws_s3_bucket.uploads'));
  await close();
});

test('NW の図: VPC をダブルクリックで畳むと、中どうしの線は消え、外との線は VPC に付く', async () => {
  const { page, close } = await openViewer(infra, { hash: 'view=unified' });
  const vpc = (await renderedBoxes(page))['aws_vpc.main'];
  const { x, y } = await page.evaluate(() => window.__iacview.cy.container().getBoundingClientRect().toJSON());
  await page.mouse.dblclick(x + vpc.x1 + 4, y + vpc.y2 - 4);
  await settled(page);
  const shown = await nodeIds(page);
  assert.ok(shown.includes('aws_vpc.main') && !shown.includes(API));
  const edges = await edgesOf(page);
  assert.deepEqual(edges.filter((e) => e.source === e.target), []);
  assert.ok(between(edges, 'aws_vpc.main', 'internet').length > 0);
  await close();
});

test('葉のノードには要約を出さず、開いた枠の見出しには要約を出す', async () => {
  const { page, close } = await openViewer(infra, { hash: 'view=unified' });
  assert.equal(await page.locator('.ov-caption .ov-summary').count(), 0);
  const vpcHead = page.locator('.ov-group', { hasText: '10.0.0.0/16' });
  assert.equal(await vpcHead.count(), 1);
  const head = await vpcHead.boundingBox();
  const vpc = (await renderedBoxes(page))['aws_vpc.main'];
  const origin = await page.evaluate(() => window.__iacview.cy.container().getBoundingClientRect().toJSON());
  assert.ok(Math.abs(head.x - (origin.x + vpc.x1)) < 2 && Math.abs(head.y - (origin.y + vpc.y1)) < 2, '見出しは VPC の枠の左上');
  await close();
});

test('ノードを選ぶと、つながる線だけを残してほかを薄くし、つながりを相手ごとに 1 行・同じラベルを 1 つにまとめて出す', async () => {
  const { page, close } = await openViewer(infra, { hash: 'view=unified' });
  await clickNode(page, API);
  assert.equal((await hashOf(page)).node, API);
  const edges = await edgesOf(page);
  const touching = edges.filter((e) => e.visible && (e.source === API || e.target === API));
  assert.ok(touching.length > 0 && touching.every((e) => e.classes.includes('neighbor') && e.opacity === 1));
  const far = edges.filter((e) => e.visible && e.source !== API && e.target !== API);
  assert.ok(far.length > 0 && far.every((e) => e.classes.includes('faded') && e.opacity < 1));

  const row = (service) => page.locator('#panel .conn-row').filter({ has: page.locator('.conn-service', { hasText: new RegExp(`^${service}$`) }) });
  const db = row('RDS');
  assert.equal(await db.count(), 1);
  assert.deepEqual(await db.locator('.what').allInnerTexts(), ['tcp/5432']);
  assert.deepEqual(await db.locator('.conn-kind').allInnerTexts(), ['ネットワーク', '依存']);
  const table = row('DynamoDB');
  assert.deepEqual(await table.locator('.conn-kind').allInnerTexts(), ['依存', '権限']);

  await db.click();
  await settled(page);
  assert.equal((await hashOf(page)).node, 'aws_db_instance.main');
  await press(page, 'Escape');
  assert.equal((await hashOf(page)).node, undefined);
  assert.ok((await edgesOf(page)).every((e) => !e.classes.includes('faded')));
  await close();
});

test('図に無いロールを選ぶと、それを使うサービスを選び、つながりは権限の視点から出す', async () => {
  const { page, close } = await openViewer(infra, { hash: 'view=unified&node=aws_iam_role.api_task' });
  const selected = await page.evaluate(() => window.__iacview.cy.$('.selected').map((n) => n.id()));
  assert.deepEqual(selected, [API]);
  assert.deepEqual(await texts(page, '#panel .back-link'), ['← ECS Service api']);
  const views = await page.locator('#panel .view-jump button').evaluateAll((bs) => bs.map((b) => [b.textContent, !b.disabled]));
  assert.deepEqual(views, [['索引', true], ['NW', false], ['処理フロー', false], ['デプロイ', false], ['権限', true]]);
  assert.ok((await texts(page, '#panel .conn-head')).some((t) => t.startsWith('入力')));
  assert.ok((await texts(page, '#panel .conn-kind')).includes('権限の利用'));

  await click(page, '#panel .back-link');
  assert.equal((await hashOf(page)).node, API);
  await click(page, '#panel .view-jump button:has-text("権限")');
  const hash = await hashOf(page);
  assert.deepEqual([hash.view, hash.item], ['permission', API]);
  await close();
});

test('線を選ぶと、同じ 2 点を結ぶ同じラベルの線を 1 行にまとめ、根拠を出す', async () => {
  const { page, close } = await openViewer(infra, { hash: 'view=unified' });
  await press(page, ']');
  const edge = (await edgesOf(page)).find((e) => e.source === API && e.target === 'aws_s3_bucket.uploads');
  await clickEdge(page, edge.id);
  assert.deepEqual(await texts(page, '#panel .title .edge-end'), ['api', 'uploads']);
  assert.deepEqual(await texts(page, '#panel .edge-label'), ['s3:PutObject\n依存\n権限']);
  assert.ok((await texts(page, '#panel .section h3')).some((t) => t.startsWith('根拠')));
  const selected = (await edgesOf(page)).filter((e) => e.classes.includes('selected')).map((e) => e.id);
  assert.deepEqual(selected, [edge.id]);
  await close();
});

test('往復の線は両向きの矢印 1 本にまとめてラベルを外し、端のノードを選ぶと向きごとに分けて出す', async () => {
  const model = modelOf(factsOf(workerPlan()));
  const { page, close } = await openViewer(model, { hash: 'view=unified' });
  await press(page, ']');
  const pair = between(await edgesOf(page), WORKER, JOBS).filter((e) => e.classes.includes('layer-data'));
  assert.equal(pair.length, 1);
  assert.ok(pair[0].classes.includes('bidirectional'));
  assert.deepEqual([pair[0].sourceArrow, pair[0].targetArrow, pair[0].label], ['triangle', 'triangle', '']);

  await clickNode(page, WORKER);
  const split = between(await edgesOf(page), WORKER, JOBS).filter((e) => e.classes.includes('layer-data'));
  assert.deepEqual(split.map((e) => e.label).sort(), ['sqs:ReceiveMessage', 'sqs:SendMessage']);
  assert.ok(split.every((e) => e.sourceArrow === 'none'));
  await close();
});

test('依存に含まれる権限の線は、依存を出している間は隠す。Shift + 数字でレイヤーを切り替え、URL に残す', async () => {
  const model = modelOf(factsOf(workerPlan()));
  const { page, close } = await openViewer(model, { hash: 'view=unified' });
  await press(page, ']');
  const permission = async () => (await edgesOf(page)).filter((e) => e.classes.includes('layer-permission'));
  assert.ok((await permission()).every((e) => !e.visible));
  await press(page, 'Shift+Digit3');
  assert.equal((await hashOf(page)).layers, 'network,data,permission');
  const covered = (await permission()).find((e) => e.classes.includes('covered'));
  assert.equal(covered.visible, false);
  await press(page, 'Shift+Digit2');
  assert.equal((await hashOf(page)).layers, 'network,permission');
  assert.equal((await permission()).find((e) => e.id === covered.id).visible, true);
  assert.ok((await edgesOf(page)).filter((e) => e.classes.includes('layer-data')).every((e) => !e.visible));
  assert.deepEqual(await page.locator('.layer-toggle').evaluateAll((bs) => bs.map((b) => b.getAttribute('aria-pressed'))), ['true', 'false', 'true']);
  await close();
});

test('ノードの左上に、自分への指摘を error と warning に分けた件数を出し、畳んだ枠には中の件数をまとめて出す', async () => {
  const model = modelOf(factsOfPath(new URL('../../../clouds/gcp/test/fixtures/deep/plan.json', import.meta.url).pathname));
  const { parents, serviceFrames } = model.views.unified;
  const frame = serviceFrames.find((f) => model.findings.some((x) => parents[x.target] === f && x.severity === 'warning'));
  const inside = model.findings.filter((x) => parents[x.target] === frame && x.severity === 'warning').length;
  const { page, close } = await openViewer(model, { hash: 'view=unified' });
  const marks = await page.locator('.ov-marks').evaluateAll((els) => els.map((e) => ({ text: e.textContent, box: e.getBoundingClientRect().toJSON() })));
  const origin = await page.evaluate(() => window.__iacview.cy.container().getBoundingClientRect().toJSON());
  const box = (await renderedBoxes(page))[frame];
  const mark = marks.find((m) => Math.abs(m.box.right - (origin.x + box.x1)) < 4 && Math.abs(m.box.top + m.box.height / 2 - (origin.y + box.y1)) < 2);
  assert.equal(mark?.text, `▲ ${inside}`);
  await close();
});

test('評価しなかったモデルには、指摘の印を出さない', async () => {
  const { page, close } = await openViewer(deriveModel(factsOfPath(`${INFRA}plan.json`, INFRA)), { hash: 'view=unified' });
  assert.equal(await page.locator('.ov-mark').count(), 0);
  assert.equal(await page.locator('#finding-count button').count(), 0);
  await close();
});

test('処理フロー: 選んだノードの上流と下流だけを濃く出し、範囲だけ表示で横の枝を外し、全体を表示で戻す', async () => {
  const { page, close } = await openViewer(infra, { hash: 'view=unified' });
  await press(page, '3');
  assert.equal((await hashOf(page)).view, 'flow');
  assert.equal(await page.locator('.view-tab[aria-selected="true"] .ja').innerText(), '処理フロー');
  const all = await nodeIds(page);
  await clickNode(page, 'aws_sqs_queue.uploaded');
  const faded = await page.evaluate(() => window.__iacview.cy.nodes('.faded').map((n) => n.id()).sort());
  assert.ok(faded.includes('aws_secretsmanager_secret.db') && faded.includes('aws_db_instance.main'));
  assert.ok(!faded.includes('aws_s3_bucket.uploads') && !faded.includes('aws_sqs_queue.uploaded_dlq'));

  const before = await page.evaluate(() => ({ zoom: window.__iacview.cy.zoom(), pan: window.__iacview.cy.pan() }));
  await click(page, '#panel .range-toggle');
  assert.deepEqual(await nodeIds(page), all.filter((id) => !faded.includes(id)));
  assert.equal(await page.locator('#panel .range-toggle').innerText(), '全体を表示');
  await click(page, '#panel .range-toggle');
  assert.deepEqual(await nodeIds(page), all);
  const restored = await page.evaluate(() => ({ zoom: window.__iacview.cy.zoom(), pan: window.__iacview.cy.pan() }));
  assert.deepEqual(restored, before);
  await close();
});

test('処理フローは、起点の種類が同じ塊を続けて並べる', async () => {
  const model = modelOf(factsOfPath(new URL('../../../clouds/aws/test/fixtures/services/plan.json', import.meta.url).pathname));
  const { page, close } = await openViewer(model, { hash: 'view=flow' });
  const order = await page.evaluate(() => {
    const { cy } = window.__iacview;
    const origins = (component) => component.nodes().filter((n) => n.indegree(false) === 0).map((n) => n.data('kind')).sort()[0];
    return cy.elements().components().map((c) => ({ first: cy.nodes().indexOf(c.nodes()[0]), kind: origins(c) ?? c.nodes()[0].data('kind') })).sort((a, b) => a.first - b.first).map((c) => c.kind);
  });
  assert.ok(order.length > 2);
  assert.deepEqual(order, order.toSorted((a, b) => a.localeCompare(b)));
  await close();
});

test('検索で名前を選ぶと、そのノードを選んで画面の中に寄せる。/ で検索欄に移り、Esc で抜けても選択は残す', async () => {
  const { page, close } = await openViewer(infra, { hash: 'view=unified' });
  await press(page, '/');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'search');
  await page.locator('#search').fill('thumbnail');
  await press(page, 'Enter');
  assert.equal((await hashOf(page)).node, 'aws_lambda_function.thumbnail');
  const box = (await renderedBoxes(page))['aws_lambda_function.thumbnail'];
  const canvas = await page.evaluate(() => ({ w: window.__iacview.cy.width(), h: window.__iacview.cy.height() }));
  assert.ok(box.x1 >= 0 && box.y1 >= 0 && box.x2 <= canvas.w && box.y2 <= canvas.h);
  await press(page, 'Escape');
  assert.equal(await page.evaluate(() => document.activeElement.id), '');
  assert.equal((await hashOf(page)).node, 'aws_lambda_function.thumbnail');
  await close();
});

test('どの視点の線の種類も、画面の呼び方で出す', async () => {
  const model = modelOf(factsOfPath(new URL('../../../clouds/gcp/test/fixtures/deep/plan.json', import.meta.url).pathname));
  const edges = ['unified', 'flow', 'deploy', 'permission'].flatMap((v) => model.views[v].edges);
  const raw = new Set(edges.map((e) => e.kind));
  assert.ok(raw.has('preset'));
  const oneNodePerKind = [...new Set([...Map.groupBy(edges, (e) => e.kind).values()].map(([e]) => e.source))];
  const { page, close } = await openViewer(model, { hash: 'view=index' });
  const tags = new Set();
  for (const id of oneNodePerKind) {
    await page.evaluate((node) => new Promise((done) => {
      window.addEventListener('hashchange', () => requestAnimationFrame(done), { once: true });
      location.hash = new URLSearchParams({ view: 'index', node }).toString();
    }), id);
    (await texts(page, '#panel .conn-line .what, #panel .conn-kind')).forEach((t) => tags.add(t));
  }
  assert.ok(tags.has('定義済みの権限'));
  assert.deepEqual([...tags].filter((t) => raw.has(t)), []);
  await close();
});

test('処理フローの図: 配置は HTML で重ねる名前の分も場所を空けるので、名前はほかの名前にもアイコンにも重ならない', async () => {
  const { page, close } = await openViewer(infra, { hash: 'view=flow', width: 2400, height: 1400 });
  const { icons, captions } = await page.evaluate(() => {
    const { cy } = window.__iacview;
    const origin = cy.container().getBoundingClientRect();
    const icons = cy.nodes(':childless').filter((n) => n.visible()).map((n) => {
      const bb = n.renderedBoundingBox({ includeLabels: false });
      return { x1: bb.x1 + origin.left, x2: bb.x2 + origin.left, y1: bb.y1 + origin.top, y2: bb.y2 + origin.top };
    });
    const box = (el) => {
      const r = el.getBoundingClientRect();
      return { x1: r.left, x2: r.right, y1: r.top, y2: r.bottom };
    };
    const captions = [...document.querySelectorAll('.ov-caption')].map((caption) => [...caption.children].map(box));
    return { icons, captions };
  });
  const overlaps = (a, b) => a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2;
  const collide = (texts, others) => texts.some((t) => others.some((o) => overlaps(t, o)));
  assert.ok(captions.length > 3);
  assert.equal(captions.length, icons.length);
  assert.deepEqual(captions.filter((texts) => collide(texts, icons)), []);
  assert.deepEqual(captions.filter((texts, i) => captions.some((others, j) => i !== j && collide(texts, others))), []);
  await close();
});
