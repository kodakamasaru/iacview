import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { JOBS, WORKER, click, clickEdge, closeBrowser, clickNode, edgesOf, hashOf, nodeIds, openViewer, press, texts, workerPlan } from '../../../test/support/screens/viewer.mjs';
import { factsOf } from '../../../test/support/inputs/input.mjs';
import { deriveDiffModel } from '../../../model/derive/diff.mjs';
import { evaluate } from '../../../model/evaluate/evaluate.mjs';
import { reference } from '../../../iac/intermediate.mjs';

after(closeBrowser);

const FRAME = 'svc:region:リージョン不明:aws_sqs_queue';
const RIGHT = 'aws_sqs_queue.right';
const TABLE = 'aws_dynamodb_table.events';
const EXTRA = 'aws_sqs_queue.extra';
let model;

before(() => {
  const added = [
    { type: 'aws_sqs_queue', name: 'extra', values: { name: 'extra' } },
    {
      type: 'aws_lambda_event_source_mapping',
      name: 'extra',
      values: {},
      expressions: { event_source_arn: reference('aws_sqs_queue.extra.arn', 'aws_sqs_queue.extra'), function_name: reference('aws_lambda_function.worker.arn', 'aws_lambda_function.worker') },
    },
  ];
  const audit = {
    type: 'aws_iam_role_policy',
    name: 'audit',
    values: { policy: JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: 'logs:PutLogEvents', Resource: 'arn:aws:logs:ap-northeast-1:111122223333:log-group:audit' }] }) },
    expressions: { role: reference('aws_iam_role.worker.id', 'aws_iam_role.worker') },
  };
  const beforeFacts = factsOf(workerPlan({ extra: [audit] }));
  const afterFacts = factsOf(workerPlan({ actions: ['sqs:SendMessage'], without: [RIGHT, TABLE, 'aws_lambda_event_source_mapping.stream'], extra: added }));
  model = deriveDiffModel(beforeFacts, afterFacts, evaluate(afterFacts), evaluate(beforeFacts));
});

const colorOf = (page, variable) =>
  page.evaluate((name) => {
    const context = document.createElement('canvas').getContext('2d');
    context.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    context.fillRect(0, 0, 1, 1);
    const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
    return `rgb(${r},${g},${b})`;
  }, variable);

const pairOf = (e) => [e.source, e.target].sort().join();

test('差分モード: 線とノードを状態の色で描き、ラベルに + / − / 前 → 後 を出す。畳んだ枠は中身の状態をまとめる', async () => {
  const { page, errors, close } = await openViewer(model, { hash: 'view=unified' });
  assert.equal(await page.locator('#diff-bar .layer-toggle').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await texts(page, '#diff-bar .diff-counts'), ['リソース\n+1\n−2\n~1', '線\n+1\n−3\n~3']);
  assert.ok((await texts(page, '#legend li')).includes('変更（前 → 後）'));

  const collapsed = (await page.evaluate((id) => window.__iacview.cy.getElementById(id).classes(), FRAME));
  assert.ok(collapsed.includes('diff-changed'), '追加と削除が混ざる枠は変更');
  await press(page, ']');
  const opened = await page.evaluate((id) => window.__iacview.cy.getElementById(id).classes(), FRAME);
  assert.ok(!opened.some((c) => c.startsWith('diff-')), '開いた枠には印を付けない');
  const nodeClass = await page.evaluate(() => Object.fromEntries(window.__iacview.cy.nodes().map((n) => [n.id(), n.classes().find((c) => c.startsWith('diff-'))])));
  assert.deepEqual([nodeClass[RIGHT], nodeClass[TABLE], nodeClass[EXTRA], nodeClass[JOBS]], ['diff-removed', 'diff-removed', 'diff-added', 'diff-unchanged']);

  const [added, removed, changed, unchanged] = await Promise.all(['--diff-added', '--diff-removed', '--diff-changed', '--diff-unchanged'].map((v) => colorOf(page, v)));
  const edges = await edgesOf(page);
  const from = (source) => edges.find((e) => e.source === source && e.target === WORKER);
  assert.deepEqual([from(EXTRA).label, from(EXTRA).color], ['+ poll', added]);
  assert.deepEqual([from(RIGHT).label, from(RIGHT).color], ['− poll', removed]);
  assert.equal(from('aws_sqs_queue.left').color, changed);
  const merged = edges.find((e) => e.classes.includes('layer-data') && pairOf(e) === [JOBS, WORKER].sort().join());
  assert.equal(merged.color, removed, '変更なしと削除をまとめた線は、変更なしを数えず削除として見せる');
  assert.notEqual(unchanged, changed);

  await press(page, 'Shift+Digit3');
  await clickNode(page, WORKER);
  const focused = await edgesOf(page);
  const permission = focused.find((e) => e.classes.includes('layer-permission') && pairOf(e) === [JOBS, WORKER].sort().join());
  assert.equal(permission.label, 'sqs:SendMessage/ReceiveMessage → sqs:SendMessage');
  assert.equal(permission.color, changed);
  assert.deepEqual(focused.filter((e) => e.classes.includes('layer-data') && pairOf(e) === [JOBS, WORKER].sort().join()).map((e) => e.label).sort(), ['sqs:SendMessage', '− sqs:ReceiveMessage']);
  const far = focused.filter((e) => e.source !== WORKER && e.target !== WORKER);
  assert.ok(far.every((e) => e.opacity < 1), '差分の色でも、選んでいない線は薄くする');
  assert.deepEqual(errors, []);
  await close();
});

