// 権限の画面: 軸の一覧と表
import { codeBlock, configTree } from './panel.js';
import { h } from './dom.js';
import { findingMarks } from './findingMarks.js';
import { iconOf } from './icons.js';
import { UNRESOLVED, axisGroups, itemDiff, mergedDiff, rowsOf, sharedColumns, tableLines } from './permissionTable.js';
import { DIFF_LEGEND, PERMISSION_AXES, PERMISSION_COLUMNS, PERMISSION_MODES } from './views.js';

export const NOT_SELECTED = '未選択';

/** 権限の視点を、軸の一覧と表で見ているか */
export function isPermissionPage(model, state) {
  return state.view === 'permission' && Boolean(model.views.permission.table?.rows.length);
}

/** 今の軸で見ている項目。選んでいなければ null */
export function permissionItem(model, state) {
  const items = axisGroups(model, state.permissionAxis, '').flatMap((g) => g.items);
  return items.find((item) => item.key === state.permissionItem)?.key ?? null;
}

export function permissionRows(model, state) {
  const item = permissionItem(model, state);
  return item === null ? [] : rowsOf(model, state.permissionAxis, item);
}

/** そのノードを見られる軸。無ければ今の軸のまま */
export function axisOfNode(model, state, id) {
  return PERMISSION_AXES.find(({ key }) => axisGroups(model, key, '').some((g) => g.items.some((item) => item.key === id)))?.key ?? state.permissionAxis;
}

