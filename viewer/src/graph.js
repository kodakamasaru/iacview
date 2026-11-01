// モデルの1つの視点を、折りたたみ状態に応じて Cytoscape の elements に変換する（DOM に依存しない純粋関数）。
// 折りたたまれたグループの中にあるノードは、そのグループに吸収され、エッジの端点もグループに付け替える。
import { iconOf } from './icons.js';

/** 祖先をたどって、折りたたまれている一番外側のグループを返す（無ければ自分自身） */
export function visibleOwner(id, parents, collapsed) {
  const chain = [];
  for (let cur = id; cur != null; cur = parents[cur]) chain.push(cur);
  const outermost = [...chain].reverse().find((c) => c !== id && collapsed.has(c));
  return outermost ?? id;
}

export function childCounts(parents) {
  return Object.values(parents).reduce((acc, p) => ({ ...acc, [p]: (acc[p] ?? 0) + 1 }), {});
}

// 差分の状態ごとのラベルの頭（変更は「前 → 後」にする）
const DIFF_MARK = Object.freeze({ added: '+ ', removed: '− ' });

/** 指摘の件数（error / warning）。評価器の結果を数えるだけで、判定はしない */
function findingCounts(ids, findings = []) {
  const inside = findings.filter((x) => ids.includes(x.target));
  return { errors: inside.filter((x) => x.severity === 'error').length, warnings: inside.filter((x) => x.severity === 'warning').length };
}

/** 状態の違う線を1本にまとめたら「変更」とみなす */
function mergeDiff(a, b) {
  return a === b ? a : 'changed';
}

/**
 * ノードの差分の状態。開いている枠は中身のほうに印が付くので付けない。
 * 畳んだ枠は中身をまとめる（すべて同じならその状態、混ざっていれば変更）
 */
function nodeDiff(id, role, view, nodeById) {
  if (role === 'leaf') return nodeById.get(id)?.diff;
  if (role === 'group') return undefined;
  const inside = view.nodes.filter((x) => x !== id && visibleOwner(x, view.parents, new Set([id])) === id);
  const statuses = [...new Set(inside.map((x) => nodeById.get(x)?.diff).filter(Boolean))];
  if (statuses.length === 0) return undefined;
  return statuses.length === 1 ? statuses[0] : 'changed';
}

/** 差分モードのラベル: 追加・削除は印を付け、ラベルが変わった線は「前 → 後」 */
function diffLabel(e) {
  if (e.diff === 'changed' && e.before?.label !== undefined) return `${e.before.label} → ${e.label}`;
  return `${DIFF_MARK[e.diff] ?? ''}${e.label}`;
}

/**
 * @param {object} model model/cli.mjs の出力
 * @param {string} viewName
 * @param {Set<string>} collapsed 折りたたんでいるグループの ID
 * @param {{ focus?: string|null, diff?: boolean }} [options]
 *   focus: 選んでいるノード。その線だけは往復を向きごとに分けて出す
 *   diff : 差分モード。線とノードに状態（diff-added など）のクラスを付け、ラベルに印を付ける
 */
