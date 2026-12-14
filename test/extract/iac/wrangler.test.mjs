import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractFacts } from '../../../model/extract/facts.mjs';
import { mergeStacks, readStack } from '../../../model/extract/iac/load.mjs';
import { toPlan } from '../../../model/extract/iac/intermediate.mjs';
import { evaluate } from '../../../model/evaluate/evaluate.mjs';

const MONOREPO = new URL('../../fixtures/wrangler/monorepo/', import.meta.url).pathname;

const factsOfStack = ({ plan, sources, ...scanned }) => extractFacts(plan, sources, scanned);
const flowsOf = (facts) =>
  facts.relations
    .filter((r) => r.type === 'flow')
    .map((r) => `${r.from} -> ${r.to} ${r.detail.label} ${r.basis}`)
    .toSorted();
const exposureOf = (facts) => Object.fromEntries(facts.resources.filter((r) => r.exposure).map((r) => [r.id, r.exposure]));

test('Wrangler の設定のディレクトリを読み、Worker ごとにバインディング・ルート・キューの消費者・定期実行の線を引く。入力に無い宛先は、ID で探すものはバインディングの名前で作る', () => {
  const facts = factsOfStack(readStack(MONOREPO));
  assert.deepEqual(flowsOf(facts), [
    'cloudflare_queue.jobs -> cloudflare_workers_script.api 配信 declared',
    'cloudflare_workers_cron_trigger.api -> cloudflare_workers_script.api 定期実行 declared',
    'cloudflare_workers_cron_trigger.api-staging -> cloudflare_workers_script.api-staging 定期実行 declared',
    'cloudflare_workers_script.api -> cloudflare_queue.jobs バインディング declared',
    'cloudflare_workers_script.api -> cloudflare_r2_bucket.files バインディング declared',
    'cloudflare_workers_script.api -> cloudflare_workers_kv_namespace.CACHE バインディング declared',
    'cloudflare_workers_script.api -> cloudflare_workers_script.auth バインディング declared',
    'cloudflare_workers_script.api-staging -> cloudflare_workers_kv_namespace.CACHE_2 バインディング declared',
    'cloudflare_workers_script.auth -> cloudflare_workflow.signup バインディング declared',
    'cloudflare_workers_script.auth -> data.cloudflare_d1_database.users バインディング declared',
    'cloudflare_workflow.signup -> cloudflare_workers_script.auth 実行 declared',
    'data.cloudflare_zone.example_com -> cloudflare_workers_script.api カスタムドメイン declared',
    'data.cloudflare_zone.example_com -> cloudflare_workers_script.api ルート declared',
    'data.cloudflare_zone.example_com -> cloudflare_workers_script.api-staging カスタムドメイン declared',
    'data.cloudflare_zone.example_com -> cloudflare_workers_script.api-staging ルート declared',
  ]);
});

test('workers.dev は書いていなければ、ルートが無いときだけ有効。環境は別の Worker になり、ルートは受け継ぎ、バインディングは受け継がない', () => {
  const facts = factsOfStack(readStack(MONOREPO));
  assert.deepEqual(exposureOf(facts), {
    'cloudflare_workers_script.api': 'private',
    'cloudflare_workers_script.api-staging': 'public',
    'cloudflare_workers_script.auth': 'private',
    'data.cloudflare_zone.example_com': 'public',
    'cloudflare_workers_kv_namespace.CACHE': 'private',
    'cloudflare_r2_bucket.files': 'private',
    'cloudflare_queue.jobs': 'private',
    'data.cloudflare_d1_database.users': 'private',
    'cloudflare_workflow.signup': 'private',
    'cloudflare_workers_kv_namespace.CACHE_2': 'private',
  });
});

test('平文の変数は機密として伏せ、図の名前に出さない', () => {
  const { plan } = readStack(`${MONOREPO}api/wrangler.toml`);
  const worker = plan.planned_values.root_module.resources.find((r) => r.address === 'cloudflare_workers_script.api');
  assert.deepEqual(worker.values.bindings.find((b) => b.name === 'MODE'), { type: 'plain_text', name: 'MODE', text: 'prod' });
  const facts = factsOfStack(readStack(`${MONOREPO}api/wrangler.toml`));
  assert.ok(!JSON.stringify(facts).includes('"prod"'));
});

test('読めない設定は、ファイルの名前と理由を挙げて止まる', () => {
  assert.throws(() => readStack('wrangler.toml', undefined, Buffer.from('name = ')), /wrangler\.toml: 読めない Wrangler の設定/);
});

