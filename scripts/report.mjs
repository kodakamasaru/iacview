#!/usr/bin/env node
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { gzipSync } from 'node:zlib';
import { ICONS_SLOT, MODEL_SLOT, renderHtml } from '../model/derive/html.mjs';

const ROOT = new URL('..', import.meta.url);
const PAGE_CSS = new URL('report/page.css', import.meta.url);
const PAGE_JS = new URL('report/page.js', import.meta.url);
const COMPARE_JS = new URL('report/compare.js', import.meta.url);
export const PER_FILE_HEADING = '### 確かめていること';
const MARK = { pass: '✅', fail: '❌', skip: '⏭' };
const MISMATCHES = ['changed', 'new'];

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const packed = (value) => gzipSync(JSON.stringify(value), { level: 9 }).toString('base64');
const countsOf = (results) => Object.fromEntries(['pass', 'fail', 'skip'].map((s) => [s, results.filter((r) => r.status === s).length]));

function readScreens(dir) {
  const read = readdirSync(dir)
    .filter((f) => f.startsWith('screens-') && f.endsWith('.json'))
    .map((f) => readJson(join(dir, f)));
  const modes = new Set(read.map((r) => r.mode));
  return { mode: ['compare', 'update'].find((m) => modes.has(m)) ?? 'unchecked', shots: read.flatMap((r) => r.shots) };
}

const filledContent = (html, slot) => {
  const [open] = slot.split('></script>');
  const start = html.indexOf(`${open}>`) + open.length + 1;
  return html.slice(start, html.indexOf('</script>', start));
};

function viewerOf(models) {
  const template = readFileSync(new URL('dist/index.html', ROOT), 'utf8');
  const icons = readJson(new URL('dist/icons.json', ROOT));
  let shell = null;
  const usedIcons = models.map((model) => {
    const html = renderHtml(template, model, icons);
    const [filled, used] = [filledContent(html, MODEL_SLOT), filledContent(html, ICONS_SLOT)];
    const emptied = html.replace(`>${filled}</script>`, '></script>').replace(`>${used}</script>`, '></script>');
    if (shell !== null && emptied !== shell) throw new Error('model ごとにビューアの枠が違う');
    shell = emptied;
    return JSON.parse(used);
  });
  return { shell, slots: { model: MODEL_SLOT, icons: ICONS_SLOT }, models, icons: usedIcons };
}

function withSharedModels(shots) {
  const indexOf = new Map();
  const models = [];
  const screens = shots.map(({ model, ...shot }) => {
    const key = JSON.stringify(model);
    if (!indexOf.has(key)) {
      indexOf.set(key, models.length);
      models.push(model);
    }
    return { ...shot, model: indexOf.get(key) };
  });
  return { screens, models };
}

const escapeMd = (text) => String(text).replaceAll('<', '&lt;').replaceAll('|', '\\|');

function screensMarkdown(mode, screens) {
  if (!screens.length) return [];
  const heading = ['### 画面（golden との比較）', ''];
  if (mode === 'unchecked') return [...heading, `golden と比べていない（npm run golden か CI で比べる）。撮った画面は ${screens.length} 枚。`, ''];
  if (mode === 'update') return [...heading, `golden を書き直した（${screens.length} 枚）。`, ''];
  const mismatched = screens.filter((s) => MISMATCHES.includes(s.status));
  if (!mismatched.length) return [...heading, `${screens.length} 枚すべてが golden と同じ。`, ''];
  return [
    ...heading,
    `golden と違う画面が ${mismatched.length} 枚ある（全 ${screens.length} 枚）。見た目を変えたなら npm run golden -- --update で golden を書き直してコミットする。`,
    '',
    '| シナリオ | 画面 | 違い |',
    '|---|---|---|',
    ...mismatched.map((s) => `| ${escapeMd(s.scenario)} | ${escapeMd(s.caption)}（\`${s.name}\`） | ${s.status === 'new' ? 'golden が無い' : `${s.changed.toLocaleString()} ピクセル`} |`),
    '',
  ];
}

function markdownOf({ results, mode, screens }) {
  const counts = countsOf(results);
  const lines = ['## テスト結果', '', `${MARK.pass} 成功 ${counts.pass} 件　${MARK.fail} 失敗 ${counts.fail} 件　${MARK.skip} skip ${counts.skip} 件`, ''];
  const failed = results.filter((r) => r.status === 'fail');
  if (failed.length) lines.push('### 失敗したテスト', '', ...failed.flatMap((r) => [`- ${MARK.fail} \`${r.file}\` ${escapeMd(r.name)}`, `  - ${escapeMd(r.error ?? '')}`]), '');
  lines.push(...screensMarkdown(mode, screens), `${PER_FILE_HEADING}（ファイルごと）`, '');
  for (const [file, tests] of [...Map.groupBy(results, (r) => r.file)].sort(([a], [b]) => a.localeCompare(b))) {
    const worst = tests.some((r) => r.status === 'fail') ? 'fail' : tests.some((r) => r.status === 'skip') ? 'skip' : 'pass';
    lines.push(`<details><summary>${MARK[worst]} ${escapeMd(file)}（${tests.length} 件）</summary>`, '', ...tests.map((r) => `- ${MARK[r.status]} ${escapeMd(r.name)}`), '', '</details>', '');
  }
  return `${lines.join('\n')}\n`;
}

const inlineScript = (url) => readFileSync(url, 'utf8').replaceAll('</script', '<\\/script');

function buildReport({ results, mode, shots, sha, createdAt = new Date().toISOString() }) {
  const { screens, models } = withSharedModels(shots);
  const meta = { sha, mode, createdAt: createdAt.replace('T', ' ').slice(0, 16) };
  const forPage = { meta, results, screens, viewer: models.length ? viewerOf(models) : null };
  const html = `<!DOCTYPE html>
<html lang="ja">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>infralens テストレポート</title>
<style>${readFileSync(PAGE_CSS, 'utf8')}</style>
<main><p>読み込み中…</p></main>
<script type="application/gzip+base64" id="report-data">${packed(forPage)}</script>
<script>${inlineScript(COMPARE_JS)}</script>
<script type="module">${inlineScript(PAGE_JS)}</script>
</html>
`;
  return { html, markdown: markdownOf({ results, mode, screens }) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { data: { type: 'string' }, out: { type: 'string' }, sha: { type: 'string' } } });
  if (!values.data || !values.out) throw new Error('使い方: report.mjs --data <dir> --out <dir> [--sha <sha>]');
  const { mode, shots } = readScreens(values.data);
  const { html, markdown } = buildReport({ results: readJson(join(values.data, 'results.json')).results, mode, shots, sha: values.sha });
  mkdirSync(values.out, { recursive: true });
  writeFileSync(join(values.out, 'index.html'), html);
  writeFileSync(join(values.out, 'test-report.md'), markdown);
  console.log(`${join(values.out, 'index.html')}（${(html.length / 1024 / 1024).toFixed(1)} MB）`);
}
