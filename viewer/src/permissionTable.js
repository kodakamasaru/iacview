// 権限の引き方（DOM に依存しない純粋関数）。操作者 / ロール / 操作対象 のどれかの軸で 1 つ選び、その行を返す。判定はしない。
export const UNRESOLVED = '不明';

// 図に無い相手の塊の呼び方
const OUTSIDE = '図の外';

const sourceKey = (s) => s.id ?? s.name;
const nameMaker = (model) => {
  const names = new Map(model.nodes.map((n) => [n.id, n.name]));
  return (id) => names.get(id) ?? id;
};
const kindMaker = (model) => {
  const kinds = new Map(model.nodes.map((n) => [n.id, n.kind]));
  return (id) => kinds.get(id) ?? '';
};

/** 軸ごとの、行が持つ項目 */
function itemsOfRow(row, axis, { nameOf, kindOf }) {
  if (axis === 'source') return row.sources.map((s) => ({ key: sourceKey(s), name: s.id ? nameOf(s.id) : s.name, group: s.kind, id: s.id, icon: s.icon }));
  // ロールは 1 種類なので、塊に分けない
  if (axis === 'role') return row.role ? [{ key: row.role, name: nameOf(row.role), group: null, id: row.role }] : [];
  if (row.outside) return [{ key: row.targetLabel, name: row.targetLabel, group: OUTSIDE, id: null }];
  // 用途の分かるポリシーは、操作対象のリソースではない
  return row.target && !row.serviceOperation ? [{ key: row.target, name: nameOf(row.target), group: row.targetKind ?? kindOf(row.target), id: row.target }] : [];
}

/** サービス全体や全リソースの許可、範囲の読めない許可が届くリソース。個別の線が無くても項目にする */
function reachedItems(table, { nameOf, kindOf }) {
  const item = (id) => ({ key: id, name: nameOf(id), group: kindOf(id), id });
  const resources = new Set(table.resources ?? []);
  const inScope = Map.groupBy(Object.entries(table.scopes ?? {}).filter(([id]) => resources.has(id)).flatMap(([id, scopes]) => scopes.map((scope) => [scope, id])), ([scope]) => scope);
  return (row) => [...(inScope.get(row.target) ?? []).map(([, id]) => item(id)), ...(row.opaque ? (table.resources ?? []).map(item) : [])];
}

/** 軸の項目を、種類ごとの塊にする。塊は項目の多い順、項目は名前の順。文字はその項目の行の全部を見る */
export function axisGroups(model, axis, query) {
  const { table } = model.views.permission;
  const { rows } = table;
  const context = { nameOf: nameMaker(model), kindOf: kindMaker(model) };
  const reached = reachedItems(table, context);
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const textOf = (r) => [...r.sources.flatMap((s) => [context.nameOf(s.id), s.name, s.kind]), context.nameOf(r.role), context.nameOf(r.target), r.targetKind, r.targetLabel, ...r.operations, ...r.actions].filter(Boolean).join(' ');
  const items = new Map();
  for (const row of rows) {
    const own = itemsOfRow(row, axis, context);
    const ownKeys = new Set(own.map((item) => item.key));
    for (const item of [...own, ...(axis === 'target' ? reached(row).filter((x) => !ownKeys.has(x.key)) : [])]) {
      const entry = items.get(item.key) ?? { ...item, count: 0, text: '' };
      items.set(item.key, { ...entry, count: entry.count + 1, text: `${entry.text} ${textOf(row)}`.toLowerCase() });
    }
  }
  const shown = [...items.values()].filter((item) => words.every((word) => item.text.includes(word)));
  return [...Map.groupBy(shown, (item) => item.group).entries()]
    .map(([group, members]) => ({ group, items: members.toSorted((a, b) => a.name.localeCompare(b.name)) }))
    .toSorted((a, b) => b.items.length - a.items.length || String(a.group).localeCompare(String(b.group)));
}

/** 選んだ項目の行 */
export function rowsOf(model, axis, key) {
  const { rows, scopes = {}, resources = [] } = model.views.permission.table;
  const context = { nameOf: (id) => id, kindOf: () => '' };
  const reach = new Set([key, ...(scopes[key] ?? [])]);
  if (axis === 'target') return rows.filter((r) => reach.has(r.target) || (r.opaque && resources.includes(key)) || (r.outside && r.targetLabel === key));
  return rows.filter((r) => itemsOfRow(r, axis, context).some((item) => item.key === key));
}

/** まとめた行の差分の状態。全部が同じならその状態、混ざれば変更 */
export function mergedDiff(statuses) {
  const unique = [...new Set(statuses.filter(Boolean))];
  return unique.length > 1 ? 'changed' : unique[0];
}

/** 項目の差分の状態。変わった行が無ければ undefined */
export function itemDiff(model, axis, key, diffOf) {
  return mergedDiff(rowsOf(model, axis, key).map((r) => diffOf(r.id)).filter((s) => s !== 'unchanged'));
}

