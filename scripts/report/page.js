const STATUS_MARK = { pass: '✅', fail: '❌', skip: '⏭' };
const MISMATCHES = ['changed', 'new'];
const MODE_NOTICE = {
  unchecked: 'golden と比べていない。撮った画面だけを載せている（npm run golden か CI で比べる）。',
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

const image = (png, alt) => h('img', { src: pngSrc(png), alt, loading: 'lazy' });

function comparison(screen) {
  const modes = ['並べる', '差分', '今回', 'golden'];
  let mode = modes[0];
  const bar = h('div', { class: 'shot-bar' });
  const stage = h('div');
  const draw = async () => {
    bar.replaceChildren(h('div', { class: 'segmented' }, modes.map((m) => h('button', { 'aria-pressed': String(m === mode), onclick: () => { mode = m; draw(); } }, m))));
    if (mode === '今回') stage.replaceChildren(h('div', { class: 'frame' }, image(screen.png, `${screen.caption}（今回）`)));
    if (mode === 'golden') stage.replaceChildren(h('div', { class: 'frame' }, image(screen.golden, `${screen.caption}（golden）`)));
    if (mode === '並べる') {
      const side = (caption, png) => h('figure', {}, h('figcaption', {}, caption), h('div', { class: 'frame' }, image(png, `${screen.caption}（${caption}）`)));
      stage.replaceChildren(h('div', { class: 'pair' }, side('golden', screen.golden), side('今回', screen.png)));
    }
    if (mode === '差分') {
      const { mask, changed } = await compareShots(screen.golden, screen.png);
      const canvas = h('canvas', { width: mask.width, height: mask.height });
      canvas.getContext('2d').putImageData(mask, 0, 0);
      bar.append(h('span', { class: 'hint' }, `赤い部分が golden と違うピクセル（${changed.toLocaleString()} 個）。1 ピクセル以内のずれと、わずかな色の差は数えない`));
      stage.replaceChildren(h('div', { class: 'frame' }, canvas));
    }
  };
  draw();
  return [bar, stage];
}

function screenBlock(data, screen) {
  return h(
    'div',
    { class: 'shot', 'data-screen': screen.name },
    h('div', { class: 'shot-head' }, h('div', { class: 'shot-title' }, screen.caption, h('span', { class: 'mono' }, screen.name)), statusPill(screen), h('button', { class: 'button', onclick: () => openScreen(data.viewer, screen) }, 'この画面を開く ↗')),
    screen.status === 'changed' ? comparison(screen) : h('div', { class: 'frame' }, image(screen.png, screen.caption)),
  );
}

function scenarioCard(data, title, screens, shown) {
  const bad = screens.filter(mismatched).length;
  return h(
    'article',
    { class: 'stack' },
    h('div', { class: 'stack-head' }, h('div', { class: 'stack-name' }, title, h('span', { class: 'file' }, screens[0].file)), bad ? h('span', { class: 'pill changed' }, `golden と違う ${bad} 枚`) : null, h('span', { class: 'hidden-note' }, `${screens.length} 枚`)),
    shown.map((s) => screenBlock(data, s)),
  );
}

function testItem(r) {
  return h('li', {}, h('span', {}, STATUS_MARK[r.status] ?? '•'), h('span', {}, r.name, h('span', { class: 'file' }, r.file), r.error ? h('span', { class: 'reason' }, r.error) : null));
}

function render(data, state) {
  const { meta, results, screens } = data;
  const query = state.query.trim().toLowerCase();
  const failed = results.filter((r) => r.status === 'fail');
  const counts = { pass: results.filter((r) => r.status === 'pass').length, fail: failed.length, skip: results.filter((r) => r.status === 'skip').length };
  const bad = screens.filter(mismatched);

  const header = h(
    'header',
    {},
    h('h1', {}, 'infralens テストレポート'),
    h('p', { class: 'meta' }, 'コミット ', h('span', { class: 'mono' }, meta.sha ? meta.sha.slice(0, 7) : '手元'), ` ・ ${meta.createdAt}`),
    MODE_NOTICE[meta.mode] && screens.length ? h('p', { class: 'notice' }, MODE_NOTICE[meta.mode]) : null,
    h(
      'div',
      { class: 'tiles' },
      h('div', { class: `tile ${counts.fail ? 'bad' : ''}` }, h('div', { class: 'label' }, 'テスト'), h('div', { class: 'value' }, counts.pass.toLocaleString(), h('small', {}, '成功')), h('div', { class: 'sub' }, `失敗 ${counts.fail} 件・skip ${counts.skip} 件`)),
      meta.mode === 'compare'
        ? h('div', { class: `tile ${bad.length ? 'changed' : ''}` }, h('div', { class: 'label' }, 'golden と違う画面'), h('div', { class: 'value' }, bad.length, h('small', {}, `/ ${screens.length} 枚`)), h('div', { class: 'sub' }, `違う ${bad.filter((s) => s.status === 'changed').length}・golden が無い ${bad.filter((s) => s.status === 'new').length}`))
        : h('div', { class: 'tile' }, h('div', { class: 'label' }, '撮った画面'), h('div', { class: 'value' }, screens.length, h('small', {}, '枚')), h('div', { class: 'sub' }, `シナリオ ${new Set(screens.map((s) => s.scenario)).size} 件`)),
    ),
  );

  const scenarios = [...Map.groupBy(screens, (s) => s.scenario)]
    .map(([title, all]) => [title, all, all.filter((s) => (!state.onlyProblems || mismatched(s)) && matches(query, title, s.caption, s.name, s.file))])
    .filter(([, , shown]) => shown.length);
  const screenSection = screens.length
    ? h(
        'section',
        {},
        h('h2', {}, '画面', h('span', { class: 'count' }, state.onlyProblems ? `golden と違う ${bad.length} 枚` : `${screens.length} 枚`)),
        scenarios.length ? scenarios.map(([title, all, shown]) => scenarioCard(data, title, all, shown)) : h('div', { class: 'empty' }, state.onlyProblems ? 'golden と違う画面は無い' : '該当する画面は無い'),
      )
    : null;

  const files = Map.groupBy(
    results.filter((r) => matches(query, r.name, r.file) && (!state.onlyProblems || r.status === 'fail')),
    (r) => r.file,
  );
  const fileRows = [...files]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([file, tests]) => {
      const worst = tests.some((r) => r.status === 'fail') ? 'fail' : tests.some((r) => r.status === 'skip') ? 'skip' : 'pass';
      return h('details', { open: Boolean(query) || worst === 'fail' }, h('summary', {}, h('span', {}, STATUS_MARK[worst]), h('span', { class: 'mono' }, file), h('span', { class: 'n' }, `${tests.length} 件`)), h('ul', { class: 'test-list' }, tests.map(testItem)));
    });
  const testSection = h('section', {}, h('h2', {}, state.onlyProblems ? '失敗したテスト' : 'すべてのテスト', h('span', { class: 'count' }, state.onlyProblems ? `${failed.length} 件` : `${results.length.toLocaleString()} 件`)), fileRows.length ? h('div', { class: 'test-group files' }, fileRows) : h('div', { class: 'empty' }, state.onlyProblems ? '失敗したテストは無い' : '該当するテストは無い'));

  return [header, screenSection, testSection];
}

