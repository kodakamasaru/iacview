import { relative } from 'node:path';

const ROOT = new URL('../..', import.meta.url).pathname;

const statusOf = (event) => (event.type === 'test:fail' ? 'fail' : event.data.skip !== undefined ? 'skip' : 'pass');
const SHOWN_LENGTH = 300;
const shown = (value) => {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return text.length > SHOWN_LENGTH ? `${text.slice(0, SHOWN_LENGTH)}…` : text;
};
function reasonOf(error) {
  if (!error) return '';
  const cause = error.cause ?? error;
  const message = String(cause?.message ?? cause ?? '').split('\n').find((line) => line.trim()) ?? '';
  return 'expected' in (cause ?? {}) ? `${message} 実際: ${shown(cause.actual)} 期待: ${shown(cause.expected)}` : message;
}

export default async function* testResults(source) {
  const results = [];
  for await (const event of source) {
    if ((event.type === 'test:pass' || event.type === 'test:fail') && event.data.nesting === 0 && event.data.details?.type !== 'suite') {
      const status = statusOf(event);
      results.push({ file: event.data.file ? relative(ROOT, event.data.file) : '', name: event.data.name, status, ...(status === 'fail' ? { error: reasonOf(event.data.details?.error) } : {}) });
    }
  }
  yield `${JSON.stringify({ results })}\n`;
}
