import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { REAL, drawHtml, ruleIds, rulesOffByDefault } from '../support/screens/cli.mjs';
import { toPlan } from '../../iac/intermediate.mjs';
import { READABLE_ZOOM, RECORD_AREAS, goldens } from '../support/screens/golden.mjs';
import { planDocument } from '../support/inputs/input.mjs';
import { clickNode, closeBrowser, hashOf, openFile, press, settled } from '../support/screens/viewer.mjs';

after(closeBrowser);

const { screens, record, unusedGoldens, missing } = goldens(import.meta.url);
const CLOUDS = ['aws', 'gcp', 'azure', 'cloudflare'];
const ICONS = new URL('../../dist/icons.json', import.meta.url);

const ECS_FULLSTACK = 'ecs-fullstack/Infrastructure';
const PUBLIC_LB = 'svc:tier:module.networking.aws_vpc.aws_vpc:internet-gateway:aws_lb.application';
const PRIVATE_SERVICES = 'svc:tier:module.networking.aws_vpc.aws_vpc:nat:aws_ecs_service';
const ECS_FARGATE = 'ecs-fargate/examples/fargate';
const API_DDB = 'apigw-lambda-ddb/apigw-lambda-dynamodb-terraform';
const EVENTS = 'eventbridge-sns-lambda/eventbridge-sns-lambda-terraform';
const LAMBDA = 'aws_lambda_function.apigw_lambda_ddb';
const ROLE = 'aws_iam_role.lambda_exec';
const TABLE = 'aws_dynamodb_table.movie_table';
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
  const out = mkdtempSync(join(tmpdir(), 'iacview-before-'));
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

const visibleNodes = (page) => page.evaluate(() => window.__iacview.cy.nodes(':visible').length);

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
  await shoot('nw/nw', 'NW。枠は畳んだまま全体が収まる');
  await clickNode(page, PUBLIC_LB, { double: true });
  await shoot('nw/nw-public', 'パブリックサブネットの ALB を開いて寄せたところ');
  await show('view=unified');
  await clickNode(page, PRIVATE_SERVICES, { double: true });
  await shoot('nw/nw-private', 'プライベートサブネットの ECS のサービスを開いて寄せたところ');
  await show('view=unified');
  await press(page, ']');
  assert.ok((await visibleNodes(page)) > collapsed, '枠を開くと中のノードが見える');
  await shoot('nw/nw-expanded', '枠をすべて開いた NW');
});

scenario('Lambda を選んで、詳細と指摘を見る', { example: API_DDB, hash: 'view=unified' }, async ({ page, shoot }) => {
  await press(page, ']');
  await shoot('findings/finding-marks', '指摘のある Lambda に印が付いた NW');
  await clickNode(page, LAMBDA);
  assert.equal((await hashOf(page)).node, LAMBDA);
  await shoot('detail', 'Lambda を選んで詳細パネルを開いたところ');
});

scenario('権限を表と図で確かめる', { example: API_DDB, hash: `view=permission&axis=source&item=${encodeURIComponent(LAMBDA)}` }, async ({ page, show, shoot }) => {
  assert.equal(await page.evaluate(() => document.body.dataset.perm), 'table');
  assert.ok((await page.locator('#perm-body tr').count()) > 0, 'Lambda の許可を行に出す');
  await shoot('permission/permission-table', 'Lambda が操作者の権限の表');
  await show(`view=permission&mode=graph&axis=role&item=${encodeURIComponent(ROLE)}`);
  await shoot('permission/permission-graph', 'ロールで選んだ権限の図');
  await show(`view=permission&axis=target&item=${encodeURIComponent(TABLE)}`);
  assert.ok((await page.locator('#perm-body tr').count()) > 0, 'DynamoDB を操作できる者を行に出す');
  await shoot('permission/permission-target', 'DynamoDB を操作対象にして、誰が何をできるかを見る表');
  await show('view=unified&layers=network,data,permission');
  await press(page, ']');
  await shoot('permission/permission-layer', 'NW に権限の線も重ねたところ');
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
  await shoot('permission/task-roles', 'ロールの一覧。同じ名前のロールをモジュールと名前で見分ける');
  await show(`view=permission&axis=role&item=${encodeURIComponent(TASK_ROLE)}`);
  assert.ok((await page.locator('#perm-body tr').count()) > 0, 'タスクのロールの許可を行に出す');
  await shoot('permission/task-role-table', 'タスクのロールの権限の表');
  await show(`view=permission&mode=graph&axis=role&item=${encodeURIComponent(TASK_ROLE)}`);
  await shoot('permission/task-role-graph', 'タスクのロールの権限の図');
});

