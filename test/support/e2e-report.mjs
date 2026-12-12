import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DIR = process.env.INFRALENS_E2E_REPORT;
const stacks = [];

export const reporting = Boolean(DIR);
export const REPORT_SCALE = 2;

const MARGIN = 24;
const COPY = '␟';

const drawing = (page) =>
  page.evaluate(
    ({ margin, copy }) => {
      const { cy } = window.__infralens;
      const real = (id) => id.split(copy)[0];
      const drawn = cy.elements(':visible');
      const nameOf = (n) => [n.data('kind'), n.data('name')].filter(Boolean).join(' ') || real(n.id());
      const nodes = drawn.nodes().map((n) => ({ id: real(n.id()), name: nameOf(n) }));
      const edges = drawn.edges().map((e) => ({ id: `${real(e.source().id())} -> ${real(e.target().id())}`, name: `${nameOf(e.source())} → ${nameOf(e.target())}${e.data('label') ? `（${e.data('label')}）` : ''}` }));
      if (drawn.empty()) return { nodes, edges, clip: null, at: null };
      const box = drawn.renderedBoundingBox();
      const origin = cy.container().getBoundingClientRect();
      const x = Math.max(0, Math.floor(origin.left + box.x1 - margin));
      const y = Math.max(0, Math.floor(origin.top + box.y1 - margin));
      const zoom = cy.zoom();
      const pan = cy.pan();
      const at = { x: (x - origin.left - pan.x) / zoom, y: (y - origin.top - pan.y) / zoom, zoom };
      return { nodes, edges, at, clip: { x, y, width: Math.min(window.innerWidth - x, Math.ceil(box.w + margin * 2)), height: Math.min(window.innerHeight - y, Math.ceil(box.h + margin * 2)) } };
    },
    { margin: MARGIN, copy: COPY },
  );

const uniqueById = (items) => [...new Map(items.map((item) => [item.id, item])).values()].sort((a, b) => a.id.localeCompare(b.id));

const embeddedModel = (html) => JSON.parse(html.match(/<script type="application\/json" id="infralens-model">([\s\S]*?)<\/script>/)[1]);

const STYLE_TRANSITIONS_DONE_WITHIN = 2000;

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

const STABLE_SHOT_TRIES = 20;
const STABLE_SHOT_INTERVAL = 150;

async function stableScreenshot(page, clip) {
  let previous = (await page.screenshot({ clip })).toString('base64');
  for (let tries = 0; tries < STABLE_SHOT_TRIES; tries += 1) {
    await page.waitForTimeout(STABLE_SHOT_INTERVAL);
    const shot = (await page.screenshot({ clip })).toString('base64');
    if (shot === previous) return shot;
    previous = shot;
  }
  throw new Error(`${STABLE_SHOT_TRIES} 回撮っても描画が落ち着かない`);
}

export async function saveExample({ name, html, page, shots, checks }) {
  const views = [];
  for (const [label, show] of shots) {
    await show(page);
    await styleTransitionsDone(page);
    await drawWithoutTextureCaches(page);
    const { nodes, edges, clip, at } = await drawing(page);
    const png = clip ? await stableScreenshot(page, clip) : null;
    views.push({ label, png, width: clip ? Math.round(clip.width) : 0, at, nodes: uniqueById(nodes), edges: uniqueById(edges) });
  }
  stacks.push({ name, views, checks, model: embeddedModel(readFileSync(html, 'utf8')) });
}

export function writeReport() {
  if (!DIR || !stacks.length) return;
  mkdirSync(DIR, { recursive: true });
  writeFileSync(join(DIR, 'e2e.json'), JSON.stringify({ stacks: stacks.toSorted((a, b) => a.name.localeCompare(b.name)) }));
}
