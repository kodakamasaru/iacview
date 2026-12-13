const STATUS_MARK = { pass: '✅', fail: '❌', skip: '⏭' };
const MISMATCHES = ['changed', 'new'];
const COMPARE_MODES = ['並べる', '差分', '今回', 'golden'];
const TABS = { screens: '画面', records: '記録', tests: 'テスト' };
const DIFF_CONTEXT = 3;
const DIFF_LIMIT = 40_000_000;
const MODE_NOTICE = {
  unchecked: 'golden と比べていない。撮った画面だけを載せている（pnpm run golden か CI で比べる）。',
  update: 'golden を書き直した。撮った画面だけを載せている。',
};

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

async function readData() {
  const text = document.getElementById('report-data').textContent.trim();
  const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  const json = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
  return JSON.parse(json);
}

const pngSrc = (png) => `data:image/png;base64,${png}`;
const matches = (query, ...texts) => !query || texts.some((t) => String(t ?? '').toLowerCase().includes(query));
const mismatched = (screen) => MISMATCHES.includes(screen.status);
const image = (png, alt) => h('img', { src: pngSrc(png), alt });

function openScreen(viewer, screen) {
  const fill = (slot, value) => slot.replace('></script>', `>${JSON.stringify(value).replaceAll('<', '\\u003c')}</script>`);
  const html = viewer.shell.replace(viewer.slots.model, fill(viewer.slots.model, viewer.models[screen.model])).replace(viewer.slots.icons, fill(viewer.slots.icons, viewer.icons[screen.model]));
  window.open(`${URL.createObjectURL(new Blob([html], { type: 'text/html' }))}#${screen.hash}`, '_blank');
}

function statusPill(screen) {
  if (screen.status === 'changed') return h('span', { class: 'pill changed' }, `golden と ${screen.changed.toLocaleString()} ピクセル違う`);
  if (screen.status === 'new') return h('span', { class: 'pill added' }, 'golden が無い');
  if (screen.status === 'same') return h('span', { class: 'pill same' }, 'golden と同じ');
  if (screen.status === 'updated') return h('span', { class: 'pill good' }, 'golden を書き直した');
  return h('span', { class: 'pill same' }, '比べていない');
}

function readHash() {
  const params = new URLSearchParams(location.hash.slice(1));
  const tab = Object.hasOwn(TABS, params.get('tab')) ? params.get('tab') : 'screens';
  return { tab, selected: params.get('screen'), record: params.get('record') };
}

function writeHash(state) {
  const params = new URLSearchParams();
  if (state.tab !== 'screens') params.set('tab', state.tab);
  if (state.tab === 'screens' && state.selected) params.set('screen', state.selected);
  if (state.tab === 'records' && state.record) params.set('record', state.record);
  history.replaceState(null, '', `#${params}`);
}

function visibleScreens(data, state) {
  const query = state.query.trim().toLowerCase();
  return data.screens.filter((s) => (!state.onlyProblems || mismatched(s)) && matches(query, s.scenario, s.caption, s.name, s.file));
}

