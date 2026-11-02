// 表示器: ノードの見せ方（段・アイコン・配管）を決める。クラウド固有の表は <クラウド名>/ に分ける。
import { awsDisplay } from './aws/display.mjs';
import { azureDisplay } from './azure/display.mjs';
import { datadogDisplay } from './datadog/display.mjs';
import { gcpDisplay } from './gcp/display.mjs';

// クラウドごとの表。クラウドを足すときは、ここに 1 行足す
const CLOUD_DISPLAYS = Object.freeze([awsDisplay, gcpDisplay, azureDisplay, datadogDisplay]);

// リソースではないノード（枠、インターネット、権限の行き先など）
const GENERIC_DISPLAY = Object.freeze({
  internet: { icon: 'internet', stage: 'entry' },
});

const DISPLAY = Object.freeze(Object.assign({}, GENERIC_DISPLAY, ...CLOUD_DISPLAYS.map((c) => c.rows)));

const displayOf = (type) => CLOUD_DISPLAYS.find((c) => c.owns(type)) ?? CLOUD_DISPLAYS[0];

/** 種類の一覧の中で最も多いクラウド。枠は中のリソースの種類を渡す。種類が無ければ fallback */
export function mainDisplay(types, fallback = CLOUD_DISPLAYS[0]) {
  const placed = types.filter((type) => !isDetached(type));
  const counts = Map.groupBy(placed.length ? placed : types, displayOf);
  return [...counts.entries()].toSorted((a, b) => b[1].length - a[1].length)[0]?.[0] ?? fallback;
}

/** クラウドのアカウントとリージョンの外にある SaaS の種類か */
export const isDetached = (type) => displayOf(type).detached === true;

/** 種類の属するクラウドの名前 */
export const cloudOf = (type) => displayOf(type).name;

/** アドレスの中の、クラウドの持つ種類名 */
const typeInAddress = (address) => address?.split('.').find((part) => CLOUD_DISPLAYS.some((c) => c.owns(part)));

/** 定義済みのポリシーの公式の定義。根拠のアドレスのクラウドの表から引く */
export function policyUrlOf(name, address) {
  const type = typeInAddress(address);
  return type ? displayOf(type).policyUrl?.(name) : undefined;
}

/** 定義済みのポリシーの用途。根拠のアドレスのクラウドの表から引く */
export function managedPurposesOf(name, address) {
  const type = typeInAddress(address);
  return (type ? displayOf(type).managedPurposes?.(name) : undefined) ?? [];
}

/** 権限の主体の呼び方とアイコン。名前の形で読めるクラウドの表から引く */
export const principalOf = (name) => CLOUD_DISPLAYS.toReversed().map((c) => c.principal(name)).find(Boolean);

export const principalKind = (name) => principalOf(name).kind;

/** 操作の読み方を持つクラウド。操作の名前の形で選ぶ */
const actionsOf = (action) => CLOUD_DISPLAYS.find((c) => c.actions?.owns(action))?.actions;

/** 全リソースへの許可でも図に出さない、基本の実行権限か */
export const isBaselineAction = (action) => actionsOf(action)?.isBaseline(action) ?? false;

/** 基本の実行権限の用途。読めなければ null */
export const baselinePurpose = (action) => actionsOf(action)?.baselinePurpose?.(action) ?? null;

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
 * @param {{ frameIcons: Record<string, string> }} main このノードの枠などのアイコンを決めるクラウド
 */
export function withDisplay(node, main = CLOUD_DISPLAYS[0]) {
  const icon = node.type === 'principal' ? principalOf(node.name).icon : DISPLAY[node.type]?.icon ?? main.frameIcons[node.type] ?? null;
  const row = rowOf(node.type);
  const section = row.section ?? (node.role === 'entry' ? 'entry' : SECTION_OF_CATEGORY[node.category] ?? 'other');
  return { ...node, stage: stageOf(node.type, node.category), icon, plumbing: row.plumbing === true, section, ...(row.family ? { family: row.family } : {}) };
}
