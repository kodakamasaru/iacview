// 右側の詳細パネル。「図をクリックしたら詳細が開く」部分で、図には載せきれない情報をここに出す。
import { h } from './dom.js';
import { VIEWS, VIEW_NAMES } from './views.js';
import { connectionsOf, viewsContaining } from './graph.js';
import { iconOf } from './icons.js';

const ATTR_LIMIT = 40;

function section(title, ...children) {
  return h('section', { class: 'section' }, [h('h3', {}, title), ...children]);
}

function nameOf(model, id) {
  return model.nodes.find((n) => n.id === id)?.name ?? id;
}

function codeBlock(model, address) {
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

function connectionList(model, state, actions, id) {
  const { incoming, outgoing } = connectionsOf(model, state.view, id);
  const item = (e, dir, other) =>
    h('li', {}, h(
      'button',
      { type: 'button', class: `linkish ${e.inferred ? 'inferred' : ''}`, onClick: () => actions.selectEdge([e.id]) },
      [h('span', { class: 'dir' }, dir), h('span', {}, [h('span', { class: 'who' }, nameOf(model, other)), h('span', { class: 'what' }, `${e.label}${e.inferred ? '（推定）' : ''}`)])],
    ));
  const items = [...incoming.map((e) => item(e, '←', e.source)), ...outgoing.map((e) => item(e, '→', e.target))];
  return items.length ? h('ul', { class: 'conn' }, items) : null;
}

function settingsList(node) {
  if (!node.settings?.length) return null;
  return section(
    '設定',
    h('dl', { class: 'settings' }, node.settings.flatMap((s) => [h('dt', {}, s.label), h('dd', { class: s.pending ? 'pending' : null }, s.value)])),
  );
}

/** plan の生の属性は、主要な設定で足りないときのために折りたたんで残す */
function rawAttrs(node) {
  const entries = Object.entries(node.attrs ?? {}).filter(([k]) => k !== 'subnets' && k !== 'trustedBy').slice(0, ATTR_LIMIT);
  if (entries.length === 0) return null;
  return h('details', { class: 'raw section' }, [
    h('summary', {}, `plan の属性（${entries.length} 件）`),
    h('dl', { class: 'attrs' }, entries.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, String(v))])),
  ]);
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

function groupDetail(node, state, actions) {
  const collapsed = state.collapsed[state.view].has(node.id);
  const subnets = node.attrs?.subnets
    ? section(
        'サブネット',
        h('table', { class: 'subnets' }, [
          h('thead', {}, h('tr', {}, ['name', 'cidr', 'az'].map((c) => h('th', {}, c)))),
          h('tbody', {}, node.attrs.subnets.map((s) => h('tr', {}, [s.name, s.cidr, s.az].map((c) => h('td', {}, c ?? '—'))))),
        ]),
      )
    : null;
  return [
    subnets,
    h('button', { type: 'button', class: 'toggle', onClick: () => actions.toggleCollapse(node.id) }, collapsed ? '開く' : '畳む'),
  ];
}

function nodeDetail(model, state, actions, id) {
  const node = model.nodes.find((n) => n.id === id);
  if (!node) return emptyState();
  const inView = model.views[state.view].nodes.includes(id);
  const isGroup = Object.values(model.views[state.view].parents).includes(id);
  const codeAddress = state.code ?? node.address;
  const connections = inView ? connectionList(model, state, actions, id) : null;

  return h('div', {}, [
    heading(node),
    node.summary ? h('p', { class: 'panel-summary' }, node.summary) : null,
    h('p', { class: 'address' }, [node.fullName && node.fullName !== node.name ? `${node.fullName} · ` : '', node.address ?? node.id]),
    findingList(model, state, actions, id),
    diffSection(model, state, [node]),
    connections ? section('つながり', connections) : null,
    settingsList(node),
    unresolvedList(model, actions, node),
    isGroup ? groupDetail(node, state, actions) : null,
    section('視点', viewJump(model, state, actions, id)),
    node.related?.length
      ? section(
          '関連リソース',
          h('ul', { class: 'conn' }, node.related.map((a) =>
            h('li', {}, h('button', { type: 'button', class: 'linkish', 'aria-current': a === state.code ? 'true' : null, onClick: () => actions.showCode(a) }, [h('span', { class: 'dir' }, '⌁'), h('span', { class: 'what' }, a)])),
          )),
        )
      : null,
    codeAddress ? section('ソース', codeBlock(model, codeAddress)) : null,
    rawAttrs(node),
  ]);
}

