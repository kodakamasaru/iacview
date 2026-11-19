// 差分: 2つの時点の正本を比べて、線とノードに「追加・削除・変更・変更なし」を付ける
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { extractFacts } from '../extract/facts.mjs';
import { scanStack } from '../extract/terraform/source.mjs';
import { deriveModel } from './model.mjs';
import { deriveDiffModel, diffFacts } from './diff.mjs';
import { withoutRemoved } from '../../viewer/src/diff.js';

const ROOT = new URL('../..', import.meta.url).pathname;

function infraFacts() {
  const { sources, ...scanned } = scanStack(join(ROOT, 'infra'));
  return extractFacts(JSON.parse(readFileSync(join(ROOT, 'infra/plan.json'), 'utf8')), sources, scanned);
}

const REMOVED_ALLOW = (r) => r.type === 'grant' && r.from === 'aws_iam_role.api_task' && r.to === 'aws_s3_bucket.thumbnails';
const CHANGED_RULE = 'aws_vpc_security_group_ingress_rule.api_from_alb';
const DLQ = 'aws_sqs_queue.uploaded_dlq';
const AUDIT = 'aws_sqs_queue.audit';

/** before を書き換えた after: 許可を1つ削除、SG のポートを変更、キューを1つ追加（流れ付き）、DLQ を削除 */
function changed(before) {
  const dlq = before.resources.find((r) => r.id === DLQ);
  const audit = { ...dlq, id: AUDIT, name: 'audit', displayName: 'photo-share-audit', summary: '保持 14日' };
  const relations = before.relations
    .filter((r) => !REMOVED_ALLOW(r))
    .filter((r) => r.from !== DLQ && r.to !== DLQ)
    .map((r) => (r.detail.rule === CHANGED_RULE ? { ...r, detail: { ...r.detail, ports: { protocol: 'tcp', from: 9090, to: 9090 } } } : r));
  const flow = {
    id: `flow:aws_lambda_function.thumbnail->${AUDIT}@aws_lambda_function.thumbnail`,
    type: 'flow',
    from: 'aws_lambda_function.thumbnail',
    to: AUDIT,
    basis: 'declared',
    detail: { label: '監査ログ' },
    evidence: [{ address: 'aws_lambda_function.thumbnail' }],
  };
  return { ...before, resources: [...before.resources.filter((r) => r.id !== DLQ), audit], relations: [...relations, flow] };
}

const edgeIn = (model, view, id) => model.views[view].edges.find((e) => e.id === id);
const nodeIn = (model, id) => model.nodes.find((n) => n.id === id);

test('正本の関係とリソースを id で比べる（削除・追加・変更）', () => {
  const before = infraFacts();
  const diff = diffFacts(before, changed(before));
  assert.equal(diff.relations.get(before.relations.find(REMOVED_ALLOW).id), 'removed');
  assert.equal(diff.relations.get(before.relations.find((r) => r.detail.rule === CHANGED_RULE).id), 'changed');
  assert.equal(diff.resources.get(AUDIT), 'added');
  assert.equal(diff.resources.get(DLQ), 'removed');
  assert.equal(diff.resources.get('aws_lb.public'), 'unchanged');
});

test('消えた線とノードも、削除として図に残す', () => {
  const before = infraFacts();
  const model = deriveDiffModel(before, changed(before));
  const allow = edgeIn(model, 'permission', 'allow:aws_iam_role.api_task->aws_s3_bucket.thumbnails');
  assert.equal(allow?.diff, 'removed');
  assert.equal(edgeIn(model, 'unified', 'perm:aws_ecs_service.api->aws_s3_bucket.thumbnails')?.diff, 'removed');
  // 許可から推定していたデータの流れも消える
  assert.equal(edgeIn(model, 'data', 'flow:aws_ecs_service.api->aws_s3_bucket.thumbnails')?.diff, 'removed');
  assert.equal(nodeIn(model, DLQ)?.diff, 'removed');
  assert.ok(model.views.unified.nodes.includes(DLQ), '削除したノードが図から消えている');
});

test('追加した線とノードは追加、ラベルが変わった線は変更（前の値を残す）', () => {
  const before = infraFacts();
  const model = deriveDiffModel(before, changed(before));
  assert.equal(nodeIn(model, AUDIT)?.diff, 'added');
  assert.equal(edgeIn(model, 'data', `flow:aws_lambda_function.thumbnail->${AUDIT}`)?.diff, 'added');
  const sg = edgeIn(model, 'network', 'firewall:aws_lb.public->aws_ecs_service.api');
  assert.equal(sg?.diff, 'changed');
  assert.equal(sg.label, 'tcp/9090');
  assert.deepEqual(sg.before, { label: 'tcp/8080' });
  assert.equal(edgeIn(model, 'permission', 'runs-as:aws_ecs_service.api->aws_iam_role.api_task')?.diff, 'unchanged');
});

