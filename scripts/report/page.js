const STATUS_MARK = { pass: '✅', fail: '❌', skip: '⏭' };

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key in el && typeof value !== 'string') el[key] = value;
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
const testKey = (r) => `${r.file}\u0000${r.name}`;
const matches = (query, ...texts) => !query || texts.some((t) => String(t ?? '').toLowerCase().includes(query));

function delta(now, before) {
  if (before === undefined || now === before) return null;
  const diff = now - before;
  return h('span', { class: `delta ${diff > 0 ? 'up' : 'down'}` }, `${diff > 0 ? '+' : '−'}${Math.abs(diff)}`);
}

function failDelta(now, before) {
  if (before === undefined || now === before) return null;
  return h('span', { class: `delta ${now > before ? 'down' : 'up'}` }, `${now > before ? '+' : '−'}${Math.abs(now - before)}`);
}

function openDiagram(data, stack) {
  const fill = (slot, value) => slot.replace('></script>', `>${JSON.stringify(value).replaceAll('<', '\\u003c')}</script>`);
  const html = data.viewer.shell.replace(data.viewer.slots.model, fill(data.viewer.slots.model, stack.model)).replace(data.viewer.slots.icons, fill(data.viewer.slots.icons, data.viewer.icons[stack.name] ?? {}));
  window.open(URL.createObjectURL(new Blob([html], { type: 'text/html' })), '_blank');
}

async function loadImage(src) {
  const image = new Image();
  image.src = src;
  await image.decode();
  return image;
}

function placement(beforeShot, afterShot, before, after) {
  const scale = after.width / afterShot.width;
  if (!beforeShot.at || !afterShot.at) return { x: 0, y: 0, width: before.width, height: before.height };
  const ratio = afterShot.at.zoom / beforeShot.at.zoom;
  const toAfter = (value, base) => Math.round((value - base) * afterShot.at.zoom * scale);
  return { x: toAfter(beforeShot.at.x, afterShot.at.x), y: toAfter(beforeShot.at.y, afterShot.at.y), width: Math.round(before.width * ratio), height: Math.round(before.height * ratio) };
}

const VISIBLE_COLOR_DIFFERENCE = 24;
const SUBPIXEL_SHIFT = 1;

function closeNearby(from, to, x, y) {
  const i = (y * from.width + x) * 4;
  for (let dy = -SUBPIXEL_SHIFT; dy <= SUBPIXEL_SHIFT; dy += 1) {
    for (let dx = -SUBPIXEL_SHIFT; dx <= SUBPIXEL_SHIFT; dx += 1) {
      const [nx, ny] = [x + dx, y + dy];
      if (nx < 0 || ny < 0 || nx >= to.width || ny >= to.height) continue;
      const j = (ny * to.width + nx) * 4;
      if ([0, 1, 2].every((c) => Math.abs(from.data[i + c] - to.data[j + c]) <= VISIBLE_COLOR_DIFFERENCE)) return true;
    }
  }
  return false;
}

async function diffCanvas(beforeShot, afterShot) {
  const [before, after] = await Promise.all([loadImage(pngSrc(beforeShot.png)), loadImage(pngSrc(afterShot.png))]);
  const place = placement(beforeShot, afterShot, before, after);
  const left = Math.min(0, place.x);
  const top = Math.min(0, place.y);
  const width = Math.max(after.width, place.x + place.width) - left;
  const height = Math.max(after.height, place.y + place.height) - top;
  const pixels = (image, x, y, w, h) => {
    const c = new OffscreenCanvas(width, height);
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, width, height);
    g.drawImage(image, x - left, y - top, w, h);
    return g.getImageData(0, 0, width, height);
  };
  const [a, b] = [pixels(before, place.x, place.y, place.width, place.height), pixels(after, 0, 0, after.width, after.height)];
  const out = new ImageData(width, height);
  let changed = 0;
  for (let i = 0; i < out.data.length; i += 4) {
    const pixel = i / 4;
    const differs = !closeNearby(a, b, pixel % width, Math.floor(pixel / width)) || !closeNearby(b, a, pixel % width, Math.floor(pixel / width));
    const gray = (b.data[i] + b.data[i + 1] + b.data[i + 2]) / 3;
    if (differs) {
      changed += 1;
      const ink = (255 - gray) / 255;
      out.data.set([235, 40 + 120 * (1 - ink), 80 + 120 * (1 - ink), 255], i);
    } else {
      const faded = 255 - (255 - gray) * 0.22;
      out.data.set([faded, faded, faded, 255], i);
    }
  }
  const canvas = h('canvas', { width, height });
  canvas.getContext('2d').putImageData(out, 0, 0);
  canvas.style.width = `${(width * afterShot.width) / after.width}px`;
  return { canvas, changed };
}

