import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';
import { renderHtml } from '../../model/derive/html.mjs';

const ROOT = new URL('../../', import.meta.url).pathname;
const VIEWER = join(ROOT, 'dist/index.html');
const ICONS = join(ROOT, 'dist/icons.json');
const SOURCES = ['viewer/src', 'viewer/index.html', 'vite.config.js'];

const newestSource = () =>
  Math.max(
    ...SOURCES.flatMap((path) => {
      const full = join(ROOT, path);
      return statSync(full).isDirectory() ? readdirSync(full).map((entry) => statSync(join(full, entry)).mtimeMs) : [statSync(full).mtimeMs];
    }),
  );

function ensureBuilt() {
  const built = statSync(VIEWER, { throwIfNoEntry: false })?.mtimeMs ?? 0;
  if (built >= newestSource()) return;
  const result = spawnSync(join(ROOT, 'node_modules/.bin/vite'), ['build', '--logLevel', 'error'], { cwd: ROOT, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`vite build: ${result.stderr}`);
}

let browser;

export async function openViewer(model, { hash = '', width = 1400, height = 900 } = {}) {
  ensureBuilt();
  browser ??= await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const dir = mkdtempSync(join(tmpdir(), 'infralens-e2e-'));
  const file = join(dir, 'index.html');
  writeFileSync(file, renderHtml(readFileSync(VIEWER, 'utf8'), model, JSON.parse(readFileSync(ICONS, 'utf8'))));
  const page = await browser.newPage({ viewport: { width, height } });
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.goto(`${pathToFileURL(file).href}?e2e${hash ? `#${hash}` : ''}`);
  await page.waitForFunction(() => window.__infralens?.cy);
  if (/view=(?!index)/.test(hash)) await page.waitForFunction(() => window.__infralens.cy.nodes().length > 0);
  await settled(page);
  return {
    page,
    errors,
    async close() {
      await page.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export async function settled(page) {
  await page.waitForFunction(() => {
    const { cy } = window.__infralens;
    return cy.nodes().length === 0 || cy.nodes().every((n) => Number.isFinite(n.position('x')));
  });
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}

export async function closeBrowser() {
  await browser?.close();
  browser = undefined;
}

export const renderedBoxes = (page, selector = 'node') =>
  page.evaluate((sel) => Object.fromEntries(window.__infralens.cy.$(sel).filter((n) => n.visible()).map((n) => [n.id(), n.renderedBoundingBox({ includeLabels: false })])), selector);
