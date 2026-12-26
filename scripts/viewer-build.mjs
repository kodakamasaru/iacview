import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = new URL('../', import.meta.url).pathname;
const DIST = join(ROOT, 'dist');
const BUILT = join(DIST, 'index.html');
const CONFIG = 'viewer/vite.config.js';
const cloudIcons = readdirSync(join(ROOT, 'clouds')).map((cloud) => `clouds/${cloud}/icons`).filter((path) => existsSync(join(ROOT, path)));
const SOURCES = ['viewer/icons', 'viewer/index.html', 'viewer/public', 'viewer/src', CONFIG, ...cloudIcons];
const STAGING = join(ROOT, 'node_modules/.cache');

function* files(path) {
  if (!statSync(path).isDirectory()) {
    yield path;
    return;
  }
  for (const entry of readdirSync(path)) yield* files(join(path, entry));
}

const newestSource = () => Math.max(...SOURCES.flatMap((path) => [...files(join(ROOT, path))].map((file) => statSync(file).mtimeMs)));

const isFresh = () => (statSync(BUILT, { throwIfNoEntry: false })?.mtimeMs ?? 0) >= newestSource();

function publish(staged) {
  for (const file of files(staged)) {
    const target = join(DIST, relative(staged, file));
    mkdirSync(join(target, '..'), { recursive: true });
    renameSync(file, target);
  }
}

export function ensureViewerBuilt() {
  if (isFresh()) return;
  mkdirSync(STAGING, { recursive: true });
  const staged = mkdtempSync(join(STAGING, 'iacview-viewer-'));
  try {
    const result = spawnSync(join(ROOT, 'node_modules/.bin/vite'), ['build', '--config', CONFIG, '--logLevel', 'error', '--outDir', staged, '--emptyOutDir'], { cwd: ROOT, encoding: 'utf8' });
    if (result.status !== 0) throw new Error(`vite build: ${result.stderr}`);
    publish(staged);
  } finally {
    rmSync(staged, { recursive: true, force: true });
  }
}
