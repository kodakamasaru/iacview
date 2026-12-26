import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { click, clickNode, closeBrowser, contains, hashOf, openViewer, press, renderedBoxes, settled, texts } from '../../../test/support/screens/viewer.mjs';
import { factsOf, factsOfPath, modelOf, planDocument } from '../../../test/support/inputs/input.mjs';
import { reference, toPlan } from '../../../iac/intermediate.mjs';

after(closeBrowser);

const fixture = (path) => {
  const url = new URL(path, import.meta.url).pathname;
  return modelOf(factsOfPath(`${url}plan.json`, url));
};

const r = (type, name, values = {}, expressions = {}) => ({ type, name, values, expressions });
const ref = (address, attribute = 'id') => reference(`${address}.${attribute}`, address);
const trust = (service) => JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Principal: { Service: service }, Action: 'sts:AssumeRole' }] });
const allow = (actions, resources) => JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: actions, Resource: resources }] });
const bucket = (name) => r('aws_s3_bucket', name, { bucket: name, arn: `arn:aws:s3:::${name}` });
const role = (name, service, actions, resources) => [
  r('aws_iam_role', name, { name, ...(service ? { assume_role_policy: trust(service) } : {}) }),
  r('aws_iam_role_policy', name, { name, policy: allow(actions, resources) }, { role: ref(`aws_iam_role.${name}`) }),
];

const grants = () =>
  modelOf(
    factsOf(
      planDocument(
        toPlan({
          resources: [
            bucket('photos'),
            bucket('logs'),
            ...role('reader', 'lambda.amazonaws.com', ['s3:GetObject'], ['arn:aws:s3:::photos/*', 'arn:aws:s3:::logs/*']),
            r('aws_lambda_function', 'reader', { function_name: 'reader' }, { role: ref('aws_iam_role.reader', 'arn') }),
            ...role('orphan', null, ['s3:PutObject'], ['arn:aws:s3:::logs/*']),
            ...role('task', 'ecs-tasks.amazonaws.com', ['s3:PutObject'], ['arn:aws:s3:::photos/*']),
            ...role('exec', 'ecs-tasks.amazonaws.com', ['s3:DeleteObject'], ['arn:aws:s3:::photos/*']),
            r('aws_ecs_task_definition', 'app', { family: 'app' }, { task_role_arn: ref('aws_iam_role.task', 'arn'), execution_role_arn: ref('aws_iam_role.exec', 'arn') }),
            r('aws_ecs_service', 'app', { name: 'app' }, { task_definition: ref('aws_ecs_task_definition.app', 'arn') }),
          ],
        }),
      ),
    ),
  );

const listItems = (page) => texts(page, '#perm-list .perm-item .perm-item-name');
const groupHeads = (page) => page.locator('#perm-list .perm-group-head').evaluateAll((els) => els.map((e) => [e.querySelector('.perm-item-name').textContent, e.getAttribute('aria-expanded')]));
const columns = (page) => texts(page, '#perm-body .perm-table th');
const tableRows = (page) => page.locator('#perm-body .perm-table tbody tr').evaluateAll((rows) => rows.map((row) => [...row.cells].map((cell) => [...cell.querySelectorAll('.perm-name, .perm-operation, .perm-none, .perm-except, .perm-policy, .perm-deny')].map((e) => e.textContent))));
const common = (page) => page.locator('#perm-body .perm-common-row').evaluateAll((rows) => rows.map((row) => [row.querySelector('.perm-common-label').textContent, row.querySelector('.perm-common-value').innerText]));

