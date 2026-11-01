// 表示器: ノードの見せ方（段・アイコン・配管）を決める。クラウド固有の表は aws/ などに分ける。
import { AWS_DISPLAY, principalIcon, shortType } from './aws/display.mjs';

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
  return { ...node, stage: stageOf(node.type, node.category), icon, plumbing: rowOf(node.type).plumbing === true };
}