function topBar(data, state, update) {
  const { meta, results, screens } = data;
  const failed = results.filter((r) => r.status === 'fail').length;
  const passed = results.filter((r) => r.status === 'pass').length;
  const bad = screens.filter(mismatched).length;
  const badRecords = data.records.filter(mismatched).length;
  return h(
    'div',
    { class: 'top' },
    h('h1', {}, 'infralens レポート'),
    h('span', { class: 'meta' }, 'コミット ', h('span', { class: 'mono' }, meta.sha ? meta.sha.slice(0, 7) : '手元'), ` ・ ${meta.createdAt}`),
    h(
      'div',
      { class: 'chips' },
      h('span', { class: `chip ${failed ? 'bad' : ''}` }, 'テスト', h('b', {}, passed.toLocaleString()), '成功', h('b', {}, failed), '失敗'),
      meta.mode === 'compare' ? h('span', { class: `chip ${bad ? 'changed' : ''}` }, 'golden と違う画面', h('b', {}, bad), `/ ${screens.length} 枚`) : h('span', { class: 'chip' }, '撮った画面', h('b', {}, screens.length), '枚'),
      data.records.length ? h('span', { class: `chip ${badRecords ? 'changed' : ''}` }, 'golden と違う記録', h('b', {}, badRecords), `/ ${data.records.length} 件`) : null,
    ),
    h('span', { class: 'spacer' }),
    h('div', { class: 'segmented', role: 'tablist' }, Object.entries(TABS).map(([key, label]) => h('button', { role: 'tab', 'aria-selected': String(state.tab === key), onclick: () => update({ tab: key }) }, label, key === 'tests' && failed ? `（失敗 ${failed}）` : key === 'records' && badRecords ? `（違い ${badRecords}）` : ''))),
    h('div', { class: 'segmented', role: 'group', 'aria-label': '表示' }, h('button', { 'aria-pressed': String(state.onlyProblems), onclick: () => update({ onlyProblems: true }) }, '違いと失敗だけ'), h('button', { 'aria-pressed': String(!state.onlyProblems), onclick: () => update({ onlyProblems: false }) }, 'すべて')),
    h('input', { class: 'search', type: 'search', placeholder: '絞り込む', title: 'シナリオ・画面・テスト名で絞り込む', value: state.query, oninput: (e) => update({ query: e.target.value }, { keepFocus: true }) }),
  );
}

function nav(shown, selected, update) {
  return h(
    'nav',
    { class: 'nav', 'aria-label': '画面' },
    [...Map.groupBy(shown, (s) => s.scenario)].map(([scenario, screens]) => [h('h3', {}, scenario), screens.map((s) => h('button', { 'data-screen': s.name, 'aria-current': String(s.name === selected?.name), onclick: () => update({ selected: s.name, compareMode: COMPARE_MODES[0] }) }, h('span', { class: `dot ${s.status}` }), h('span', { class: 'caption' }, s.caption)))]),
  );
}

function copyOf(visual) {
  if (visual.tagName !== 'CANVAS') return visual.cloneNode();
  const copy = h('canvas', { width: visual.width, height: visual.height });
  copy.getContext('2d').drawImage(visual, 0, 0);
  return copy;
}

function popup(caption, visual) {
  const dialog = h(
    'dialog',
    { class: 'popup', 'aria-label': caption, onclick: (e) => e.target === dialog && dialog.close(), onclose: () => dialog.remove() },
    h('div', { class: 'popup-head' }, h('span', {}, caption), h('button', { class: 'button', 'aria-label': '閉じる', onclick: () => dialog.close() }, '×')),
    copyOf(visual),
  );
  document.body.append(dialog);
  dialog.showModal();
}

function zoomable(frame, caption) {
  frame.classList.add('zoomable');
  frame.title = 'クリックで拡大';
  frame.addEventListener('click', () => {
    const visual = frame.querySelector('img, canvas');
    if (visual) popup(caption, visual);
  });
  return frame;
}

function stageOf(screen, compareMode, hint) {
  const stage = h('div', { class: 'stage' });
  const framed = (caption, visual) => zoomable(h('div', { class: 'frame' }, visual), `${screen.caption}（${caption}）`);
  if (screen.status !== 'changed' || compareMode === '今回') stage.append(framed('今回', image(screen.png, screen.caption)));
  else if (compareMode === 'golden') stage.append(framed('golden', image(screen.golden, `${screen.caption}（golden）`)));
  else if (compareMode === '並べる') stage.append(...[['golden', screen.golden], ['今回', screen.png]].map(([caption, png]) => h('figure', {}, h('figcaption', {}, caption), framed(caption, image(png, `${screen.caption}（${caption}）`)))));
  else {
    const frame = framed('差分', null);
    stage.append(frame);
    compareShots(screen.golden, screen.png).then(({ mask, changed }) => {
      const canvas = h('canvas', { width: mask.width, height: mask.height });
      canvas.getContext('2d').putImageData(mask, 0, 0);
      frame.append(canvas);
      hint.textContent = `赤い部分が golden と違うピクセル（${changed.toLocaleString()} 個）。1 ピクセル以内のずれと、わずかな色の差は数えない`;
    });
  }
  return stage;
}

