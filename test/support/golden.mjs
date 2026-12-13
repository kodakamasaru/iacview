import { after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const COMPARE_JS = new URL('../../scripts/report/compare.js', import.meta.url);
const MODES = ['compare', 'update'];
const MODE = MODES.includes(process.env.INFRALENS_GOLDEN) ? process.env.INFRALENS_GOLDEN : 'unchecked';
const REPORT_DIR = process.env.INFRALENS_E2E_REPORT;
const STYLE_TRANSITIONS_DONE_WITHIN = 2000;
const STABLE_SHOT_TRIES = 20;
const STABLE_SHOT_INTERVAL = 150;

const styleTransitionsDone = (page) => page.waitForFunction(() => !window.__infralens.cy.elements().some((e) => e.animated()), null, { timeout: STYLE_TRANSITIONS_DONE_WITHIN });

const drawWithoutTextureCaches = (page) =>
  page.evaluate(() => {
    const renderer = window.__infralens.cy.renderer();
    const cached = ['drawLayeredElements', 'drawCachedElements', 'drawCachedNodes'];
    const missing = [...cached, 'drawElements'].filter((name) => typeof renderer[name] !== 'function');
    if (missing.length) throw new Error(`Cytoscape の描画の関数が無い: ${missing.join(', ')}`);
    for (const name of cached) renderer[name] = (context, eles) => renderer.drawElements(context, eles);
    renderer.redrawHint('eles', true);
    renderer.redrawHint('drag', true);
    renderer.redraw();
  });

const screenshot = async (page) => (await page.screenshot({ animations: 'disabled', caret: 'hide' })).toString('base64');

async function stableScreenshot(page) {
  let previous = await screenshot(page);
  for (let tries = 0; tries < STABLE_SHOT_TRIES; tries += 1) {
    await page.waitForTimeout(STABLE_SHOT_INTERVAL);
    const shot = await screenshot(page);
    if (shot === previous) return shot;
    previous = shot;
  }
  throw new Error(`${STABLE_SHOT_TRIES} 回撮っても描画が落ち着かない`);
}

async function changedPixels(page, golden, png) {
  const blank = await page.context().browser().newPage();
  try {
    await blank.addScriptTag({ content: readFileSync(COMPARE_JS, 'utf8') });
    return await blank.evaluate(async ([before, after]) => (await compareShots(before, after)).changed, [golden, png]);
  } finally {
    await blank.close();
  }
}

const embeddedModel = (page) => page.evaluate(() => JSON.parse(document.getElementById('infralens-model').textContent));

export const READABLE_ZOOM = 0.75;

export const RECORD_AREAS = Object.freeze({ 索引: '#index-table', 権限の表: '#perm-body', 詳細: '#panel' });

const seenOn = (page) =>
  page.evaluate(([areas, readable]) => {
    const model = JSON.parse(document.getElementById('infralens-model').textContent);
    const nodeById = new Map(model.nodes.map((n) => [n.id, n]));
    const nodeByLabel = new Map(model.nodes.map((n) => [`${n.kind}\u0000${n.name}`, n]));
    const shown = (el) => {
      if (!el.checkVisibility()) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
    };
    const textOf = (el) => el.innerText.replace(/\s+/g, ' ').trim();
    const { cy } = window.__infralens;
    const canvas = document.getElementById('cy');
    const box = canvas.getBoundingClientRect();
    const onCanvas = (e) => {
      const b = e.renderedBoundingBox();
      return b.x2 > 0 && b.y2 > 0 && b.x1 < box.width && b.y1 < box.height;
    };
    const labelCornerShown = (n) => {
      const b = n.renderedBoundingBox();
      return b.x1 >= 0 && b.y1 >= 0 && b.x1 < box.width && b.y1 < box.height;
    };
    const drawn = shown(canvas) ? cy.elements(':visible').filter(onCanvas) : cy.collection();
    const rows = [...document.querySelectorAll('#index-table tbody tr')].filter(shown);
    const rowNode = (tr) => nodeByLabel.get(`${textOf(tr.querySelector('.index-kind'))}\u0000${textOf(tr.querySelector('.index-name'))}`);
    const diffOf = (e) => e.classes().find((c) => c.startsWith('diff-'))?.slice('diff-'.length);
    const groupOf = (el) => el.parentElement.closest('[aria-label]')?.getAttribute('aria-label') ?? '';
    const switches = [...document.querySelectorAll('[role=tab], [aria-pressed]')].filter(shown);
    return {
      icons: [...drawn.nodes().filter((n) => cy.zoom() >= readable && (!n.isParent() || labelCornerShown(n))).map((n) => nodeById.get(n.id())?.icon), ...rows.map((tr) => rowNode(tr)?.icon)].filter(Boolean),
      diffs: [...drawn.map((e) => diffOf(e) && `${e.isNode() ? 'ノード' : '線'}: ${diffOf(e)}`), ...rows.map((tr) => tr.dataset.diff && `索引: ${tr.dataset.diff}`)].filter(Boolean),
      severities: [...new Set((model.findings ?? []).map((x) => x.severity))],
      severityMarks: [...document.querySelectorAll('[class*=finding-], .ov-mark')].filter((el) => shown(el) && !/\s0$/.test(textOf(el))).flatMap((el) => [...el.classList].map((c) => c.match(/^(?:finding|ov-mark)-(.+)$/)?.[1]).filter(Boolean)),
      diffLegend: [...document.querySelectorAll('#legend [data-diff]')].filter(shown).map((li) => li.dataset.diff),
      switches: switches.map((el) => `${groupOf(el)}: ${el.getAttribute('aria-label') ?? textOf(el)}`),
      switchedOn: switches.filter((el) => el.getAttribute('aria-selected') === 'true' || el.getAttribute('aria-pressed') === 'true').map((el) => `${groupOf(el)}: ${el.getAttribute('aria-label') ?? textOf(el)}`),
      areas: Object.entries(areas)
        .filter(([, selector]) => {
          const el = document.querySelector(selector);
          return el && shown(el) && textOf(el) !== '';
        })
        .map(([area]) => area),
    };
  }, [RECORD_AREAS, READABLE_ZOOM]);

const missingFrom = (seen, required) => [...new Set(required)].filter((x) => !seen.has(x)).toSorted();

export function goldens(testFileUrl) {
  const testFile = fileURLToPath(testFileUrl);
  const dir = process.env.INFRALENS_GOLDEN_DIR ?? join(dirname(testFile), 'golden', basename(testFile).replace(/\.(test\.)?mjs$/, ''));
  const file = relative(ROOT, testFile);
  const shots = [];
  const records = [];
  const taken = new Set();
  const recordDir = join(dir, 'records');

  after(() => {
    if (!REPORT_DIR || !shots.length) return;
    mkdirSync(REPORT_DIR, { recursive: true });
    writeFileSync(join(REPORT_DIR, `screens-${file.replaceAll('/', '_')}.json`), JSON.stringify({ mode: MODE, shots, records }));
  });

  const screens = (body) =>
    async function scenario(t) {
      const mismatches = [];
      const shoot = async (page, name, caption) => {
        if (taken.has(name)) throw new Error(`同じ名前の画面を 2 度撮った: ${name}`);
        taken.add(name);
        await styleTransitionsDone(page);
        await drawWithoutTextureCaches(page);
        const png = await stableScreenshot(page);
        const path = join(dir, `${name}.png`);
        const golden = existsSync(path) ? readFileSync(path).toString('base64') : null;
        let status = 'unchecked';
        let changed = null;
        if (MODE === 'update') {
          mkdirSync(dir, { recursive: true });
          writeFileSync(path, Buffer.from(png, 'base64'));
          status = 'updated';
        } else if (MODE === 'compare') {
          changed = golden === null ? null : golden === png ? 0 : await changedPixels(page, golden, png);
          status = golden === null ? 'new' : changed ? 'changed' : 'same';
          if (status !== 'same') mismatches.push(golden === null ? `${name}: golden が無い` : `${name}: golden と ${changed} ピクセル違う`);
        }
        const seen = await seenOn(page);
        shots.push({ file, scenario: t.name, name, caption, status, changed, png, golden: status === 'changed' ? golden : null, hash: await page.evaluate(() => location.hash.slice(1)), model: await embeddedModel(page), seen });
      };
      await body(shoot);
      assert.deepEqual(mismatches, [], '見た目を変えたなら npm run golden -- --update で golden を書き直す');
    };

  const record = (name, area, title, text) => {
    assert.ok(Object.hasOwn(RECORD_AREAS, area), `記録の場所は ${Object.keys(RECORD_AREAS).join('、')} のどれか: ${area}`);
    if (taken.has(`records/${name}`)) throw new Error(`同じ名前の記録を 2 度作った: ${name}`);
    taken.add(`records/${name}`);
    const path = join(recordDir, `${name}.md`);
    const golden = existsSync(path) ? readFileSync(path, 'utf8') : null;
    const markdown = `# ${title}\n\n${text.trimEnd()}\n`;
    if (MODE === 'update') {
      mkdirSync(recordDir, { recursive: true });
      writeFileSync(path, markdown);
    }
    const compared = golden === null ? 'new' : golden === markdown ? 'same' : 'changed';
    const status = { update: 'updated', compare: compared }[MODE] ?? 'unchecked';
    records.push({ file, name, area, title, status, text: markdown, golden: status === 'changed' ? golden : null });
    assert.ok(MODE !== 'compare' || status === 'same', `${name}: 記録が golden と違う。表示の中身を変えたなら npm run golden -- --update で書き直す`);
  };

  const unusedGoldens = () => {
    const unusedIn = (folder, ext, prefix) => (existsSync(folder) ? readdirSync(folder).filter((f) => f.endsWith(ext) && !taken.has(`${prefix}${f.slice(0, -ext.length)}`)).map((f) => join(folder, f)) : []);
    const unused = [...unusedIn(dir, '.png', ''), ...unusedIn(recordDir, '.md', 'records/')];
    if (MODE === 'update') for (const f of unused) rmSync(f);
    else assert.deepEqual(unused.map((f) => relative(dir, f)), []);
  };

  const seenAll = (key) => new Set(shots.flatMap((s) => s.seen[key]));
  const missing = {
    switches: () => missingFrom(seenAll('switchedOn'), shots.flatMap((s) => s.seen.switches)),
    icons: (files) => missingFrom(seenAll('icons'), files),
    diffs: (surfaces) => (seenAll('diffLegend').size ? missingFrom(seenAll('diffs'), surfaces.flatMap((surface) => [...seenAll('diffLegend')].map((status) => `${surface}: ${status}`))) : ['差分の凡例が、どの golden にも写っていない']),
    areas: () => missingFrom(seenAll('areas'), records.map((r) => r.area)),
    severities: () => missingFrom(seenAll('severityMarks'), shots.flatMap((s) => s.seen.severities)),
    rules: (ids) => ids.filter((id) => !records.some((r) => r.text.includes(`（${id}）`))).toSorted(),
  };

  return { screens, record, unusedGoldens, missing };
}
