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

// どのクラウドの種類でもないもの。呼び方は中立にして、アイコンは持たない
const NO_CLOUD_DISPLAY = Object.freeze({
  name: null,
  rows: {},
  facets: Object.freeze({ accountKind: 'Account', labels: { place: '配置', region: 'リージョン', account: 'アカウント', firewall: 'ファイアウォール', role: 'ロール' }, outside: '配置なし' }),
  frameIcons: Object.freeze({}),
  shortType: (type) => type,
  principal: () => null,
});

const ownerOf = (type) => CLOUD_DISPLAYS.find((c) => c.owns(type));

/** 種類のクラウドの表。どのクラウドでもなければ中立の表 */
export const displayOf = (type) => (type ? ownerOf(type) : undefined) ?? NO_CLOUD_DISPLAY;

/** 種類の一覧の中で最も多いクラウド。枠は中のリソースの種類を渡す。種類が無ければ fallback */
export function mainDisplay(types, fallback = NO_CLOUD_DISPLAY) {
  const placed = types.filter((type) => !isDetached(type));
  const counts = Map.groupBy(placed.length ? placed : types, displayOf);
  return [...counts.entries()].toSorted((a, b) => b[1].length - a[1].length)[0]?.[0] ?? fallback;
}

/** クラウドのアカウントとリージョンの外にある SaaS の種類か */
export const isDetached = (type) => displayOf(type).detached === true;

/** 種類の属するクラウドの名前 */
export const cloudOf = (type) => displayOf(type).name;

/** 定義済みのポリシーの公式の定義。根拠のリソースのクラウドの表から引く */
export const policyUrlOf = (name, type) => ownerOf(type)?.policyUrl?.(name);

/** 定義済みのポリシーの用途。根拠のリソースのクラウドの表から引く */
export const managedPurposesOf = (name, type) => ownerOf(type)?.managedPurposes?.(name) ?? [];

const UNKNOWN_PRINCIPAL = Object.freeze({ kind: '主体', icon: null });

/** 権限の主体の呼び方とアイコン。主体が関わるリソース（holderType）のクラウドの表で読む */
export const principalOf = (name, holderType) => displayOf(holderType).principal(name) ?? UNKNOWN_PRINCIPAL;

// 操作の読み方は、権限の持ち主のクラウドの表で決める。表が無ければ読まない
const actionsOf = (holderType) => displayOf(holderType).actions;

/** 全リソースへの許可でも図に出さない、基本の実行権限か */
export const isBaselineAction = (action, holderType) => actionsOf(holderType)?.isBaseline(action) ?? false;

/** 基本の実行権限の用途。読めなければ null */
export const baselinePurpose = (action, holderType) => actionsOf(holderType)?.baselinePurpose?.(action) ?? null;

/** 操作の線の読み方。読めなければ null */
export const actionKind = (action, holderType) => actionsOf(holderType)?.kindOf(action) ?? null;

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
export function withDisplay(node, main = NO_CLOUD_DISPLAY) {
  const icon = node.type === 'principal' ? (node.icon ?? null) : DISPLAY[node.type]?.icon ?? main.frameIcons[node.type] ?? null;
  const row = rowOf(node.type);
  const section = row.section ?? (node.role === 'entry' ? 'entry' : SECTION_OF_CATEGORY[node.category] ?? 'other');
  return { ...node, stage: stageOf(node.type, node.category), icon, plumbing: row.plumbing === true, section, ...(row.family ? { family: row.family } : {}) };
}