scenario('PR で SNS から Lambda を呼ぶ変更を見る', { example: EVENTS, hash: 'view=unified', removedBefore: SUBSCRIBED }, async ({ page, show, shoot }) => {
  await press(page, ']');
  assert.ok(await page.locator('#diff-bar').isVisible(), '前後の差分を出す');
  await shoot('diff/diff-nw', '変更の前後を色で出した NW');
  await show('view=flow');
  await shoot('diff/diff-flow', '変更の前後を色で出した処理フロー');
  await show(`view=permission&axis=source&item=${encodeURIComponent(TOPIC)}`);
  assert.ok((await page.locator('#perm-body tr').count()) > 0, 'SNS の許可を行に出す');
  await shoot('diff/diff-permission', '変更で増えた SNS の権限の表');
});

async function withPage(dir, { before, stacks, config, hash = '' }, body) {
  const { file, cleanup } = drawHtml(dir, { before, stacks, config });
  const { page, errors, close } = await openFile(file, { hash, cleanup });
  try {
    await body(page);
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
}

const go = async (page, hash) => {
  await page.evaluate((h) => {
    location.hash = h;
  }, hash);
  await settled(page);
};

function allTypesPlan(cloud) {
  const types = readFileSync(new URL(`../../clouds/${cloud}/test/coverage/${cloud}.txt`, import.meta.url), 'utf8').trim().split('\n');
  const out = mkdtempSync(join(tmpdir(), `iacview-catalog-${cloud}-`));
  const variants = JSON.parse(readFileSync(new URL('../fixtures/catalog/variants.json', import.meta.url), 'utf8'))[cloud];
  const resources = [...types.map((type) => ({ type, name: type.slice(type.indexOf('_') + 1), values: {} })), ...variants];
  writeFileSync(join(out, 'plan.json'), JSON.stringify(planDocument(toPlan({ resources, generatedFrom: `${cloud} の全種類` }))));
  return { dir: out, cleanup: () => rmSync(out, { recursive: true, force: true }) };
}

const facetLabels = (page, heading) => page.locator('#index-facets .facet', { has: page.locator('h2', { hasText: heading }) }).locator('.facet-label').allInnerTexts();

async function fitScrolled(page, selector) {
  const extra = await page.evaluate((sel) => {
    const wrap = document.querySelector(sel);
    return wrap.scrollHeight - wrap.clientHeight;
  }, selector);
  const { width, height } = page.viewportSize();
  if (extra > 0) await page.setViewportSize({ width, height: height + extra });
  await settled(page);
}

for (const cloud of CLOUDS) {
  test(`見本: ${cloud} の全種類のアイコンと名前`, screens(async (shoot) => {
    const plan = allTypesPlan(cloud);
    try {
      await withPage(plan.dir, { hash: 'view=index' }, async (page) => {
        for (const section of await facetLabels(page, '機能')) {
          await page.setViewportSize({ width: 1400, height: 900 });
          await go(page, `view=index&filter=${encodeURIComponent(JSON.stringify({ section: [section] }))}`);
          await fitScrolled(page, RECORD_AREAS.索引);
          await shoot(page, `catalog/${cloud}/${section}`, `${cloud} の「${section}」の種類。アイコンと種類の名前`);
        }
      });
    } finally {
      plan.cleanup();
    }
  }));
}

const ROOT = new URL('../../', import.meta.url).pathname;
const CATALOG = join(ROOT, 'test/fixtures/catalog');
const CONFIG = JSON.parse(readFileSync(join(CATALOG, 'rules.json'), 'utf8'));
const AZURE = join(ROOT, 'clouds/azure/test/fixtures');

const READABLE_TRIES = 6;

async function fitReadable(page) {
  for (let tries = 0; tries < READABLE_TRIES; tries += 1) {
    const zoom = await page.evaluate(() => window.__iacview.cy.zoom());
    if (zoom >= READABLE_ZOOM) return;
    const { width, height } = page.viewportSize();
    const scale = Math.min(2, (READABLE_ZOOM / zoom) * 1.05);
    await page.setViewportSize({ width: Math.ceil(width * scale), height: Math.ceil(height * scale) });
    await settled(page);
  }
  throw new Error(`${READABLE_TRIES} 回広げても、図が読める大きさにならない`);
}

function twoAccountsPlan() {
  const region = { region: { constant_value: 'ap-northeast-1' } };
  const account = (alias, id) => ({ name: 'aws', alias, expressions: { ...region, assume_role: [{ role_arn: { constant_value: `arn:aws:iam::${id}:role/terraform` } }] } });
  const providers = { aws: { name: 'aws', expressions: region }, 'aws.network': account('network', '111111111111'), 'aws.workload': account('workload', '222222222222') };
  const bucket = (name, providerKey) => ({ type: 'aws_s3_bucket', name, providerKey, values: { bucket: name } });
  const out = mkdtempSync(join(tmpdir(), 'iacview-accounts-'));
  writeFileSync(join(out, 'plan.json'), JSON.stringify(planDocument(toPlan({ resources: [bucket('logs', 'aws.network'), bucket('app', 'aws.workload')], providers, generatedFrom: '2 つのアカウント' }))));
  return { dir: out, cleanup: () => rmSync(out, { recursive: true, force: true }) };
}

test('見本: アカウントとクラウドをまたぐときの枠（アカウント・サブスクリプション・リージョン・ネットワーク・サブネット）', screens(async (shoot) => {
  const aws = twoAccountsPlan();
  try {
    const stacks = [`aws=${join(aws.dir, 'plan.json')}:${aws.dir}`, `azure=${join(AZURE, 'plan.json')}:${AZURE}`];
    await withPage(aws.dir, { stacks, hash: 'view=unified' }, async (page) => {
      await press(page, ']');
      await fitReadable(page);
      await shoot(page, 'catalog-frames', 'AWS の 2 つのアカウントと Azure のサブスクリプションを混ぜた NW。アカウントごとの枠と、その中の枠');
    });
  } finally {
    aws.cleanup();
  }
}));

const markdownOf = (page, selectors) =>
  page.evaluate((list) => {
    const BLOCKS = new Set(['DIV', 'P', 'SECTION', 'HEADER', 'UL', 'OL', 'LI', 'DL', 'DT', 'DD', 'DETAILS', 'SUMMARY', 'PRE', 'TABLE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6']);
    const SWITCH = '[role=tab], [aria-pressed]';
    const flat = (el) => {
      const texts = [];
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) if (node.parentElement.checkVisibility() && !node.parentElement.closest(SWITCH)) texts.push(node.textContent);
      return texts.join(' ').replace(/\s+/g, ' ').trim();
    };
    const cell = (el) => flat(el).replaceAll('|', '\\|');
    const out = [];
    const walk = (el) => {
      if (!el.checkVisibility() || el.matches(SWITCH)) return;
      if (el.tagName === 'TABLE') {
        const rows = [...el.rows].map((r) => [...r.cells].map(cell));
        const width = Math.max(...rows.map((r) => r.length));
        const line = (r) => `| ${[...r, ...Array(width - r.length).fill('')].join(' | ')} |`;
        if (rows.length) out.push('', line(rows[0]), `|${' --- |'.repeat(width)}`, ...rows.slice(1).map(line), '');
        return;
      }
      if (/^H\d$/.test(el.tagName)) {
        out.push('', `${'#'.repeat(Math.min(6, Number(el.tagName[1]) + 2))} ${flat(el)}`, '');
        return;
      }
      if (el.tagName === 'PRE') {
        out.push('', '```', el.innerText.trimEnd(), '```', '');
        return;
      }
      const blocks = [...el.children].some((c) => BLOCKS.has(c.tagName));
      if (!blocks) {
        const text = flat(el);
        if (text) out.push(el.tagName === 'LI' ? `- ${text}` : el.tagName === 'DT' ? `**${text}**` : text);
        return;
      }
      for (const child of el.children) walk(child);
    };
    for (const selector of list) {
      const root = document.querySelector(selector);
      for (const d of root.querySelectorAll('details')) d.open = true;
      walk(root);
    }
    return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }, selectors);

