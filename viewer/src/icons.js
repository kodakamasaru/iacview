// ノードのアイコン。どのファイルを使うかは表示器が決める（model/derive/display.mjs）
import { embedded } from './embedded.js';

const BASE = import.meta.env?.BASE_URL ?? './';
const EMBEDDED = embedded('infralens-icons') ?? {};

export function iconOf(node) {
  if (!node.icon) return null;
  return EMBEDDED[node.icon] ?? `${BASE}icons/${node.icon}.svg`;
}
