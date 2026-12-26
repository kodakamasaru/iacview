import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractFacts } from '../../extract/facts.mjs';
import { mergeStacks, readStack } from '../../../iac/load.mjs';
import { deriveModel } from '../model.mjs';

const fixture = (path) => new URL(`../../../${path}`, import.meta.url).pathname;

function modelOf(stacks) {
  const { plan, sources, ...scanned } = mergeStacks(stacks.map(([name, path]) => ({ name, ...readStack(fixture(path)) })));
  return deriveModel(extractFacts(plan, sources, scanned));
}

const mixed = modelOf([['a', 'clouds/aws/test/fixtures/services/plan.json'], ['b', 'clouds/gcp/test/fixtures/deep/plan.json'], ['c', 'clouds/azure/test/fixtures/plan.json']]);
const nodeOf = (model, pick) => model.nodes.filter((n) => n.type !== undefined && pick(n));
const frames = (type) => nodeOf(mixed, (n) => n.type === type);

test('実 plan の混在: 経路の事実の無いネットワークのサブネットは、AWS と混ぜても Subnet のまま', () => {
  const tiers = nodeOf(mixed, (n) => n.id.startsWith('tier:'));
  const of = (network) => tiers.filter((n) => n.id.includes(network));
  assert.ok(of('google_compute_network').length > 0);
  assert.ok(of('azurerm_virtual_network').length > 0);
  of('google_compute_network').forEach((n) => assert.deepEqual([n.type, n.kind, n.icon], ['subnet', 'Subnet', null], n.id));
  of('azurerm_virtual_network').forEach((n) => assert.deepEqual([n.type, n.kind, n.icon], ['subnet', 'Subnet', 'azure-subnet'], n.id));
  assert.deepEqual([...new Set(of('aws_vpc').map((n) => `${n.kind} ${n.icon}`))].sort(), ['Private subnet aws-private-subnet', 'Public subnet aws-public-subnet']);
});

test('実 plan の混在: アカウントの枠は、中のリソースのクラウドで呼び方とアイコンを決める', () => {
  const byId = new Map(frames('account').map((n) => [n.id, [n.kind, n.icon]]));
  assert.deepEqual(byId.get('account:deep-project'), ['Project', null]);
  assert.deepEqual(byId.get('account:00000000-0000-0000-0000-000000000000'), ['Subscription', 'azure-subscriptions']);
});

test('実 plan の混在: アカウントの読めないリソースは、そのクラウドの既定の枠に入り、合成した主体は元のリソースの枠に入る', () => {
  const unknown = frames('account').filter((n) => n.id.startsWith('account:default')).map((n) => [n.kind, n.name, n.icon]);
  assert.deepEqual(unknown, [['Account', '既定のアカウント', 'aws-account']]);
});

test('実 plan の混在: リージョンの枠のアイコンは、中のリソースのクラウドのものだけ', () => {
  const iconOf = (name) => frames('region').filter((n) => n.name === name).map((n) => n.icon);
  assert.deepEqual([...new Set(iconOf('ap-northeast-1'))], ['aws-region']);
  assert.deepEqual([...new Set(iconOf('japaneast'))], [null]);
  assert.deepEqual([...new Set(iconOf('europe-west1'))], [null]);
});

test('実 plan の混在: 定義済みの権限のアイコンは、付け元のクラウドで決まる', () => {
  const icon = (name) => frames('preset').find((n) => n.name === name).icon;
  assert.equal(icon('Contributor'), 'azure-managed-identities');
  assert.equal(icon('roles/viewer'), 'gcp-iam');
});

test('実 plan: 単独のクラウドの枠は、混ぜたときと同じ呼び方とアイコン', () => {
  const gcp = modelOf([['b', 'clouds/gcp/test/fixtures/deep/plan.json']]);
  const pairs = (model, id) => model.nodes.filter((n) => n.id.startsWith('tier:') && n.id.includes(id)).map((n) => [n.name, n.kind, n.icon]).sort();
  assert.deepEqual(pairs(gcp, 'google_compute_network'), pairs(mixed, 'google_compute_network'));
});

test('実 plan: ::/0 の許可はインターネットからの線になり、CIDR のノードを作らない', () => {
  assert.deepEqual(nodeOf(mixed, (n) => n.type === 'cidr').map((n) => n.name), []);
  assert.ok(mixed.views.network.edges.some((e) => e.kind === 'firewall' && e.source === 'internet' && e.target.endsWith('google_compute_instance.ipv6_only')));
});

test('手書きの正本: 主体の呼び方は持ち主のクラウドの表で決まり、表に無い形はサービスにしない', () => {
  const gcp = 'google_storage_bucket';
  assert.equal(principalKindOf('user:alice@example.com', gcp), 'ユーザー');
  assert.equal(principalKindOf('group:admins@example.com', gcp), 'グループ');
  assert.equal(principalKindOf('serviceAccount:a@p.iam.gserviceaccount.com', gcp), 'サービスアカウント');
  assert.equal(principalKindOf('user:alice@example.com', 'random_id'), '主体');
  assert.equal(principalKindOf('s3.amazonaws.com'), 'サービス');
  assert.equal(principalKindOf('arn:aws:iam::111111111111:user/alice'), 'ユーザー');
  assert.equal(principalKindOf('arn:aws:iam::111111111111:root'), 'アカウント');
  assert.equal(principalKindOf('constructor'), '主体');
});