function shotImage(png, width, alt) {
  return png ? h('img', { src: pngSrc(png), alt, style: `width:${width}px` }) : h('div', { class: 'nothing' }, '描くものなし');
}

function changeList(change) {
  const rows = [
    ...change.nodes.added.map((x) => ['add', '+', 'ノード', x.name]),
    ...change.nodes.removed.map((x) => ['del', '−', 'ノード', x.name]),
    ...change.edges.added.map((x) => ['add', '+', '線', x.name]),
    ...change.edges.removed.map((x) => ['del', '−', '線', x.name]),
  ];
  if (!rows.length) return h('p', { class: 'hidden-note' }, 'ノードと線の増減は無い。配置か描き方だけが変わった');
  const list = (items) => h('ul', { class: 'changes' }, items.map(([cls, sign, what, name]) => h('li', { class: cls }, h('span', { class: 'sign' }, sign), h('span', { class: 'what' }, what), h('span', { class: 'name' }, name))));
  const SHOWN = 12;
  if (rows.length <= SHOWN) return list(rows);
  return [list(rows.slice(0, SHOWN)), h('details', {}, h('summary', {}, `ほか ${rows.length - SHOWN} 件`), list(rows.slice(SHOWN)))];
}

function shotPanel(view, change) {
  const before = change?.before;
  const modes = before ? ['並べる', '差分', '変更後', '変更前'] : ['変更後'];
  let mode = modes[0];
  const stage = h('div');
  const bar = h('div', { class: 'shot-bar' });
  const draw = async () => {
    bar.replaceChildren(
      ...[
        modes.length > 1 && h('div', { class: 'segmented' }, modes.map((m) => h('button', { 'aria-pressed': String(m === mode), onclick: () => { mode = m; draw(); } }, m))),
        change?.isNew && h('span', { class: 'hint' }, '前のレポートに無い視点'),
      ].filter(Boolean),
    );
    if (mode === '変更後') stage.replaceChildren(h('div', { class: 'frame' }, shotImage(view.png, view.width, view.label)));
    if (mode === '変更前') stage.replaceChildren(h('div', { class: 'frame' }, shotImage(before.png, before.width, `${view.label}（変更前）`)));
    if (mode === '並べる') {
      const widest = Math.max(before.width, view.width, 1);
      const side = (caption, png, width) => h('figure', {}, h('figcaption', {}, caption), h('div', { class: 'frame' }, png ? h('img', { src: pngSrc(png), alt: caption, style: `width:${(width / widest) * 100}%` }) : h('div', { class: 'nothing' }, '描くものなし')));
      stage.replaceChildren(h('div', { class: 'pair' }, side('変更前', before.png, before.width), side('変更後', view.png, view.width)));
    }
    if (mode === '差分') {
      if (!before.png || !view.png) {
        stage.replaceChildren(h('div', { class: 'frame' }, h('div', { class: 'nothing' }, before.png ? '変更後は描くものなし' : '変更前は描くものなし')));
        return;
      }
      const { canvas, changed } = await diffCanvas(before, view);
      bar.append(h('span', { class: 'hint' }, `赤い部分が変わったピクセル（${changed.toLocaleString()} 個）。1 ピクセル以内のずれと、わずかな色の差は数えない`));
      stage.replaceChildren(h('div', { class: 'frame' }, canvas));
    }
  };
  draw();
  return h('div', { class: 'shot' }, bar, stage, change?.changed ? changeList(change) : null);
}