test('権限の表: 軸ごとの一覧は種類でまとめて畳み、項目を押すとその行を出す。ロールの一覧は塊に分けない', async () => {
  const { page, errors, close } = await openViewer(fixture('../../../infra/'), { hash: 'view=permission' });
  assert.equal(await page.locator('#perm-body').innerText(), '未選択');
  assert.deepEqual(await groupHeads(page), [['ECS Service', 'false'], ['Lambda', 'false'], ['S3', 'false']]);
  assert.deepEqual(await listItems(page), []);
  await click(page, '#perm-list .perm-group-head:has-text("ECS Service")');
  await click(page, '#perm-list .perm-item:has-text("api")');
  const hash = await hashOf(page);
  assert.deepEqual([hash.mode, hash.axis, hash.item], ['table', 'source', 'aws_ecs_service.api']);
  assert.equal(await page.locator('#perm-list .perm-item[aria-current="true"] .perm-item-name').innerText(), 'api');
  assert.deepEqual(await columns(page), ['操作対象', 'ロール', '許可内容', 'ポリシー']);
  assert.equal((await tableRows(page)).length, 4);
  const inferred = page.locator('#perm-body td.perm-inferred').first();
  assert.ok((await inferred.getAttribute('title')).includes(':'), '推定した許可内容には、元のアクションを添える');

  await click(page, '#perm-axes .perm-axis:has-text("ロール")');
  assert.deepEqual([(await hashOf(page)).axis, (await hashOf(page)).item], ['role', undefined]);
  assert.equal(await page.locator('#perm-list .perm-group').count(), 0);
  assert.deepEqual(await listItems(page), ['api-exec', 'api-task', 'thumbnail']);
  assert.deepEqual(errors, []);
  await close();
});

test('全行で同じになるリソース・ロール・ポリシーは列から外して上にまとめ、ポリシーを押すと中身を開く', async () => {
  const { page, close } = await openViewer(fixture('../../../infra/'), { hash: 'view=permission&axis=role&item=aws_iam_role.api_task' });
  assert.deepEqual(await common(page), [['操作者', 'apiECS Service'], ['ポリシー', 'api_task']]);
  assert.deepEqual(await columns(page), ['操作対象', '許可内容']);
  assert.deepEqual(await tableRows(page), [[['uploads'], ['書き込み']], [['photos'], ['読み取り']], [['thumbnails'], ['読み取り']]]);
  await click(page, '#perm-body .perm-policy');
  assert.equal(await page.locator('#perm-body .perm-policy').getAttribute('aria-expanded'), 'true');
  assert.match(await page.locator('#perm-body .perm-policy-open').innerText(), /s3:PutObject/);

  await click(page, '#perm-body .perm-ref:has-text("photos")');
  const hash = await hashOf(page);
  assert.deepEqual([hash.axis, hash.item], ['target', 'aws_dynamodb_table.photos']);
  assert.deepEqual(await groupHeads(page).then((heads) => heads.find(([name]) => name === 'DynamoDB')), ['DynamoDB', 'true']);
  await close();
});

test('許可先で選ぶとロールの無い許可も行に出し、条件付きの許可は操作対象に呼び方を添える', async () => {
  const { page, close } = await openViewer(fixture('../../../infra/'), { hash: 'view=permission&axis=target&item=aws_sqs_queue.uploaded' });
  assert.deepEqual(await columns(page), ['操作者', '操作対象', 'ロール', '許可内容', 'ポリシー']);
  assert.deepEqual(await tableRows(page), [
    [['thumbnail'], ['uploaded'], ['thumbnail'], ['書き込み', '読み取り'], ['thumbnail']],
    [['uploads'], ['uploaded', '条件付き'], [], ['書き込み'], ['uploaded']],
  ]);
  await click(page, '#perm-body .perm-ref:has-text("uploads")');
  assert.equal((await hashOf(page)).axis, 'source');
  assert.deepEqual((await tableRows(page))[0][0], ['uploaded', '条件付き']);
  await close();
});

test('同じロールで同じ許可内容の相手は 1 行にまとめ、使うものが読めないロールは不明と出し、操作者の一覧には出さない', async () => {
  const model = grants();
  const { page, close } = await openViewer(model, { hash: 'view=permission&axis=source&item=aws_lambda_function.reader' });
  const rows = await tableRows(page);
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0][0].toSorted(), rows[0][1]], [['logs', 'photos'], ['読み取り']]);
  const sources = await page.evaluate(() => [...document.querySelectorAll('#perm-list .perm-group-head .perm-item-name')].map((e) => e.textContent));
  assert.ok(!sources.includes('不明'));
  await click(page, '#perm-axes .perm-axis:has-text("ロール")');
  await click(page, '#perm-list .perm-item:has-text("orphan")');
  assert.deepEqual(await common(page), [['操作者', '不明'], ['ポリシー', 'orphan']]);
  await close();
});

