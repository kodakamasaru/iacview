import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';
import { renderHtml } from '../../model/derive/html.mjs';
import { reference, toPlan } from '../../model/extract/iac/intermediate.mjs';
import { planDocument } from './input.mjs';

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

const CHROMIUM_BINARIES = ['chrome-linux64/chrome', 'chrome-linux/chrome', 'chrome-mac/Chromium.app/Contents/MacOS/Chromium', 'chrome-win/chrome.exe'];

function installedChromium() {
  const dir = process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (!dir || !existsSync(dir)) return undefined;
  const builds = readdirSync(dir).filter((name) => /^chromium-\d+$/.test(name)).toSorted((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
  return builds.flatMap((build) => CHROMIUM_BINARIES.map((binary) => join(dir, build, binary))).find((path) => existsSync(path));
}

async function launchChromium() {
  if (process.env.CHROMIUM_PATH) return chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    return await chromium.launch();
  } catch (err) {
    const fallback = installedChromium();
    if (!fallback) throw new Error(`Chromium なし（npx playwright install chromium か、CHROMIUM_PATH で指定）\n${err.message}`);
    return chromium.launch({ executablePath: fallback });
  }
}

export async function openViewer(model, options = {}) {
  ensureBuilt();
  const dir = mkdtempSync(join(tmpdir(), 'infralens-e2e-'));
  const file = join(dir, 'index.html');
  writeFileSync(file, renderHtml(readFileSync(VIEWER, 'utf8'), model, JSON.parse(readFileSync(ICONS, 'utf8'))));
  return openFile(file, { ...options, cleanup: () => rmSync(dir, { recursive: true, force: true }) });
}

export async function openPage(file, { width = 1280, height = 900 } = {}) {
  browser ??= await launchChromium();
  const page = await browser.newPage({ viewport: { width, height } });
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.route(/^https?:/, (route) => route.abort());
  await page.goto(pathToFileURL(file).href);
  return { page, errors, close: () => page.close() };
}

export async function openFile(file, { hash = '', width = 1400, height = 900, scale = 1, cleanup = () => {} } = {}) {
  browser ??= await launchChromium();
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.route(/^https?:/, (route) => route.abort());
  await page.goto(`${pathToFileURL(file).href}?e2e${hash ? `#${hash}` : ''}`);
  await page.waitForFunction(() => window.__infralens?.cy);
  await page.waitForFunction(() => {
    const { view, perm } = document.body.dataset;
    return view === 'index' || perm === 'table' || !document.getElementById('empty-note').hidden || window.__infralens.cy.nodes().length > 0;
  });
  await settled(page);
  return {
    page,
    errors,
    async close() {
      await page.close();
      cleanup();
    },
  };
}

const nextFrames = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

export async function settled(page) {
  for (let round = 0; round < 2; round += 1) {
    await page.waitForFunction(() => {
      const { cy } = window.__infralens;
      const placed = cy.nodes().length === 0 || cy.nodes().every((n) => Number.isFinite(n.position('x')));
      return placed && !cy.animated() && !document.getElementById('cy').classList.contains('is-switching');
    });
    await nextFrames(page);
  }
}

export async function press(page, key) {
  await page.keyboard.press(key);
  await settled(page);
}

export async function click(page, selector) {
  await page.locator(selector).click();
  await settled(page);
}

export const hashOf = (page) => page.evaluate(() => Object.fromEntries(new URLSearchParams(location.hash.slice(1))));

export async function canvasPoint(page, x, y) {
  const origin = await page.evaluate(() => {
    const r = window.__infralens.cy.container().getBoundingClientRect();
    return { x: r.left, y: r.top };
  });
  return { x: origin.x + x, y: origin.y + y };
}

export async function clickNode(page, id, { double = false } = {}) {
  const box = await page.evaluate((nodeId) => window.__infralens.cy.getElementById(nodeId).renderedBoundingBox({ includeLabels: false }), id);
  const point = await canvasPoint(page, (box.x1 + box.x2) / 2, (box.y1 + box.y2) / 2);
  if (double) await page.mouse.dblclick(point.x, point.y);
  else await page.mouse.click(point.x, point.y);
  await settled(page);
}

export async function clickEdge(page, id) {
  const mid = await page.evaluate((edgeId) => window.__infralens.cy.getElementById(edgeId).renderedMidpoint(), id);
  const point = await canvasPoint(page, mid.x, mid.y);
  await page.mouse.click(point.x, point.y);
  await settled(page);
}

export const nodeIds = (page) => page.evaluate(() => window.__infralens.cy.nodes().map((n) => n.id()).sort());

export const classesOf = (page, selector = '*') =>
  page.evaluate((sel) => Object.fromEntries(window.__infralens.cy.$(sel).map((e) => [e.id(), e.classes()])), selector);

export const edgesOf = (page) =>
  page.evaluate(() =>
    window.__infralens.cy.edges().map((e) => ({
      id: e.id(),
      source: e.source().id(),
      target: e.target().id(),
      label: e.data('label'),
      edgeIds: e.data('edgeIds'),
      classes: e.classes(),
      visible: e.visible(),
      lineStyle: e.style('line-style'),
      width: e.style('width'),
      color: e.style('line-color'),
      opacity: Number(e.style('opacity')),
      sourceArrow: e.style('source-arrow-shape'),
      targetArrow: e.style('target-arrow-shape'),
    })),
  );

export const texts = (page, selector) => page.locator(selector).allInnerTexts();

export const overlaps = (a, b) => a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2;
export const contains = (outer, inner) => outer.x1 <= inner.x1 && inner.x2 <= outer.x2 && outer.y1 <= inner.y1 && inner.y2 <= outer.y2;

export const buildViewer = ensureBuilt;

export async function closeBrowser() {
  await browser?.close();
  browser = undefined;
}

export const renderedBoxes = (page, selector = 'node') =>
  page.evaluate((sel) => Object.fromEntries(window.__infralens.cy.$(sel).filter((n) => n.visible()).map((n) => [n.id(), n.renderedBoundingBox({ includeLabels: false })])), selector);

const ASSUME = JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Principal: { Service: 'lambda.amazonaws.com' }, Action: 'sts:AssumeRole' }] });
const QUEUE_ARN = 'arn:aws:sqs:ap-northeast-1:111122223333:jobs';