// ---------- 差分（2つの時点を比べたモデルのとき） ----------

const DIFF_TEXT = Object.freeze({
  added: { label: '追加' },
  removed: { label: '削除' },
  changed: { label: '変更' },
});
const BASIS_TEXT = Object.freeze({ declared: '記述', resolved: '解決', inferred: '推定' });

/** 差分モードで、変わったものだけに出す。線は「前 → 後」の値も出す */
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
/** 未評価は問題の件数に入れない */
const problemTitle = (rows) => `問題（${rows.filter((x) => x.severity !== 'unevaluated').length} 件）`;

/** 指摘 1 件（マーク、内容、根拠のコード） */
function findingRow(finding, onClick, subject) {
  return h('li', {}, h('button', { type: 'button', class: 'linkish', onClick }, [
    h('span', { class: `dir finding-${finding.severity}` }, SEVERITY_MARK[finding.severity]),
    h('span', {}, [subject ? h('span', { class: 'who' }, subject) : null, h('span', { class: 'what' }, `${finding.message}（${finding.rule}）`)]),
  ]));
}

/** ノードへの指摘（枠なら中のノードへの指摘も含む） */
function findingList(model, state, actions, id) {
  const { parents } = model.views[state.view];
  const isInside = (target) => {
    for (let cur = target; cur; cur = parents[cur]) if (cur === id) return true;
    return false;
  };
  const rows = (model.findings ?? []).filter((x) => isInside(x.target)).toSorted(bySeverity);
  if (rows.length === 0) return null;
  const show = (x) => () => (x.target === id ? actions.showCode(x.evidence?.[0]?.address ?? x.target) : actions.selectNode(x.target));
  return section(problemTitle(rows), h('ul', { class: 'conn' }, rows.map((x) => findingRow(x, show(x), x.target === id ? null : nameOf(model, x.target)))));
}

/** 図全体の指摘の一覧（エディタの「問題」パネルに当たる） */
function problemList(model, actions) {
  const rows = (model.findings ?? []).toSorted(bySeverity);
  if (rows.length === 0) return emptyState();
  return h('div', {}, section(problemTitle(rows), h('ul', { class: 'conn' }, rows.map((x) => findingRow(x, () => actions.selectNode(x.target), nameOf(model, x.target))))));
}

/** Terraform で参照しているが、個別の許可が見つからない相手（図には線を引かず、理由付きでここに出す） */
function unresolvedList(model, actions, node) {
  const rows = node.unresolvedReferences ?? [];
  if (rows.length === 0) return null;
  return section(
    `個別の許可なしの参照（${rows.length} 件）`,
    h('ul', { class: 'conn' }, rows.map((row) =>
      h('li', {}, h('button', { type: 'button', class: 'linkish', onClick: () => actions.selectNode(row.target) }, [
        h('span', { class: 'dir' }, '?'),
        h('span', {}, [h('span', { class: 'who' }, nameOf(model, row.target)), h('span', { class: 'what' }, row.detail ? `${row.text}（${row.detail}）` : row.text)]),
      ])),
    )),
  );
}

// 線の種類の呼び方（詳細パネルの見出し）
const KIND_TEXT = Object.freeze({ 'allow-broad': '全リソース許可' });

