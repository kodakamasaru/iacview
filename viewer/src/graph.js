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

function childCounts(parents) {
  return Object.values(parents).reduce((acc, p) => ({ ...acc, [p]: (acc[p] ?? 0) + 1 }), {});
}

// 差分の状態ごとのラベルの頭（変更は「前 → 後」にする）
const DIFF_MARK = Object.freeze({ added: '+ ', removed: '− ' });

/** 指摘の件数（error / warning）。評価器の結果を数えるだけで、判定はしない */
export function findingCounts(ids, findings = []) {
  const inside = findings.filter((x) => ids.includes(x.target));
  return { errors: inside.filter((x) => x.severity === 'error').length, warnings: inside.filter((x) => x.severity === 'warning').length };
}

/**
 * 線をまとめたときの状態。変更なしは数えず、変わったものが 1 種類ならその状態、追加と削除などが混ざれば変更。
 * （追加と変更なしの線をまとめた線は、追加として見せる。上部の「線」の件数と同じ数え方にする）
 */
function mergeDiff(a, b) {
  if (a === undefined || a === 'unchanged') return b ?? a;
  if (b === undefined || b === 'unchanged' || a === b) return a;
  return 'changed';
}

/**
 * ノードの差分の状態。開いている枠は中身のほうに印が付くので付けない。
 * 畳んだ枠は中身をまとめる（線と同じく、変更なしは数えない）
 */
function nodeDiff(id, role, view, nodeById) {
  if (role === 'leaf') return nodeById.get(id)?.diff;
  if (role === 'group') return undefined;
  const inside = view.nodes.filter((x) => x !== id && visibleOwner(x, view.parents, new Set([id])) === id);
  return inside.map((x) => nodeById.get(x)?.diff).filter(Boolean).reduce(mergeDiff, undefined);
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
        summary: isCollapsed ? collapsedSummary(n, counts[id]) : role === 'group' ? (n.summary ?? '') : '',
        ...(role === 'group' ? {} : findingCounts(inside, model.findings)),
        role,
      },
      classes: [`cat-${n.category}`, role, n.category === 'group' ? n.type : '', n.role ? `role-${n.role}` : '', status ? `diff-${status}` : '']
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

/** 畳んだ枠の要約。サービスの枠は名前がすでに個数。リソースの要約は図に出さず、詳細パネルに出す */
function collapsedSummary(node, count) {
  const text = `${count} 個`;
  return node.name === text ? '' : text;
}

/** レイアウトでキャプションの場所を空けるための文字列（表示は overlay.js が行う） */
function withCaption(el) {
  const { kind, name, summary, role } = el.data;
  const caption = role === 'group' ? '' : [kind, name, summary].filter(Boolean).join('\n');
  return { ...el, data: { ...el.data, caption } };
}

/** 選択中のノードについて、その視点でつながっているエッジ */
function connectionsOf(model, viewName, id) {
  const { edges } = model.views[viewName];
  return {
    incoming: edges.filter((e) => e.target === id),
    outgoing: edges.filter((e) => e.source === id),
  };
}

/**
 * つながりを相手ごとに 1 行にまとめる（同じ相手への線は、ネットワーク・依存・権限のレイヤーごとに別の線になっている）。
 * 行の中は、同じラベルの線を 1 つにまとめる
 */
export function connectionRows(model, viewName, id) {
  const rows = (edges, otherOf) =>
    [...Map.groupBy(edges, otherOf)].map(([other, same]) => ({
      other,
      edges: same,
      labels: [...Map.groupBy(same, (e) => e.label)].map(([label, lines]) => ({ label, edges: lines })),
    }));
  const { incoming, outgoing } = connectionsOf(model, viewName, id);
  return { incoming: rows(incoming, (e) => e.source), outgoing: rows(outgoing, (e) => e.target) };
}

/** 選んだ線と同じ 2 点を結ぶ線。選んだ線を先頭に、種類の違う線と逆向きの線も含める。図でまとめた線は相手が複数になる */
export function edgesBetween(model, viewName, ids) {
  const { edges } = model.views[viewName];
  const pairOf = (e) => [e.source, e.target].sort().join('|');
  const picked = edges.filter((e) => ids.includes(e.id));
  const pairs = new Set(picked.map(pairOf));
  return [...picked, ...edges.filter((e) => pairs.has(pairOf(e)) && !ids.includes(e.id))];
}

/**
 * 2 点間の線の要約。行は向き・相手・ラベルごと、根拠は線をまたいで同じリソースを 1 つに。
 * 図でまとめた線は相手が複数になるので、行に相手（other）を付ける
 */
export function edgeSummary(edges) {
  const [first] = edges;
  const isForward = (e) => e.source === first.source || e.target === first.target;
  const forward = edges.filter(isForward);
  const sources = [...new Set(forward.map((e) => e.source))];
  const targets = [...new Set(forward.map((e) => e.target))];
  const otherOf = (e) => {
    const [from, to] = isForward(e) ? [e.source, e.target] : [e.target, e.source];
    return targets.length > 1 ? to : sources.length > 1 ? from : null;
  };
  const groups = Map.groupBy(edges, (e) => `${isForward(e)}|${otherOf(e)}|${e.label}`);
  return {
    sources,
    targets,
    lines: [...groups.values()].map((same) => ({ label: same[0].label, reversed: !isForward(same[0]), other: otherOf(same[0]), edges: same })),
    evidence: [...new Map(edges.flatMap((e) => e.evidence ?? []).map((ev) => [ev.address, ev]).toReversed()).values()].toReversed(),
  };
}

