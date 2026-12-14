import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractFacts } from '../../../model/extract/facts.mjs';
import { reference, toPlan } from '../../../model/extract/iac/intermediate.mjs';
import { evaluate } from '../../../model/evaluate/evaluate.mjs';

const factsOf = (resources) => extractFacts(toPlan({ resources, generatedFrom: 'test' }), {});
const exposureOf = (facts) => Object.fromEntries(facts.resources.filter((r) => r.exposure).map((r) => [r.id, r.exposure]));
const ref = (address, attr = 'id') => reference(`${address}.${attr}`, address);

const worker = { type: 'cloudflare_workers_script', name: 'w', values: { script_name: 'api' } };

test('workers.dev を有効にした Worker は公開、無効は非公開、書いていなければ未確定', () => {
  const on = { type: 'cloudflare_workers_script_subdomain', name: 'on', values: { script_name: 'api', enabled: true } };
  const other = { type: 'cloudflare_workers_script', name: 'o', values: { script_name: 'other' } };
  const off = { type: 'cloudflare_workers_script_subdomain', name: 'off', values: { script_name: 'other', enabled: false } };
  const bare = { type: 'cloudflare_worker', name: 'bare', values: { name: 'bare' } };
  const direct = { type: 'cloudflare_worker', name: 'direct', values: { name: 'direct', subdomain: { enabled: true } } };
  const facts = factsOf([worker, on, other, off, bare, direct]);
  assert.deepEqual(exposureOf(facts), {
    'cloudflare_workers_script.w': 'public',
    'cloudflare_workers_script.o': 'private',
    'cloudflare_worker.bare': 'unknown',
    'cloudflare_worker.direct': 'public',
  });
});

test('R2 は r2.dev を有効にすると公開、カスタムドメインだけならゾーンの後ろで非公開', () => {
  const open = { type: 'cloudflare_r2_bucket', name: 'open', values: { name: 'assets' } };
  const zoned = { type: 'cloudflare_r2_bucket', name: 'zoned', values: { name: 'media' } };
  const closed = { type: 'cloudflare_r2_bucket', name: 'closed', values: { name: 'logs' } };
  const managed = { type: 'cloudflare_r2_managed_domain', name: 'm', values: { enabled: true }, expressions: { bucket_name: ref('cloudflare_r2_bucket.open', 'name') } };
  const domain = { type: 'cloudflare_r2_custom_domain', name: 'd', values: { domain: 'media.example.com' }, expressions: { bucket_name: ref('cloudflare_r2_bucket.zoned', 'name') } };
  assert.deepEqual(exposureOf(factsOf([open, zoned, closed, managed, domain])), {
    'cloudflare_r2_bucket.open': 'public',
    'cloudflare_r2_bucket.zoned': 'private',
    'cloudflare_r2_bucket.closed': 'private',
    'cloudflare_zone.media_example_com': 'public',
  });
});

test('Access で守った Worker が workers.dev でも公開されていると、入口の迂回を指摘する', () => {
  const zone = { type: 'cloudflare_zone', name: 'z', values: { name: 'example.com' } };
  const domain = { type: 'cloudflare_workers_custom_domain', name: 'd', values: { hostname: 'api.example.com', service: 'api' }, expressions: { zone_id: ref('cloudflare_zone.z') } };
  const subdomain = { type: 'cloudflare_workers_script_subdomain', name: 's', values: { script_name: 'api', enabled: true } };
  const app = { type: 'cloudflare_zero_trust_access_application', name: 'a', values: { name: 'api', domain: 'api.example.com', type: 'self_hosted' } };
  const findings = evaluate(factsOf([zone, worker, domain, subdomain, app])).map((f) => `${f.rule} ${f.target} ${f.message}`);
  assert.ok(findings.includes('entry-bypass cloudflare_workers_script.w 入口の迂回（api, example.com）'), findings.join('\n'));
  assert.ok(findings.includes('internet-reachable cloudflare_workers_script.w インターネットから到達（公開エンドポイント）'), findings.join('\n'));
});

