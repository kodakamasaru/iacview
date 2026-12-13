import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { REAL, drawHtml } from '../support/cli.mjs';
import { goldens } from '../support/golden.mjs';
import { clickNode, closeBrowser, hashOf, openFile, press, settled } from '../support/viewer.mjs';

after(closeBrowser);

const { screens, unusedGoldens } = goldens(import.meta.url);

const ECS_FULLSTACK = 'ecs-fullstack/Infrastructure';
const ECS_FARGATE = 'ecs-fargate/examples/fargate';
const API_DDB = 'apigw-lambda-ddb/apigw-lambda-dynamodb-terraform';
const EVENTS = 'eventbridge-sns-lambda/eventbridge-sns-lambda-terraform';
const LAMBDA = 'aws_lambda_function.apigw_lambda_ddb';
const ROLE = 'aws_iam_role.lambda_exec';
const TOPIC = 'aws_sns_topic.MySNSTopic';
const TASK_ROLE = 'module.ecs_service.aws_iam_role.tasks[0]';
const SUBSCRIBED = ['aws_sns_topic_subscription.sns-topic', 'aws_lambda_permission.with_sns'];

function realExample(example) {
  const dir = join(REAL, example);
  const owner = relative(REAL, dir).split('/')[0];
  assert.ok(!owner.startsWith('..') && existsSync(join(REAL, owner, 'expected.json')), `シナリオは公開リポジトリの実例（test/fixtures/real/<id>）で作る: ${example}`);
  return dir;
}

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

function scenario(goal, { example, hash = '', removedBefore = null }, body) {
  test(goal, screens(async (shoot) => {
    const dir = realExample(example);
    const previous = removedBefore && planWithout(dir, removedBefore);
    const { file, cleanup } = drawHtml(dir, previous ? { before: previous.before } : {});
    const { page, errors, close } = await openFile(file, { hash, cleanup });
    try {
      const show = async (next) => {
        await page.evaluate((h) => {
          location.hash = h;
        }, next);
        await settled(page);
      };
      await body({ page, show, shoot: (name, caption) => shoot(page, name, caption) });
      assert.deepEqual(errors, []);
    } finally {
      await close();
      previous?.cleanup();
    }
  }));
}

const visibleNodes = (page) => page.evaluate(() => window.__infralens.cy.nodes(':visible').length);

scenario('ECS の構成を初めて開き、一覧で探してから NW で中を見る', { example: ECS_FULLSTACK }, async ({ page, show, shoot }) => {
  assert.equal(await page.evaluate(() => document.body.dataset.view), 'index');
  const rows = await page.locator('#index-table tbody tr').count();
  await shoot('first-open', '初めて開いたところ。リソースの一覧');
  await page.locator('#index-query').fill('codebuild');
  await settled(page);
  assert.ok((await page.locator('#index-table tbody tr').count()) < rows, '検索で行が絞られる');
  await shoot('index-search', '一覧を「codebuild」で絞り込んだところ');
  await show('view=unified');
  const collapsed = await visibleNodes(page);
  await shoot('nw', 'NW。枠は畳んだまま全体が収まる');
  await press(page, ']');
  assert.ok((await visibleNodes(page)) > collapsed, '枠を開くと中のノードが見える');
  await shoot('nw-expanded', '枠をすべて開いた NW');
});

scenario('Lambda を選んで、詳細と指摘を見る', { example: API_DDB, hash: 'view=unified' }, async ({ page, shoot }) => {
  await press(page, ']');
  await shoot('finding-marks', '指摘のある Lambda に印が付いた NW');
  await clickNode(page, LAMBDA);
  assert.equal((await hashOf(page)).node, LAMBDA);
  await shoot('detail', 'Lambda を選んで詳細パネルを開いたところ');
});

scenario('権限を表と図で確かめる', { example: API_DDB, hash: `view=permission&axis=source&item=${encodeURIComponent(LAMBDA)}` }, async ({ page, show, shoot }) => {
  assert.equal(await page.evaluate(() => document.body.dataset.perm), 'table');
  assert.ok((await page.locator('#perm-body tr').count()) > 0, 'Lambda の許可を行に出す');
  await shoot('permission-table', 'Lambda が操作者の権限の表');
  await show(`view=permission&mode=graph&axis=role&item=${encodeURIComponent(ROLE)}`);
  await shoot('permission-graph', 'ロールで選んだ権限の図');
});

scenario('データの置き場と、処理の流れを追う', { example: API_DDB, hash: 'view=unified&layers=data' }, async ({ page, show, shoot }) => {
  await press(page, ']');
  await shoot('data', 'データの層だけを出した NW');
  await show('view=flow');
  await shoot('flow', '処理フロー');
});

scenario('デプロイの順を見る', { example: ECS_FARGATE, hash: 'view=deploy' }, async ({ shoot }) => {
  await shoot('deploy', 'デプロイ');
});

scenario('ECS のタスクのロールが、それぞれ何をできるかを確かめる', { example: ECS_FARGATE, hash: 'view=permission&axis=role' }, async ({ page, show, shoot }) => {
  const roles = await page.locator('#perm-list .perm-item .perm-item-name').allTextContents();
  assert.equal(new Set(roles).size, roles.length, '同じ名前のロールが並ばない');
  await shoot('task-roles', 'ロールの一覧。同じ名前のロールをモジュールと名前で見分ける');
  await show(`view=permission&axis=role&item=${encodeURIComponent(TASK_ROLE)}`);
  assert.ok((await page.locator('#perm-body tr').count()) > 0, 'タスクのロールの許可を行に出す');
  await shoot('task-role-table', 'タスクのロールの権限の表');
  await show(`view=permission&mode=graph&axis=role&item=${encodeURIComponent(TASK_ROLE)}`);
  await shoot('task-role-graph', 'タスクのロールの権限の図');
});

scenario('PR で SNS から Lambda を呼ぶ変更を見る', { example: EVENTS, hash: 'view=unified', removedBefore: SUBSCRIBED }, async ({ page, show, shoot }) => {
  await press(page, ']');
  assert.ok(await page.locator('#diff-bar').isVisible(), '前後の差分を出す');
  await shoot('diff-nw', '変更の前後を色で出した NW');
  await show('view=flow');
  await shoot('diff-flow', '変更の前後を色で出した処理フロー');
  await show(`view=permission&axis=source&item=${encodeURIComponent(TOPIC)}`);
  assert.ok((await page.locator('#perm-body tr').count()) > 0, 'SNS の許可を行に出す');
  await shoot('diff-permission', '変更で増えた SNS の権限の表');
});

test('どのシナリオも撮らない golden が無い', unusedGoldens);
