import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { toPlan } from '../intermediate.mjs';
import { CONFIG_FILE, parseConfig, workersOf } from './config.mjs';
import { pagesResources, toResources, withoutDuplicateReads } from './resources.mjs';

const SKIPPED = new Set(['node_modules', 'dist', 'build']);

function* configFiles(dir) {
  for (const entry of readdirSync(dir).toSorted()) {
    if (entry.startsWith('.') || SKIPPED.has(entry)) continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) yield* configFiles(path);
    else if (CONFIG_FILE.test(entry)) yield path;
  }
}

const preferred = (paths) => [...Map.groupBy(paths, (p) => p.replace(CONFIG_FILE, '')).values()].map((same) => same.find((p) => /\.jsonc?$/.test(p)) ?? same[0]);

function readConfig(path, text) {
  try {
    return parseConfig(path, text);
  } catch (error) {
    throw new Error(`${path}: 読めない Wrangler の設定（${error.message.split('\n')[0]}）`);
  }
}

export const wrangler = Object.freeze({
  id: 'wrangler',
  detect: ({ path, isDirectory }) => (isDirectory ? configFiles(path).next().done === false : CONFIG_FILE.test(path)),
  read({ path, text, isDirectory }) {
    const files = isDirectory ? preferred([...configFiles(path)]) : [path];
    const configs = files.map((file) => readConfig(isDirectory ? relative(path, file) : file, isDirectory ? readFileSync(file, 'utf8') : text));
    const isPages = (config) => typeof config.pages_build_output_dir === 'string';
    const resources = [...toResources(configs.filter((c) => !isPages(c)).flatMap(workersOf)), ...configs.filter(isPages).flatMap(pagesResources)];
    return { plan: toPlan({ resources: withoutDuplicateReads(resources), generatedFrom: 'wrangler' }), sources: {}, unreadModules: [] };
  },
});