function edited(plan, { without = [], values = {} }) {
  const kept = (r) => !without.includes(r.address);
  const changed = (r) => (values[r.address] ? { ...r, values: { ...r.values, ...values[r.address] } } : r);
  return {
    ...plan,
    planned_values: { ...plan.planned_values, root_module: { ...plan.planned_values.root_module, resources: plan.planned_values.root_module.resources.filter(kept).map(changed) } },
    resource_changes: plan.resource_changes.filter(kept).map((r) => (values[r.address] ? { ...r, change: { ...r.change, after: { ...r.change.after, ...values[r.address] } } } : r)),
    configuration: { ...plan.configuration, root_module: { ...plan.configuration.root_module, resources: plan.configuration.root_module.resources.filter(kept) } },
  };
}

function variantOf(example, edits) {
  const out = mkdtempSync(join(tmpdir(), 'iacview-variant-'));
  const dir = join(out, 'after');
  cpSync(realExample(example), dir, { recursive: true });
  const plan = JSON.parse(readFileSync(join(dir, 'plan.json'), 'utf8'));
  writeFileSync(join(dir, 'plan.json'), JSON.stringify(edited(plan, edits.after)));
  writeFileSync(join(out, 'before.json'), JSON.stringify(edited(plan, edits.before)));
  return { dir, before: `${join(out, 'before.json')}:${dir}`, cleanup: () => rmSync(out, { recursive: true, force: true }) };
}

