// 導出（依存の視点）: 「どこが、どこに接続するように作られているか」
//
// 線にするのは、正本の事実か、事実どうしの組み合わせだけ（実行時に実際にデータが流れているかはIaC からは分からないので、言わない）。
//   1. 配線       : IaC に配線が書かれているもの（正本の flow）
//   2. 参照 × 権限 : IaC で参照している（環境変数など）かつ、権限でその相手への操作が許可されている
//   3. 参照 × リソースベースポリシー : 参照している かつ、相手のポリシーが参照元（またはそのロール）を許可している
//   4. 参照 × ファイアウォール   : 参照している かつ、ファイアウォールで通信が許可されている（権限で守らない相手）
//   権限だけ（参照していない）の相手は線にしない。それは権限のレイヤーにある事実で、ここで描くと二重になる。
//   向きは、リクエストかメッセージの進む向き。読み取りも書き込みも呼ぶ側 → 相手（読み書きは action のラベルで分かる）。
//   キュー・ストリームからのメッセージの受け取りだけは、メッセージの進む向き（キュー → 受け取る側）。
// 組み合わせた線の確度は、組み合わせた事実のうち不確かなほうに合わせ、根拠にした正本の関係を via に残す。
import { cidrRelation } from '../cidr.mjs';
import { actionLabel } from '../labels.mjs';
import { ANY_TARGET, INTERNET_ID } from '../schema.mjs';
import { edge, joinedBasis, mergeEdges, pairKey } from './edges.mjs';
import { directGrants } from './grants.mjs';
import { actionKind } from './display.mjs';
import { isRegionId } from './ids.mjs';

/** 権限の操作を、データの読み取りと書き込みに分ける（どちらも無ければ線にしない）。holderType は権限の持ち主の種類 */
export function classifyActions(actions, holderType) {
  const kinds = actions.map((action) => ({ action, kind: actionKind(action, holderType) }));
  const reads = kinds.filter(({ kind }) => ['all', 'consume', 'read'].includes(kind));
  const writes = kinds.filter(({ kind }) => ['all', 'write'].includes(kind));
  return { reads: reads.map(({ action }) => action), writes: writes.map(({ action }) => action) };
}

/** コンピュートごとの「参照している相手」（相手 → 正本の references の関係） */
function knownTargets(f) {
  const byCompute = Map.groupBy(f.relations('references'), (r) => r.from);
  return new Map(
    [...byCompute.entries()].map(([compute, rs]) => [compute, { targets: new Map(rs.map((r) => [r.to, r])), evidence: rs[0].evidence[0].address }]),
  );
}

const knows = (known, compute, target) => known.get(compute)?.targets.has(target) ?? false;

/**
 * Resource: "*" の許可は単独では線にしないが、コンピュートが参照している相手のうち、
 * 許可された操作のサービスが合うもの（ワークフローの開始の権限とワークフロー など）には、その許可で届くとみなす
 */
function wildcardToKnown(p, known, f) {
  return [...(known.get(p.compute)?.targets.keys() ?? [])].flatMap((target) => {
    const service = f.resource(target)?.service;
    const actions = p.actions.filter((a) => a === '*' || a.split(':')[0] === service);
    return service && actions.length ? [{ ...p, target, actions, evidence: p.evidence.map((ev) => ({ ...ev, text: `${ev.text}（全リソース）` })) }] : [];
  });
}

/**
 * 呼ぶ側 → 相手の線を1本（メタデータの取得だけなら線にしない）。メッセージの受け取りは、相手 → 呼ぶ側の線に分ける
 * @param {{ source: string, target: string }} common 呼ぶ側が source の線の共通部分
 */
function dependency(common, actions, holderType) {
  const unique = [...new Set(actions)];
  const consume = unique.filter((a) => actionKind(a, holderType) === 'consume');
  const request = unique.filter((a) => !consume.includes(a));
  const line = (source, target, as) => (as.length ? [edge({ ...common, source, target, labels: [actionLabel(as)], actions: as })] : []);
  return [...line(common.source, common.target, request), ...line(common.target, common.source, consume)];
}