test('差分の件数を meta に持つ。同じ正本どうしなら、すべて変更なしでモデルは導出だけのものと同じ', () => {
  const before = infraFacts();
  const same = deriveDiffModel(before, before);
  assert.deepEqual(same.meta.diff.edges, { added: 0, removed: 0, changed: 0 });
  assert.deepEqual(same.meta.diff.nodes, { added: 0, removed: 0, changed: 0 });
  const strip = (m) => JSON.parse(JSON.stringify(m, (k, v) => (k === 'diff' || k === 'before' ? undefined : v)));
  assert.deepEqual(strip(same), strip(deriveModel(before)));
  const model = deriveDiffModel(before, changed(before));
  assert.ok(model.meta.diff.edges.removed > 0 && model.meta.diff.edges.added > 0 && model.meta.diff.edges.changed > 0);
});

test('件数はリソースだけを数え、索引に差分の絞り込みが付く。変わっていなければ付かない', () => {
  const before = infraFacts();
  const model = deriveDiffModel(before, changed(before));
  const facet = model.views.index.facets[0];
  assert.equal(facet.key, 'diff');
  assert.deepEqual(facet.values[AUDIT], ['追加']);
  assert.deepEqual(facet.values[DLQ], ['削除']);
  assert.deepEqual(facet.values['aws_lb.public'], []);
  const added = model.views.index.nodes.filter((id) => facet.values[id]?.includes('追加'));
  assert.equal(model.meta.diff.nodes.added, added.length);
  assert.ok(!deriveDiffModel(before, before).views.index.facets.some((f) => f.key === 'diff'));
});

test('前と後の事実を混ぜてしかできない線（どちらの時点にも無い線）は出さない', () => {
  const before = infraFacts();
  const after = changed(before);
  const model = deriveDiffModel(before, after);
  const [b, a] = [deriveModel(before), deriveModel(after)];
  Object.entries(model.views).forEach(([view, v]) => {
    const known = new Set([...b.views[view].edges, ...a.views[view].edges].map((e) => e.id));
    v.edges.forEach((e) => assert.ok(known.has(e.id), `${view}: ${e.id} はどちらの時点にも無い`));
  });
});

test('指摘は規則・対象・文言で前と突き合わせ、新規と継続を付け、前にだけあったものは解消として持つ', () => {
  const before = infraFacts();
  const finding = (rule, target) => ({ rule, severity: 'warning', target, message: `${rule}（${target}）`, evidence: [] });
  const kept = finding('broad-permission', 'aws_iam_role.api_task');
  const fresh = finding('entry-bypass', 'aws_lb.public');
  const gone = finding('broad-permission', DLQ);
  const model = deriveDiffModel(before, changed(before), [kept, fresh], [kept, gone]);
  assert.deepEqual(model.findings.map((x) => [x.rule, x.diff]), [['broad-permission', 'unchanged'], ['entry-bypass', 'added']]);
  assert.deepEqual(model.meta.diff.resolvedFindings, [gone]);
  assert.deepEqual(model.meta.diff.findings, { added: 1, removed: 1 });
});

// ---------- 差分を切ったときの見え方（viewer/src/diff.js）が、後の時点だけのモデルと同じ ----------

const SECOND_POLICY = 'aws_iam_role_policy.api_task_extra';

/** 前の時点に、同じロールから同じバケットへの許可を別のポリシーでもう 1 つ足す（後の時点では消える） */
function withSecondPolicy(facts) {
  const first = facts.relations.find((r) => r.type === 'grant' && r.from === 'aws_iam_role.api_task' && r.to === 'aws_s3_bucket.uploads');
  const extra = { ...first, id: first.id.replace(/@.*/, `@${SECOND_POLICY}`), detail: { ...first.detail, actions: ['s3:DeleteObject'], operations: { 's3:DeleteObject': 'write' } }, evidence: [{ text: 'インラインポリシー', address: SECOND_POLICY }] };
  return { ...facts, relations: [...facts.relations, extra] };
}

const sorted = (list) => [...list].sort();

