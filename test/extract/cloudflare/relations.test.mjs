import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractFacts } from '../../../model/extract/facts.mjs';
import { reference, toPlan } from '../../../model/extract/iac/intermediate.mjs';

const factsOf = (resources) => extractFacts(toPlan({ resources, generatedFrom: 'test' }), {});
const flowsOf = (resources) =>
  factsOf(resources)
    .relations.filter((r) => r.type === 'flow')
    .map((r) => `${r.from} ${r.to} ${r.detail.label} ${r.basis}`)
    .toSorted();

const worker = { type: 'cloudflare_workers_script', name: 'w', values: { script_name: 'api' } };

test('バインディングは名前や ID で書いても plan の中のリソースへ線を引き、ID で見つけたものは推定にする', () => {
  const bindings = [
    { type: 'kv_namespace', name: 'CACHE', namespace_id: 'kv-1' },
    { type: 'r2_bucket', name: 'FILES', bucket_name: 'files' },
    { type: 'd1', name: 'DB', id: 'd1-1' },
    { type: 'queue', name: 'JOBS', queue_name: 'jobs' },
    { type: 'service', name: 'AUTH', service: 'auth' },
    { type: 'plain_text', name: 'MODE', text: 'prod' },
  ];
  const flows = flowsOf([
    { ...worker, values: { ...worker.values, bindings } },
    { type: 'cloudflare_workers_kv_namespace', name: 'kv', values: { id: 'kv-1', title: 'cache' } },
    { type: 'cloudflare_r2_bucket', name: 'b', values: { name: 'files' } },
    { type: 'cloudflare_d1_database', name: 'd', values: { id: 'd1-1', name: 'db' } },
    { type: 'cloudflare_queue', name: 'q', values: { queue_name: 'jobs' } },
    { type: 'cloudflare_worker', name: 'auth', values: { name: 'auth' } },
    { type: 'cloudflare_r2_bucket', name: 'other', values: { name: 'other' } },
  ]);
  assert.deepEqual(flows, [
    'cloudflare_workers_script.w cloudflare_d1_database.d バインディング inferred',
    'cloudflare_workers_script.w cloudflare_queue.q バインディング declared',
    'cloudflare_workers_script.w cloudflare_r2_bucket.b バインディング declared',
    'cloudflare_workers_script.w cloudflare_worker.auth バインディング declared',
    'cloudflare_workers_script.w cloudflare_workers_kv_namespace.kv バインディング inferred',
  ]);
});

test('ルートとキューの消費者は、Worker の名前で書いても線を引く', () => {
  const flows = flowsOf([
    worker,
    { type: 'cloudflare_zone', name: 'z', values: { name: 'example.com' } },
    { type: 'cloudflare_queue', name: 'q', values: { queue_name: 'jobs', queue_id: 'q-1' } },
    { type: 'cloudflare_workers_route', name: 'r', values: { pattern: 'example.com/*', script: 'api' }, expressions: { zone_id: reference('cloudflare_zone.z.id', 'cloudflare_zone.z') } },
    { type: 'cloudflare_queue_consumer', name: 'c', values: { queue_id: 'q-1', script_name: 'api' } },
  ]);
  assert.deepEqual(flows, ['cloudflare_queue.q cloudflare_workers_script.w 配信 declared', 'cloudflare_zone.z cloudflare_workers_script.w ルート declared']);
});

test('Access アプリケーションは、同じホスト名を受ける Tunnel と Worker へ線を引く', () => {
  const tunnel = { type: 'cloudflare_zero_trust_tunnel_cloudflared', name: 't', values: { name: 'gcp' } };
  const config = { type: 'cloudflare_zero_trust_tunnel_cloudflared_config', name: 'c', values: { config: { ingress: [{ hostname: 'app.example.com', service: 'http://httpbin:80' }, { service: 'http_status:404' }] } }, expressions: { tunnel_id: reference('cloudflare_zero_trust_tunnel_cloudflared.t.id', 'cloudflare_zero_trust_tunnel_cloudflared.t') } };
  const domain = { type: 'cloudflare_workers_custom_domain', name: 'd', values: { hostname: 'api.example.com', service: 'api' } };
  const app = (name, domainName) => ({ type: 'cloudflare_zero_trust_access_application', name, values: { name, domain: domainName, type: 'self_hosted' } });
  const flows = flowsOf([tunnel, config, worker, domain, app('exact', 'app.example.com/admin'), app('wild', '*.example.com'), app('none', 'other.example.org')]);
  assert.deepEqual(flows, [
    'cloudflare_zero_trust_access_application.exact cloudflare_zero_trust_tunnel_cloudflared.t Access で保護 declared',
    'cloudflare_zero_trust_access_application.wild cloudflare_workers_script.w Access で保護 inferred',
    'cloudflare_zero_trust_access_application.wild cloudflare_zero_trust_tunnel_cloudflared.t Access で保護 inferred',
    'cloudflare_zone.api_example_com cloudflare_workers_script.w カスタムドメイン inferred',
  ]);
});