/** ロールと、それを使うノード（権限の視点の主体の線）。構成図には線もノードも無いので関連に出す */
export function runsAsNeighbors(model, id) {
  const edges = (model.views.permission?.edges ?? []).filter((e) => e.kind === 'runs-as');
  return [...new Set(edges.flatMap((e) => (e.source === id ? [e.target] : e.target === id ? [e.source] : [])))];
}

/**
 * 図に無いリソースの持ち主。経路によらず、リソースだけで決まる。
 * 参照を 1 段ずつたどり、このリソースを使うノード（サービスとタスク定義、ロールとその利用者）か、参照先のノードを探す
 */
export function ownersOf(model, address) {
  const nodes = new Set(model.nodes.map((n) => n.id));
  const usersOf = (id) => [...model.nodes.filter((n) => n.uses?.includes(id)).map((n) => n.id), ...runsAsNeighbors(model, id)];
  const refs = (id) => model.configs?.[id]?.refs ?? [];
  const referrers = (id) => Object.keys(model.configs ?? {}).filter((other) => refs(other).includes(id));
  const seen = new Set([address]);
  for (let frontier = [address]; frontier.length; ) {
    const users = [...new Set(frontier.flatMap(usersOf))];
    if (users.length) return users;
    const next = [...new Set(frontier.flatMap((id) => [...refs(id), ...referrers(id)]))].filter((id) => !seen.has(id));
    const found = next.filter((id) => nodes.has(id));
    if (found.length) return found;
    next.forEach((id) => seen.add(id));
    frontier = next;
  }
  return [];
}

/** 今の視点で選ぶノード: 自分、なければ持ち主。持ち主も出ていなければ、持ち主の持ち主（ポリシー → ロール → サービス） */
export function selectableOn(model, viewName, id) {
  const onView = (x) => model.views[viewName].nodes.includes(x);
  const seen = new Set();
  for (let ids = [id]; ids.length; ids = [...new Set(ids.flatMap((x) => ownersOf(model, x)))].filter((x) => !seen.has(x))) {
    const visible = ids.filter(onView);
    if (visible.length) return visible;
    ids.forEach((x) => seen.add(x));
  }
  return [];
}

/** ノードの線がある視点: 今の視点に線が無ければ、線のある視点 */
export function connectionView(model, viewNames, current, id) {
  const hasEdge = (v) => model.views[v]?.edges.some((e) => e.source === id || e.target === id);
  return [current, ...viewNames].find(hasEdge) ?? current;
}

/** 選んだノードの上流と下流。それぞれ線の向きにたどる（横の枝には広げない）。線の id の一覧も返す */
export function rangeOf(edges, ids) {
  const walk = (from, to) => {
    const nodes = new Set(ids);
    const seen = new Set();
    for (let frontier = ids; frontier.length; ) {
      const hits = edges.filter((e) => frontier.includes(e[from]) && !seen.has(e.id));
      hits.forEach((e) => seen.add(e.id));
      frontier = [...new Set(hits.map((e) => e[to]))].filter((id) => !nodes.has(id));
      frontier.forEach((id) => nodes.add(id));
    }
    return { nodes, seen };
  };
  const down = walk('source', 'target');
  const up = walk('target', 'source');
  return { nodes: [...new Set([...up.nodes, ...down.nodes])], edges: [...new Set([...up.seen, ...down.seen])] };
}

/** 塊を、起点の種類が同じものが隣り合う順に並べる（ELK は要素の順に塊を置く） */
export function orderByOrigin(elements) {
  const nodes = elements.filter((e) => e.group === 'nodes');
  const edges = elements.filter((e) => e.group === 'edges').map((e) => e.data);
  const root = new Map(nodes.map((n) => [n.data.id, n.data.id]));
  const find = (id) => (root.get(id) === id ? id : find(root.get(id)));
  edges.forEach((e) => root.set(find(e.source), find(e.target)));
  const targets = new Set(edges.map((e) => e.target));
  const originKind = (group) => group.map((n) => n.data).filter((d) => !targets.has(d.id)).map((d) => d.kind).sort()[0] ?? group[0].data.kind;
  const groups = [...Map.groupBy(nodes, (n) => find(n.data.id)).values()].map((group) => ({ group, kind: originKind(group) }));
  groups.sort((a, b) => a.kind.localeCompare(b.kind) || b.group.length - a.group.length);
  return [...groups.flatMap((g) => g.group), ...elements.filter((e) => e.group === 'edges')];
}

/** 範囲の中のノードと線だけを残す */
export function withinRange(elements, range) {
  const nodes = new Set(range.nodes);
  const edges = new Set(range.edges);
  return elements.filter((e) => (e.group === 'nodes' ? nodes.has(e.data.id) : e.data.edgeIds.some((id) => edges.has(id))));
}

/** ノードが出てくる視点の一覧 */
export function viewsContaining(model, id) {
  return Object.entries(model.views)
    .filter(([, v]) => v.nodes.includes(id))
    .map(([name]) => name);
}
