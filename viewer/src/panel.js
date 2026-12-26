import { h } from './dom.js';
import { LAYERS, VIEWS, VIEW_NAMES } from './views/views.js';
import { runsAsNeighbors, connectionRows, connectionView, edgeSummary, edgesBetween, ownersOf, viewsContaining } from './graph/graph.js';
import { iconOf } from './icons.js';

function section(title, ...children) {
  return h('section', { class: 'section' }, [h('h3', {}, title), ...children]);
}

function nameOf(model, id) {
  return model.nodes.find((n) => n.id === id)?.name ?? id;
}

export function codeBlock(model, address) {
  const src = model.sources[model.sourceAliases?.[address] ?? address];
  if (!src) return h('p', { class: 'address' }, `${address}（ソースなし）`);
  return h('div', {}, [
    h('div', { class: 'code-head' }, [h('span', {}, address), h('span', {}, `${src.file}:${src.line}`)]),
    h('pre', { class: 'code' }, src.code),
  ]);
}

function viewJump(model, state, actions, id) {
  const present = new Set(viewsContaining(model, id));
  return h(
    'div',
    { class: 'view-jump' },
    VIEW_NAMES.map((v) =>
      h(
        'button',
        {
          type: 'button',
          style: { '--btn-color': `var(--view-${v})` },
          'aria-current': v === state.view ? 'true' : null,
          disabled: !present.has(v),
          onClick: () => v !== state.view && actions.switchView(v),
        },
        VIEWS[v].ja,
      ),
    ),
  );
}

function edgeKindText(e, view) {
  return LAYERS[e.layer]?.label ?? VIEWS[view].kinds?.[e.kind] ?? e.kind;
}

function edgeKindTags(edges, view, label) {
  return [...new Set(edges.map((e) => edgeKindText(e, view)))].filter((text) => text !== label).map((text) => h('span', { class: 'conn-kind' }, text));
}

function linkRow({ icon, service, name, lines = [], onClick }) {
  return h('li', {}, h('button', { type: 'button', class: 'conn-row', onClick }, [
    icon ? h('img', { src: icon, alt: '', width: 24, height: 24 }) : h('span', {}),
    h('span', {}, [h('span', { class: 'conn-other' }, [h('span', { class: 'conn-service' }, service), h('span', { class: 'who' }, name)]), lines]),
  ]));
}

function nodeRow(model, id, actions, lines) {
  const node = model.nodes.find((n) => n.id === id);
  return linkRow({ icon: node && iconOf(node), service: node?.kind, name: node?.name ?? id, lines, onClick: () => actions.openResource(id) });
}

function ownerLink(model, state, actions, id) {
  if (model.views[state.view].nodes.includes(id)) return null;
  const node = model.nodes.find((n) => n.id === ownersOf(model, id)[0]);
  return node ? h('button', { type: 'button', class: 'back-link', onClick: () => actions.openResource(node.id) }, `← ${node.kind} ${node.name}`) : null;
}

function resourceRow(model, address, actions) {
  const r = model.configs[address];
  return linkRow({ service: r?.kind, name: r?.name ?? address, onClick: () => actions.openResource(address) });
}

function edgeLines(row, view) {
  return row.labels.map(({ label, edges }) =>
    h('span', { class: 'conn-line' }, [
      h('span', { class: 'what' }, label),
      edgeKindTags(edges, view, label),
      edges.every((e) => e.inferred) ? h('span', { class: 'conn-kind inferred' }, '推定') : null,
    ]),
  );
}

function connectionList(model, state, actions, node) {
  const view = connectionView(model, VIEW_NAMES, state.view, node.id);
  const { incoming, outgoing } = connectionRows(model, view, node.id);
  const group = (title, rows) => (rows.length ? [h('h4', { class: 'conn-head' }, `${title}（${rows.length} 件）`), h('ul', { class: 'conn' }, rows)] : []);
  const toRow = (row) => nodeRow(model, row.other, actions, edgeLines(row, view));
  const linked = new Set([...incoming, ...outgoing].map((row) => row.other));
  const runners = runsAsNeighbors(model, node.id).filter((id) => !linked.has(id));
  const groups = [...group('入力', incoming.map(toRow)), ...group('出力', outgoing.map(toRow)), ...group('関連', [...runners.map((id) => nodeRow(model, id, actions)), ...(node.related ?? []).map((a) => resourceRow(model, a, actions))])];
  return groups.length ? section('つながり', groups) : null;
}

