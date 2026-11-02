// モデルを、ビルド済みのビューア（dist/index.html）に埋め込んで 1 ファイルの HTML にする。
// ビューアの JS と CSS はビルドのときに埋め込み済み（vite.config.js）。アイコンはこのモデルが使うものだけを入れる。
export const MODEL_SLOT = '<script type="application/json" id="infralens-model"></script>';
export const ICONS_SLOT = '<script type="application/json" id="infralens-icons"></script>';

// HTML は人に渡すものなので、ブラウザの側でも外への通信を止める
const NO_NETWORK = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'";

/** リソースの名前や値に </script> が書かれていても、script 要素を閉じさせない */
const inScript = (data) => JSON.stringify(data).replaceAll('<', '\\u003c');

/** モデルのどこかの icon に書かれた名前 */
function iconNames(value) {
  if (Array.isArray(value)) return value.flatMap(iconNames);
  if (value == null || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([k, v]) => (k === 'icon' && typeof v === 'string' ? [v] : iconNames(v)));
}

function fill(html, slot, data) {
  const at = html.indexOf(slot);
  if (at < 0) throw new Error('ビューアに埋め込み先なし');
  const [open, close] = slot.split('></script>');
  return `${html.slice(0, at)}${open}>${inScript(data)}</script${close}>${html.slice(at + slot.length)}`;
}

/**
 * @param {string} template ビルド済みのビューア
 * @param {object} model
 * @param {Record<string, string>} [icons] アイコンの名前 → data URI
 * @returns {string}
 */
export function renderHtml(template, model, icons = {}) {
  const used = Object.fromEntries([...new Set(iconNames(model))].filter((name) => icons[name]).map((name) => [name, icons[name]]));
  return fill(fill(template, MODEL_SLOT, model), ICONS_SLOT, used).replace('<head>', () => `<head>\n    <meta http-equiv="Content-Security-Policy" content="${NO_NETWORK}" />`);
}