const terraform = {
  name: 'tf',
  sources: {},
  plan: toPlan({
    generatedFrom: '手書き',
    resources: [
      { type: 'cloudflare_zone', name: 'main', values: { name: 'example.com', id: 'zone-1', account: { id: 'acc1' } } },
      { type: 'cloudflare_r2_bucket', name: 'files', values: { name: 'files', account_id: 'acc1' } },
      { type: 'cloudflare_queue', name: 'jobs', values: { queue_name: 'jobs', account_id: 'acc1' } },
      { type: 'cloudflare_zero_trust_access_application', name: 'api', values: { name: 'api', domain: 'api.example.com', type: 'self_hosted', account_id: 'acc1' } },
    ],
  }),
};

test('Terraform と組み合わせると、同じアカウントの同じ名前のゾーン・バケット・キューを推定で結び、Access の線もつながる', () => {
  const facts = factsOfStack(mergeStacks([terraform, { name: 'workers', ...readStack(`${MONOREPO}api/wrangler.toml`) }]));
  const flows = flowsOf(facts).filter((f) => !f.includes('api-staging'));
  assert.deepEqual(flows, [
    'module.tf.cloudflare_queue.jobs -> module.workers.cloudflare_workers_script.api 配信 inferred',
    'module.tf.cloudflare_zero_trust_access_application.api -> module.workers.cloudflare_workers_script.api Access で保護 declared',
    'module.tf.cloudflare_zone.main -> module.workers.cloudflare_workers_script.api カスタムドメイン inferred',
    'module.tf.cloudflare_zone.main -> module.workers.cloudflare_workers_script.api ルート inferred',
    'module.workers.cloudflare_workers_cron_trigger.api -> module.workers.cloudflare_workers_script.api 定期実行 declared',
    'module.workers.cloudflare_workers_script.api -> module.tf.cloudflare_queue.jobs バインディング inferred',
    'module.workers.cloudflare_workers_script.api -> module.tf.cloudflare_r2_bucket.files バインディング inferred',
    'module.workers.cloudflare_workers_script.api -> module.workers.cloudflare_workers_kv_namespace.CACHE バインディング declared',
    'module.workers.cloudflare_workers_script.api -> module.workers.cloudflare_workers_script.auth バインディング declared',
  ]);
  assert.ok(!facts.resources.some((r) => r.id.includes('data.cloudflare_zone')));
});

test('別のアカウントの同じ名前のバケットとは結ばない', () => {
  const other = { ...terraform, plan: toPlan({ generatedFrom: '手書き', resources: [{ type: 'cloudflare_r2_bucket', name: 'files', values: { name: 'files', account_id: 'acc2' } }] }) };
  const facts = factsOfStack(mergeStacks([other, { name: 'workers', ...readStack(`${MONOREPO}api/wrangler.toml`) }]));
  assert.ok(flowsOf(facts).includes('module.workers.cloudflare_workers_script.api -> module.workers.cloudflare_r2_bucket.files バインディング declared'));
});

test('Access で守ったホスト名の Worker を staging の workers.dev でも公開すると、Access の迂回と到達の警告が出て、守っていないカスタムドメインは認証の抜けになる', () => {
  const facts = factsOfStack(mergeStacks([terraform, { name: 'workers', ...readStack(`${MONOREPO}api/wrangler.toml`) }]));
  const warnings = evaluate(facts).filter((f) => f.severity === 'warning').map((f) => `${f.rule} ${f.target}`);
  assert.deepEqual(warnings.toSorted(), [
    'entry-bypass module.workers.cloudflare_workers_script.api-staging',
    'internet-reachable module.workers.cloudflare_workers_script.api-staging',
    'unguarded-entry module.workers.cloudflare_workers_script.api',
    'unguarded-entry module.workers.cloudflare_workers_script.api-staging',
  ]);
});

const PROVISIONED = new URL('../../fixtures/wrangler/provisioned/', import.meta.url).pathname;

test('ID の無いバインディングは、デプロイで作られる名前（<Worker>-<バインディング>）か database_name で読み、ノードにする', () => {
  const facts = factsOfStack(readStack(`${PROVISIONED}shop/wrangler.jsonc`));
  assert.deepEqual(flowsOf(facts), [
    'cloudflare_workers_script.shop -> cloudflare_r2_bucket.shop-assets バインディング declared',
    'cloudflare_workers_script.shop -> data.cloudflare_d1_database.shop-log-db バインディング declared',
    'cloudflare_workers_script.shop -> data.cloudflare_d1_database.users バインディング declared',
    'cloudflare_workers_script.shop -> data.cloudflare_workers_kv_namespace.shop-sessions バインディング declared',
    'cloudflare_zone.shop_example_net -> cloudflare_workers_script.shop ルート inferred',
  ]);
});