function toolbar(state, update) {
  return h(
    'div',
    { class: 'toolbar' },
    h('div', { class: 'segmented', role: 'group', 'aria-label': '表示' }, h('button', { 'aria-pressed': String(state.onlyProblems), onclick: () => update({ onlyProblems: true }) }, 'golden との違いと失敗だけ'), h('button', { 'aria-pressed': String(!state.onlyProblems), onclick: () => update({ onlyProblems: false }) }, 'すべて')),
    h('input', { class: 'search', type: 'search', placeholder: 'シナリオ・画面・テスト名・ファイルで絞り込む', value: state.query, oninput: (e) => update({ query: e.target.value }, false) }),
  );
}

const data = await readData();
const root = document.querySelector('main');
const state = { onlyProblems: data.screens.some(mismatched) || data.results.some((r) => r.status === 'fail'), query: '' };
const [top, bar, content] = [h('div'), h('div'), h('div')];
root.replaceChildren(top, bar, content);
const update = (patch, redrawBar = true) => {
  Object.assign(state, patch);
  if (redrawBar) bar.replaceChildren(toolbar(state, update));
  const [header, ...sections] = render(data, state);
  top.replaceChildren(header);
  content.replaceChildren(...sections.filter(Boolean));
};
update({});
document.body.dataset.ready = 'true';