function pane(data, shown, selected, state, update) {
  if (!selected) return h('section', { class: 'pane' }, h('div', { class: 'empty' }, state.onlyProblems ? 'golden と違う画面は無い。「すべて」で全部の画面を見られる' : '該当する画面は無い'));
  const index = shown.indexOf(selected);
  const step = (by) => update({ selected: shown[index + by].name, compareMode: COMPARE_MODES[0] });
  const hint = h('span', { class: 'hint' });
  return h(
    'section',
    { class: 'pane', 'data-selected': selected.name },
    h(
      'div',
      { class: 'pane-head' },
      h('div', { class: 'pane-title' }, h('span', { class: 'scenario' }, selected.scenario), h('span', { class: 'caption' }, selected.caption), h('span', { class: 'mono' }, selected.name)),
      statusPill(selected),
      selected.status === 'changed' ? h('div', { class: 'segmented' }, COMPARE_MODES.map((m) => h('button', { 'aria-pressed': String(m === state.compareMode), onclick: () => update({ compareMode: m }) }, m))) : null,
      hint,
      h('button', { class: 'button', disabled: index <= 0, title: '前の画面（↑ / k）', onclick: () => step(-1) }, '↑ 前'),
      h('button', { class: 'button', disabled: index >= shown.length - 1, title: '次の画面（↓ / j）', onclick: () => step(1) }, '↓ 次'),
      h('button', { class: 'button', onclick: () => openScreen(data.viewer, selected) }, 'この画面を開く ↗'),
    ),
    stageOf(selected, state.compareMode, hint),
  );
}

function inline(text) {
  return text.split(/(\*\*[^*]+\*\*)/).map((part) => (part.startsWith('**') && part.endsWith('**') && part.length > 4 ? h('strong', {}, part.slice(2, -2)) : part));
}

const cellsOf = (line) => line.trim().slice(1, -1).split(/(?<!\\)\|/).map((c) => c.trim().replaceAll('\\|', '|'));

function renderMarkdown(text) {
  const lines = text.split('\n');
  const out = [];
  for (let i = 0; i < lines.length; ) {
    const line = lines[i];
    if (line.startsWith('```')) {
      const end = lines.indexOf('```', i + 1);
      const stop = end < 0 ? lines.length : end;
      out.push(h('pre', {}, lines.slice(i + 1, stop).join('\n')));
      i = stop + 1;
    } else if (line.startsWith('|')) {
      const rows = [];
      while (i < lines.length && lines[i].startsWith('|')) rows.push(lines[i++]);
      const [head, , ...body] = rows;
      out.push(h('table', {}, h('thead', {}, h('tr', {}, cellsOf(head).map((c) => h('th', {}, c)))), h('tbody', {}, body.map((r) => h('tr', {}, cellsOf(r).map((c) => h('td', {}, inline(c))))))));
    } else if (/^#{1,6} /.test(line)) {
      const level = Math.min(6, line.indexOf(' ') + 1);
      out.push(h(`h${level}`, {}, line.slice(line.indexOf(' ') + 1)));
      i += 1;
    } else if (line.startsWith('- ')) {
      const items = [];
      while (i < lines.length && lines[i].startsWith('- ')) items.push(lines[i++].slice(2));
      out.push(h('ul', {}, items.map((item) => h('li', {}, inline(item)))));
    } else if (line === '---') {
      out.push(h('hr'));
      i += 1;
    } else {
      if (line.trim()) out.push(h('p', {}, inline(line)));
      i += 1;
    }
  }
  return h('div', { class: 'md' }, out);
}

