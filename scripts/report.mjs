#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { gunzipSync, gzipSync } from 'node:zlib';
import { ICONS_SLOT, MODEL_SLOT, renderHtml } from '../model/derive/html.mjs';
import { launchChromium } from './chromium.mjs';

const ROOT = new URL('..', import.meta.url);
const PAGE_CSS = new URL('report/page.css', import.meta.url);
const PAGE_JS = new URL('report/page.js', import.meta.url);
const COMPARE_JS = new URL('report/compare.js', import.meta.url);
const DATA_ID = 'report-data';
const DATA_TAG = new RegExp(`<script type="application/gzip\\+base64" id="${DATA_ID}">([^<]*)</script>`);
export const PER_FILE_HEADING = '### 確かめていること';
const MARK = { pass: '✅', fail: '❌', skip: '⏭' };

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const packed = (value) => gzipSync(JSON.stringify(value), { level: 9 }).toString('base64');

function readBaseline(path) {
  const found = readFileSync(path, 'utf8').match(DATA_TAG);
  if (!found) return null;
  return JSON.parse(gunzipSync(Buffer.from(found[1], 'base64')).toString('utf8')).head;
}

const countsOf = (results) => Object.fromEntries(['pass', 'fail', 'skip'].map((s) => [s, results.filter((r) => r.status === s).length]));
const testKey = (r) => `${r.file}\u0000${r.name}`;

function testChanges(results, baseResults) {
  if (!baseResults) return { counts: countsOf(results), added: [], removed: [], failing: [], fixed: [] };
  const before = new Map(baseResults.map((r) => [testKey(r), r]));
  const now = new Set(results.map(testKey));
  return {
    counts: countsOf(results),
    baseCounts: countsOf(baseResults),
    added: results.filter((r) => !before.has(testKey(r))),
    removed: baseResults.filter((r) => !now.has(testKey(r))),
    failing: results.filter((r) => r.status === 'fail' && before.has(testKey(r)) && before.get(testKey(r)).status !== 'fail'),
    fixed: results.filter((r) => r.status === 'pass' && before.get(testKey(r))?.status === 'fail'),
  };
}

const byId = (items) => new Map(items.map((x) => [x.id, x]));
const setChange = (now, before) => {
  const [a, b] = [byId(now), byId(before)];
  return { added: now.filter((x) => !b.has(x.id)), removed: before.filter((x) => !a.has(x.id)) };
};
const checkKey = (c) => `${c.view}\u0000${c.spec}`;

function viewChange(view, baseView) {
  if (!baseView) return { changed: true, isNew: true, nodes: { added: view.nodes, removed: [] }, edges: { added: view.edges, removed: [] }, before: null };
  const nodes = setChange(view.nodes, baseView.nodes);
  const edges = setChange(view.edges, baseView.edges);
  const changed = view.png !== baseView.png || [nodes, edges].some((c) => c.added.length || c.removed.length);
  return { changed, nodes, edges, before: changed ? { png: baseView.png, width: baseView.width, at: baseView.at } : null };
}

function stackChange(stack, baseStack) {
  const baseViews = new Map((baseStack?.views ?? []).map((v) => [v.label, v]));
  const views = Object.fromEntries(stack.views.map((v) => [v.label, viewChange(v, baseViews.get(v.label))]));
  const baseChecks = new Map((baseStack?.checks ?? []).map((c) => [checkKey(c), c.ok]));
  const checks = {
    broken: stack.checks.filter((c) => !c.ok && baseChecks.get(checkKey(c)) === true),
    fixed: stack.checks.filter((c) => c.ok && baseChecks.get(checkKey(c)) === false),
  };
  const status = !baseStack ? 'added' : Object.values(views).some((v) => v.changed) ? 'changed' : 'same';
  return { status, views, checks };
}

function stackChanges(stacks, baseStacks) {
  if (!baseStacks) return { stacks: Object.fromEntries(stacks.map((s) => [s.name, { status: 'same', views: {}, checks: { broken: [], fixed: [] } }])), removedStacks: [] };
  const base = new Map(baseStacks.map((s) => [s.name, s]));
  const names = new Set(stacks.map((s) => s.name));
  return {
    stacks: Object.fromEntries(stacks.map((s) => [s.name, stackChange(s, base.get(s.name))])),
    removedStacks: baseStacks.filter((s) => !names.has(s.name)).map((s) => s.name),
  };
}