/** 見え方を比べる形。差分の印と、視点に出ていない id の値は除く */
function shapeOf(view) {
  const nodes = new Set(view.nodes);
  const strip = (x) => JSON.parse(JSON.stringify(x, (k, v) => (k === 'diff' || k === 'before' ? undefined : v)));
  return {
    nodes: sorted(view.nodes),
    parents: Object.fromEntries(Object.entries(view.parents).filter(([id]) => nodes.has(id)).sort()),
    edges: strip(view.edges).sort((a, b) => a.id.localeCompare(b.id)),
    ...(view.table ? { table: { ...strip(view.table), rows: strip(view.table.rows).sort((a, b) => a.id.localeCompare(b.id)) } } : {}),
    ...(view.facets ? { facets: view.facets.filter((f) => f.key !== 'diff').map((f) => {
      const values = Object.fromEntries(Object.entries(f.values).filter(([id]) => nodes.has(id)).sort());
      return { key: f.key, label: f.label, order: f.order, values };
    }) } : {}),
  };
}

test('差分を切ったときの各視点は、後の時点だけから作ったモデルと同じ（許可が 2 つのポリシーにあり片方を消した場合も）', () => {
  const before = withSecondPolicy(infraFacts());
  const after = changed(infraFacts());
  const finding = { rule: 'broad-permission', severity: 'warning', target: 'aws_iam_role.api_task', message: '無制限の権限', evidence: [] };
  const shown = withoutRemoved(deriveDiffModel(before, after, [finding], []));
  const truth = deriveModel(after, [finding]);
  for (const name of Object.keys(truth.views)) assert.deepEqual(shapeOf(shown.views[name]), shapeOf(truth.views[name]), name);
});

// ---------- NW の置き場所と、どこからでもの許可 ----------

const DB = 'aws_db_instance.main';

/** db の SG に、どこからでもの tcp/5432 の許可を足す。exposure は抽出器の結論の代わり */
function withOpenDb(facts, exposure) {
  const allow = facts.relations.find((r) => r.type === 'firewall-allow' && r.from.startsWith('cidr:0.0.0.0/0'));
  const rule = 'aws_vpc_security_group_ingress_rule.db_debug';
  const open = { ...allow, id: `firewall-allow:cidr:0.0.0.0/0->aws_security_group.db@${rule}`, to: 'aws_security_group.db', detail: { ...allow.detail, rule, ports: { protocol: 'tcp', from: 5432, to: 5432 } }, evidence: [{ address: rule }] };
  return { ...facts, resources: facts.resources.map((r) => (r.id === DB ? { ...r, exposure } : r)), relations: [...facts.relations, open] };
}

const edgesTo = (model, id) => model.views.network.edges.filter((e) => e.target === id).map((e) => `${e.source} ${e.label}`);

test('どこからでもの許可は、抽出器が届かないと決めた相手にはインターネットからの線にせず、ネットワークの中からの注記にする', () => {
  const closed = deriveModel(withOpenDb(infraFacts(), 'private'));
  assert.deepEqual(edgesTo(closed, DB).filter((e) => /internet/.test(e)), []);
  // 注記には、どこからでもの許可だったことが分かるよう CIDR を残す
  assert.match(closed.nodes.find((n) => n.id === DB).settings.find((s) => s.label === 'インバウンド')?.value ?? '', /0\.0\.0\.0\/0 tcp\/5432/);
  // 届くか決まらないものは、インターネットからの線のまま残す
  const unknown = deriveModel(withOpenDb(infraFacts(), 'unknown'));
  assert.ok(edgesTo(unknown, DB).some((e) => e.startsWith('internet ') && e.endsWith('tcp/5432')), edgesTo(unknown, DB).join());
});

test('差分の配置は、後の時点にも残るリソースは後の時点の置き場所を使う（前の置き場所を混ぜない）', () => {
  const before = infraFacts();
  const moved = { ...before, relations: before.relations.map((r) => (r.type === 'in-subnet' && r.from === DB ? { ...r, id: r.id.replace('db_', 'public_'), to: r.to.replace('db_', 'public_') } : r)) };
  const diff = deriveDiffModel(before, moved);
  const after = deriveModel(moved);
  assert.match(after.views.network.parents[DB], /^tier:/);
  assert.equal(diff.views.network.parents[DB], after.views.network.parents[DB]);
  assert.equal(diff.views.unified.parents[DB], after.views.unified.parents[DB]);
});

// ---------- レビューの筋書き: 差分で線を落とさない・隠さない ----------

const API = 'aws_ecs_service.api';
const removedEdges = (model, view) => model.views[view].edges.filter((e) => e.diff === 'removed').map((e) => e.id);

test('後の時点でファイアウォールの所属が外れても、それを根拠にした前の時点の線は削除として出す', () => {
  const before = infraFacts();
  const after = { ...before, relations: before.relations.filter((r) => !(r.type === 'in-firewall' && r.from === API)) };
  const removed = removedEdges(deriveDiffModel(before, after), 'network');
  assert.ok(removed.includes(`firewall:aws_lb.public->${API}`), removed.join());
  assert.ok(removed.includes(`firewall:${API}->${DB}`), removed.join());
});