test('見本: 変更の前後で、追加・削除・変更をノードと線と索引に出す', screens(async (shoot) => {
  const variant = variantOf(API_DDB, {
    before: { without: ['aws_s3_bucket.lambda_bucket', 'aws_s3_object.this', 'aws_s3_bucket_public_access_block.private_bucket'], values: { [LAMBDA]: { memory_size: 256 }, 'aws_apigatewayv2_route.post': { route_key: 'GET /movies' } } },
    after: { without: ['aws_dynamodb_table.movie_table'] },
  });
  try {
    await withPage(variant.dir, { before: variant.before, hash: 'view=index' }, async (page) => {
      await shoot(page, 'diff/diff-catalog-index', '索引。追加・削除・変更の行に印が付く');
      await go(page, 'view=unified');
      await press(page, ']');
      await shoot(page, 'diff/diff-catalog-nw', 'NW。DynamoDB の削除、Lambda の変更、経路の名前の変更');
    });
  } finally {
    variant.cleanup();
  }
}));

function egressPlan() {
  const { resources } = JSON.parse(readFileSync(join(CATALOG, 'egress.json'), 'utf8'));
  const out = mkdtempSync(join(tmpdir(), 'iacview-egress-'));
  writeFileSync(join(out, 'plan.json'), JSON.stringify(planDocument(toPlan({ resources, generatedFrom: '送信の拒否' }))));
  return { dir: out, cleanup: () => rmSync(out, { recursive: true, force: true }) };
}