test('Tunnel のプライベートネットワークは、別のクラウドの VM へ線を引く', () => {
  const tunnel = { type: 'cloudflare_zero_trust_tunnel_cloudflared', name: 't', values: { name: 'gcp' } };
  const vm = { type: 'google_compute_instance', name: 'vm', values: { name: 'http-server', zone: 'us-central1-a' } };
  const route = { type: 'cloudflare_zero_trust_tunnel_cloudflared_route', name: 'r', values: {}, expressions: { tunnel_id: reference('cloudflare_zero_trust_tunnel_cloudflared.t.id', 'cloudflare_zero_trust_tunnel_cloudflared.t'), network: reference('google_compute_instance.vm.network_interface.0.network_ip', 'google_compute_instance.vm') } };
  assert.deepEqual(flowsOf([tunnel, vm, route]), ['cloudflare_zero_trust_tunnel_cloudflared.t google_compute_instance.vm プライベートネットワーク declared']);
});

test('DNS レコードは、ゾーンから内容が指すリソースへ線を引く', () => {
  const zone = { type: 'cloudflare_zone', name: 'z', values: { name: 'example.com' } };
  const tunnel = { type: 'cloudflare_zero_trust_tunnel_cloudflared', name: 't', values: { name: 'gcp' } };
  const record = { type: 'cloudflare_dns_record', name: 'r', values: { name: 'app', type: 'CNAME', proxied: true }, expressions: { zone_id: reference('cloudflare_zone.z.id', 'cloudflare_zone.z'), content: reference('cloudflare_zero_trust_tunnel_cloudflared.t.id', 'cloudflare_zero_trust_tunnel_cloudflared.t') } };
  assert.deepEqual(flowsOf([zone, tunnel, record]), ['cloudflare_zone.z cloudflare_zero_trust_tunnel_cloudflared.t DNS declared']);
});

test('Pages のバインディングに書いた ID と名前も、plan の中のリソースへ線を引く', () => {
  const flows = flowsOf([
    { type: 'cloudflare_pages_project', name: 'site', values: { name: 'site', deployment_configs: { production: { kv_namespaces: { CACHE: { namespace_id: 'kv-1' } }, r2_buckets: { FILES: { name: 'files' } } }, preview: { services: { API: { service: 'api' } } } } } },
    { type: 'cloudflare_workers_kv_namespace', name: 'kv', values: { id: 'kv-1', title: 'cache' } },
    { type: 'cloudflare_r2_bucket', name: 'b', values: { name: 'files' } },
    worker,
  ]);
  assert.deepEqual(flows, [
    'cloudflare_pages_project.site cloudflare_r2_bucket.b バインディング declared',
    'cloudflare_pages_project.site cloudflare_workers_kv_namespace.kv バインディング inferred',
    'cloudflare_pages_project.site cloudflare_workers_script.w バインディング declared',
  ]);
});

test('ゾーンの ID が読めないルートは、入力のゾーンをホスト名で探し、無ければホスト名のゾーンを推定で置く', () => {
  const route = (name, pattern) => ({ type: 'cloudflare_workers_route', name, values: { pattern, script: 'api' }, unknown: { zone_id: true } });
  const flows = flowsOf([worker, route('a', 'api.example.com/*'), route('b', 'www.other.org/*'), { type: 'cloudflare_zone', name: 'z', values: { name: 'example.com' } }]);
  assert.deepEqual(flows, ['cloudflare_zone.www_other_org cloudflare_workers_script.w ルート inferred', 'cloudflare_zone.z cloudflare_workers_script.w ルート declared']);
});