function settingValue(s) {
  return h('dd', { class: s.pending ? 'pending' : null }, s.items?.length > 1 ? s.items.map((item) => h('div', {}, item)) : s.value);
}

function configSize(entries) {
  return entries.reduce((sum, e) => sum + (e.children ? configSize(e.children) : 1), 0);
}

export function configTree(entries) {
  return h('dl', { class: 'config' }, entries.flatMap((e) =>
    e.children
      ? [h('dt', { class: 'config-block' }, e.key), h('dd', { class: 'config-block' }, configTree(e.children))]
      : [h('dt', {}, e.key), h('dd', { class: e.pending ? 'pending' : null }, e.pending ? `${e.value}（未確定）` : e.value)],
  ));
}

function folded(key, summary, children) {
  return h('details', { class: 'fold', 'data-key': key }, [h('summary', {}, summary), children]);
}

function settingsList(model, node) {
  const curated = node.settings ?? [];
  const config = model.configs[node.id]?.config ?? [];
  if (curated.length === 0 && config.length === 0) return null;
  return section('設定', [
    curated.length ? h('dl', { class: 'settings' }, curated.flatMap((s) => [h('dt', {}, s.label), settingValue(s)])) : null,
    config.length ? (curated.length ? folded('config', `全項目（${configSize(config)} 件）`, configTree(config)) : configTree(config)) : null,
  ]);
}

function sourceSection(model, address) {
  return address ? h('details', { class: 'fold section', 'data-key': `source:${address}` }, [h('summary', {}, 'ソース'), codeBlock(model, address)]) : null;
}

function heading(node) {
  const icon = iconOf(node);
  return h('div', { class: 'panel-head' }, [
    icon ? h('img', { src: icon, alt: '', width: 44, height: 44 }) : null,
    h('div', {}, [
      h('span', { class: 'panel-kind' }, node.kind),
      h('h2', { class: 'title' }, node.name),
    ]),
  ]);
}

function rangeToggle(model, state, actions, id) {
  if (state.view !== 'flow' || !model.views.flow.nodes.includes(id)) return null;
  return h('button', { type: 'button', class: 'range-toggle', onClick: actions.toggleRange }, state.flowRoots.length ? '全体を表示' : '範囲だけ表示');
}

function subnetTable(node) {
  if (!node.attrs?.subnets) return null;
  return section(
    'サブネット',
    h('table', { class: 'subnets' }, [
      h('thead', {}, h('tr', {}, ['name', 'cidr', 'az'].map((c) => h('th', {}, c)))),
      h('tbody', {}, node.attrs.subnets.map((s) => h('tr', {}, [s.name, s.cidr, s.az].map((c) => h('td', {}, c ?? '—'))))),
    ]),
  );
}

function nodeDetail(model, state, actions, id) {
  const node = model.nodes.find((n) => n.id === id);
  if (!node) return emptyState();

  return h('div', {}, [
    ownerLink(model, state, actions, id),
    heading(node),
    node.summary ? h('p', { class: 'panel-summary' }, node.summary) : null,
    h('p', { class: 'address' }, [node.fullName && node.fullName !== node.name ? `${node.fullName} · ` : '', node.address ?? node.id]),
    findingList(model, state, actions, id),
    diffSection(model, state, [node]),
    rangeToggle(model, state, actions, id),
    settingsList(model, node),
    subnetTable(node),
    connectionList(model, state, actions, node),
    unresolvedList(model, actions, node),
    section('視点', viewJump(model, state, actions, id)),
    sourceSection(model, node.address),
  ]);
}

