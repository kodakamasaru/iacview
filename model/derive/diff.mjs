// 差分: 2つの時点の正本（main と PR のブランチ など）を比べて、線とノードに「追加・削除・変更・変更なし」を付ける。
// 差分はどちらかの正本の事実ではなく、2つを比べて初めて分かることなので、正本には入れずにここで導出する。
//
// 図の作り方:
//   1. 前・後・前と後を合わせた正本、それぞれからモデルを導出する
//   2. 配置は「合わせた正本」のモデルを使う（削除したノードや線も図に置けるようにする）
//   3. 線とノードの中身と状態は、前と後のモデルにあるかどうかで決める。どちらにも無い線
//      （前の事実と後の事実をつないでできてしまった推定の線など）は出さない
import { deriveModel } from './model.mjs';

const DIFF_STATUS = Object.freeze({ added: 'added', removed: 'removed', changed: 'changed', unchanged: 'unchanged' });

const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** id で突き合わせて、after にだけある → 追加、before にだけある → 削除、中身（signature）が違う → 変更 */
function compareById(before, after, signature) {
  const beforeById = new Map(before.map((x) => [x.id, x]));
  const afterIds = new Set(after.map((x) => x.id));
  const statusOf = (x) => {
    const prev = beforeById.get(x.id);
    if (!prev) return DIFF_STATUS.added;
    return sameJson(signature(prev), signature(x)) ? DIFF_STATUS.unchanged : DIFF_STATUS.changed;
  };
  return new Map([...after.map((x) => [x.id, statusOf(x)]), ...before.filter((x) => !afterIds.has(x.id)).map((x) => [x.id, DIFF_STATUS.removed])]);
}

const relationSignature = (r) => ({ from: r.from, to: r.to, basis: r.basis, rule: r.rule, detail: r.detail });
const resourceSignature = (r) => ({ type: r.type, role: r.role, variant: r.variant, values: r.values, summary: r.summary, settings: r.settings });

/**
 * 正本どうしの差分
 * @returns {{ relations: Map<string, string>, resources: Map<string, string> }} id → 状態
 */
export function diffFacts(before, after) {
  return {
    relations: compareById(before.relations, after.relations, relationSignature),
    resources: compareById(before.resources, after.resources, resourceSignature),
  };
}

// 置き場所（層）を決める関係。後の時点にも残るリソースとサブネットは、後の時点の置き場所と経路の関連付けだけで配置する
// （前のものも混ぜると、2 つの層にまたがったり、どちらの時点にも無い層ができる）。
// それを根拠にした前の時点の線は合わせた正本に作られないが、diffView が前の時点の線で足す。ファイアウォールの所属は層を決めないので混ぜたままにする
const PLACEMENT = new Set(['in-network', 'in-subnet', 'route-table']);

/** 前と後の事実をすべて持つ正本（同じ id は後の事実を使う） */
function unionFacts(before, after) {
  const resourceIds = new Set(after.resources.map((r) => r.id));
  const relationIds = new Set(after.relations.map((r) => r.id));
  const beforeOnly = (r) => !relationIds.has(r.id) && !(PLACEMENT.has(r.type) && resourceIds.has(r.from));
  return {
    ...after,
    resources: [...after.resources, ...before.resources.filter((r) => !resourceIds.has(r.id))],
    relations: [...after.relations, ...before.relations.filter(beforeOnly)],
    sources: { ...before.sources, ...after.sources },
  };
}

const edgeSignature = (e) => ({ label: e.label, basis: e.basis, actions: [...(e.actions ?? [])].sort(), bidirectional: e.bidirectional });
const nodeSignature = (n) => ({ kind: n.kind, name: n.name, summary: n.summary, settings: n.settings });

/** 前と後の中身から、表示する中身（後があれば後）と状態を決める */
function annotate(afterItem, beforeItem, signature) {
  if (!beforeItem) return { ...afterItem, diff: DIFF_STATUS.added };
  if (!afterItem) return { ...beforeItem, diff: DIFF_STATUS.removed };
  return { ...afterItem, diff: sameJson(signature(beforeItem), signature(afterItem)) ? DIFF_STATUS.unchanged : DIFF_STATUS.changed };
}