test('後の時点で経路が外れても（パブリックをやめる）、前の時点の経路の線は削除として出す', () => {
  const before = infraFacts();
  const after = { ...before, relations: before.relations.filter((r) => !(r.type === 'route-table' && /public_/.test(r.from))) };
  const model = deriveDiffModel(before, after);
  assert.ok(model.views.network.edges.some((e) => e.kind === 'route' && e.diff === 'removed'), removedEdges(model, 'network').join());
});

test('消した通信許可は、変わらない流れの線に含めず、削除として描く', () => {
  const before = infraFacts();
  const after = { ...before, relations: before.relations.filter((r) => r.detail.rule !== CHANGED_RULE) };
  const allow = deriveDiffModel(before, after).views.unified.edges.find((e) => e.id === `firewall:aws_lb.public->${API}`);
  assert.equal(allow?.diff, 'removed');
  assert.equal(allow.coveredBy, undefined);
});

test('ネットワークの分からない層では、どこからでもの許可を注記にしない（中の目印を出どころにしない）', () => {
  const facts = withOpenDb(infraFacts(), 'private');
  const model = deriveModel({ ...facts, relations: facts.relations.filter((r) => r.type !== 'in-network') });
  const inbound = model.nodes.find((n) => n.id === DB).settings.find((s) => s.label === 'インバウンド')?.value ?? '';
  assert.doesNotMatch(inbound, /no-network/);
});

test('経路の関連付けを付け替えても、差分の層は後の時点と同じで、差分を切った見え方も後の時点と一致する', () => {
  const before = infraFacts();
  const appTable = before.relations.find((r) => r.type === 'route-table' && /app_/.test(r.from)).to;
  const cases = {
    付け替え: (r) => (r.type === 'route-table' && /public_/.test(r.from) ? { ...r, id: `${r.id}#app`, to: appTable } : r),
    外す: (r) => (r.type === 'route-table' && /public_/.test(r.from) ? null : r),
  };
  for (const [name, change] of Object.entries(cases)) {
    const after = { ...before, relations: before.relations.map(change).filter(Boolean) };
    const diff = deriveDiffModel(before, after);
    const shown = withoutRemoved(diff);
    const truth = deriveModel(after);
    for (const view of ['network', 'unified']) assert.deepEqual(shapeOf(shown.views[view]), shapeOf(truth.views[view]), `${name} ${view}`);
    assert.ok(diff.views.network.edges.some((e) => e.diff === 'removed'), name);
  }
});

test('公開エンドポイントで届くものへのどこからでもの許可は、インターネットからの線のまま（評価器の判定と合わせる）', () => {
  const facts = withOpenDb(infraFacts(), 'public');
  const access = { id: `internet-access:internet->${DB}`, type: 'internet-access', from: 'internet', to: DB, basis: 'declared', detail: { via: 'endpoint' }, evidence: [{ address: DB }] };
  const model = deriveModel({ ...facts, relations: [...facts.relations, access] });
  assert.ok(edgesTo(model, DB).some((e) => /internet/.test(e) && e.endsWith('tcp/5432')), edgesTo(model, DB).join());
});

test('ネットワーク全体（VPC の CIDR）からの許可でも、その中にいて参照しているリソースからの処理フローの線にする', () => {
  const facts = infraFacts();
  const vpcCidr = facts.resources.find((r) => r.role === 'network').values.cidr;
  const fromVpc = { ...facts, relations: facts.relations.map((r) => (r.type === 'firewall-allow' && r.to === 'aws_security_group.db' ? { ...r, id: `${r.id}#vpc`, from: `cidr:${vpcCidr}`, detail: { ...r.detail, cidr: vpcCidr } } : r)) };
  const model = deriveModel(fromVpc);
  // NW では線にせず注記になり、処理フローでは参照している api からの線になる
  assert.deepEqual(model.views.network.edges.filter((e) => e.target === DB && e.source === 'aws_ecs_service.api'), []);
  const flow = model.views.flow.edges.find((e) => e.source === 'aws_ecs_service.api' && e.target === DB);
  assert.equal(flow?.label, 'tcp/5432');
});

