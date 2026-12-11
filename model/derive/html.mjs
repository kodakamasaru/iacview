export const MODEL_SLOT = '<script type="application/json" id="infralens-model"></script>';
export const ICONS_SLOT = '<script type="application/json" id="infralens-icons"></script>';

const NO_NETWORK = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'";

const inScript = (data) => JSON.stringify(data).replaceAll('<', '\\u003c');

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

export function renderHtml(template, model, icons = {}) {
  const used = Object.fromEntries([...new Set(iconNames(model))].filter((name) => icons[name]).map((name) => [name, icons[name]]));
  return fill(fill(template, MODEL_SLOT, model), ICONS_SLOT, used).replace('<head>', () => `<head>\n    <meta http-equiv="Content-Security-Policy" content="${NO_NETWORK}" />`);
}