function stackCard(data, stack, change) {
  const failing = stack.checks.filter((c) => !c.ok);
  const views = stack.views;
  const firstChanged = views.findIndex((v) => change?.views[v.label]?.changed);
  let selected = Math.max(0, firstChanged);
  const body = h('div');
  const tabs = h('div', { class: 'tabs', role: 'tablist' });
  const select = (index) => {
    selected = index;
    tabs.replaceChildren(...views.map((v, i) => h('button', { role: 'tab', 'aria-selected': String(i === selected), onclick: () => select(i) }, change?.views[v.label]?.changed ? h('span', { class: 'dot', title: '変化あり' }) : null, v.label)));
    body.replaceChildren(shotPanel(views[selected], change?.views[views[selected].label]));
  };
  select(selected);
  const pills = [
    change?.status === 'changed' && h('span', { class: 'pill changed' }, `見た目の変化 ${views.filter((v) => change.views[v.label]?.changed).length} 視点`),
    change?.status === 'added' && h('span', { class: 'pill added' }, '新しい実例'),
    change?.status === 'same' && h('span', { class: 'pill same' }, '変化なし'),
    failing.length ? h('span', { class: 'pill bad' }, `正解の確認 ${failing.length} 件失敗`) : h('span', { class: 'pill good' }, `正解の確認 ${stack.checks.length} / ${stack.checks.length}`),
  ];
  const checkChanges = [...(change?.checks.broken ?? []).map((c) => `❌ 新しく失敗: ${c.view} ${c.spec}`), ...(change?.checks.fixed ?? []).map((c) => `✅ 直った: ${c.view} ${c.spec}`)];
  return h(
    'article',
    { class: 'stack' },
    h('div', { class: 'stack-head' }, h('div', { class: 'stack-name' }, stack.name), pills, h('button', { class: 'button', onclick: () => openDiagram(data, stack) }, '図を開く ↗')),
    tabs,
    body,
    h(
      'div',
      { style: 'padding:0 16px 14px' },
      checkChanges.length ? h('ul', { class: 'checks' }, checkChanges.map((t) => h('li', {}, t))) : null,
      h('details', { open: failing.length > 0 }, h('summary', {}, `確かめた線とノード（${stack.checks.length} 件）`), h('ul', { class: 'checks' }, stack.checks.map((c) => h('li', { class: c.ok ? 'ok' : 'ng' }, `${c.ok ? '✅' : '❌'} `, h('code', {}, c.view), ` ${c.spec}`)))),
    ),
  );
}

function testItem(r, extra) {
  return h('li', {}, h('span', {}, STATUS_MARK[r.status] ?? '•'), h('span', {}, r.name, h('span', { class: 'file' }, r.file), r.error ? h('span', { class: 'reason' }, r.error) : null, extra));
}

function testGroup(title, pillClass, items, query) {
  const shown = items.filter((r) => matches(query, r.name, r.file));
  if (!shown.length) return null;
  return h('section', { class: 'test-group' }, h('h3', {}, h('span', { class: `pill ${pillClass}` }, title), h('span', { class: 'hidden-note' }, `${shown.length} 件`)), h('ul', { class: 'test-list' }, shown.map((r) => testItem(r))));
}

