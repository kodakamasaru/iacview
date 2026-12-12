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

export function goldens(testFileUrl) {
  const testFile = fileURLToPath(testFileUrl);
  const dir = process.env.INFRALENS_GOLDEN_DIR ?? join(dirname(testFile), 'golden', basename(testFile).replace(/\.(test\.)?mjs$/, ''));
  const file = relative(ROOT, testFile);
  const shots = [];
  const taken = new Set();

  after(() => {
    if (!REPORT_DIR || !shots.length) return;
    mkdirSync(REPORT_DIR, { recursive: true });
    writeFileSync(join(REPORT_DIR, `screens-${file.replaceAll('/', '_')}.json`), JSON.stringify({ mode: MODE, shots }));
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
        shots.push({ file, scenario: t.name, name, caption, status, changed, png, golden: status === 'changed' ? golden : null, hash: await page.evaluate(() => location.hash.slice(1)), model: await embeddedModel(page) });
      };
      await body(shoot);
      assert.deepEqual(mismatches, [], '見た目を変えたなら npm run golden -- --update で golden を書き直す');
    };

  const unusedGoldens = () => {
    const unused = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.png') && !taken.has(f.slice(0, -4))) : [];
    if (MODE === 'update') for (const f of unused) rmSync(join(dir, f));
    else assert.deepEqual(unused, []);
  };

  return { screens, unusedGoldens };
}
