import { relative } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const MARK = { pass: '✅', fail: '❌', skip: '⏭' };

const statusOf = (event) => (event.type === 'test:fail' ? 'fail' : event.data.skip !== undefined ? 'skip' : 'pass');
const SHOWN_LENGTH = 300;
const shown = (value) => {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return text.length > SHOWN_LENGTH ? `${text.slice(0, SHOWN_LENGTH)}…` : text;
};
function reasonOf(error) {
  const cause = error?.cause ?? error;
  const message = String(cause?.message ?? cause ?? '').split('\n').find((line) => line.trim()) ?? '';
  return 'expected' in (cause ?? {}) ? `${message} 実際: \`${shown(cause.actual)}\` 期待: \`${shown(cause.expected)}\`` : message;
}
const escape = (text) => text.replaceAll('<', '&lt;').replaceAll('|', '\\|');

export default async function* testReport(source) {
  const results = [];
  for await (const event of source) {
    if ((event.type === 'test:pass' || event.type === 'test:fail') && event.data.nesting === 0 && event.data.details?.type !== 'suite') {
      results.push({ file: event.data.file ? relative(ROOT, event.data.file) : '', name: event.data.name, status: statusOf(event), error: reasonOf(event.data.details?.error) });
    }
  }
  const count = (status) => results.filter((r) => r.status === status).length;
  const failed = results.filter((r) => r.status === 'fail');
  const files = Map.groupBy(results, (r) => r.file);
  yield '## テスト結果\n\n';
  yield `${MARK.pass} 成功 ${count('pass')} 件　${MARK.fail} 失敗 ${count('fail')} 件　${MARK.skip} skip ${count('skip')} 件\n\n`;
  if (failed.length) {
    yield '### 失敗したテスト\n\n';
    for (const r of failed) yield `- ${MARK.fail} \`${r.file}\` ${escape(r.name)}\n  - ${escape(r.error)}\n`;
    yield '\n';
  }
  yield '### 確かめていること（ファイルごと）\n\n';
  for (const [file, tests] of [...files].sort(([a], [b]) => a.localeCompare(b))) {
    const worst = tests.some((t) => t.status === 'fail') ? 'fail' : tests.some((t) => t.status === 'skip') ? 'skip' : 'pass';
    yield `<details><summary>${MARK[worst]} ${escape(file)}（${tests.length} 件）</summary>\n\n`;
    for (const t of tests) yield `- ${MARK[t.status]} ${escape(t.name)}\n`;
    yield '\n</details>\n\n';
  }
}