test('図: ロールで選ぶとロールの枠の中にリソースを置き、枠から許可先へ線を引く。リソースで選ぶとロールを通さない', async () => {
  const model = fixture('../../../test/fixtures/style/base/');
  const byRole = await openViewer(model, { hash: 'view=permission&mode=graph&axis=role&item=aws_iam_role.web' });
  const boxes = await renderedBoxes(byRole.page);
  assert.ok(contains(boxes['aws_iam_role.web'], boxes['aws_instance.web']));
  const edges = await byRole.page.evaluate(() => window.__iacview.cy.edges().map((e) => [e.source().id(), e.target().id(), e.data('label')]));
  assert.deepEqual(edges, [['aws_iam_role.web', 'aws_s3_bucket.b', 'すべて']]);
  const named = await byRole.page.evaluate(() => window.__iacview.cy.nodes().map((n) => n.data('name')));
  assert.ok(named.includes('すべての EC2'), 'リソース名だけの相手もノードにする');
  assert.equal(await byRole.page.locator('#perm-head .detail-step[aria-pressed="true"]').innerText(), '図');
  await byRole.close();

  const bySource = await openViewer(model, { hash: 'view=permission&mode=graph&axis=source&item=aws_lambda_function.fn' });
  const sourceIds = await bySource.page.evaluate(() => window.__iacview.cy.nodes().map((n) => n.id()));
  assert.ok(!sourceIds.includes('aws_iam_role.fn'));
  assert.ok((await bySource.page.evaluate(() => window.__iacview.cy.edges().map((e) => e.source().id()))).every((id) => id === 'aws_lambda_function.fn'));
  await click(bySource.page, '#perm-head .detail-step:has-text("表")');
  assert.equal((await hashOf(bySource.page)).mode, 'table');
  assert.equal(await bySource.page.locator('#perm-body .perm-table').count(), 1);
  await bySource.close();
});

test('許可先で選ぶと、そのリソースを含む全リソース許可も行に入り、図ではその線を選んだリソースへ直接つなぐ', async () => {
  const model = fixture('../../../test/fixtures/style/base/');
  const { page, close } = await openViewer(model, { hash: 'view=permission&axis=target&item=aws_s3_bucket.b' });
  assert.deepEqual((await tableRows(page)).map((row) => row[0]), [['web', 'すべての EC2'], ['worker'], ['すべての相手']]);
  await click(page, '#perm-head .detail-step:has-text("図")');
  const edges = await page.evaluate(() => window.__iacview.cy.edges().map((e) => [e.source().id(), e.target().id()]));
  assert.ok(edges.some(([source, target]) => source === 'aws_iam_role.fn' && target === 'aws_s3_bucket.b'));
  assert.ok(!(await page.evaluate(() => window.__iacview.cy.nodes().map((n) => n.id()))).some((id) => id.startsWith('all:')));
  await close();
});

test('操作対象をリソースで言えない許可は、操作対象の一覧に出さず、行では呼び方で出す', async () => {
  const { page, close } = await openViewer(fixture('../../../iac/terragrunt/test/fixtures/whole/'), { hash: 'view=permission&axis=target' });
  assert.equal(await page.locator('#perm-list > *').count(), 0);
  await click(page, '#perm-axes .perm-axis:has-text("操作者")');
  await click(page, '#perm-list .perm-group-head');
  await click(page, '#perm-list .perm-item');
  assert.deepEqual(await columns(page), ['操作対象', '許可内容']);
  assert.deepEqual(await tableRows(page), [[['なし'], ['なし']]]);
  await close();
});

