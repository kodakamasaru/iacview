#!/usr/bin/env node
// https://github.com/cloudflare/cloudflare-docs/tree/fdfea8bce2d2279c4429b97e8927fe03c7201000/src/icons
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { CLOUDFLARE_ICONS } from '../display/services.mjs';

const ROOT = resolve(new URL('../../..', import.meta.url).pathname);
const iconFile = (name) => join(ROOT, 'clouds/cloudflare/icons', name, `cloudflare-${name}.svg`);
const ORANGE = '#F38020';

// https://github.com/cytoscape/cytoscape.js/blob/master/src/extensions/renderer/canvas/drawing-images.mjs
function inBrandColorAtSizeOfViewBox(svg) {
  const [, w, h] = svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/) ?? [];
  if (!w) throw new Error('viewBox なし');
  const open = svg.indexOf('<svg');
  const end = svg.indexOf('>', open);
  const head = svg.slice(open, end).replace(/\s(?:width|height|color)="[^"]*"/g, '');
  const fill = /\sfill="/.test(head) ? '' : ` fill="${ORANGE}"`;
  const body = svg.slice(end).replaceAll('fill="#000"', `fill="${ORANGE}"`);
  return `${svg.slice(0, open)}${head.replace('<svg', `<svg width="${w}" height="${h}" color="${ORANGE}"${fill}`)}${body}`;
}

const dir = process.argv[2];
if (!dir) {
  process.stderr.write('usage: clouds/cloudflare/scripts/icons.mjs <cloudflare-docs の src/icons>\n');
  process.exit(1);
}
for (const name of CLOUDFLARE_ICONS) {
  mkdirSync(dirname(iconFile(name)), { recursive: true });
  writeFileSync(iconFile(name), inBrandColorAtSizeOfViewBox(readFileSync(join(dir, `${name}.svg`), 'utf8')));
}
process.stdout.write(`${CLOUDFLARE_ICONS.length} 個のアイコンをコピーしました\n`);