/** @param {{ model: object, state: object, actions: object, els: object, diffOn: () => boolean }} ctx */
export function createPermissionPage(ctx) {
  const nodeNamed = (id) => ctx.model.nodes.find((n) => n.id === id);

  /** 表の中の名前。押すとその軸で見る */
  function permissionRef(axis, id, { kind = true } = {}) {
    const node = nodeNamed(id);
    const icon = node && iconOf(node);
    return h('button', { type: 'button', class: 'perm-ref', title: node?.fullName ?? node?.name ?? id, onClick: () => ctx.actions.showPermission(axis, id) }, [
      icon ? h('img', { src: icon, alt: '', width: 16, height: 16 }) : null,
      h('span', {}, [h('span', { class: 'perm-name' }, node?.name ?? id), kind && node && !node.name.includes(node.kind) ? h('span', { class: 'perm-kind' }, node.kind) : null]),
    ]);
  }

  function sourceRef(source) {
    if (source.id) return permissionRef('source', source.id);
    return h('button', { type: 'button', class: 'perm-ref', onClick: () => ctx.actions.showPermission('source', source.name) }, [source.icon ? h('img', { src: iconOf(source), alt: '', width: 16, height: 16 }) : null, h('span', {}, [h('span', { class: 'perm-name' }, source.name), h('span', { class: 'perm-kind' }, source.kind)])]);
  }

  const PERMISSION_VALUES = Object.freeze({
    source: (line) => (line.sources.length ? line.sources.map(sourceRef) : h('span', { class: 'perm-none' }, UNRESOLVED)),
    role: (line) => (line.role ? permissionRef('role', line.role, { kind: false }) : null),
    target: (line) => [...(line.targets.length ? line.targets.map((id) => permissionRef('target', id)) : [h('span', { class: 'perm-none' }, line.targetLabel)]), ...(line.except.length ? [h('span', { class: 'perm-except' }, `${line.except.join(', ')} 以外`)] : []), ...(line.qualifier ? [h('span', { class: 'perm-except' }, line.qualifier)] : [])],
    operation: (line) => [...line.operations.map((label) => h('span', { class: 'perm-operation' }, label)), ...line.denies.map((label) => h('span', { class: 'perm-deny' }, label))],
    policy: (line) => line.policies.map((policy) => h('button', { type: 'button', class: 'perm-policy', 'aria-expanded': String(ctx.state.permissionPolicy === policyKey(policy)), onClick: () => ctx.actions.togglePermissionPolicy(policyKey(policy)) }, policy.name)),
  });

  const policyKey = (policy) => policy.address ?? policy.name;

  /** 値が未確定の項目があるか。あれば、書かれたコードも出す */
  const hasPending = (entries) => entries.some((e) => e.pending || (e.children && hasPending(e.children)));

  /** ポリシーの中身。解釈せず、書かれたとおりに出す。定義済みのものは入力に中身が無いので、公式の定義を指す */
  function policyBody(policy) {
    if (!policy.address) return h('p', { class: 'perm-policy-note' }, policy.url ? h('a', { href: policy.url, target: '_blank', rel: 'noreferrer' }, '公式の定義') : UNRESOLVED);
    const address = policy.document ?? policy.address;
    const config = ctx.model.configs[address]?.config ?? [];
    return [config.length ? configTree(config) : null, !config.length || hasPending(config) ? codeBlock(ctx.model, address) : null];
  }

  function permissionCell(key, line) {
    const operation = key === 'operation' ? { class: line.inferred ? 'perm-inferred' : null, title: line.actions.join('\n') || null } : {};
    return h('td', operation, PERMISSION_VALUES[key](line));
  }

  /** 権限の線の id から差分の状態を引く。線の無い行（用途だけの行など）は、行に付いた状態を使う */
  function permissionEdgeDiff() {
    const rowDiff = (ctx.model.views.permission.table?.rows ?? []).filter((r) => r.diff).map((r) => [r.id, r.diff]);
    const edgeDiff = new Map([...rowDiff, ...ctx.model.views.permission.edges.map((e) => [e.id, e.diff])]);
    return (id) => edgeDiff.get(id);
  }

  /** 変わった項目の印 */
  function diffMark(status) {
    const item = DIFF_LEGEND.find((x) => x.status === status);
    return item?.mark ? h('span', { class: 'perm-diff', style: { color: `var(--diff-${status})` } }, item.mark) : null;
  }

  /** 表。選んだ軸の列と、全行で同じ列は繰り返さない。全リソースの許可が混ざる操作対象の列は残す */
  function permissionDetail(axis, key) {
    const lines = tableLines(permissionRows(ctx.model, ctx.state), axis, key, permissionEdgeDiff());
    if (lines.length === 0) return [h('p', { class: 'perm-empty' }, 'なし')];
    const shared = sharedColumns(lines, axis);
    const hidden = (column) => shared.includes(column) || (column === axis && (axis !== 'target' || lines.every((l) => l.targets.every((id) => id === key))));
    const columns = PERMISSION_COLUMNS.filter((c) => !hidden(c.key));
    // 同じポリシーが何行にあっても、中身は 1 か所だけに開く
    const openedLine = shared.includes('policy') ? null : lines.find((l) => l.policies.some((p) => policyKey(p) === ctx.state.permissionPolicy));
    const openedPolicy = lines[0].policies.concat(openedLine?.policies ?? []).find((p) => policyKey(p) === ctx.state.permissionPolicy);
    const common = PERMISSION_COLUMNS.filter((c) => shared.includes(c.key) && PERMISSION_VALUES[c.key](lines[0])?.length !== 0 && PERMISSION_VALUES[c.key](lines[0])).map((c) => h('div', { class: 'perm-common-row' }, [h('span', { class: 'perm-common-label' }, c.label), h('div', { class: 'perm-common-value' }, PERMISSION_VALUES[c.key](lines[0]))]));
    return [
      common.length ? h('div', { class: 'perm-common' }, common) : null,
      shared.includes('policy') && openedPolicy ? h('div', { class: 'perm-policy-open' }, policyBody(openedPolicy)) : null,
      h('table', { class: 'perm-table' }, [
        h('thead', {}, h('tr', {}, columns.map((c) => h('th', {}, c.label)))),
        h('tbody', {}, lines.flatMap((line) => {
          const opened = line === openedLine ? openedPolicy : null;
          return [
            h('tr', { 'data-diff': ctx.diffOn() ? line.diff : null }, columns.map((c) => permissionCell(c.key, line))),
            opened ? h('tr', { class: 'perm-policy-row' }, h('td', { colspan: columns.length }, policyBody(opened))) : null,
          ];
        })),
      ]),
    ];
  }

  function permissionGroup({ group, items }, selected, searching) {
    const edgeDiff = permissionEdgeDiff();
    // リソース自体の追加・削除を先に見る（既存の許可を使うだけのリソースは、線の状態が変わらない）
    const statusOf = (entry) => {
      if (!ctx.diffOn()) return undefined;
      const own = nodeNamed(entry.id)?.diff;
      return own === 'added' || own === 'removed' ? own : itemDiff(ctx.model, ctx.state.permissionAxis, entry.key, edgeDiff);
    };
    const item = (entry) => {
      const node = entry.id ? nodeNamed(entry.id) : null;
      const icon = iconOf(node ?? entry);
      return h('button', { type: 'button', class: 'perm-item', 'aria-current': entry.key === selected ? 'true' : null, title: node?.fullName ?? entry.name, onClick: () => ctx.actions.showPermission(ctx.state.permissionAxis, entry.key) }, [icon ? h('img', { src: icon, alt: '', width: 18, height: 18 }) : null, h('span', { class: 'perm-item-name' }, entry.name), diffMark(statusOf(entry)), h('span', { class: 'perm-count' }, String(entry.count))]);
    };
    if (group === null) return items.map(item);
    // 最初は選んでいる項目の塊だけ開く。一度開いた塊は、ほかを選んでも閉じない
    const open = searching || (ctx.state.permissionGroups[`${ctx.state.permissionAxis}|${group}`] ?? items.some((entry) => entry.key === selected));
    return h('section', { class: 'perm-group' }, [
      h('button', { type: 'button', class: 'perm-group-head', 'aria-expanded': String(open), onClick: () => ctx.actions.setPermissionGroup(group, !open) }, [h('span', { class: 'perm-caret', 'aria-hidden': 'true' }, open ? '▾' : '▸'), h('span', { class: 'perm-item-name' }, group), diffMark(mergedDiff(items.map(statusOf))), h('span', { class: 'perm-count' }, String(items.length))]),
      open ? items.map(item) : null,
    ]);
  }

  function permissionHead(axis, key) {
    const node = key === null ? null : nodeNamed(key);
    const icon = node ? iconOf(node) : null;
    return [
      icon ? h('img', { src: icon, alt: '', width: 28, height: 28 }) : null,
      h('div', { class: 'perm-title' }, key === null ? null : [h('span', { class: 'perm-kind' }, node?.kind ?? PERMISSION_AXES.find((a) => a.key === axis).label), h('h2', {}, node?.name ?? key)]),
      node ? h('span', { class: 'index-finding' }, findingMarks([key], ctx.model.findings)) : null,
      h('div', { class: 'perm-modes', role: 'group', 'aria-label': '見せ方' }, PERMISSION_MODES.map((m) => h('button', { type: 'button', class: 'detail-step', 'aria-pressed': String(ctx.state.permissionMode === m.key), onClick: () => ctx.actions.setPermissionMode(m.key) }, m.label))),
    ];
  }

  function renderPermission() {
    const shown = isPermissionPage(ctx.model, ctx.state);
    ctx.els.perm.hidden = !shown;
    ctx.els.body.dataset.perm = shown ? ctx.state.permissionMode : '';
    if (!shown) return;
    const axis = ctx.state.permissionAxis;
    const key = permissionItem(ctx.model, ctx.state);
    if (ctx.els.permQuery.value !== ctx.state.permissionQuery) ctx.els.permQuery.value = ctx.state.permissionQuery;
    const [listTop, bodyTop] = [ctx.els.permList.scrollTop, ctx.els.permBody.scrollTop];
    const sameItem = ctx.els.permHead.dataset.item === `${axis}|${key}`;
    const searching = Boolean(ctx.state.permissionQuery.trim());
    ctx.els.permAxes.replaceChildren(...PERMISSION_AXES.map((a) => h('button', { type: 'button', role: 'tab', class: 'perm-axis', 'aria-selected': String(a.key === axis), onClick: () => ctx.actions.setPermissionAxis(a.key) }, a.label)));
    ctx.els.permList.replaceChildren(...axisGroups(ctx.model, axis, ctx.state.permissionQuery).flatMap((g) => permissionGroup(g, key, searching)));
    ctx.els.permHead.dataset.item = `${axis}|${key}`;
    ctx.els.permHead.replaceChildren(...permissionHead(axis, key).filter(Boolean));
    const detail = key === null ? [h('p', { class: 'perm-empty' }, NOT_SELECTED)] : permissionDetail(axis, key).filter(Boolean);
    ctx.els.permBody.replaceChildren(...(ctx.state.permissionMode === 'table' ? detail : []));
    ctx.els.permList.scrollTop = sameItem ? listTop : ctx.els.permList.scrollTop;
    ctx.els.permBody.scrollTop = sameItem ? bodyTop : 0;
  }

  return { render: renderPermission };
}
