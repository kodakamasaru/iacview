import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REAL, drawHtml } from '../support/cli.mjs';
import { goldens } from '../support/golden.mjs';
import { clickNode, closeBrowser, hashOf, openFile, press, settled } from '../support/viewer.mjs';

after(closeBrowser);

const { screens, unusedGoldens } = goldens(import.meta.url);

const ECS_FULLSTACK = join(REAL, 'ecs-fullstack/Infrastructure');
const ECS_FARGATE = join(REAL, 'ecs-fargate/examples/fargate');
const UNREAD_POLICY = join(REAL, '../review/fix4-policy/tf2');
const API_DDB = join(REAL, 'apigw-lambda-ddb/apigw-lambda-dynamodb-terraform');
const EVENTS = join(REAL, 'eventbridge-sns-lambda/eventbridge-sns-lambda-terraform');
const LAMBDA = 'aws_lambda_function.apigw_lambda_ddb';
const ROLE = 'aws_iam_role.lambda_exec';
const TOPIC = 'aws_sns_topic.MySNSTopic';
const SUBSCRIBED = ['aws_sns_topic_subscription.sns-topic', 'aws_lambda_permission.with_sns'];

async function opened(dir, hash, options = {}) {
  const { file, cleanup } = drawHtml(dir, options);
  const viewer = await openFile(file, { hash, cleanup });
  return viewer;
}

async function show(page, hash) {
  await page.evaluate((h) => {
    location.hash = h;
  }, hash);
  await settled(page);
}

const visibleNodes = (page) => page.evaluate(() => window.__infralens.cy.nodes(':visible').length);

function planWithout(dir, addresses) {
  const plan = JSON.parse(readFileSync(join(dir, 'plan.json'), 'utf8'));
  const kept = (r) => !addresses.includes(r.address);
  plan.planned_values.root_module.resources = plan.planned_values.root_module.resources.filter(kept);
  plan.resource_changes = plan.resource_changes.filter(kept);
  plan.configuration.root_module.resources = plan.configuration.root_module.resources.filter(kept);
  const out = mkdtempSync(join(tmpdir(), 'infralens-before-'));
  writeFileSync(join(out, 'plan.json'), JSON.stringify(plan));
  return { before: `${join(out, 'plan.json')}:${dir}`, cleanup: () => rmSync(out, { recursive: true, force: true }) };
}

test('ECS の構成を初めて開き、一覧で探してから NW で中を見る', screens(async (shoot) => {
  const { page, errors, close } = await opened(ECS_FULLSTACK);
  assert.equal(await page.evaluate(() => document.body.dataset.view), 'index');
  const rows = await page.locator('#index-table tbody tr').count();
  await shoot(page, 'first-open', '初めて開いたところ。リソースの一覧');
  await page.locator('#index-query').fill('codebuild');
  await settled(page);
  assert.ok((await page.locator('#index-table tbody tr').count()) < rows, '検索で行が絞られる');
  await shoot(page, 'index-search', '一覧を「codebuild」で絞り込んだところ');
  await show(page, 'view=unified');
  const collapsed = await visibleNodes(page);
  await shoot(page, 'nw', 'NW。枠は畳んだまま全体が収まる');
  await press(page, ']');
  assert.ok((await visibleNodes(page)) > collapsed, '枠を開くと中のノードが見える');
  await shoot(page, 'nw-expanded', '枠をすべて開いた NW');
  assert.deepEqual(errors, []);
  await close();
}));

test('Lambda を選んで、詳細と指摘を見る', screens(async (shoot) => {
  const { page, errors, close } = await opened(API_DDB, 'view=unified');
  await press(page, ']');
  await shoot(page, 'finding-marks', '指摘のある Lambda に印が付いた NW');
  await clickNode(page, LAMBDA);
  assert.equal((await hashOf(page)).node, LAMBDA);
  await shoot(page, 'detail', 'Lambda を選んで詳細パネルを開いたところ');
  assert.deepEqual(errors, []);
  await close();
}));

test('権限を表と図で確かめる', screens(async (shoot) => {
  const { page, errors, close } = await opened(API_DDB, `view=permission&axis=source&item=${encodeURIComponent(LAMBDA)}`);
  assert.equal(await page.evaluate(() => document.body.dataset.perm), 'table');
  assert.ok((await page.locator('#perm-body tr').count()) > 0, 'Lambda の許可を行に出す');
  await shoot(page, 'permission-table', 'Lambda が操作者の権限の表');
  await show(page, `view=permission&mode=graph&axis=role&item=${encodeURIComponent(ROLE)}`);
  await shoot(page, 'permission-graph', 'ロールで選んだ権限の図');
  assert.deepEqual(errors, []);
  await close();
}));

test('データの置き場と、処理の流れを追う', screens(async (shoot) => {
  const { page, errors, close } = await opened(API_DDB, 'view=unified&layers=data');
  await press(page, ']');
  await shoot(page, 'data', 'データの層だけを出した NW');
  await show(page, 'view=flow');
  await shoot(page, 'flow', '処理フロー');
  assert.deepEqual(errors, []);
  await close();
}));

test('デプロイの順を見る', screens(async (shoot) => {
  const { page, errors, close } = await opened(ECS_FARGATE, 'view=deploy');
  await shoot(page, 'deploy', 'デプロイ');
  assert.deepEqual(errors, []);
  await close();
}));

test('PR で SNS から Lambda を呼ぶ変更を見る', screens(async (shoot) => {
  const previous = planWithout(EVENTS, SUBSCRIBED);
  const { page, errors, close } = await opened(EVENTS, 'view=unified', { before: previous.before });
  await press(page, ']');
  assert.ok(await page.locator('#diff-bar').isVisible(), '前後の差分を出す');
  await shoot(page, 'diff-nw', '変更の前後を色で出した NW');
  await show(page, 'view=flow');
  await shoot(page, 'diff-flow', '変更の前後を色で出した処理フロー');
  await show(page, `view=permission&axis=source&item=${encodeURIComponent(TOPIC)}`);
  assert.ok((await page.locator('#perm-body tr').count()) > 0, 'SNS の許可を行に出す');
  await shoot(page, 'diff-permission', '変更で増えた SNS の権限の表');
  assert.deepEqual(errors, []);
  await close();
  previous.cleanup();
}));

test('範囲の読めない権限と、同じ名前のロールを見分ける', screens(async (shoot) => {
  const unread = await opened(UNREAD_POLICY, `view=permission&mode=graph&axis=role&item=${encodeURIComponent('aws_iam_role.r2')}`);
  assert.ok(await unread.page.evaluate(() => window.__infralens.cy.nodes().some((n) => String(n.data('name')).includes('範囲不明') && n.connectedEdges().length > 0)), '範囲不明の許可の線を出す');
  await shoot(unread.page, 'permission-unclear-scope', '範囲の読めない権限を持つロールの権限の図');
  assert.deepEqual(unread.errors, []);
  await unread.close();

  const { page, errors, close } = await opened(ECS_FARGATE, 'view=index');
  await page.locator('#index-query').fill('IAM Role');
  await settled(page);
  const names = await page.locator('#index-table tbody tr').allTextContents();
  assert.equal(new Set(names).size, names.length, '同じ名前の行が無い');
  await shoot(page, 'same-name-roles', '同じ名前のロールを、モジュールと名前で見分けた一覧');
  assert.deepEqual(errors, []);
  await close();
}));

test('どのシナリオも撮らない golden が無い', unusedGoldens);