/** 変わった線には、変わる前のラベルと確度を残す（「tcp/8080 → tcp/9090」のように見せるため） */
function withBefore(edge, beforeEdge) {
  if (edge.diff !== DIFF_STATUS.changed) return edge;
  const changedKeys = ['label', 'basis'].filter((k) => edge[k] !== beforeEdge[k]);
  return changedKeys.length ? { ...edge, before: Object.fromEntries(changedKeys.map((k) => [k, beforeEdge[k]])) } : edge;
}

/**
 * 索引の絞り込み。後の時点の値を使い、前にだけあるノードには前の値を使う。
 * 値の並びは後の時点の並びのあとに、前にだけある値を足し、それを removedLabels に持つ（差分を切ったときに除く）。
 * 前にだけある軸は removed を付ける
 */
function mergedFacets(after, before, beforeOnly) {
  const beforeByKey = new Map((before?.facets ?? []).map((f) => [f.key, f]));
  const keys = [...new Set([...(after?.facets ?? []), ...(before?.facets ?? [])].map((f) => f.key))];
  return keys.map((key) => {
    const a = after?.facets?.find((f) => f.key === key);
    const b = beforeByKey.get(key);
    const values = { ...Object.fromEntries(beforeOnly.filter((id) => b?.values[id]).map((id) => [id, b.values[id]])), ...(a?.values ?? {}) };
    const afterOrder = a?.order ?? [];
    const removedLabels = (b?.order ?? []).filter((label) => !afterOrder.includes(label));
    return { ...(a ?? b), values, order: [...afterOrder, ...removedLabels], ...(removedLabels.length ? { removedLabels } : {}), ...(a ? {} : { removed: true }) };
  });
}

/**
 * 権限の表。後の時点の行を使い、前にだけある行は削除として足す（前と後を合わせた正本から作ると、消した許可の中身が混ざる）。
 * 対象を読めない許可が届く先（resources）は後の時点のもの
 */
function mergedTable(after, before) {
  const afterIds = new Set((after?.rows ?? []).map((r) => r.id));
  const removed = (before?.rows ?? []).filter((r) => !afterIds.has(r.id)).map((r) => ({ ...r, diff: DIFF_STATUS.removed }));
  return { ...(after ?? before), rows: [...(after?.rows ?? []), ...removed], scopes: { ...before?.scopes, ...after?.scopes } };
}

/** 状態の違う線どうしはまとめない（消した許可や足した許可が、変わらない流れの線に隠れないように） */
function withSameStatusCoverage(edges) {
  const statusOf = new Map(edges.map((e) => [e.id, e.diff]));
  return edges.map((e) => {
    if (!e.coveredBy) return e;
    const coveredBy = e.coveredBy.filter((id) => statusOf.get(id) === e.diff);
    if (coveredBy.length) return { ...e, coveredBy };
    const { coveredBy: _dropped, ...rest } = e;
    return rest;
  });
}

function diffView(union, after, before) {
  const afterEdges = new Map((after?.edges ?? []).map((e) => [e.id, e]));
  const beforeEdges = new Map((before?.edges ?? []).map((e) => [e.id, e]));
  const afterNodes = new Set(after?.nodes ?? []);
  const nodeIds = new Set([...afterNodes, ...(before?.nodes ?? [])]);
  // リソースは残っていても、線が無くなってこの視点から消えるノードがある
  const removedNodes = union.nodes.filter((id) => nodeIds.has(id) && !afterNodes.has(id));
  const nodes = union.nodes.filter((id) => nodeIds.has(id));
  const unionIds = new Set(union.edges.map((e) => e.id));
  // 合わせた正本では置き場所が変わり、線の id がずれることがある。前か後にだけある線は、両端が図にあればその時点の線を使う
  const shownNodes = new Set(nodes);
  const missed = [...new Set([...afterEdges.keys(), ...beforeEdges.keys()])]
    .filter((id) => !unionIds.has(id))
    .map((id) => afterEdges.get(id) ?? beforeEdges.get(id))
    .filter((e) => shownNodes.has(e.source) && shownNodes.has(e.target));
  const annotated = [...union.edges.filter((e) => afterEdges.has(e.id) || beforeEdges.has(e.id)), ...missed]
    .map((e) => withBefore(annotate(afterEdges.get(e.id), beforeEdges.get(e.id), edgeSignature), beforeEdges.get(e.id)));
  const shown = { ...union, nodes, edges: withSameStatusCoverage(annotated), ...(removedNodes.length ? { removedNodes } : {}) };
  if (union.facets) shown.facets = mergedFacets(after, before, removedNodes);
  if (union.table) shown.table = mergedTable(after?.table, before?.table);
  return shown;
}