test('見本: 評価のすべてのルールと重大度（設定で有効にする・重くする・無視する）', screens(async (shoot) => {
  const egress = egressPlan();
  const config = join(egress.dir, 'rules.json');
  writeFileSync(config, JSON.stringify({ ...CONFIG, rules: { ...Object.fromEntries(rulesOffByDefault().map((id) => [id, 'warning'])), ...CONFIG.rules } }));
  const stack = (name, dir) => `${name}=${join(dir, 'plan.json')}:${dir}`;
  try {
    const internal = join(ROOT, 'test/fixtures/full/cloudflare/internal');
    const stacks = [stack('gcp', join(ROOT, 'clouds/gcp/test/fixtures/deep')), stack('aws', join(ROOT, 'clouds/aws/test/fixtures/fix5-policy/tf')), stack('egress', egress.dir), stack('cf', join(internal, 'terraform')), `cfworkers=${join(internal, 'workers')}`];
    await withPage(egress.dir, { stacks, config: config, hash: 'view=unified' }, async (page) => {
      await page.locator('.finding-count').click();
      await settled(page);
      record('findings/問題の一覧', '詳細', 'すべてのルールを出す見本の問題の一覧（設定: test/fixtures/catalog/rules.json）', await markdownOf(page, [RECORD_AREAS.詳細]));
      await fitScrolled(page, RECORD_AREAS.詳細);
      await shoot(page, 'findings/findings-list', '問題の一覧。重大度（✕ 重大・▲ 注意・？ 未評価）の順に、ルールの名前と対象');
      await page.setViewportSize({ width: 1400, height: 900 });
      await go(page, 'view=index');
      await fitScrolled(page, RECORD_AREAS.索引);
      await shoot(page, 'findings/findings-index', '索引の問題の列。重大と注意の件数');
    });
  } finally {
    egress.cleanup();
  }
}));

const STACKS = readdirSync(REAL)
  .filter((id) => existsSync(join(REAL, id, 'expected.json')))
  .flatMap((id) => Object.keys(JSON.parse(readFileSync(join(REAL, id, 'expected.json'), 'utf8'))).map((dir) => `${id}/${dir}`));
const recordName = (stack, area) => `${stack.replaceAll('/', '--')}/${area}`;

for (const stack of STACKS) {
  test(`記録: ${stack} の索引・権限の表・詳細`, async () => {
    await withPage(realExample(stack), { hash: 'view=index' }, async (page) => {
      record(recordName(stack, '索引'), '索引', `${stack} の索引`, await markdownOf(page, [RECORD_AREAS.索引]));

      const rows = await page.locator('#index-table tbody tr').count();
      const details = [];
      for (let i = 0; i < rows; i += 1) {
        await page.locator('#index-table tbody tr').nth(i).click();
        await settled(page);
        details.push(await markdownOf(page, [RECORD_AREAS.詳細]));
      }
      record(recordName(stack, '詳細'), '詳細', `${stack} の各リソースの詳細`, details.join('\n\n---\n\n'));

      await go(page, 'view=permission&mode=table');
      const axes = await page.locator('#perm-axes [role=tab]').allInnerTexts();
      const tables = [];
      for (const [a, axis] of axes.entries()) {
        await page.locator('#perm-axes [role=tab]').nth(a).click();
        await settled(page);
        while ((await page.locator('#perm-list .perm-group-head[aria-expanded=false]').count()) > 0) {
          await page.locator('#perm-list .perm-group-head[aria-expanded=false]').first().click();
          await settled(page);
        }
        const items = await page.locator('#perm-list .perm-item').count();
        tables.push(`## ${axis}で見る`);
        for (let i = 0; i < items; i += 1) {
          await page.locator('#perm-list .perm-item').nth(i).click();
          await settled(page);
          tables.push(await markdownOf(page, ['#perm-head', RECORD_AREAS.権限の表]));
        }
      }
      record(recordName(stack, '権限の表'), '権限の表', `${stack} の権限の表`, tables.join('\n\n'));
    });
  });
}

test('どのシナリオも撮らない golden が無い', unusedGoldens);

test('画面の切り替え（視点・見せ方・軸・層）は、どれも選んだ状態がどれかの golden に写る', () => {
  assert.deepEqual(missing.switches(), []);
});

test('アイコンのファイルは、どれもどれかの golden に写る', () => {
  assert.deepEqual(missing.icons(Object.keys(JSON.parse(readFileSync(ICONS, 'utf8')))), []);
});

test('差分の印（凡例のどの状態も）は、ノード・線・索引のどれでもどれかの golden に写る', () => {
  assert.deepEqual(missing.diffs(['ノード', '線', '索引']), []);
});

test('評価のルールは、どれもどれかの文字の記録に出る', () => {
  assert.deepEqual(missing.rules(ruleIds()), []);
});

test('問題の重大度の印は、どれもどれかの golden に写る', () => {
  assert.deepEqual(missing.severities(), []);
});

test('文字で記録した場所は、どれもどれかの golden に写る', () => {
  assert.deepEqual(missing.areas(), []);
});