test('読み込んだ D1 と KV は、同じ名前の作るものがあればそちらにまとめ、無ければノードにする', () => {
  const flows = flowsOf([
    { ...worker, values: { ...worker.values, bindings: [] }, expressions: { bindings: reference('data.cloudflare_d1_database.users.id', 'data.cloudflare_d1_database.users', 'data.cloudflare_workers_kv_namespace.other.id', 'data.cloudflare_workers_kv_namespace.other') } },
    { type: 'cloudflare_d1_database', name: 'users', mode: 'data', values: { name: 'users' } },
    { type: 'cloudflare_d1_database', name: 'main', values: { name: 'users' } },
    { type: 'cloudflare_workers_kv_namespace', name: 'other', mode: 'data', values: { title: 'other' } },
  ]);
  assert.deepEqual(flows, ['cloudflare_workers_script.w cloudflare_d1_database.main バインディング declared', 'cloudflare_workers_script.w data.cloudflare_workers_kv_namespace.other バインディング declared']);
});

test('Pages と R2 のカスタムドメインは、ゾーンから線を引き、Access のホスト名でも守られる', () => {
  const zone = { type: 'cloudflare_zone', name: 'z', values: { name: 'example.com' } };
  const project = { type: 'cloudflare_pages_project', name: 'site', values: { name: 'corporate' } };
  const bucket = { type: 'cloudflare_r2_bucket', name: 'b', values: { name: 'assets' } };
  const flows = flowsOf([
    zone,
    project,
    bucket,
    { type: 'cloudflare_pages_domain', name: 'd', values: { name: 'www.example.com', project_name: 'corporate' } },
    { type: 'cloudflare_r2_custom_domain', name: 'r', values: { domain: 'assets.example.com', bucket_name: 'assets' }, unknown: { zone_id: true } },
    { type: 'cloudflare_zero_trust_access_application', name: 'a', values: { name: 'site', domain: 'www.example.com', type: 'self_hosted' } },
  ]);
  assert.deepEqual(flows, [
    'cloudflare_zero_trust_access_application.a cloudflare_pages_project.site Access で保護 declared',
    'cloudflare_zone.z cloudflare_pages_project.site カスタムドメイン declared',
    'cloudflare_zone.z cloudflare_r2_bucket.b カスタムドメイン declared',
  ]);
});

test('Tunnel のホスト名のルートは、同じホスト名を守る Access アプリケーションから Tunnel へ線を引く', () => {
  const tunnel = { type: 'cloudflare_zero_trust_tunnel_cloudflared', name: 't', values: { name: 'office' } };
  const route = { type: 'cloudflare_zero_trust_network_hostname_route', name: 'r', values: { hostname: 'wiki.internal.example' }, expressions: { tunnel_id: reference('cloudflare_zero_trust_tunnel_cloudflared.t.id', 'cloudflare_zero_trust_tunnel_cloudflared.t') } };
  const app = { type: 'cloudflare_zero_trust_access_application', name: 'a', values: { name: 'wiki', domain: 'wiki.internal.example', type: 'self_hosted' } };
  assert.deepEqual(flowsOf([tunnel, route, app]), ['cloudflare_zero_trust_access_application.a cloudflare_zero_trust_tunnel_cloudflared.t Access で保護 declared']);
});

test('入れ子に書いた ID と名前も、plan の中のリソースへ線を引き、一覧の中の ID で見つけたものは推定にする', () => {
  const flows = flowsOf([
    { type: 'cloudflare_r2_bucket', name: 'b', values: { name: 'events' } },
    { type: 'cloudflare_pipeline_sink', name: 's', values: { name: 'events', type: 'r2', config: { bucket: 'events', account_id: 'a-1' } } },
    { type: 'cloudflare_zero_trust_access_ai_controls_mcp_server', name: 'm', values: { id: 'docs', hostname: 'https://mcp.example.com' } },
    { type: 'cloudflare_zero_trust_access_ai_controls_mcp_portal', name: 'p', values: { id: 'portal', hostname: 'portal.example.com', servers: [{ server_id: 'docs' }] } },
    { type: 'cloudflare_ai_gateway', name: 'g', values: { id: 'gw' } },
    { type: 'cloudflare_ai_search_instance', name: 'i', values: { id: 'search', ai_gateway_id: 'gw' } },
  ]);
  assert.deepEqual(flows, [
    'cloudflare_ai_search_instance.i cloudflare_ai_gateway.g AI Gateway declared',
    'cloudflare_pipeline_sink.s cloudflare_r2_bucket.b 書き込み declared',
    'cloudflare_zero_trust_access_ai_controls_mcp_portal.p cloudflare_zero_trust_access_ai_controls_mcp_server.m 転送 inferred',
  ]);
});

