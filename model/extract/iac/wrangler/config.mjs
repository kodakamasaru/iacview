import { parse as parseToml } from 'smol-toml';

export const CONFIG_FILE = /(?:^|[\\/])wrangler\.(toml|json|jsonc)$/;

function withoutComments(text) {
  let out = '';
  let inString = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (inString) {
      out += c;
      if (c === '\\') {
        out += text[i + 1] ?? '';
        i += 1;
      } else if (c === '"') inString = false;
    } else if (c === '"') {
      inString = true;
      out += c;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i += 1;
      out += '\n';
    } else if (c === '/' && text[i + 1] === '*') {
      i = text.indexOf('*/', i + 2);
      if (i < 0) break;
      i += 1;
    } else out += c;
  }
  return out;
}

const withoutTrailingCommas = (text) => text.replace(/,(\s*[}\]])/g, '$1');

export function parseConfig(path, text) {
  const [, format] = path.match(CONFIG_FILE);
  if (format === 'toml') return parseToml(text);
  return JSON.parse(withoutTrailingCommas(withoutComments(text)));
}

const NOT_INHERITED = new Set([
  'define',
  'vars',
  'durable_objects',
  'kv_namespaces',
  'r2_buckets',
  'analytics',
  'ai_search_namespaces',
  'ai_search',
  'vectorize',
  'services',
  'queues',
  'workflows',
  'tail_consumers',
  'secrets',
  'secrets_store_secrets',
  'flagship',
  'd1_databases',
  'hyperdrive',
  'analytics_engine_datasets',
  'ai',
  'mtls_certificates',
  'dispatch_namespaces',
  'send_email',
  'pipelines',
  'vpc_services',
  'browser',
  'images',
]);

export function workersOf(config) {
  const { env = {}, ...top } = config;
  const inherited = Object.fromEntries(Object.entries(top).filter(([key]) => !NOT_INHERITED.has(key)));
  const named = Object.entries(env).map(([envName, own]) => ({ ...inherited, ...own, name: own?.name ?? `${top.name}-${envName}`, environment: envName }));
  return [top, ...named];
}