function lineDiff(before, after) {
  const [a, b] = [before.split('\n'), after.split('\n')];
  if (a.length * b.length > DIFF_LIMIT) return null;
  const width = b.length + 1;
  const lcs = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i -= 1) for (let j = b.length - 1; j >= 0; j -= 1) lcs[i * width + j] = a[i] === b[j] ? lcs[(i + 1) * width + j + 1] + 1 : Math.max(lcs[(i + 1) * width + j], lcs[i * width + j + 1]);
  const ops = [];
  let [i, j] = [0, 0];
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) ops.push({ kind: 'same', text: a[i++], at: j++ });
    else if (j < b.length && (i === a.length || lcs[i * width + j + 1] >= lcs[(i + 1) * width + j])) ops.push({ kind: 'added', text: b[j], at: j++ });
    else ops.push({ kind: 'removed', text: a[i++], at: j });
  }
  return ops;
}

function diffView(record) {
  const ops = lineDiff(record.golden, record.text);
  if (!ops) return h('p', { class: 'hint' }, '記録が大きすぎて行の差分を出せない。全文で golden と今回を見比べる');
  const near = ops.map((op, k) => op.kind !== 'same' || ops.slice(Math.max(0, k - DIFF_CONTEXT), k + DIFF_CONTEXT + 1).some((o) => o.kind !== 'same'));
  const rows = [];
  ops.forEach((op, k) => {
    if (!near[k]) {
      if (near[k - 1]) rows.push(h('div', { class: 'line gap' }, '…'));
      return;
    }
    rows.push(h('div', { class: `line ${op.kind}` }, h('span', { class: 'mark' }, { same: ' ', added: '+', removed: '−' }[op.kind]), op.text || ' '));
  });
  return h('div', { class: 'line-diff' }, rows);
}

function recordPill(record) {
  if (record.status === 'changed') return h('span', { class: 'pill changed' }, 'golden と違う');
  if (record.status === 'new') return h('span', { class: 'pill added' }, 'golden が無い');
  if (record.status === 'updated') return h('span', { class: 'pill good' }, 'golden を書き直した');
  if (record.status === 'same') return h('span', { class: 'pill same' }, 'golden と同じ');
  return h('span', { class: 'pill same' }, '比べていない');
}

function recordsView(data, state, update) {
  const query = state.query.trim().toLowerCase();
  const shown = data.records.filter((r) => (!state.onlyProblems || mismatched(r)) && matches(query, r.title, r.name, r.area));
  const selected = shown.find((r) => r.name === state.record) ?? shown[0] ?? null;
  state.record = selected?.name ?? state.record;
  const list = h(
    'nav',
    { class: 'nav', 'aria-label': '記録' },
    [...Map.groupBy(shown, (r) => r.area)].map(([area, records]) => [h('h3', {}, area), records.map((r) => h('button', { 'data-record': r.name, 'aria-current': String(r.name === selected?.name), onclick: () => update({ record: r.name }) }, h('span', { class: `dot ${r.status}` }), h('span', { class: 'caption' }, r.title)))]),
  );
  if (!selected) return h('div', { class: 'body' }, list, h('section', { class: 'pane' }, h('div', { class: 'empty' }, state.onlyProblems ? 'golden と違う記録は無い。「すべて」で全部の記録を見られる' : '該当する記録は無い')));
  const changed = selected.status === 'changed';
  return h(
    'div',
    { class: 'body' },
    list,
    h(
      'section',
      { class: 'pane record', 'data-selected': selected.name },
      h('div', { class: 'pane-head' }, h('div', { class: 'pane-title' }, h('span', { class: 'scenario' }, selected.area), h('span', { class: 'caption' }, selected.title), h('span', { class: 'mono' }, selected.name)), recordPill(selected)),
      changed ? [h('h2', { class: 'record-heading' }, '変わった行'), diffView(selected)] : null,
      changed ? h('details', {}, h('summary', {}, '全文（今回）'), renderMarkdown(selected.text)) : renderMarkdown(selected.text),
      changed ? h('details', {}, h('summary', {}, '全文（golden）'), renderMarkdown(selected.golden)) : null,
    ),
  );
}

