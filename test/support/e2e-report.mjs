import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DIR = process.env.INFRALENS_E2E_REPORT;
const entries = [];

export const reporting = Boolean(DIR);
export const REPORT_SCALE = 2;

const escape = (text) => String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

const MARGIN = 24;

const drawnArea = (page) =>
  page.evaluate((margin) => {
    const { cy } = window.__infralens;
    const drawn = cy.elements(':visible');
    if (drawn.empty()) return null;
    const box = drawn.renderedBoundingBox();
    const origin = cy.container().getBoundingClientRect();
    const x = Math.max(0, origin.left + box.x1 - margin);
    const y = Math.max(0, origin.top + box.y1 - margin);
    return { x, y, width: Math.min(window.innerWidth - x, box.w + margin * 2), height: Math.min(window.innerHeight - y, box.h + margin * 2) };
  }, MARGIN);

export async function saveExample({ name, html, page, shots, checks }) {
  const slug = name.replaceAll('/', '__');
  mkdirSync(join(DIR, slug), { recursive: true });
  copyFileSync(html, join(DIR, slug, 'diagram.html'));
  const images = [];
  for (const [label, show] of shots) {
    await show(page);
    const clip = await drawnArea(page);
    if (!clip) {
      images.push({ label });
      continue;
    }
    const file = `${images.length + 1}.png`;
    await page.screenshot({ path: join(DIR, slug, file), clip });
    images.push({ label, file: `${slug}/${file}`, width: Math.round(clip.width) });
  }
  entries.push({ name, slug, images, checks });
}

const checkList = (checks) => checks.map(({ view, spec, ok }) => `<li class="${ok ? 'ok' : 'ng'}">${ok ? '✅' : '❌'} <code>${escape(view)}</code> ${escape(spec)}</li>`).join('');

const figure = ({ label, file, width }) => (file ? `<figure><a href="${file}"><img src="${file}" width="${width}" alt="${escape(label)}" loading="lazy"></a><figcaption>${escape(label)}</figcaption></figure>` : `<figure class="none"><p>描くものなし</p><figcaption>${escape(label)}</figcaption></figure>`);

const section = ({ name, slug, images, checks }) => `
<section>
  <h2>${checks.every((c) => c.ok) ? '✅' : '❌'} ${escape(name)}</h2>
  <p><a href="${slug}/diagram.html">CLI が書いた図を開く</a>　正解の確認 ${checks.filter((c) => c.ok).length} / ${checks.length}</p>
  <div class="shots">${images.map(figure).join('')}</div>
  <details><summary>確かめた線とノード</summary><ul>${checkList(checks)}</ul></details>
</section>`;

export function writeReport() {
  if (!DIR || !entries.length) return;
  const style = 'body{font-family:system-ui,sans-serif;margin:24px;color:#222}section{border-top:1px solid #ddd;padding:12px 0}.shots{display:flex;gap:12px;flex-wrap:wrap}figure{margin:0;max-width:32%}img{max-width:100%;height:auto;border:1px solid #ccc}.none p{border:1px dashed #ccc;color:#888;padding:24px;text-align:center}li.ng{color:#b00}code{background:#f3f3f3;padding:0 4px}';
  writeFileSync(join(DIR, 'index.html'), `<!DOCTYPE html><html lang="ja"><meta charset="utf-8"><title>infralens 実例の E2E</title><style>${style}</style><h1>実例の E2E（${entries.length} スタック）</h1><p>公開リポジトリの Terraform を CLI に通して書いた図と、その中で確かめた線・ノード。図の HTML はそのままブラウザで開ける。</p>${entries.toSorted((a, b) => a.name.localeCompare(b.name)).map(section).join('')}</html>\n`);
}