/** 表の行: 同じロールで同じ許可内容の相手をまとめる。用途の分かるポリシーは操作対象を持たず、許可内容だけの行になる */
export function tableLines(rows, axis, key, diffOf = () => undefined) {
  const lines = [...Map.groupBy(rows, (r) => `${r.role}|${r.operations.join()}|${r.targetKind}|${r.targetLabel}|${r.except}|${r.denies}|${r.qualifier}`).values()].map((group) => ({
    role: group[0].role,
    sources: axis === 'source' ? group[0].sources.filter((s) => sourceKey(s) === key) : [...new Map(group.flatMap((r) => r.sources).map((s) => [sourceKey(s), s])).values()],
    targets: [...new Set(group.flatMap((r) => (r.serviceOperation ? [] : (r.target ?? []))))],
    operations: group[0].operations,
    targetLabel: group[0].targetLabel,
    except: group[0].except ?? [],
    denies: group[0].denies ?? [],
    qualifier: group[0].qualifier,
    actions: [...new Set(group.flatMap((r) => r.actions))],
    // 確定と推定が混ざる行は、不確かなほうに合わせる
    inferred: group.some((r) => r.basis === 'inferred' || r.operationsInferred),
    policies: [...new Map(group.flatMap((r) => r.policies ?? []).map((p) => [p.address ?? p.name, p])).values()],
    diff: mergedDiff(group.map((r) => diffOf(r.id))),
  }));
  return lines;
}

/** 全行で同じになる操作者、ロール、ポリシーの列。行ごとに繰り返さず、表の上に 1 回だけ出す */
export function sharedColumns(lines, axis) {
  const valueOf = { source: (line) => line.sources.map(sourceKey).join(), role: (line) => line.role ?? '', policy: (line) => line.policies.map((p) => p.address ?? p.name).join() };
  return Object.keys(valueOf).filter((column) => column !== axis && lines.length > 0 && new Set(lines.map(valueOf[column])).size === 1);
}

// 同じノードを複数の枠に置くときの、ID の区切り
const COPY = '␟';

/** 図のノードの、元のリソースの ID */
export const realNodeId = (id) => id.split(COPY)[0];

/**
 * 権限の図: ロールを枠にして、付いているリソースを中に置き、枠から操作対象へ線を引く。
 * 操作者を選んだときは、そこから直接引く。全リソース許可は、選んだリソースへ直接つなぐ
 * @returns {{ view: { nodes: string[], parents: Record<string, string>, edges: object[] }, nodes: object[] }} nodes は足すノード
 */
export function permissionGraph(model, rows, axis, key) {
  const nodeById = new Map(model.nodes.map((n) => [n.id, n]));
  const edgeById = new Map(model.views.permission.edges.map((e) => [e.id, e]));
  const scopes = new Set(axis === 'target' ? (model.views.permission.table.scopes?.[key] ?? []) : []);
  const added = new Map();
  const parents = {};
  const place = (id, base) => {
    if (!added.has(id)) added.set(id, { ...base, id });
    return id;
  };
  const sourceNode = (s) => (s.id ? s.id : place(`${COPY}${s.name}`, { name: s.name, kind: s.kind, icon: s.icon, category: 'external', type: 'principal', summary: '', settings: [], attrs: {}, related: [] }));
  /** 枠の中に置く。すでに別の枠にあれば、写しを置く */
  const member = (source, role) => {
    const id = sourceNode(source);
    // 権限の持ち主が操作者のときは、枠そのものが操作者
    if (id === role) return;
    if (!parents[id] || parents[id] === role) {
      parents[id] = role;
      return;
    }
    parents[place(`${id}${COPY}${role}`, nodeById.get(id) ?? added.get(id))] = role;
  };
  const single = axis === 'source' ? (rows.flatMap((r) => r.sources).find((s) => sourceKey(s) === key) ?? null) : null;
  const origin = single ? sourceNode(single) : null;
  const drawn = rows.filter((r) => r.target && !r.serviceOperation);
  if (!single) rows.forEach((r) => r.role && r.sources.forEach((s) => member(s, r.role)));
  const roles = new Set(single ? [] : rows.flatMap((r) => r.role ?? []));
  /** 枠の中のノードへは線を引けないので、操作対象には写しを置く */
  const targetNode = (id) => (parents[id] || roles.has(id) ? place(`${id}${COPY}target`, nodeById.get(id) ?? { name: id }) : id);
  const edges = drawn.map((r) => ({
    ...edgeById.get(r.id),
    source: origin ?? r.role ?? sourceNode(r.sources[0]),
    target: targetNode(scopes.has(r.target) ? key : r.target),
    label: r.operations.join(' / '),
  }));
  const nodes = [...new Set([...roles, ...(origin ? [origin] : []), ...Object.keys(parents), ...edges.flatMap((e) => [e.source, e.target])])];
  return { view: { nodes, parents, edges }, nodes: [...added.values()] };
}