function render(data, state) {
  const { head, changes, meta } = data;
  const t = changes.tests;
  const query = state.query.trim().toLowerCase();
  const stackChanges = changes.stacks;
  const changedViews = head.stacks.reduce((n, s) => n + s.views.filter((v) => stackChanges[s.name]?.views[v.label]?.changed).length, 0);
  const totalViews = head.stacks.reduce((n, s) => n + s.views.length, 0);
  const failingChecks = head.stacks.reduce((n, s) => n + s.checks.filter((c) => !c.ok).length, 0);
  const totalChecks = head.stacks.reduce((n, s) => n + s.checks.length, 0);
  const testChanges = t.added.length + t.removed.length + t.failing.length + t.fixed.length;

  const header = h(
    'header',
    {},
    h('h1', {}, 'infralens テストレポート'),
    h('p', { class: 'meta' }, 'コミット ', h('span', { class: 'mono' }, meta.sha ? meta.sha.slice(0, 7) : '手元'), changes.hasBase ? [` を ${meta.base.label} の `, h('span', { class: 'mono' }, meta.base.sha ? meta.base.sha.slice(0, 7) : '前のレポート'), ' と比べた'] : null, ` ・ ${meta.createdAt}`),
    changes.hasBase ? null : h('p', { class: 'notice' }, '比べる前のレポートが無いので、変化は出していない。結果と図だけを載せている。'),
    h(
      'div',
      { class: 'tiles' },
      h('div', { class: `tile ${t.counts.fail ? 'bad' : ''}` }, h('div', { class: 'label' }, 'テスト'), h('div', { class: 'value' }, t.counts.pass.toLocaleString(), h('small', {}, '成功'), delta(t.counts.pass, t.baseCounts?.pass)), h('div', { class: 'sub' }, `失敗 ${t.counts.fail} 件 `, failDelta(t.counts.fail, t.baseCounts?.fail), `・skip ${t.counts.skip} 件`)),
      changes.hasBase ? h('div', { class: `tile ${testChanges ? 'changed' : ''}` }, h('div', { class: 'label' }, '変わったテスト'), h('div', { class: 'value' }, testChanges, h('small', {}, '件')), h('div', { class: 'sub' }, `追加 ${t.added.length}・削除 ${t.removed.length}・新しく失敗 ${t.failing.length}・直った ${t.fixed.length}`)) : null,
      changes.hasBase ? h('div', { class: `tile ${changedViews ? 'changed' : ''}` }, h('div', { class: 'label' }, '見た目が変わった図'), h('div', { class: 'value' }, changedViews, h('small', {}, `/ ${totalViews} 枚`)), h('div', { class: 'sub' }, `実例 ${head.stacks.filter((s) => stackChanges[s.name]?.status !== 'same').length} 件${changes.removedStacks.length ? `・消えた実例 ${changes.removedStacks.length} 件` : ''}`)) : null,
      h('div', { class: `tile ${failingChecks ? 'bad' : ''}` }, h('div', { class: 'label' }, '実例の正解の確認'), h('div', { class: 'value' }, totalChecks - failingChecks, h('small', {}, `/ ${totalChecks}`)), h('div', { class: 'sub' }, `実例 ${head.stacks.length} 件の線とノード`)),
    ),
  );

  const onlyChanges = state.onlyChanges;
  const interesting = (s) => stackChanges[s.name]?.status !== 'same' || s.checks.some((c) => !c.ok);
  const stacks = head.stacks.filter((s) => matches(query, s.name) && (!onlyChanges || interesting(s)));
  const hiddenStacks = head.stacks.filter((s) => matches(query, s.name)).length - stacks.length;
  const stackSection = h(
    'section',
    {},
    h('h2', {}, '実例の図', h('span', { class: 'count' }, `${stacks.length} 件${hiddenStacks ? `（変化の無い ${hiddenStacks} 件を隠している）` : ''}`)),
    changes.removedStacks.length ? h('p', { class: 'notice' }, `前のレポートにあって今回無い実例: ${changes.removedStacks.join('、')}`) : null,
    stacks.length ? stacks.map((s) => stackCard(data, s, stackChanges[s.name])) : h('div', { class: 'empty' }, onlyChanges ? '見た目の変わった図は無い' : '該当する実例は無い'),
  );

  const failingNow = head.results.filter((r) => r.status === 'fail');
  const testSection = h(
    'section',
    {},
    h('h2', {}, changes.hasBase ? 'テストの変化' : '失敗したテスト', h('span', { class: 'count' }, changes.hasBase ? `${testChanges} 件` : `${failingNow.length} 件`)),
    changes.hasBase
      ? [testGroup('新しく失敗', 'bad', t.failing, query), testGroup('直った', 'good', t.fixed, query), testGroup('追加', 'added', t.added, query), testGroup('削除', 'same', t.removed, query)]
      : testGroup('失敗', 'bad', failingNow, query),
    (changes.hasBase ? testChanges : failingNow.length) ? null : h('div', { class: 'empty' }, changes.hasBase ? 'テストの増減と、成否の変化は無い' : '失敗したテストは無い'),
  );

  const changedKeys = new Set([...t.added, ...t.failing, ...t.fixed].map(testKey));
  const addedKeys = new Set(t.added.map(testKey));
  const files = Map.groupBy(
    head.results.filter((r) => matches(query, r.name, r.file)),
    (r) => r.file,
  );
  const fileRows = [...files]
    .sort(([a], [b]) => a.localeCompare(b))
    .filter(([, tests]) => !onlyChanges || tests.some((r) => r.status !== 'pass' || changedKeys.has(testKey(r))))
    .map(([file, tests]) => {
      const shown = onlyChanges ? tests.filter((r) => r.status !== 'pass' || changedKeys.has(testKey(r))) : tests;
      const worst = tests.some((r) => r.status === 'fail') ? 'fail' : tests.some((r) => r.status === 'skip') ? 'skip' : 'pass';
      return h('details', { open: Boolean(query) || worst === 'fail' }, h('summary', {}, h('span', {}, STATUS_MARK[worst]), h('span', { class: 'mono' }, file), h('span', { class: 'n' }, onlyChanges ? `${shown.length} / ${tests.length} 件` : `${tests.length} 件`)), h('ul', { class: 'test-list' }, shown.map((r) => testItem(r, addedKeys.has(testKey(r)) ? h('span', { class: 'pill added', style: 'margin-left:6px' }, '追加') : null))));
    });
  const allSection = h('section', {}, h('h2', {}, 'すべてのテスト', h('span', { class: 'count' }, onlyChanges ? '変化と失敗のあるファイルだけ' : `${head.results.length.toLocaleString()} 件・${files.size} ファイル`)), fileRows.length ? h('div', { class: 'test-group files' }, fileRows) : h('div', { class: 'empty' }, onlyChanges ? '変化と失敗のあるテストは無い' : '該当するテストは無い'));

  return [header, stackSection, testSection, allSection];
}