const resource = (id, type, extra = {}) => ({ id, type, name: id, displayName: id, nameHints: [id], node: true, managed: true, values: {}, settings: [], attrs: {}, related: [], ...extra });
const rel = (type, from, to, extra = {}) => ({ id: `${type}:${from}->${to}`, type, from, to, basis: 'declared', detail: {}, evidence: [], ...extra });

function networkFacts(extraRelations = []) {
  return {
    meta: { region: 'r1' },
    resources: [
      resource('vpc-a', 'aws_vpc', { role: 'network' }),
      resource('vpc-b', 'aws_vpc', { role: 'network' }),
      resource('sn-a', 'aws_subnet', { role: 'subnet', node: false }),
      resource('sn-b', 'aws_subnet', { role: 'subnet', node: false }),
      resource('rt', 'aws_route_table', { node: false }),
      resource('igw', 'aws_internet_gateway', { role: 'internet-gateway' }),
      resource('sg', 'aws_security_group', { node: false }),
      resource('nat', 'aws_nat_gateway', { role: 'nat' }),
      resource('app', 'aws_instance'),
    ],
    relations: [
      rel('in-network', 'sn-a', 'vpc-a'),
      rel('in-network', 'sn-b', 'vpc-b'),
      rel('in-network', 'igw', 'vpc-a'),
      rel('route-table', 'sn-a', 'rt'),
      rel('in-subnet', 'app', 'sn-a'),
      ...extraRelations,
    ],
  };
}

test('手書きの正本: 経路の事実はネットワークごとに見る（同じクラウドでも、経路の無いネットワークは Subnet）', () => {
  const model = deriveModel(networkFacts([rel('route', 'rt', 'igw', { detail: { cidr: '0.0.0.0/0', via: 'rt' } })]));
  const kindOf = (network) => model.nodes.find((n) => n.id.startsWith(`tier:${network}:`)).kind;
  assert.equal(kindOf('vpc-a'), 'Public subnet');
  assert.equal(kindOf('vpc-b'), 'Subnet');
});

function principalKindOf(name, holderType = 'aws_iam_role') {
  const facts = { meta: { region: 'r' }, resources: [resource('role', holderType)], relations: [rel('resource-policy', `principal:${name}`, 'role', { detail: { actions: ['x:Y'] }, evidence: [{ address: 'role' }] })] };
  return deriveModel(facts).nodes.find((n) => n.type === 'principal').kind;
}

const FIREWALL = { rule: 'r', ports: { protocol: 'tcp', from: 443, to: 443 }, cidr: '::/0' };

test('手書きの正本: 通信許可の線の確度は根拠の関係から決まり、推定なら破線になる', () => {
  const lineOf = (allowBasis, memberBasis) => {
    const relations = [rel('in-firewall', 'app', 'sg', { basis: memberBasis }), rel('firewall-allow', 'cidr:::/0', 'sg', { basis: allowBasis, detail: FIREWALL })];
    return deriveModel(networkFacts(relations)).views.network.edges.find((e) => e.kind === 'firewall');
  };
  assert.deepEqual([lineOf('declared', 'declared').basis, lineOf('declared', 'declared').inferred], ['resolved', false]);
  assert.deepEqual([lineOf('inferred', 'declared').basis, lineOf('inferred', 'declared').inferred], ['inferred', true]);
  assert.deepEqual([lineOf('declared', 'inferred').basis, lineOf('declared', 'inferred').inferred], ['inferred', true]);
});

test('手書きの正本: 経路の線も、推定の関係を通れば推定になる', () => {
  const route = rel('route', 'rt', 'igw', { basis: 'inferred', detail: { cidr: '0.0.0.0/0', via: 'rt' } });
  const model = deriveModel(networkFacts([route, rel('route', 'rt-private', 'nat', { detail: { cidr: '0.0.0.0/0', via: 'rt-private' } }), rel('in-subnet', 'nat', 'sn-a')]));
  const line = model.views.network.edges.find((e) => e.kind === 'route' && e.source === 'nat');
  assert.deepEqual([line.basis, line.inferred], ['inferred', true]);
});

test('実 plan の混在: リージョンの読めないリソースは、自分のクラウドの主リージョンの枠に入る', () => {
  const model = modelOf([['cfn', 'iac/cloudformation/test/fixtures/base.yaml'], ['az', 'clouds/azure/test/fixtures/plan.json']]);
  const regions = new Set(nodeOf(model, (n) => n.id.startsWith('region:')).map((n) => n.name));
  assert.deepEqual([...regions].sort(), ['japaneast', 'リージョン不明']);
  assert.equal(model.meta.region, 'japaneast');
});

test('実 plan: 単独のクラウドの枠は、主リージョンの 1 つのまま', () => {
  const regions = (path) => nodeOf(modelOf([['a', path]]), (n) => n.id.startsWith('region:')).map((n) => n.name);
  assert.deepEqual(regions('clouds/azure/test/fixtures/plan.json'), ['japaneast']);
  assert.deepEqual(regions('iac/cloudformation/test/fixtures/base.yaml'), ['リージョン不明']);
});

test('実 plan: ネットワークの外で自分のポートをインターネットに開くものは、リージョンの枠に置いてインターネットから線を引く', () => {
  const gcp = modelOf([['b', 'clouds/gcp/test/fixtures/deep/plan.json']]);
  const entrance = 'google_compute_global_forwarding_rule.site';
  assert.match(gcp.views.network.parents[entrance], /^region:/);
  assert.ok(gcp.views.network.edges.some((e) => e.source === 'internet' && e.target === entrance));
});
