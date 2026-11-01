// 表示器: ノードの見せ方（段・アイコン・配管）を決める。クラウド固有の表は aws/ などに分ける。
import { AWS_DISPLAY, principalIcon, shortType } from './aws/display.mjs';

export { AWS_INDEX_FACETS as INDEX_FACETS, serviceName } from './aws/display.mjs';

// リソースではないノード（枠、インターネット、権限の行き先など）
const GENERIC_DISPLAY = Object.freeze({
  account: { icon: 'account' },
  region: { icon: 'region' },
  'public-subnet': { icon: 'public-subnet' },
  'private-subnet': { icon: 'private-subnet' },
  subnet: { icon: 'private-subnet' },
  internet: { icon: 'internet', stage: 'entry' },
  'managed-policy': { icon: 'iam-permissions' },
  wildcard: { icon: 'iam-permissions' },
  'all-scope': { icon: 'iam-permissions' },
});

const DISPLAY = Object.freeze({ ...GENERIC_DISPLAY, ...AWS_DISPLAY });

const STAGE_OF_CATEGORY = Object.freeze({ network: 'entry', messaging: 'trigger', compute: 'compute', database: 'storage', storage: 'storage', security: 'support' });

// 索引の機能。どこから見るかの順
export const INDEX_SECTIONS = Object.freeze([
  { key: 'entry', label: '入口' },
  { key: 'messaging', label: '起動・連携' },
  { key: 'compute', label: '処理' },
  { key: 'data', label: 'データ' },
  { key: 'network', label: 'ネットワーク' },
  { key: 'security', label: 'セキュリティ' },
  { key: 'delivery', label: 'デプロイ' },
  { key: 'other', label: 'その他' },
]);

// 同じ種類は同じ機能に入れるので、種類の表 → 役割 → カテゴリの順に決める
const SECTION_OF_CATEGORY = Object.freeze({ messaging: 'messaging', compute: 'compute', database: 'data', storage: 'data', network: 'network', security: 'security' });

/** 種類の行。無ければ種類の頭（aws_lb.gateway → aws_lb）の行 */
const rowOf = (type) => DISPLAY[type] ?? DISPLAY[type?.split('.')[0]] ?? {};

/** 段。種類の表 → カテゴリ → 支援 の順に決める */
export function stageOf(type, category) {
  return rowOf(type).stage ?? STAGE_OF_CATEGORY[category] ?? 'support';
}

/** 図に無いリソースの種類の呼び方 */
export const typeLabel = (type) => rowOf(type).kind ?? shortType(type);

/** 表に無い種類でも図は出す */
export function resourceDisplay(resource) {
  const type = resource.variant ? `${resource.type}.${resource.variant}` : resource.type;
  const { kind = resource.type, category = 'external' } = rowOf(type);
  return { type, kind, category };
}

/** @param {{ type?: string, category?: string, name?: string }} node */
export function withDisplay(node) {
  const icon = node.type === 'principal' ? principalIcon(node.name) : DISPLAY[node.type]?.icon ?? null;
  const row = rowOf(node.type);
  const section = row.section ?? (node.role === 'entry' ? 'entry' : SECTION_OF_CATEGORY[node.category] ?? 'other');
  return { ...node, stage: stageOf(node.type, node.category), icon, plumbing: row.plumbing === true, section, ...(row.family ? { family: row.family } : {}) };
}