function edgeDetail(model, state, actions, ids) {
  const edges = model.views[state.view].edges.filter((e) => ids.includes(e.id));
  if (edges.length === 0) return emptyState();
  const [first] = edges;
  const inferred = edges.every((e) => e.inferred);
  const evidence = edges.flatMap((e) => e.evidence);
  const codeAddress = state.code ?? evidence[0]?.address;

  return h('div', {}, [
    h('span', { class: `chip ${inferred ? 'inferred' : ''}`, style: { color: `var(--view-${first.layer ?? state.view})` } }, inferred ? '推定' : (KIND_TEXT[first.kind] ?? first.kind)),
    h('h2', { class: 'title' }, [
      h('button', { type: 'button', class: 'linkish', style: { display: 'inline', padding: 0, width: 'auto', font: 'inherit' }, onClick: () => actions.selectNode(first.source) }, nameOf(model, first.source)),
      ' → ',
      h('button', { type: 'button', class: 'linkish', style: { display: 'inline', padding: 0, width: 'auto', font: 'inherit' }, onClick: () => actions.selectNode(first.target) }, nameOf(model, first.target)),
    ]),
    h('p', { class: 'address' }, edges.map((e) => e.label).join(' / ')),
    diffSection(model, state, edges),
    inferred ? section('推定の理由', h('p', { class: 'note' }, inferenceNote(edges))) : null,
    dependencyNote(edges),
    actionsOf(edges).length > 3
      ? section(`許可された操作（${actionsOf(edges).length} 件）`, h('p', { class: 'address' }, actionsOf(edges).join(', ')))
      : null,
    section(
      '根拠',
      h('ul', { class: 'conn' }, evidence.map((ev) =>
        h('li', {}, h('button', { type: 'button', class: 'linkish', 'aria-current': ev.address === codeAddress ? 'true' : null, onClick: () => actions.showCode(ev.address) }, [
          h('span', { class: 'dir' }, '⌁'),
          h('span', {}, [h('span', { class: 'who' }, ev.text), h('span', { class: 'what' }, ev.address)]),
        ])),
      )),
    ),
    codeAddress ? section('ソース', codeBlock(model, codeAddress)) : null,
  ]);
}

function actionsOf(edges) {
  return [...new Set(edges.flatMap((e) => e.actions ?? []))];
}

// 推定の規則ごとの説明（推定するのは、plan で値が未確定でソースの文字列から読んだものだけ）
const INFERENCE_NOTE = Object.freeze({
  'target-in-source': 'plan で未確定 → ソースの名前・ARN から呼び出し先を推定',
  'policy-in-source': 'plan でポリシー未確定 → ソースの文字列から対象を推定',
  'key-name-in-address': '値で決まらない → 参照先のインスタンスをキー名の一致で推定',
});

function inferenceNote(edges) {
  const rules = [...new Set(edges.map((e) => e.rule).filter(Boolean))];
  return rules.map((r) => INFERENCE_NOTE[r] ?? `規則: ${r}`).join(' ／ ') || 'plan で値が未確定';
}

/** 依存の線（参照 × 権限 / 参照 × SG）は、どの事実を組み合わせたかを説明する */
function dependencyNote(edges) {
  const via = edges.flatMap((e) => e.via ?? []);
  if (!via.some((id) => id.startsWith('references:'))) return null;
  const permissionKind = via.some((id) => id.startsWith('allow:')) ? '権限' : via.some((id) => id.startsWith('resource-policy:')) ? 'リソースベースポリシー' : '通信許可';
  return section(
    '組み合わせ',
    h(
      'p',
      { class: 'note' },
      `参照（環境変数など）× ${permissionKind}`,
    ),
  );
}

/** 何も選んでいないとき（パネルは隠れているので中身は空） */
function emptyState() {
  return h('div', { class: 'panel-empty' });
}

export function renderPanel(model, state, actions) {
  if (state.selection?.type === 'node') return nodeDetail(model, state, actions, state.selection.id);
  if (state.selection?.type === 'edge') return edgeDetail(model, state, actions, state.selection.ids);
  if (state.selection?.type === 'problems') return problemList(model, actions);
  return emptyState();
}