test('Access ポリシーの対象は、アプリケーションへの権限になる', () => {
  const group = { type: 'cloudflare_zero_trust_access_group', name: 'g', values: { name: 'admins', id: 'g-1' } };
  const policy = { type: 'cloudflare_zero_trust_access_policy', name: 'p', values: { name: 'p', decision: 'allow', include: [{ email: { email: 'a@example.com' } }, { email_domain: { domain: '@example.com' } }, { group: { id: 'g-1' } }] } };
  const app = { type: 'cloudflare_zero_trust_access_application', name: 'a', values: { name: 'app', domain: 'app.example.com', policies: [{ precedence: 1 }, { decision: 'bypass', include: [{ everyone: {} }] }] }, expressions: { policies: ref('cloudflare_zero_trust_access_policy.p') } };
  const grants = factsOf([group, policy, app]).relations.filter((r) => r.type === 'grant').map((r) => `${r.from} ${r.to} ${r.detail.actions.join(',')}`).toSorted();
  assert.deepEqual(grants, [
    'cloudflare_zero_trust_access_group.g cloudflare_zero_trust_access_application.a allow',
    'principal:email:a@example.com cloudflare_zero_trust_access_application.a allow',
    'principal:email_domain:@example.com cloudflare_zero_trust_access_application.a allow',
    'principal:everyone cloudflare_zero_trust_access_application.a bypass',
  ]);
});

test('すべてのゾーンに効く API トークンは無制限の権限として指摘する', () => {
  const zone = { type: 'cloudflare_zone', name: 'z', values: { name: 'example.com', id: 'zone-1' } };
  const policy = (resources) => ({ effect: 'allow', permission_groups: [{ id: 'pg' }], resources });
  const wide = { type: 'cloudflare_api_token', name: 'wide', values: { name: 'deploy', policies: [policy(JSON.stringify({ 'com.cloudflare.api.account.acc-1': { 'com.cloudflare.api.account.zone.*': '*' } }))] } };
  const narrow = { type: 'cloudflare_api_token', name: 'narrow', values: { name: 'dns', policies: [policy(JSON.stringify({ 'com.cloudflare.api.account.zone.zone-1': '*' }))] } };
  const facts = factsOf([zone, wide, narrow]);
  const grants = facts.relations.filter((r) => r.type === 'grant').map((r) => `${r.from} ${r.to} ${r.detail.scope.targets}`).toSorted();
  assert.deepEqual(grants, ['cloudflare_api_token.narrow cloudflare_zone.z listed', 'cloudflare_api_token.wide any:* all']);
  const broad = evaluate(facts).filter((f) => f.rule === 'broad-permission').map((f) => f.target);
  assert.deepEqual(broad, ['cloudflare_api_token.wide']);
});

test('Pages は pages.dev とプレビューの両方を Access で守ると直接は届かず、片方でも欠けると入口の迂回を指摘する', () => {
  const app = (name, hosts) => ({ type: 'cloudflare_zero_trust_access_application', name, values: { name, type: 'self_hosted', self_hosted_domains: hosts } });
  const project = (name) => ({ type: 'cloudflare_pages_project', name, values: { name } });
  const facts = factsOf([project('both'), project('base'), app('a', ['both.pages.dev', '*.both.pages.dev']), app('b', ['base.pages.dev'])]);
  assert.deepEqual(exposureOf(facts), { 'cloudflare_pages_project.both': 'private', 'cloudflare_pages_project.base': 'public', 'cloudflare_zero_trust_access_application.a': 'public', 'cloudflare_zero_trust_access_application.b': 'public' });
  const findings = evaluate(facts).map((f) => `${f.rule} ${f.target}`);
  assert.deepEqual(findings.filter((f) => f.startsWith('entry-bypass')), ['entry-bypass cloudflare_pages_project.base']);
});

test('Access で一部のホスト名だけ守る Worker は、守っていないホスト名を認証の抜けとして指摘し、どれも守らないものは指摘しない', () => {
  const domain = (name, hostname, service) => ({ type: 'cloudflare_workers_custom_domain', name, values: { hostname, service } });
  const app = { type: 'cloudflare_zero_trust_access_application', name: 'a', values: { name: 'admin', domain: 'admin.example.com', type: 'self_hosted' } };
  const other = { type: 'cloudflare_workers_script', name: 'public', values: { script_name: 'site' } };
  const findings = evaluate(factsOf([worker, other, app, domain('admin', 'admin.example.com', 'api'), domain('api', 'api.example.com', 'api'), domain('site', 'www.example.com', 'site')]))
    .filter((f) => f.rule === 'unguarded-entry')
    .map((f) => `${f.target} ${f.message}`);
  assert.deepEqual(findings, ['cloudflare_workers_script.w 認証の抜け（api.example.com）']);
});
