import { globSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { defineConfig } from 'vite';

const ICONS = ['clouds/*/icons/*/*.svg', 'viewer/icons/*.svg'];
const ICON_NOTICE = 'viewer/icons/NOTICE.md';
const LICENSED = ['cytoscape/LICENSE', 'cytoscape-elk/LICENSE', 'elkjs/LICENSE.md'];

// https://github.com/cytoscape/cytoscape.js/blob/master/documentation/md/style.md
const CYTOSCAPE_SVG_HEADER = '<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE svg>';
const svgDataUriForCytoscape = (svg) => `data:image/svg+xml;utf8,${encodeURIComponent(CYTOSCAPE_SVG_HEADER + svg.replace(/^<\?xml[^>]*\?>\s*/, ''))}`;

const iconFiles = () => new Map(globSync(ICONS).map((path) => [basename(path), path]).toSorted(([a], [b]) => (a < b ? -1 : 1)));

function iconsJson() {
  return JSON.stringify(Object.fromEntries([...iconFiles()].map(([name, path]) => [name.slice(0, -'.svg'.length), svgDataUriForCytoscape(readFileSync(path, 'utf8'))])));
}

function notices() {
  const licenses = LICENSED.map((f) => `---- ${f.split('/')[0]} ----\n${readFileSync(join('node_modules', f), 'utf8')}`);
  return [`---- Icons ----\n${readFileSync(ICON_NOTICE, 'utf8')}`, ...licenses].join('\n');
}

// https://html.spec.whatwg.org/multipage/scripting.html#restrictions-for-contents-of-script-elements
const escapeForScriptElement = (js) => js.replaceAll('</script', '<\\/script').replaceAll('<!--', '<\\!--');

function iconsBesidePage() {
  return {
    name: 'iacview-icons',
    configureServer(server) {
      server.middlewares.use('/icons', (request, response, next) => {
        const path = iconFiles().get(basename(request.url.split('?')[0]));
        if (!path) return next();
        response.setHeader('Content-Type', 'image/svg+xml');
        return response.end(readFileSync(path));
      });
    },
    generateBundle() {
      for (const [name, path] of [...iconFiles(), [basename(ICON_NOTICE), ICON_NOTICE]]) this.emitFile({ type: 'asset', fileName: `icons/${name}`, source: readFileSync(path) });
    },
  };
}

function singleFile() {
  return {
    name: 'iacview-single-file',
    apply: 'build',
    enforce: 'post',
    generateBundle(_, bundle) {
      const entries = Object.entries(bundle).filter(([, file]) => file.fileName.startsWith('assets/'));
      const js = entries.filter(([, file]) => file.type === 'chunk').map(([, file]) => file.code).join('\n');
      const css = entries.filter(([, file]) => file.type === 'asset').map(([, file]) => file.source).join('\n');
      const page = bundle['index.html'];
      const text = notices();
      const html = String(page.source)
        .replace(/\s*<link[^>]*href="https?:[^>]*>/g, '')
        .replace(/\s*<script type="module"[^>]*><\/script>/, '')
        .replace(/\s*<link rel="stylesheet"[^>]*>/, () => `\n    <style>${css}</style>`)
        .replace('</body>', () => `  <script type="module">${escapeForScriptElement(js)}</script>\n  </body>`);
      page.source = `${html.trimEnd()}\n<!--\n${text.replaceAll('-->', '- ->')}\n-->\n`;
      entries.forEach(([name]) => delete bundle[name]);
      this.emitFile({ type: 'asset', fileName: 'THIRD_PARTY_NOTICES.txt', source: text });
      this.emitFile({ type: 'asset', fileName: 'icons.json', source: iconsJson() });
    },
  };
}

export default defineConfig({
  root: 'viewer',
  base: './',
  build: { outDir: '../dist', emptyOutDir: true, modulePreload: { polyfill: false } },
  server: { port: 5178, strictPort: true },
  preview: { port: 5178, strictPort: true },
  plugins: [iconsBesidePage(), singleFile()],
});
