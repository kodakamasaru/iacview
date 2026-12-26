import { awsDisplay } from '../../clouds/aws/display/display.mjs';
import { azureDisplay } from '../../clouds/azure/display/display.mjs';
import { cloudflareDisplay } from '../../clouds/cloudflare/display/display.mjs';
import { datadogDisplay } from '../../clouds/datadog/display/display.mjs';
import { gcpDisplay } from '../../clouds/gcp/display/display.mjs';

const CLOUD_DISPLAYS = Object.freeze([awsDisplay, gcpDisplay, azureDisplay, cloudflareDisplay, datadogDisplay]);

const GENERIC_DISPLAY = Object.freeze({
  internet: { icon: 'internet', stage: 'entry' },
});

const DISPLAY = Object.freeze(Object.assign({}, GENERIC_DISPLAY, ...CLOUD_DISPLAYS.map((c) => c.rows)));

const NO_CLOUD_DISPLAY = Object.freeze({
  name: null,
  rows: {},
  facets: Object.freeze({ accountKind: 'Account', labels: { place: '配置', region: 'リージョン', account: 'アカウント', firewall: 'ファイアウォール', role: 'ロール' }, outside: '配置なし' }),
  frameIcons: Object.freeze({}),
  shortType: (type) => type,
  principal: () => null,
});

const ownerOf = (type) => (typeof type === 'string' ? CLOUD_DISPLAYS.find((c) => c.owns(type)) : undefined);

const displayOf = (type) => ownerOf(type) ?? NO_CLOUD_DISPLAY;

export function mainDisplay(types, fallback = NO_CLOUD_DISPLAY) {
  const placed = types.filter((type) => !isDetached(type));
  const counts = Map.groupBy(placed.length ? placed : types, displayOf);
  return [...counts.entries()].toSorted((a, b) => b[1].length - a[1].length)[0]?.[0] ?? fallback;
}

export const isDetached = (type) => displayOf(type).detached === true;

export const cloudOf = (type) => displayOf(type).name;

export const policyUrlOf = (name, type) => ownerOf(type)?.policyUrl?.(name);

export const managedPurposesOf = (name, type) => ownerOf(type)?.managedPurposes?.(name) ?? [];

const UNKNOWN_PRINCIPAL = Object.freeze({ kind: '主体', icon: null });

export const principalOf = (name, holderType) => displayOf(holderType).principal(name) ?? UNKNOWN_PRINCIPAL;

const actionsOf = (holderType) => displayOf(holderType).actions;

export const isBaselineAction = (action, holderType) => actionsOf(holderType)?.isBaseline(action) ?? false;

export const baselinePurpose = (action, holderType) => actionsOf(holderType)?.baselinePurpose?.(action) ?? null;

export const actionKind = (action, holderType) => actionsOf(holderType)?.kindOf(action) ?? null;

const STAGE_OF_CATEGORY = Object.freeze({ network: 'entry', messaging: 'trigger', compute: 'compute', database: 'storage', storage: 'storage', security: 'support' });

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

const SECTION_OF_CATEGORY = Object.freeze({ messaging: 'messaging', compute: 'compute', database: 'data', storage: 'data', network: 'network', security: 'security', operations: 'operations' });

const rowOf = (type) => DISPLAY[type] ?? DISPLAY[type?.split('.')[0]] ?? {};

function stageOf(type, category) {
  return rowOf(type).stage ?? STAGE_OF_CATEGORY[category] ?? 'support';
}

export const typeLabel = (type) => rowOf(type).kind ?? displayOf(type).shortType(type);

export function resourceDisplay(resource) {
  const type = resource.variant ? `${resource.type}.${resource.variant}` : resource.type;
  const { kind = resource.type, category = 'external' } = rowOf(type);
  return { type, kind, category };
}

export function withDisplay(node, main = NO_CLOUD_DISPLAY) {
  const icon = node.type === 'principal' ? (node.icon ?? null) : DISPLAY[node.type]?.icon ?? main.frameIcons[node.type] ?? null;
  const row = rowOf(node.type);
  const section = row.section ?? (node.role === 'entry' ? 'entry' : SECTION_OF_CATEGORY[node.category] ?? 'other');
  return { ...node, stage: stageOf(node.type, node.category), icon, plumbing: row.plumbing === true, section, ...(row.family ? { family: row.family } : {}) };
}