export function workerPlan({ actions = ['sqs:SendMessage', 'sqs:ReceiveMessage'], without = [], extra = [] } = {}) {
  const policy = JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: actions, Resource: QUEUE_ARN }] });
  const fn = reference('aws_lambda_function.worker.arn', 'aws_lambda_function.worker');
  return planDocument(
    toPlan({
      resources: [
        { type: 'aws_iam_role', name: 'worker', values: { name: 'worker', assume_role_policy: ASSUME } },
        { type: 'aws_iam_role_policy', name: 'worker', values: { policy }, expressions: { role: reference('aws_iam_role.worker.id', 'aws_iam_role.worker') } },
        {
          type: 'aws_lambda_function',
          name: 'worker',
          values: { function_name: 'worker', environment: [{ variables: { QUEUE: 'https://sqs.ap-northeast-1.amazonaws.com/111122223333/jobs' } }] },
          expressions: { role: reference('aws_iam_role.worker.arn', 'aws_iam_role.worker'), environment: [{ variables: reference('aws_sqs_queue.jobs.url', 'aws_sqs_queue.jobs') }] },
        },
        { type: 'aws_sqs_queue', name: 'jobs', values: { name: 'jobs', arn: QUEUE_ARN } },
        { type: 'aws_sqs_queue', name: 'left', values: { name: 'left' } },
        { type: 'aws_sqs_queue', name: 'right', values: { name: 'right' } },
        { type: 'aws_dynamodb_table', name: 'events', values: { name: 'events' } },
        {
          type: 'aws_lambda_event_source_mapping',
          name: 'either',
          values: {},
          expressions: { event_source_arn: reference('aws_sqs_queue.left.arn', 'aws_sqs_queue.left', 'aws_sqs_queue.right.arn', 'aws_sqs_queue.right'), function_name: fn },
        },
        { type: 'aws_lambda_event_source_mapping', name: 'stream', values: {}, expressions: { event_source_arn: reference('aws_dynamodb_table.events.stream_arn', 'aws_dynamodb_table.events'), function_name: fn } },
        ...extra,
      ].filter((r) => !without.includes(`${r.type}.${r.name}`)),
    }),
  );
}

export const WORKER = 'aws_lambda_function.worker';
export const JOBS = 'aws_sqs_queue.jobs';

export const leafBoxes = (page) =>
  page.evaluate(() => {
    const { cy } = window.__infralens;
    const origin = cy.container().getBoundingClientRect();
    const overlay = cy.container().querySelector('.overlay').children;
    return Object.fromEntries(
      cy
        .nodes()
        .map((node, i) => [node, overlay[i]])
        .filter(([node]) => !node.isParent() && node.visible())
        .map(([node, caption]) => {
          const icon = node.renderedBoundingBox({ includeLabels: false });
          const range = document.createRange();
          range.selectNodeContents(caption);
          const text = range.getBoundingClientRect();
          return [node.id(), { x1: Math.min(icon.x1, text.left - origin.left), x2: Math.max(icon.x2, text.right - origin.left), y1: Math.min(icon.y1, text.top - origin.top), y2: Math.max(icon.y2, text.bottom - origin.top) }];
        }),
    );
  });