function resourceDetail(model, state, actions, address) {
  const r = model.configs[address];
  if (!r) return emptyState();
  const users = model.nodes.filter((n) => n.related?.includes(address));
  return h('div', {}, [
    ownerLink(model, state, actions, address),
    h('span', { class: 'panel-kind' }, r.kind),
    h('h2', { class: 'title' }, r.name),
    h('p', { class: 'address' }, address),
    r.config.length ? section('設定', configTree(r.config)) : null,
    users.length ? section(`関連（${users.length} 件）`, h('ul', { class: 'conn' }, users.map((n) => nodeRow(model, n.id, actions)))) : null,
    sourceSection(model, address),
  ]);
}

const DIFF_TEXT = Object.freeze({
  added: { label: '追加' },
  removed: { label: '削除' },
  changed: { label: '変更' },
});
const BASIS_TEXT = Object.freeze({ declared: '記述', resolved: '解決', inferred: '推定' });

function diffSection(model, state, items) {
  if (!model.meta?.diff || !state.diff) return null;
  const statuses = [...new Set(items.map((x) => x.diff).filter((d) => d && d !== 'unchanged'))];
  if (statuses.length === 0) return null;
  const changes = items
    .filter((x) => x.before)
    .flatMap((x) => [
      x.before.label !== undefined ? `${x.before.label} → ${x.label}` : null,
      x.before.basis !== undefined ? `根拠: ${BASIS_TEXT[x.before.basis]} → ${BASIS_TEXT[x.basis]}` : null,
    ])
    .filter(Boolean);
  return section(
    '差分',
    h('p', {}, statuses.map((st) => h('span', { class: 'chip', style: { color: `var(--diff-${st})`, 'margin-right': '6px' } }, DIFF_TEXT[st].label))),
    changes.length ? h('ul', { class: 'conn' }, changes.map((c) => h('li', { class: 'address' }, c))) : null,
  );
}

const SEVERITY_MARK = Object.freeze({ error: '✕', warning: '▲', unevaluated: '？' });
const SEVERITY_ORDER = Object.keys(SEVERITY_MARK);
const bySeverity = (a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity);
const problemTitle = (rows) => `問題（${rows.filter((x) => x.severity !== 'unevaluated').length} 件）`;

function findingRow(finding, onClick, subject, diff = null) {
  return h('li', { 'data-diff': diff }, h('button', { type: 'button', class: 'linkish', onClick }, [
    h('span', { class: `dir finding-${finding.severity}` }, SEVERITY_MARK[finding.severity]),
    h('span', {}, [subject ? h('span', { class: 'who' }, subject) : null, h('span', { class: 'what' }, `${finding.message}（${finding.rule}）`)]),
  ]));
}

function findingList(model, state, actions, id) {
  const { parents } = model.views[state.view];
  const isInside = (target) => {
    for (let cur = target; cur; cur = parents[cur]) if (cur === id) return true;
    return false;
  };
  const rows = (model.findings ?? []).filter((x) => isInside(x.target)).toSorted(bySeverity);
  if (rows.length === 0) return null;
  const show = (x) => () => (x.target === id ? actions.openResource(x.evidence?.[0]?.address ?? x.target) : actions.selectNode(x.target));
  return section(problemTitle(rows), h('ul', { class: 'conn' }, rows.map((x) => findingRow(x, show(x), x.target === id ? null : nameOf(model, x.target)))));
}

function problemList(model, state, actions) {
  const diff = Boolean(model.meta?.diff && state.diff);
  const rows = (model.findings ?? []).toSorted((a, b) => (diff ? (b.diff === 'added') - (a.diff === 'added') : 0) || bySeverity(a, b));
  const resolved = diff ? (model.meta.diff.resolvedFindings ?? []).toSorted(bySeverity) : [];
  if (rows.length === 0 && resolved.length === 0) return emptyState();
  const row = (status) => (x) => findingRow(x, () => actions.selectNode(x.target), nameOf(model, x.target), status ?? (diff ? x.diff : null));
  return h('div', {}, [
    rows.length ? section(problemTitle(rows), h('ul', { class: 'conn' }, rows.map(row()))) : null,
    resolved.length ? section(`解消（${resolved.length} 件）`, h('ul', { class: 'conn' }, resolved.map(row('removed')))) : null,
  ]);
}