test('ゾーンを書いていないルートは、入力にゾーンが無ければホスト名で呼ぶゾーンを推定で置く', () => {
  const facts = factsOfStack(readStack(`${PROVISIONED}shop/wrangler.jsonc`));
  const zone = facts.relations.find((r) => r.type === 'flow' && r.detail.label === 'ルート');
  assert.equal(zone.basis, 'inferred');
  assert.equal(exposureOf(facts)['cloudflare_zone.shop_example_net'], 'public');
});

test('Terraform に同じ名前のデータベースと KV があれば、読んだものをそちらにまとめて推定で結ぶ', () => {
  const tf = {
    name: 'tf',
    sources: {},
    plan: toPlan({
      generatedFrom: '手書き',
      resources: [
        { type: 'cloudflare_d1_database', name: 'users', values: { name: 'users', account_id: 'acc1' } },
        { type: 'cloudflare_workers_kv_namespace', name: 'sessions', values: { title: 'shop-sessions', account_id: 'acc1' } },
        { type: 'cloudflare_zone', name: 'net', values: { name: 'example.net', account: { id: 'acc1' } } },
      ],
    }),
  };
  const facts = factsOfStack(mergeStacks([tf, { name: 'shop', ...readStack(`${PROVISIONED}shop/wrangler.jsonc`) }]));
  assert.deepEqual(flowsOf(facts), [
    'module.shop.cloudflare_workers_script.shop -> module.shop.cloudflare_r2_bucket.shop-assets バインディング declared',
    'module.shop.cloudflare_workers_script.shop -> module.shop.data.cloudflare_d1_database.shop-log-db バインディング declared',
    'module.shop.cloudflare_workers_script.shop -> module.tf.cloudflare_d1_database.users バインディング inferred',
    'module.shop.cloudflare_workers_script.shop -> module.tf.cloudflare_workers_kv_namespace.sessions バインディング inferred',
    'module.tf.cloudflare_zone.net -> module.shop.cloudflare_workers_script.shop ルート inferred',
  ]);
});

test('Pages の設定は Pages のプロジェクトにし、本番とプレビューのバインディングをどちらも線にする', () => {
  const facts = factsOfStack(readStack(`${PROVISIONED}site/wrangler.toml`));
  assert.deepEqual(flowsOf(facts), [
    'cloudflare_pages_project.site -> cloudflare_workers_kv_namespace.CACHE バインディング declared',
    'cloudflare_pages_project.site -> cloudflare_workers_kv_namespace.CACHE_2 バインディング declared',
    'cloudflare_pages_project.site -> data.cloudflare_d1_database.users バインディング declared',
    'cloudflare_pages_project.site -> data.cloudflare_workers_script.shop バインディング declared',
  ]);
  assert.equal(exposureOf(facts)['cloudflare_pages_project.site'], 'public');
});

test('Pages と Worker を同じディレクトリで読むと、Durable Objects とサービスバインディングの Worker、同じ名前の D1 をそれぞれ 1 つにまとめる', () => {
  const facts = factsOfStack(readStack(PROVISIONED));
  const pages = flowsOf(facts).filter((f) => f.startsWith('cloudflare_pages_project.site'));
  assert.deepEqual(pages, [
    'cloudflare_pages_project.site -> cloudflare_workers_kv_namespace.CACHE バインディング declared',
    'cloudflare_pages_project.site -> cloudflare_workers_kv_namespace.CACHE_2 バインディング declared',
    'cloudflare_pages_project.site -> cloudflare_workers_script.shop バインディング declared',
    'cloudflare_pages_project.site -> data.cloudflare_d1_database.users バインディング declared',
  ]);
  assert.equal(facts.resources.filter((r) => r.id.endsWith('cloudflare_d1_database.users')).length, 1);
  assert.ok(!facts.resources.some((r) => r.id === 'data.cloudflare_workers_script.shop'));
});

test('Pages の D1 は database_id でも Terraform のデータベースに結び、Durable Objects は script_name の Worker に結ぶ', () => {
  const tf = {
    name: 'tf',
    sources: {},
    plan: toPlan({
      generatedFrom: '手書き',
      resources: [
        { type: 'cloudflare_d1_database', name: 'main', values: { name: 'main-db', uuid: 'd1-users', account_id: 'acc1' } },
        { type: 'cloudflare_worker', name: 'shop', values: { name: 'shop', account_id: 'acc1' } },
      ],
    }),
  };
  const facts = factsOfStack(mergeStacks([tf, { name: 'site', ...readStack(`${PROVISIONED}site/wrangler.toml`) }]));
  const pages = flowsOf(facts).filter((f) => !f.includes('kv_namespace'));
  assert.deepEqual(pages, [
    'module.site.cloudflare_pages_project.site -> module.tf.cloudflare_d1_database.main バインディング inferred',
    'module.site.cloudflare_pages_project.site -> module.tf.cloudflare_worker.shop バインディング inferred',
  ]);
});
