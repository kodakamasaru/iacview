// 表示器: ノードの見せ方（段・アイコン・配管）を決める。クラウド固有の表は <クラウド名>/ に分ける。
import { awsDisplay } from './aws/display.mjs';
import { azureDisplay } from './azure/display.mjs';
import { gcpDisplay } from './gcp/display.mjs';

// クラウドごとの表。クラウドを足すときは、ここに 1 行足す
const CLOUD_DISPLAYS = Object.freeze([awsDisplay, gcpDisplay, azureDisplay]);

// リソースではないノード（枠、インターネット、権限の行き先など）
const GENERIC_DISPLAY = Object.freeze({
  internet: { icon: 'internet', stage: 'entry' },
});

const DISPLAY = Object.freeze(Object.assign({}, GENERIC_DISPLAY, ...CLOUD_DISPLAYS.map((c) => c.rows)));

const displayOf = (type) => CLOUD_DISPLAYS.find((c) => c.owns(type)) ?? CLOUD_DISPLAYS[0];

/** 枠などの呼び方とアイコンを決めるクラウド。ノードの最も多いクラウドにする */
export function mainDisplay(types) {
  const counts = Map.groupBy(types, displayOf);
  return [...counts.entries()].toSorted((a, b) => b[1].length - a[1].length)[0]?.[0] ?? CLOUD_DISPLAYS[0];
}

/** 操作の読み方を持つクラウド。操作の名前の形で選ぶ */
const actionsOf = (action) => CLOUD_DISPLAYS.find((c) => c.actions?.owns(action))?.actions;

/** 全リソースへの許可でも図に出さない、基本の実行権限か */
export const isBaselineAction = (action) => actionsOf(action)?.isBaseline(action) ?? false;

/** 基本の実行権限の用途。読めなければ null */
export const baselinePurpose = (action) => actionsOf(action)?.baselinePurpose?.(action) ?? null;

/** 権限を与えるサービスの短い呼び方とアイコン */
export const principalName = (name) => CLOUD_DISPLAYS.reduce((short, c) => c.principalName?.(short) ?? short, name);
export const principalIconOf = (name) => CLOUD_DISPLAYS.toReversed().map((c) => c.principalIcon(name)).find(Boolean) ?? null;

/** 操作の線の読み方。読めなければ null */
export const actionKind = (action) => actionsOf(action)?.kindOf(action) ?? null;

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
  { key: 'operations', label: '運用' },
  { key: 'other', label: 'その他' },
]);

// 同じ種類は同じ機能に入れるので、種類の表 → 役割 → カテゴリの順に決める
const SECTION_OF_CATEGORY = Object.freeze({ messaging: 'messaging', compute: 'compute', database: 'data', storage: 'data', network: 'network', security: 'security', operations: 'operations' });

/** 種類の行。無ければ種類の頭（x.gateway → x）の行 */
const rowOf = (type) => DISPLAY[type] ?? DISPLAY[type?.split('.')[0]] ?? {};

/** 段。種類の表 → カテゴリ → 支援 の順に決める */
export function stageOf(type, category) {
  return rowOf(type).stage ?? STAGE_OF_CATEGORY[category] ?? 'support';
}

/** 図に無いリソースの種類の呼び方 */
export const typeLabel = (type) => rowOf(type).kind ?? displayOf(type).shortType(type);

/** 表に無い種類でも図は出す */
export function resourceDisplay(resource) {
  const type = resource.variant ? `${resource.type}.${resource.variant}` : resource.type;
  const { kind = resource.type, category = 'external' } = rowOf(type);
  return { type, kind, category };
}

/**
 * @param {{ type?: string, category?: string, name?: string }} node
 * @param {{ frameIcons: Record<string, string> }} main 枠などのアイコンを決めるクラウド
 */
export function withDisplay(node, main = CLOUD_DISPLAYS[0]) {
  const icon = node.type === 'principal' ? principalIconOf(node.name) : DISPLAY[node.type]?.icon ?? main.frameIcons[node.type] ?? null;
  const row = rowOf(node.type);
  const section = row.section ?? (node.role === 'entry' ? 'entry' : SECTION_OF_CATEGORY[node.category] ?? 'other');
  return { ...node, stage: stageOf(node.type, node.category), icon, plumbing: row.plumbing === true, section, ...(row.family ? { family: row.family } : {}) };
}