const DIFF_LABELS = Object.freeze({ [DIFF_STATUS.added]: '追加', [DIFF_STATUS.removed]: '削除', [DIFF_STATUS.changed]: '変更' });

/** 索引の絞り込みに差分の状態を足す。変わったものが無ければ足さない */
function withDiffFacet(view, nodeById) {
  const statuses = new Map(view.nodes.map((id) => [id, nodeById.get(id)?.diff]));
  const order = Object.keys(DIFF_LABELS).filter((s) => [...statuses.values()].includes(s)).map((s) => DIFF_LABELS[s]);
  if (order.length === 0) return view;
  const values = Object.fromEntries([...statuses].map(([id, s]) => [id, DIFF_LABELS[s] ? [DIFF_LABELS[s]] : []]));
  return { ...view, facets: [{ key: 'diff', label: '差分', order, values }, ...view.facets] };
}

/** 状態ごとの件数（変更なしは数えない）。同じ線が複数の視点に出るので id で数える */
function countByStatus(items) {
  const unique = [...new Map(items.map((x) => [x.id, x.diff])).values()];
  return Object.fromEntries([DIFF_STATUS.added, DIFF_STATUS.removed, DIFF_STATUS.changed].map((s) => [s, unique.filter((d) => d === s).length]));
}

// 指摘には id が無いので、規則・対象・文言の組で突き合わせる
const findingKey = (x) => JSON.stringify([x.rule, x.target, x.message]);

// 未評価は問題の件数に入れない（問題の一覧の見出しと同じ数え方）
const isEvaluated = (x) => x.severity !== 'unevaluated';

/** 後の時点の指摘に、前にもあったか（新規 / 継続）を付ける。前にだけあった指摘は解消として別に返す */
function diffFindings(findings, beforeFindings) {
  const beforeKeys = new Set(beforeFindings.map(findingKey));
  const afterKeys = new Set(findings.map(findingKey));
  return {
    // 未評価は新規の印を付けない（件数にも入れない）
    findings: findings.map((x) => ({ ...x, diff: beforeKeys.has(findingKey(x)) || !isEvaluated(x) ? DIFF_STATUS.unchanged : DIFF_STATUS.added })),
    resolved: beforeFindings.filter((x) => isEvaluated(x) && !afterKeys.has(findingKey(x))),
  };
}

/**
 * 2つの時点の正本から、差分の状態（diff）を付けたモデルを作る
 * @param {object} before 前の時点の正本
 * @param {object} after 後の時点の正本
 * @param {object[]} [findings] 後の時点の正本の指摘。評価していなければ渡さない（問題の件数を出さず、未評価と問題なしを区別する）
 * @param {object[]} [beforeFindings] 前の時点の正本の指摘。後の時点の指摘と比べて、新規と解消を分ける
 */
export function deriveDiffModel(before, after, findings, beforeFindings = []) {
  const compared = diffFindings(findings ?? [], beforeFindings);
  const [beforeModel, afterModel, unionModel] = [deriveModel(before), deriveModel(after, compared.findings), deriveModel(unionFacts(before, after), compared.findings)];
  const afterNodes = new Map(afterModel.nodes.map((n) => [n.id, n]));
  const beforeNodes = new Map(beforeModel.nodes.map((n) => [n.id, n]));
  const nodes = unionModel.nodes
    .filter((n) => afterNodes.has(n.id) || beforeNodes.has(n.id))
    .map((n) => annotate(afterNodes.get(n.id), beforeNodes.get(n.id), nodeSignature));
  const views = Object.fromEntries(
    Object.entries(unionModel.views).map(([name, view]) => [name, diffView(view, afterModel.views[name], beforeModel.views[name])]),
  );
  const edges = Object.values(views).flatMap((v) => v.edges);
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  // ノードは索引のものだけ数える（サービスの枠はリソースではないので数えない）
  const resources = views.index.nodes.map((id) => nodeById.get(id)).filter(Boolean);
  return {
    ...afterModel,
    meta: {
      ...afterModel.meta,
      diff: {
        edges: countByStatus(edges),
        nodes: countByStatus(resources),
        ...(findings ? { findings: { added: compared.findings.filter((x) => x.diff === DIFF_STATUS.added).length, removed: compared.resolved.length }, resolvedFindings: compared.resolved } : {}),
      },
    },
    nodes,
    views: { ...views, index: withDiffFacet(views.index, nodeById) },
  };
}