const filledContent = (html, slot) => {
  const [open] = slot.split('></script>');
  const start = html.indexOf(`${open}>`) + open.length + 1;
  return html.slice(start, html.indexOf('</script>', start));
};

function viewerOf(stacks) {
  const template = readFileSync(new URL('dist/index.html', ROOT), 'utf8');
  const icons = readJson(new URL('dist/icons.json', ROOT));
  let shell = null;
  const iconsOf = {};
  for (const stack of stacks) {
    const html = renderHtml(template, stack.model, icons);
    const [model, used] = [filledContent(html, MODEL_SLOT), filledContent(html, ICONS_SLOT)];
    const emptied = html.replace(`>${model}</script>`, '></script>').replace(`>${used}</script>`, '></script>');
    if (shell !== null && emptied !== shell) throw new Error('実例ごとにビューアの枠が違う');
    shell = emptied;
    iconsOf[stack.name] = JSON.parse(used);
  }
  return { shell, slots: { model: MODEL_SLOT, icons: ICONS_SLOT }, icons: iconsOf };
}

const escapeMd = (text) => String(text).replaceAll('<', '&lt;').replaceAll('|', '\\|');
const signed = (now, before) => (before === undefined || now === before ? '' : `（${now > before ? '+' : '−'}${Math.abs(now - before)}）`);
const plusMinus = ({ added, removed }) => (added.length || removed.length ? `+${added.length} −${removed.length}` : '—');

function markdownOf({ head, changes, meta }) {
  const t = changes.tests;
  const lines = ['## テスト結果', '', `${MARK.pass} 成功 ${t.counts.pass} 件${signed(t.counts.pass, t.baseCounts?.pass)}　${MARK.fail} 失敗 ${t.counts.fail} 件${signed(t.counts.fail, t.baseCounts?.fail)}　${MARK.skip} skip ${t.counts.skip} 件${signed(t.counts.skip, t.baseCounts?.skip)}`, ''];
  const failed = head.results.filter((r) => r.status === 'fail');
  if (failed.length) lines.push('### 失敗したテスト', '', ...failed.flatMap((r) => [`- ${MARK.fail} \`${r.file}\` ${escapeMd(r.name)}`, `  - ${escapeMd(r.error ?? '')}`]), '');
  if (!changes.hasBase) {
    lines.push('比べる前のレポートが無いので、変化は出していない。', '');
  } else {
    lines.push(`${meta.base.label}（${meta.base.sha?.slice(0, 7) ?? '前のレポート'}）と比べた変化`, '');
    const groups = [
      ['新しく失敗', t.failing],
      ['直った', t.fixed],
      ['追加', t.added],
      ['削除', t.removed],
    ].filter(([, items]) => items.length);
    lines.push('### 変わったテスト', '');
    if (!groups.length) lines.push('テストの増減と、成否の変化は無い。', '');
    for (const [title, items] of groups) lines.push(`<details><summary>${title} ${items.length} 件</summary>`, '', ...items.map((r) => `- \`${r.file}\` ${escapeMd(r.name)}`), '', '</details>', '');
    const rows = head.stacks.flatMap((s) => s.views.filter((v) => changes.stacks[s.name].views[v.label]?.changed).map((v) => [s, v, changes.stacks[s.name].views[v.label]]));
    lines.push('### 見た目が変わった図', '');
    if (!rows.length) lines.push('見た目の変わった図は無い。', '');
    else lines.push('| 実例 | 視点 | ノード | 線 |', '|---|---|---|---|', ...rows.map(([s, v, c]) => `| ${escapeMd(s.name)}${c.isNew ? '（新規）' : ''} | ${v.label} | ${plusMinus(c.nodes)} | ${plusMinus(c.edges)} |`), '', '— は増減なし（配置か描き方だけが変わった）', '');
    if (changes.removedStacks.length) lines.push(`消えた実例: ${changes.removedStacks.map(escapeMd).join('、')}`, '');
  }
  const brokenChecks = head.stacks.flatMap((s) => s.checks.filter((c) => !c.ok).map((c) => `- ${MARK.fail} ${escapeMd(s.name)} \`${c.view}\` ${escapeMd(c.spec)}`));
  if (brokenChecks.length) lines.push('### 実例の正解の確認で失敗したもの', '', ...brokenChecks, '');
  lines.push(`${PER_FILE_HEADING}（ファイルごと）`, '');
  for (const [file, tests] of [...Map.groupBy(head.results, (r) => r.file)].sort(([a], [b]) => a.localeCompare(b))) {
    const worst = tests.some((r) => r.status === 'fail') ? 'fail' : tests.some((r) => r.status === 'skip') ? 'skip' : 'pass';
    lines.push(`<details><summary>${MARK[worst]} ${escapeMd(file)}（${tests.length} 件）</summary>`, '', ...tests.map((r) => `- ${MARK[r.status]} ${escapeMd(r.name)}`), '', '</details>', '');
  }
  return `${lines.join('\n')}\n`;
}

