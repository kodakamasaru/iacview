// 権限の引き方（DOM に依存しない純粋関数）。リソース / ロール / 許可先 のどれかの軸で 1 つ選び、その行を返す。判定はしない。
export const UNRESOLVED = '不明';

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
  // 用途の分かるポリシーは、許可先のリソースではない
  return row.target && !row.serviceOperation ? [{ key: row.target, name: nameOf(row.target), group: row.targetKind ?? kindOf(row.target), id: row.target }] : [];
}

/** 軸の項目を、種類ごとの塊にする。塊は項目の多い順、項目は名前の順。文字はその項目の行の全部を見る */
export function axisGroups(model, axis, query) {
  const { rows } = model.views.permission.table;
  const context = { nameOf: nameMaker(model), kindOf: kindMaker(model) };
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const textOf = (r) => [...r.sources.flatMap((s) => [context.nameOf(s.id), s.name, s.kind]), context.nameOf(r.role), context.nameOf(r.target), r.targetKind, ...r.operations, ...r.actions].filter(Boolean).join(' ');
  const items = new Map();
  for (const row of rows) {
    for (const item of itemsOfRow(row, axis, context)) {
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
  const { rows, scopes = {} } = model.views.permission.table;
  const context = { nameOf: (id) => id, kindOf: () => '' };
  const reach = new Set([key, ...(scopes[key] ?? [])]);
  if (axis === 'target') return rows.filter((r) => reach.has(r.target));
  return rows.filter((r) => itemsOfRow(r, axis, context).some((item) => item.key === key));
}

/** 表の行: 同じロールで同じ許可内容の相手をまとめる。用途の分かるポリシーは許可先を持たず、許可内容だけの行になる */
export function tableLines(rows, axis, key) {
  const lines = [...Map.groupBy(rows, (r) => `${r.role}|${r.operations.join()}|${r.targetKind}`).values()].map((group) => ({
    role: group[0].role,
    sources: axis === 'source' ? group[0].sources.filter((s) => sourceKey(s) === key) : [...new Map(group.flatMap((r) => r.sources).map((s) => [sourceKey(s), s])).values()],
    targets: [...new Set(group.flatMap((r) => (r.serviceOperation ? [] : (r.target ?? []))))],
    operations: group[0].operations,
    actions: [...new Set(group.flatMap((r) => r.actions))],
    inferred: group.every((r) => r.basis === 'inferred'),
  }));
  return lines;
}

/** 図に残す範囲: 行の線と、その権限を使う線 */
export function permissionRange(model, rows, axis, key) {
  const shown = new Set(rows.map((r) => r.id));
  const roles = new Set(rows.flatMap((r) => r.role ?? []));
  const uses = (e) => e.kind === 'runs-as' && roles.has(e.target) && (axis !== 'source' || e.source === key);
  const edges = model.views.permission.edges.filter((e) => shown.has(e.id) || uses(e));
  return { nodes: [...new Set(edges.flatMap((e) => [e.source, e.target]))], edges: edges.map((e) => e.id) };
}

/** 全リソース許可で届く線は、「全体」のノードを通さず、選んだリソースへつなぐ（図を 1 つにする） */
export function reachedDirectly(elements, model, axis, key) {
  const scopes = new Set(model.views.permission.table.scopes?.[key] ?? []);
  if (axis !== 'target' || scopes.size === 0) return elements;
  const retargeted = elements.filter((e) => e.group === 'edges' && scopes.has(e.data.target)).map((e) => ({ ...e, data: { ...e.data, id: `${e.data.id}:reach`, target: key } }));
  const kept = elements.filter((e) => !scopes.has(e.data.id) && !(e.group === 'edges' && scopes.has(e.data.target)));
  return [...kept, ...retargeted];
}