test('同じリソースが複数のロールを使うときは、それぞれのロールの枠に写しを置く', async () => {
  const { page, close } = await openViewer(grants(), { hash: 'view=permission&mode=graph&axis=target&item=aws_s3_bucket.photos' });
  const placed = await page.evaluate(() => window.__iacview.cy.nodes().filter((n) => n.data('name') === 'app').map((n) => n.parent().id()));
  assert.deepEqual(placed.toSorted(), ['aws_iam_role.exec', 'aws_iam_role.task']);
  const boxes = await renderedBoxes(page, 'node:parent');
  assert.ok(!Object.values(boxes).some((a, i, all) => all.slice(i + 1).some((b) => a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2)), 'ロールの枠どうしは重ならない');
  const copies = await page.evaluate(() => window.__iacview.cy.nodes().filter((n) => n.data('name') === 'app').map((n) => n.id()));
  assert.ok(copies.some((id) => id !== 'aws_ecs_service.app'));
  await clickNode(page, copies.find((id) => id !== 'aws_ecs_service.app'));
  assert.equal((await hashOf(page)).node, 'aws_ecs_service.app', '写しを選ぶと元のリソースを選ぶ');
  await close();
});

test('範囲の読めない許可はどのリソースの行にも出し、図の外の相手は操作対象の項目になる', async () => {
  const opaque = fixture('../../../iac/terraform/test/fixtures/fix2-tf/tf2/');
  const row = opaque.views.permission.table.rows.find((x) => x.opaque);
  const resource = opaque.views.permission.table.resources.find((id) => id !== row.target);
  const first = await openViewer(opaque, { hash: `view=permission&axis=target&item=${encodeURIComponent(resource)}` });
  assert.equal((await hashOf(first.page)).item, resource);
  assert.ok((await tableRows(first.page)).length > 0);
  await first.close();

  const outside = fixture('../../../clouds/aws/test/fixtures/fix6-aws/tf/');
  const label = outside.views.permission.table.rows.find((x) => x.outside).targetLabel;
  const second = await openViewer(outside, { hash: 'view=permission&axis=target' });
  await click(second.page, '#perm-list .perm-group-head:has-text("図の外")');
  assert.ok((await listItems(second.page)).includes(label));
  await click(second.page, `#perm-list .perm-item[title="${label}"]`);
  assert.equal((await hashOf(second.page)).item, label);
  assert.equal(await second.page.locator('#perm-head h2').innerText(), label);
  assert.ok((await tableRows(second.page)).length > 0);
  await second.close();
});

test('検索は一覧を、関係する行の文字で絞る。/ で検索欄に移る', async () => {
  const { page, close } = await openViewer(fixture('../../../infra/'), { hash: 'view=permission&axis=role' });
  await press(page, '/');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'perm-query');
  await page.keyboard.type('dynamodb:PutItem');
  await settled(page);
  assert.deepEqual(await listItems(page), ['thumbnail']);
  await page.locator('#perm-query').fill('SECRETSMANAGER 読み取り');
  await settled(page);
  assert.deepEqual(await listItems(page), ['api-exec']);
  await close();
});

test('権限の持ち主が操作者のときは、自分を自分の枠に入れない', async () => {
  const model = fixture('../../../clouds/azure/test/fixtures/');
  const row = model.views.permission.table.rows.find((x) => x.role && x.sources.some((s) => s.id === x.role));
  const { page, close } = await openViewer(model, { hash: `view=permission&mode=graph&axis=role&item=${encodeURIComponent(row.role)}` });
  const node = await page.evaluate((id) => {
    const found = window.__iacview.cy.getElementById(id);
    return { exists: found.nonempty(), parent: found.parent().id() ?? null, isParent: found.isParent() };
  }, row.role);
  assert.deepEqual(node, { exists: true, parent: null, isParent: false });
  await close();
});

test('範囲の読めない許可は、権限の図で「範囲不明」のノードへの線になる', async () => {
  const unclear = fixture('../../../clouds/aws/test/fixtures/fix4-policy/tf2/');
  const { page, errors, close } = await openViewer(unclear, { hash: `view=permission&mode=graph&axis=role&item=${encodeURIComponent('aws_iam_role.r2')}` });
  const lines = await page.evaluate(() => window.__iacview.cy.edges().map((e) => [e.source().data('name'), e.target().data('name')]));
  assert.deepEqual(lines, [['r2', 'DynamoDB（範囲不明）']]);
  assert.deepEqual(errors, []);
  await close();
});