test('Access グループは、含める主体からグループへの権限になり、除外や必須の条件があれば条件付きにする', () => {
  const token = { type: 'cloudflare_zero_trust_access_service_token', name: 'ci', values: { name: 'ci' } };
  const grants = factsOf([
    token,
    { type: 'cloudflare_zero_trust_access_group', name: 'staff', values: { name: 'staff', include: [{ email_domain: { domain: 'example.com' } }], require: [{ geo: { country_code: 'JP' } }] } },
    { type: 'cloudflare_zero_trust_access_group', name: 'bots', values: { name: 'bots', include: [] }, expressions: { include: reference('cloudflare_zero_trust_access_service_token.ci.id', 'cloudflare_zero_trust_access_service_token.ci') } },
  ])
    .relations.filter((r) => r.type === 'grant')
    .map((r) => `${r.from} ${r.to} ${r.detail.actions} ${r.detail.conditional ?? false}`)
    .toSorted();
  assert.deepEqual(grants, ['cloudflare_zero_trust_access_service_token.ci cloudflare_zero_trust_access_group.bots member false', 'principal:email_domain:example.com cloudflare_zero_trust_access_group.staff member true']);
});

test('DNS レコードの内容が pages.dev・workers.dev・cfargotunnel.com なら、入力の中のそのプロジェクト・Worker・Tunnel へ推定で線を引き、入力に無いものと外のホストには引かない', () => {
  const zone = { type: 'cloudflare_zone', name: 'z', values: { name: 'example.com' } };
  const tunnel = { type: 'cloudflare_zero_trust_tunnel_cloudflared', name: 't', values: { id: 'c1744f8b-faa1-48a4-9e5c-02ac921467fa', name: 'office' } };
  const record = (name, content) => ({ type: 'cloudflare_dns_record', name, values: { name: `${name}.example.com`, type: 'CNAME', content }, expressions: { zone_id: reference('cloudflare_zone.z.id', 'cloudflare_zone.z') } });
  const flows = flowsOf([
    zone,
    tunnel,
    worker,
    { type: 'cloudflare_pages_project', name: 'site', values: { name: 'corporate' } },
    record('www', 'corporate.pages.dev'),
    record('api', 'api.my-team.workers.dev'),
    record('wiki', 'c1744f8b-faa1-48a4-9e5c-02ac921467fa.cfargotunnel.com'),
    record('docs', 'docs.pages.dev'),
    record('news', 'custom.newsletter.example.net'),
  ]);
  assert.deepEqual(flows, [
    'cloudflare_zone.z cloudflare_pages_project.site DNS inferred',
    'cloudflare_zone.z cloudflare_workers_script.w DNS inferred',
    'cloudflare_zone.z cloudflare_zero_trust_tunnel_cloudflared.t DNS inferred',
  ]);
});

test('plan に無いゾーンは、同じゾーン ID を持つホスト名に共通する末尾で名付け、URL の形のルートもホスト名で数える', () => {
  const domain = (name, hostname, zone_id) => ({ type: 'cloudflare_workers_custom_domain', name, values: { hostname, service: 'api', zone_id } });
  const route = { type: 'cloudflare_workers_route', name: 'r', values: { pattern: 'https://*.id.example.com/.well-known/*', script: 'api', zone_id: 'z-1' } };
  const flows = flowsOf([worker, domain('a', 'app.example.com', 'z-1'), domain('b', 'api.example.com', 'z-1'), route, domain('c', 'solo.example.org', 'z-2')]);
  assert.deepEqual(flows, [
    'cloudflare_zone.example_com cloudflare_workers_script.w カスタムドメイン inferred',
    'cloudflare_zone.example_com cloudflare_workers_script.w カスタムドメイン inferred',
    'cloudflare_zone.example_com cloudflare_workers_script.w ルート inferred',
    'cloudflare_zone.solo_example_org cloudflare_workers_script.w カスタムドメイン inferred',
  ]);
});