function testItem(r) {
  return h('li', {}, h('span', {}, STATUS_MARK[r.status] ?? '•'), h('span', {}, r.name, h('span', { class: 'file' }, r.file), r.error ? h('span', { class: 'reason' }, r.error) : null));
}

function testsView(data, state) {
  const query = state.query.trim().toLowerCase();
  const files = Map.groupBy(
    data.results.filter((r) => matches(query, r.name, r.file) && (!state.onlyProblems || r.status === 'fail')),
    (r) => r.file,
  );
  const rows = [...files]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([file, tests]) => {
      const worst = tests.some((r) => r.status === 'fail') ? 'fail' : tests.some((r) => r.status === 'skip') ? 'skip' : 'pass';
      return h('details', { open: Boolean(query) || worst === 'fail' }, h('summary', {}, h('span', {}, STATUS_MARK[worst]), h('span', { class: 'mono' }, file), h('span', { class: 'n' }, `${tests.length} 件`)), h('ul', { class: 'test-list' }, tests.map(testItem)));
    });
  return h('div', { class: 'tests' }, rows.length ? h('div', { class: 'files' }, rows) : h('div', { class: 'empty' }, state.onlyProblems ? '失敗したテストは無い' : '該当するテストは無い'));
}

const data = await readData();
const root = document.querySelector('main');
const fromHash = readHash();
const state = {
  tab: fromHash.tab,
  onlyProblems: data.screens.some(mismatched) || data.results.some((r) => r.status === 'fail'),
  query: '',
  selected: fromHash.selected,
  record: fromHash.record,
  compareMode: COMPARE_MODES[0],
};
data.records ??= [];
if (data.records.some(mismatched)) state.onlyProblems = true;
if (data.screens.length === 0 && state.tab === 'screens') state.tab = data.records.length ? 'records' : 'tests';
if (fromHash.selected && data.screens.some((s) => s.name === fromHash.selected && !mismatched(s))) state.onlyProblems = false;

function render() {
  const shown = visibleScreens(data, state);
  const selected = shown.find((s) => s.name === state.selected) ?? shown[0] ?? null;
  state.selected = selected?.name ?? state.selected;
  writeHash(state);
  const views = { tests: () => testsView(data, state), records: () => recordsView(data, state, update), screens: () => h('div', { class: 'body' }, nav(shown, selected, update), pane(data, shown, selected, state, update)) };
  const body = views[state.tab]();
  return [topBar(data, state, update), MODE_NOTICE[data.meta.mode] && data.screens.length ? h('p', { class: 'notice' }, MODE_NOTICE[data.meta.mode]) : null, body];
}

function update(patch, { keepFocus = false } = {}) {
  Object.assign(state, patch);
  const caret = keepFocus ? document.activeElement?.selectionStart : null;
  root.replaceChildren(...render().filter(Boolean));
  if (keepFocus) {
    const search = root.querySelector('.search');
    search.focus();
    search.setSelectionRange(caret, caret);
  }
  root.querySelector('.nav [aria-current="true"]')?.scrollIntoView({ block: 'nearest' });
}

document.addEventListener('keydown', (e) => {
  if (state.tab !== 'screens' || document.querySelector('dialog[open]') || e.target.matches?.('input') || e.metaKey || e.ctrlKey || e.altKey) return;
  const by = { ArrowDown: 1, j: 1, ArrowUp: -1, k: -1 }[e.key];
  if (!by) return;
  const shown = visibleScreens(data, state);
  const next = shown[shown.findIndex((s) => s.name === state.selected) + by];
  if (!next) return;
  e.preventDefault();
  update({ selected: next.name, compareMode: COMPARE_MODES[0] });
});

update({});
document.body.dataset.ready = 'true';