function unresolvedList(model, actions, node) {
  const rows = node.unresolvedReferences ?? [];
  if (rows.length === 0) return null;
  return section(
    `許可なしの参照（${rows.length} 件）`,
    h('ul', { class: 'conn' }, rows.map((row) =>
      h('li', {}, h('button', { type: 'button', class: 'linkish', onClick: () => actions.selectNode(row.target) }, [
        h('span', { class: 'dir' }, '?'),
        h('span', {}, [h('span', { class: 'who' }, nameOf(model, row.target)), h('span', { class: 'what' }, row.detail ? `${row.text}（${row.detail}）` : row.text)]),
      ])),
    )),
  );
}

function edgeDetail(model, state, actions, ids) {
  const edges = edgesBetween(model, state.view, ids);
  if (edges.length === 0) return emptyState();
  const [first] = edges;
  const { sources, targets, lines, evidence } = edgeSummary(edges);
  const end = (id) => h('button', { type: 'button', class: 'linkish edge-end', onClick: () => actions.selectNode(id) }, nameOf(model, id));
  const ends = (ids) => ids.flatMap((id, i) => [i ? ', ' : null, end(id)]);
  const kindOf = (id) => model.nodes.find((n) => n.id === id)?.kind ?? '';
  const inferred = edges.filter((e) => e.inferred);
  const actionList = actionsOf(edges);

  return h('div', {}, [
    h('span', { class: 'panel-kind' }, `${kindOf(first.source)} → ${kindOf(first.target)}`),
    h('h2', { class: 'title' }, [ends(sources), ' → ', ends(targets)]),
    diffSection(model, state, edges),
    lines.map((line) =>
      h('p', { class: 'edge-label' }, [
        line.reversed ? '← ' : null,
        line.other ? h('span', { class: 'edge-other' }, nameOf(model, line.other)) : null,
        line.label,
        edgeKindTags(line.edges, state.view, line.label),
        line.edges.every((e) => e.inferred) ? h('span', { class: 'conn-kind inferred' }, '推定') : null,
      ]),
    ),
    inferred.length ? h('p', { class: 'note' }, inferenceNote(inferred)) : null,
    actionList.length > 3 ? section(`操作（${actionList.length} 件）`, h('p', { class: 'address' }, actionList.join(', '))) : null,
    section(
      `根拠（${evidence.length} 件）`,
      h('ul', { class: 'conn' }, evidence.map((ev) =>
        h('li', {}, h('button', { type: 'button', class: 'linkish', onClick: () => actions.openResource(ev.address) }, [
          h('span', { class: 'dir' }, '⌁'),
          h('span', {}, [h('span', { class: 'who' }, ev.text), h('span', { class: 'what' }, ev.address)]),
        ])),
      )),
    ),
  ]);
}

function actionsOf(edges) {
  return [...new Set(edges.flatMap((e) => e.actions ?? []))];
}

const INFERENCE_NOTE = Object.freeze({
  'target-in-source': 'ソースの名前・識別子から推定',
  'policy-in-source': 'ソースの文字列から推定',
  'key-name-in-address': 'キー名の一致で推定',
});

function inferenceNote(edges) {
  const rules = [...new Set(edges.map((e) => e.rule).filter(Boolean))];
  return rules.map((r) => INFERENCE_NOTE[r] ?? `規則: ${r}`).join(' ／ ') || '値が未確定';
}

function emptyState() {
  return h('div', { class: 'panel-empty' });
}

export function renderPanel(model, state, actions) {
  if (state.selection?.type === 'node') return nodeDetail(model, state, actions, state.selection.id);
  if (state.selection?.type === 'edge') return edgeDetail(model, state, actions, state.selection.ids);
  if (state.selection?.type === 'resource') return resourceDetail(model, state, actions, state.selection.address);
  if (state.selection?.type === 'problems') return problemList(model, state, actions);
  return emptyState();
}
