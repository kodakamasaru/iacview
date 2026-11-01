// 導出（依存の視点）: 「どこが、どこに接続するように作られているか」
//
// 線にするのは、正本の事実か、事実どうしの組み合わせだけ（実行時に実際にデータが流れているかは IaC からは分からないので、言わない）。
//   1. 配線       : IaC に配線が書かれているもの（正本の flow）
//   2. 参照 × 権限 : Terraform で参照している（環境変数など）かつ、IAM でその相手への操作が許可されている
//   3. 参照 × リソースベースポリシー : 参照している かつ、相手のポリシーが参照元（またはそのロール）を許可している
//   4. 参照 × SG   : 参照している かつ、SG で通信が許可されている（RDS など IAM が無い相手）
//   権限だけ（参照していない）の相手は線にしない。それは権限のレイヤーにある事実で、ここで描くと二重になる。
//   向きは、リクエストかメッセージの進む向き。読み取りも書き込みも呼ぶ側 → 相手（読み書きは action のラベルで分かる）。
//   キュー・ストリームからのメッセージの受け取りだけは、メッセージの進む向き（キュー → 受け取る側）。
// 組み合わせた線の確度は、組み合わせた事実のうち不確かなほうに合わせ、根拠にした正本の関係を via に残す。
import { INTERNET_ID, edge, mergeEdges, actionLabel, weakerBasis } from '../common.mjs';
import { directGrants } from './aws/grants.mjs';

// メタデータの取得（中身は読まない）。権限視点には出すが、データの流れにはしない
const METADATA_OP = /^(GetQueueAttributes|GetQueueUrl|GetBucketLocation|GetBucketAcl|GetBucketPolicy|GetBucketVersioning|GetEncryptionConfiguration|GetAuthorizationToken|Describe|List)/;
// メッセージの受け取りと、その後処理（受け取ったメッセージの削除・可視性の延長）。線はキュー・ストリーム → 受け取る側
const CONSUMER_OP = /^(ReceiveMessage|DeleteMessage|DeleteMessageBatch|ChangeMessageVisibility|GetRecords|GetShardIterator|SubscribeToShard)/;
const READ_VERB = /^(Get|Query|Scan|BatchGet|Select|Read|Consume|Pull)/;
const WRITE_VERB = /^(Put|Update|Write|Send|Delete|BatchWrite|Create|Publish|Invoke|Start|Run|Execute|Upload|Push)/;

/** IAM の action を、データの読み取りと書き込みに分ける（どちらも無ければ線にしない） */
export function classifyActions(actions) {
  const ops = actions.map((a) => ({ action: a, op: a.split(':')[1] ?? '' }));
  const isAll = (op) => op === '*';
  const reads = ops.filter(({ op }) => isAll(op) || CONSUMER_OP.test(op) || (READ_VERB.test(op) && !METADATA_OP.test(op)));
  const writes = ops.filter(({ op }) => isAll(op) || (WRITE_VERB.test(op) && !CONSUMER_OP.test(op)));
  return { reads: reads.map(({ action }) => action), writes: writes.map(({ action }) => action) };
}

function pairKey(a, b) {
  return [a, b].sort().join('|');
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
 * 許可された操作のサービスが合うもの（states:StartExecution と Step Functions など）には、その許可で届くとみなす
 */
function wildcardToKnown(p, known, f) {
  return [...(known.get(p.compute)?.targets.keys() ?? [])].flatMap((target) => {
    const service = f.resource(target)?.service;
    const actions = p.actions.filter((a) => a === '*' || a.split(':')[0] === service);
    return service && actions.length ? [{ ...p, target, actions, evidence: p.evidence.map((ev) => ({ ...ev, text: `${ev.text}（全リソース）` })) }] : [];
  });
}

/** 組み合わせた事実の確度（不確かなほう）と、推定が混じっていればその規則 */
function combined(relations) {
  const basis = relations.map((r) => r.basis).reduce(weakerBasis);
  return { basis, rule: basis === 'inferred' ? relations.find((r) => r.basis === 'inferred').rule : null };
}

/**
 * 呼ぶ側 → 相手の線を1本（メタデータの取得だけなら線にしない）。メッセージの受け取りは、相手 → 呼ぶ側の線に分ける
 * @param {{ source: string, target: string }} common 呼ぶ側が source の線の共通部分
 */
function dependency(common, actions) {
  const unique = [...new Set(actions)];
  const consume = unique.filter((a) => CONSUMER_OP.test(a.split(':')[1] ?? ''));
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
      })),
    )
    .flatMap((p) => (p.target === 'any:*' ? wildcardToKnown(p, known, f) : [p]))
    .filter((p) => nodeIds.has(p.target) && knows(known, p.compute, p.target))
    .filter((p) => p.compute !== p.target && !explicitPairs.has(pairKey(p.compute, p.target)))
    .flatMap((p) => {
      const { reads, writes } = classifyActions(p.actions);
      const reference = known.get(p.compute).targets.get(p.target);
      const facts = [...p.facts, reference];
      const evidence = [{ text: '参照', address: known.get(p.compute).evidence }, ...p.evidence.map((ev) => ({ ...ev, text: `${p.as}: ${ev.text}` }))];
      const common = { kind: 'flow', ...combined(facts), via: facts.map((r) => r.id), evidence };
      return dependency({ ...common, source: p.compute, target: p.target }, [...writes, ...reads]);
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
      const { reads, writes } = classifyActions(policy.detail.actions);
      const reference = known.get(compute).targets.get(target);
      const all = [...facts, reference];
      const evidence = [{ text: '参照', address: known.get(compute).evidence }, ...policy.evidence];
      const common = { kind: 'flow', ...combined(all), via: all.map((r) => r.id), evidence };
      return dependency({ ...common, source: compute, target }, [...writes, ...reads]);
    });
}

/** 参照 × SG: IAM が無い相手（RDS など）は、参照していて SG で通信が許可されていれば、依存にする */
function networkDependencies(networkEdges, known, explicitPairs) {
  return networkEdges
    .filter((e) => e.kind === 'sg' && knows(known, e.source, e.target) && !explicitPairs.has(pairKey(e.source, e.target)))
    .map((e) =>
      edge({
        kind: 'flow',
        ...combined([known.get(e.source).targets.get(e.target), e]),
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
 * @param {object[]} networkEdges NW 視点の線（SG で通信が許可されているか）
 */
export function buildDataView(f, nodeIds, networkEdges) {
  const explicit = f
    .relations('flow')
    .filter((r) => r.from !== r.to)
    .map((r) => edge({ source: r.from, target: r.to, kind: 'flow', labels: [r.detail.label], basis: r.basis, rule: r.rule, via: [r.id], evidence: r.evidence }));
  const explicitPairs = new Set(explicit.map((e) => pairKey(e.source, e.target)));
  const known = knownTargets(f);
  const edges = mergeEdges([...explicit, ...permissionDependencies(f, nodeIds, known, explicitPairs),
    ...resourcePolicyDependencies(f, nodeIds, known, explicitPairs),
    ...networkDependencies(networkEdges, known, explicitPairs),
  ]);
  return {
    nodes: [...new Set(edges.flatMap((e) => [e.source, e.target]))].filter((id) => id === INTERNET_ID || nodeIds.has(id)),
    parents: {},
    edges: edges.filter((e) => (e.source === INTERNET_ID || nodeIds.has(e.source)) && nodeIds.has(e.target)),
  };
}