function toolbar(state, update, hasBase) {
  return h(
    'div',
    { class: 'toolbar' },
    h('div', { class: 'segmented', role: 'group', 'aria-label': '表示' }, h('button', { 'aria-pressed': String(state.onlyChanges), onclick: () => update({ onlyChanges: true }) }, hasBase ? '変化と失敗だけ' : '失敗だけ'), h('button', { 'aria-pressed': String(!state.onlyChanges), onclick: () => update({ onlyChanges: false }) }, 'すべて')),
    h('input', { class: 'search', type: 'search', placeholder: '実例・テスト名・ファイルで絞り込む', value: state.query, oninput: (e) => update({ query: e.target.value }, false) }),
  );
}

const data = await readData();
const root = document.querySelector('main');
const anyChange = data.changes.hasBase && (Object.values(data.changes.stacks).some((s) => s.status !== 'same') || data.changes.removedStacks.length > 0 || ['added', 'removed', 'failing', 'fixed'].some((k) => data.changes.tests[k].length));
const anyFailure = data.head.results.some((r) => r.status === 'fail') || data.head.stacks.some((s) => s.checks.some((c) => !c.ok));
const state = { onlyChanges: anyChange || anyFailure, query: '' };
const [top, bar, content] = [h('div'), h('div'), h('div')];
root.replaceChildren(top, bar, content);
const update = (patch, redrawBar = true) => {
  Object.assign(state, patch);
  if (redrawBar) bar.replaceChildren(toolbar(state, update, data.changes.hasBase));
  const [header, ...sections] = render(data, state);
  top.replaceChildren(header);
  content.replaceChildren(...sections);
};
update({});
document.body.dataset.ready = 'true';