/** 参照 × 権限: ロールを使う側が参照していて、ロールにその相手への操作が許可されている */
function permissionDependencies(f, nodeIds, known, explicitPairs) {
  const roleOwners = Map.groupBy(f.relations('runs-as'), (b) => b.to);
  return directGrants(f)
    .flatMap((allow) =>
      (roleOwners.get(allow.from) ?? []).map((b) => ({
        target: allow.to,
        actions: allow.detail.actions,
        evidence: allow.evidence,
        compute: b.from,
        as: b.detail.as,
        facts: [b, allow],
        holderType: f.resource(allow.from)?.type,
      })),
    )
    .flatMap((p) => (p.target === ANY_TARGET ? wildcardToKnown(p, known, f) : [p]))
    .filter((p) => nodeIds.has(p.target) && knows(known, p.compute, p.target))
    .filter((p) => p.compute !== p.target && !explicitPairs.has(pairKey(p.compute, p.target)))
    .flatMap((p) => {
      const { reads, writes } = classifyActions(p.actions, p.holderType);
      const reference = known.get(p.compute).targets.get(p.target);
      const facts = [...p.facts, reference];
      const evidence = [{ text: '参照', address: known.get(p.compute).evidence }, ...p.evidence.map((ev) => ({ ...ev, text: `${p.as}: ${ev.text}` }))];
      const common = { kind: 'flow', ...joinedBasis(facts), via: facts.map((r) => r.id), evidence };
      return dependency({ ...common, source: p.compute, target: p.target }, [...writes, ...reads], p.holderType);
    });
}

/** 参照 × リソースベースポリシー: 相手のポリシーが、参照元そのもの、または参照元が使うロールを許可している */
function resourcePolicyDependencies(f, nodeIds, known, explicitPairs) {
  const usersOf = Map.groupBy(f.relations('runs-as'), (b) => b.to);
  return f
    .relations('resource-policy')
    .flatMap((policy) => {
      // 呼び出し元がロールなら、そのロールを使うもの。そうでなければ呼び出し元そのもの
      const callers = (usersOf.get(policy.from) ?? []).map((b) => ({ compute: b.from, facts: [b, policy] }));
      return callers.length ? callers : [{ compute: policy.from, facts: [policy] }];
    })
    .map((c) => ({ ...c, target: c.facts.at(-1).to }))
    .filter((c) => nodeIds.has(c.target) && knows(known, c.compute, c.target))
    .filter((c) => c.compute !== c.target && !explicitPairs.has(pairKey(c.compute, c.target)))
    .flatMap(({ compute, target, facts }) => {
      const policy = facts.at(-1);
      const holderType = f.resource(policy.to)?.type;
      const { reads, writes } = classifyActions(policy.detail.actions, holderType);
      const reference = known.get(compute).targets.get(target);
      const all = [...facts, reference];
      const evidence = [{ text: '参照', address: known.get(compute).evidence }, ...policy.evidence];
      const common = { kind: 'flow', ...joinedBasis(all), via: all.map((r) => r.id), evidence };
      return dependency({ ...common, source: compute, target }, [...writes, ...reads], holderType);
    });
}

/**
 * 参照 × ファイアウォール: 権限で守らない相手は、参照していてファイアウォールで通信が許可されていれば、依存にする。
 * 枠（ネットワーク・サブネット層）からの許可（ネットワークの CIDR 全体から など）は、相手と同じネットワークにいて、
 * 自分のサブネットの CIDR がすべて、同じ相手・同じポートへの許可の CIDR のどれかに含まれる参照元からの許可として数える
 * （一部のサブネットだけなら、どこで動くか分からないので数えない。サブネットの CIDR やネットワークが分からなければ数えない。
 * CIDR が同じでも、別のネットワークからは届かない）
 * @param {object[]} frameEdges 枠を出どころとする許可（規則ごと、CIDR 付き）
 */
