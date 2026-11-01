// ノードのアイコン。どのファイルを使うかは表示器が決める（model/derive/display.mjs）
const BASE = import.meta.env?.BASE_URL ?? './';

export function iconOf(node) {
  return node.icon ? `${BASE}icons/${node.icon}.svg` : null;
}