export function projectView(model, viewName, collapsed = new Set(), { focus = null, diff = false } = {}) {
  const view = model.views[viewName];
  const nodeById = new Map(model.nodes.map((n) => [n.id, n]));
  const { parents } = view;
  const counts = childCounts(parents);
  const isGroup = (id) => (counts[id] ?? 0) > 0;

  const visible = view.nodes.filter((id) => visibleOwner(id, parents, collapsed) === id);
  const nodes = visible.map((id) => withCaption(nodeElement(id)));

  function nodeElement(id) {
    const n = nodeById.get(id);
    const isCollapsed = collapsed.has(id);
    const role = isGroup(id) ? (isCollapsed ? 'collapsed' : 'group') : 'leaf';
    const parent = parents[id];
    const status = diff ? nodeDiff(id, role, view, nodeById) : undefined;
    const inside = role === 'collapsed' ? view.nodes.filter((x) => visibleOwner(x, parents, new Set([id])) === id) : [id];
    return {
      group: 'nodes',
      data: {
        id,
        parent: parent && !collapsed.has(parent) ? parent : undefined,
        icon: iconOf(n),
        kind: n.kind,
        name: n.name,
        type: n.type,
        category: n.category,
        stage: n.stage,
        plumbing: n.plumbing,
        summary: isCollapsed ? `${counts[id]} 個を折りたたみ中` : n.summary ?? '',
        ...(role === 'group' ? {} : findingCounts(inside, model.findings)),
        role,
      },
      classes: [`cat-${n.category}`, role, n.role ? `role-${n.role}` : '', status ? `diff-${status}` : '']
        .filter(Boolean)
        .join(' '),
    };
  }

  // 同じ組の線は1本にまとめる。往復（A → B と B → A）も、選んだノードの線でなければ両向きの矢印の1本にする
  const focused = focus ? visibleOwner(focus, parents, collapsed) : null;
  const label = (e) => (diff ? diffLabel(e) : e.label);
  // 依存の線に含まれる線（同じ事実の言い換え）。まとめた線は、全部が含まれるときだけ隠せる
  const isCovered = (e) => Boolean(e.coveredBy?.length);
  const edges = view.edges
    .map((e) => ({ ...e, from: visibleOwner(e.source, parents, collapsed), to: visibleOwner(e.target, parents, collapsed) }))
    .filter((e) => e.from !== e.to)
    .reduce((acc, e) => {
      const directed = e.from === focused || e.to === focused;
      const [a, b] = directed ? [e.from, e.to] : [e.from, e.to].sort();
      const key = `${e.layer ?? ''}:${e.kind}:${a}->${b}`;
      const prev = acc.get(key);
      const reversed = prev ? prev.from !== e.from : false;
      const merged = prev
        ? {
            ...prev,
            ids: [...prev.ids, e.id],
            labels: [...new Set([...prev.labels, label(e)])],
            inferred: prev.inferred && e.inferred,
            bidirectional: prev.bidirectional || e.bidirectional || reversed,
            diff: mergeDiff(prev.diff, e.diff),
            covered: prev.covered && isCovered(e),
          }
        : { ...e, key, ids: [e.id], labels: [label(e)], covered: isCovered(e) };
      return new Map(acc).set(key, merged);
    }, new Map());

  const edgeElements = [...edges.values()].map((e) => ({
    group: 'edges',
    // 複数の線をまとめた線にはラベルを付けない（中身は詳細パネルで見る）
    data: { id: e.key, source: e.from, target: e.to, label: e.ids.length === 1 ? e.labels.join(' / ') : '', edgeIds: e.ids },
    classes: [e.kind, e.inferred ? 'inferred' : 'explicit', e.bidirectional ? 'bidirectional' : '', e.layer ? `layer-${e.layer}` : '', diff && e.diff ? `diff-${e.diff}` : '', e.covered ? 'covered' : '']
      .filter(Boolean)
      .join(' '),
  }));

  return [...nodes, ...edgeElements];
}

/** レイアウトでキャプションの場所を空けるための文字列（表示は overlay.js が行う） */
function withCaption(el) {
  const { kind, name, summary, role } = el.data;
  const caption = role === 'group' ? '' : [kind, name, summary].filter(Boolean).join('\n');
  return { ...el, data: { ...el.data, caption } };
}

/** 選択中のノードについて、その視点でつながっているエッジ */
export function connectionsOf(model, viewName, id) {
  const { edges } = model.views[viewName];
  return {
    incoming: edges.filter((e) => e.target === id),
    outgoing: edges.filter((e) => e.source === id),
  };
}

/** ノードが出てくる視点の一覧 */
export function viewsContaining(model, id) {
  return Object.entries(model.views)
    .filter(([, v]) => v.nodes.includes(id))
    .map(([name]) => name);
}