function networkDependencies(f, networkEdges, known, explicitPairs, frameEdges = []) {
  // 同じ相手・同じポートへの許可の CIDR（規則が CIDR ごとに分かれていても合わせて見る）
  const cidrsOf = Map.groupBy(frameEdges.filter((e) => e.cidr), (e) => `${e.target}|${e.labels.join()}`);
  // サブネットとファイアウォールが属するネットワーク
  const networksOf = (id) =>
    new Set([...f.out('in-subnet', id).flatMap((s) => f.out('in-network', s.to)), ...f.out('in-network', id), ...f.out('in-firewall', id).flatMap((m) => f.out('in-network', m.to))].map((r) => r.to));
  const sameNetwork = (compute, target) => {
    const [mine, theirs] = [networksOf(compute), networksOf(target)];
    return mine.size > 0 && [...mine].every((n) => theirs.has(n));
  };
  const coveredBy = (frameEdge, compute) => {
    const subnets = f.out('in-subnet', compute).map((s) => f.resource(s.to)?.values?.cidr);
    const allowed = cidrsOf.get(`${frameEdge.target}|${frameEdge.labels.join()}`) ?? [];
    return subnets.length > 0 && subnets.every((c) => c && allowed.some((e) => cidrRelation(e.cidr, [c]) === 'covers'));
  };
  // 枠からの許可を、その枠の中で相手を参照しているリソースごとの線に置き換える。参照元が入っていない枠からの許可は数えない
  const fromFrames = frameEdges.flatMap((frameEdge) =>
    [...known.keys()]
      .filter((compute) => compute !== frameEdge.target && frameEdge.cidr && sameNetwork(compute, frameEdge.target) && f.out('in-subnet', compute).some((s) => cidrRelation(frameEdge.cidr, [f.resource(s.to)?.values?.cidr]) === 'covers') && coveredBy(frameEdge, compute))
      .map((compute) => ({ ...frameEdge, source: compute, label: frameEdge.labels.join(', ') })),
  );
  return [...networkEdges, ...fromFrames]
    .filter((e) => e.kind === 'firewall' && knows(known, e.source, e.target) && !explicitPairs.has(pairKey(e.source, e.target)))
    .map((e) =>
      edge({
        kind: 'flow',
        ...joinedBasis([known.get(e.source).targets.get(e.target), e]),
        via: [known.get(e.source).targets.get(e.target).id, ...e.via],
        source: e.source,
        target: e.target,
        labels: [e.label],
        evidence: [{ text: '参照', address: known.get(e.source).evidence }, ...e.evidence],
      }),
    );
}

/**
 * @param {ReturnType<import('../facts/lookup.mjs').lookup>} f 正本の索引
 * @param {Set<string>} nodeIds 図に出すリソースのアドレス
 * @param {object[]} networkEdges NW 視点の線（ファイアウォールで通信が許可されているか）
 */
export function buildDataView(f, nodeIds, networkEdges, frameEdges) {
  const explicit = f
    .relations('flow')
    .filter((r) => r.from !== r.to)
    .map((r) => edge({ source: r.from, target: r.to, kind: 'flow', labels: [r.detail.label], basis: r.basis, rule: r.rule, via: [r.id], evidence: r.evidence }));
  const explicitPairs = new Set(explicit.map((e) => pairKey(e.source, e.target)));
  const known = knownTargets(f);
  const edges = mergeEdges([...explicit, ...permissionDependencies(f, nodeIds, known, explicitPairs),
    ...resourcePolicyDependencies(f, nodeIds, known, explicitPairs),
    ...networkDependencies(f, networkEdges, known, explicitPairs, frameEdges),
  ]);
  return {
    nodes: [...new Set(edges.flatMap((e) => [e.source, e.target]))].filter((id) => id === INTERNET_ID || nodeIds.has(id)),
    parents: {},
    edges: edges.filter((e) => (e.source === INTERNET_ID || nodeIds.has(e.source)) && nodeIds.has(e.target)),
  };
}

/**
 * 依存の視点の枠。ネットワーク内のリソースはネットワークの枠に、それ以外のリソースは Region の枠に入れる
 * @param {object} view buildDataView() の視点
 * @param {{ parents: Record<string, string> }} network NW 視点
 */
export function framedDataView(f, view, network, regionIdOf, primaryRegionId, nodeIds) {
  const networkOf = (id) => {
    for (let cur = network.parents[id]; cur; cur = network.parents[cur]) if (f.roleOf(cur) === 'network') return cur;
    return null;
  };
  const entries = view.nodes.filter((id) => nodeIds.has(id)).map((id) => [id, networkOf(id) ?? regionIdOf(id)]);
  const vpcs = [...new Set(entries.map(([, p]) => p).filter((p) => !isRegionId(p)))];
  const regions = entries.map(([, p]) => p).filter(isRegionId);
  return {
    ...view,
    nodes: [...new Set([primaryRegionId, ...regions, ...vpcs.map(regionIdOf), ...vpcs, ...view.nodes])],
    parents: Object.fromEntries([...entries, ...vpcs.map((v) => [v, regionIdOf(v)])]),
  };
}