test('線のパネルに、同じ 2 点の線の差分の印と、ラベル・根拠の前 → 後、逆向きの線を出す', async () => {
  const { page, close } = await openViewer(model, { hash: 'view=unified' });
  await press(page, ']');
  const left = (await edgesOf(page)).find((e) => e.source === 'aws_sqs_queue.left');
  await clickEdge(page, left.id);
  assert.match(await page.locator('#panel').innerText(), /差分\n+変更\n+根拠: 推定 → 記述/);
  await press(page, 'Shift+Digit3');
  const permission = (await edgesOf(page)).find((e) => e.classes.includes('layer-permission') && pairOf(e) === [JOBS, WORKER].sort().join());
  await clickEdge(page, permission.id);
  assert.match(await page.locator('#panel').innerText(), /差分\n+変更削除\n+sqs:SendMessage\/ReceiveMessage → sqs:SendMessage/);
  assert.deepEqual(await texts(page, '#panel .edge-label'), ['sqs:SendMessage\n権限\n依存', '← sqs:ReceiveMessage\n依存']);
  await close();
});

test('D で差分を切ると、削除したノード・線・権限の行・索引の値を除き、削除したノードの選択も外す。もう一度 D で戻す', async () => {
  const { page, close } = await openViewer(model, { hash: `view=unified&node=${TABLE}` });
  await press(page, ']');
  const withRemoved = await nodeIds(page);
  assert.ok(withRemoved.includes(TABLE) && withRemoved.includes(RIGHT));

  await press(page, 'd');
  const hash = await hashOf(page);
  assert.deepEqual([hash.diff, hash.node], ['0', undefined]);
  assert.deepEqual(await nodeIds(page), withRemoved.filter((id) => id !== TABLE && id !== RIGHT));
  const edges = await edgesOf(page);
  assert.ok(edges.every((e) => !e.classes.some((c) => c.startsWith('diff-'))));
  assert.ok(!edges.some((e) => e.source === JOBS && e.target === WORKER));
  assert.deepEqual(await texts(page, '#diff-bar .diff-counts'), []);
  assert.ok(!(await texts(page, '#legend li')).includes('変更（前 → 後）'));

  await press(page, '1');
  assert.ok(!(await texts(page, '#index-facets h2')).includes('差分'));
  assert.ok(!(await texts(page, '#index-facets .facet-label')).includes('DynamoDB'));
  assert.ok(!(await texts(page, '#index-table .index-name')).includes('events'));
  assert.equal(await page.locator('#index-table tr[data-diff]').count(), 0);

  await press(page, 'D');
  assert.equal((await hashOf(page)).diff, undefined);
  assert.ok((await texts(page, '#index-facets h2')).includes('差分'));
  assert.ok((await texts(page, '#index-facets .facet-label')).includes('DynamoDB'));
  assert.ok((await texts(page, '#index-table .index-name')).includes('events'));
  assert.equal(await page.locator('#index-table tr[data-diff="removed"]').count(), 2);
  await close();
});

test('権限の表: 差分モードでは削除した行と変わった項目に印を付け、差分を切ると削除した行を除く', async () => {
  const { page, close } = await openViewer(model, { hash: 'view=permission&axis=role&item=aws_iam_role.worker' });
  assert.ok((await texts(page, '#perm-list .perm-item .perm-diff')).includes('~'));
  const rowDiffs = await page.locator('#perm-body tbody tr').evaluateAll((rows) => rows.map((r) => r.dataset.diff ?? null));
  assert.ok(rowDiffs.includes('changed') && rowDiffs.includes('removed'));
  await click(page, '#diff-bar .layer-toggle');
  assert.equal((await hashOf(page)).diff, '0');
  assert.equal(await page.locator('#perm-body tbody tr').count(), rowDiffs.filter((d) => d !== 'removed').length);
  assert.equal(await page.locator('#perm-list .perm-diff').count(), 0);
  assert.equal(await page.locator('#perm-body tbody tr[data-diff]').count(), 0);
  await close();
});