const onlyPixelsDiffer = (change) => change.changed && change.before?.png && ![change.nodes, change.edges].some((c) => c.added.length || c.removed.length);

async function withoutInvisibleChanges(stacks, changes) {
  const candidates = stacks.flatMap((s) => s.views.map((v) => ({ stack: s.name, view: v, change: changes.stacks[s.name].views[v.label] }))).filter(({ view, change }) => change && view.png && onlyPixelsDiffer(change));
  if (!candidates.length) return;
  const browser = await launchChromium();
  try {
    const page = await browser.newPage();
    await page.addScriptTag({ content: readFileSync(COMPARE_JS, 'utf8') });
    for (const { stack, view, change } of candidates) {
      const visible = await page.evaluate(async ([before, after]) => (await compareShots(before, after)).changed, [change.before, view]);
      if (visible) continue;
      change.changed = false;
      change.before = null;
      const stackChange = changes.stacks[stack];
      if (stackChange.status === 'changed' && !Object.values(stackChange.views).some((v) => v.changed)) stackChange.status = 'same';
    }
  } finally {
    await browser.close();
  }
}

async function buildReport({ results, stacks, baseline, sha, baseSha, baseLabel = 'main', createdAt = new Date().toISOString() }) {
  const head = { results, stacks: stacks.map(({ model, ...rest }) => rest) };
  const changes = { hasBase: Boolean(baseline), tests: testChanges(results, baseline?.results), ...stackChanges(stacks, baseline?.stacks) };
  await withoutInvisibleChanges(stacks, changes);
  const meta = { sha, base: baseline ? { sha: baseSha, label: baseLabel } : null, createdAt: createdAt.replace('T', ' ').slice(0, 16) };
  const forPage = { meta, changes, head: { ...head, stacks }, viewer: stacks.length ? viewerOf(stacks) : null };
  const html = `<!DOCTYPE html>
<html lang="ja">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>infralens テストレポート</title>
<style>${readFileSync(PAGE_CSS, 'utf8')}</style>
<main><p>読み込み中…</p></main>
<script type="application/gzip+base64" id="${DATA_ID}">${packed(forPage)}</script>
<script>${readFileSync(COMPARE_JS, 'utf8').replaceAll('</script', '<\\/script')}</script>
<script type="module">${readFileSync(PAGE_JS, 'utf8').replaceAll('</script', '<\\/script')}</script>
</html>
`;
  return { html, markdown: markdownOf({ head, changes, meta }) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { data: { type: 'string' }, out: { type: 'string' }, baseline: { type: 'string' }, sha: { type: 'string' }, 'base-sha': { type: 'string' }, 'base-label': { type: 'string' } } });
  if (!values.data || !values.out) throw new Error('使い方: report.mjs --data <dir> --out <dir> [--baseline <前の index.html>] [--sha <sha>] [--base-sha <sha>] [--base-label <名前>]');
  const e2ePath = join(values.data, 'e2e.json');
  const baseline = values.baseline ? readBaseline(values.baseline) : null;
  if (values.baseline && !baseline) console.error(`${values.baseline}: 比べるデータが無い（古い形のレポート）。変化は出さない`);
  const { html, markdown } = await buildReport({
    results: readJson(join(values.data, 'results.json')).results,
    stacks: existsSync(e2ePath) ? readJson(e2ePath).stacks : [],
    baseline,
    sha: values.sha,
    baseSha: values['base-sha'],
    baseLabel: values['base-label'],
  });
  mkdirSync(values.out, { recursive: true });
  writeFileSync(join(values.out, 'index.html'), html);
  writeFileSync(join(values.out, 'test-report.md'), markdown);
  console.log(`${join(values.out, 'index.html')}（${(html.length / 1024 / 1024).toFixed(1)} MB）`);
}