test('注記は規則ごとに文言を決め、同じ枠からの許可がまとまっても、どこからでもの許可だったことを並び順によらず残す', () => {
  const vpcCidr = infraFacts().resources.find((r) => r.role === 'network').values.cidr;
  const withRules = (facts, order) => {
    const vpcRule = { ...facts.relations.find((r) => r.type === 'firewall-allow' && r.from.startsWith('cidr:0.0.0.0/0')), id: 'firewall-allow:vpc->db', from: `cidr:${vpcCidr}`, to: 'aws_security_group.db', detail: { rule: 'r_vpc', cidr: vpcCidr, ports: { protocol: 'tcp', from: 443, to: 443 } }, evidence: [{ address: 'r_vpc' }] };
    const others = facts.relations.filter((r) => r.id !== 'firewall-allow:vpc->db');
    const open = others.find((r) => r.id.endsWith('db_debug'));
    const rest = others.filter((r) => r !== open);
    return { ...facts, relations: order === 'vpc-first' ? [...rest, vpcRule, open] : [...rest, open, vpcRule] };
  };
  for (const order of ['vpc-first', 'open-first']) {
    const model = deriveModel(withRules(withOpenDb(infraFacts(), 'private'), order));
    const inbound = model.nodes.find((n) => n.id === DB).settings.find((s) => s.label === 'インバウンド')?.value ?? '';
    assert.match(inbound, /0\.0\.0\.0\/0 tcp\/5432/, order);
    assert.doesNotMatch(inbound, /0\.0\.0\.0\/0 tcp\/443/, order);
    assert.match(inbound, /tcp\/443/, order);
  }
});

test('ネットワークの CIDR からの許可は、参照元のサブネットの CIDR が含まれるときだけ処理フローの線にする（隣の層からの許可も使う）', () => {
  const facts = infraFacts();
  const subnetCidr = (id) => facts.resources.find((r) => r.id === id).values.cidr;
  const apiSubnets = facts.relations.filter((r) => r.type === 'in-subnet' && r.from === 'aws_ecs_service.api').map((r) => r.to);
  // 規則ごとに 1 つの CIDR から許可する（db の SG への許可を、CIDR ごとの規則に置き換える）
  const allowFrom = (...cidrs) => {
    const original = facts.relations.find((r) => r.type === 'firewall-allow' && r.to === 'aws_security_group.db');
    const rules = cidrs.map((cidr, i) => ({ ...original, id: `${original.id}#${i}`, from: `cidr:${cidr}`, detail: { ...original.detail, rule: `${original.detail.rule}_${i}`, cidr } }));
    return { ...facts, relations: [...facts.relations.filter((r) => r !== original), ...rules] };
  };
  const flowToDb = (model) => model.views.flow.edges.find((e) => e.source === 'aws_ecs_service.api' && e.target === DB);
  // api のサブネット（隣の層）すべての CIDR からの許可（規則は CIDR ごとに分かれていてよい）: 線になる
  assert.equal(flowToDb(deriveModel(allowFrom(...apiSubnets.map(subnetCidr)))).label, 'tcp/5432');
  // api のサブネットの一部だけ: どこで動くか分からないので線にしない
  assert.equal(flowToDb(deriveModel(allowFrom(subnetCidr(apiSubnets[0])))), undefined);
  // api が入っていないサブネット（db の層）の CIDR からの許可: 線にしない
  const dbSubnet = facts.relations.find((r) => r.type === 'in-subnet' && r.from === DB).to;
  assert.equal(flowToDb(deriveModel(allowFrom(subnetCidr(dbSubnet)))), undefined);
});

test('ネットワークの CIDR からの許可は、CIDR が同じでも別のネットワークにいる参照元からの線にしない', () => {
  const facts = infraFacts();
  const vpc = facts.resources.find((r) => r.role === 'network');
  const other = { ...vpc, id: 'aws_vpc.other', name: 'other' };
  const apiSubnets = facts.relations.filter((r) => r.type === 'in-subnet' && r.from === 'aws_ecs_service.api').map((r) => r.to);
  // api のサブネットを、同じ CIDR の別のネットワークへ移す。db の SG はネットワークの CIDR 全体から許可する
  const moved = facts.relations
    .map((r) => (r.type === 'in-network' && apiSubnets.includes(r.from) ? { ...r, id: `${r.id}#other`, to: other.id } : r))
    .map((r) => (r.type === 'firewall-allow' && r.to === 'aws_security_group.db' ? { ...r, id: `${r.id}#vpc`, from: `cidr:${vpc.values.cidr}`, detail: { ...r.detail, cidr: vpc.values.cidr } } : r));
  const model = deriveModel({ ...facts, resources: [...facts.resources, other], relations: moved });
  assert.equal(model.views.flow.edges.find((e) => e.source === 'aws_ecs_service.api' && e.target === DB), undefined);
});
