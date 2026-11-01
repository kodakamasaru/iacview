// 抽出（場所、GCP）: リージョン・ゾーン・マルチリージョンとグローバル、枠になるプロジェクト。
//   リージョン   : asia-northeast1
//   ゾーン       : asia-northeast1-a。リージョンに丸める
//   マルチリージョン : ASIA、US、NAM4 など。どのリージョンでもないので、大文字のまま枠の名前にする
//   グローバル   : VPC、IAM など。どのリージョンの枠にも入れず、global の枠に置く
import { rowOf } from './catalog.mjs';

export const GLOBAL_REGION = 'global';

const REGION = /^[a-z]+-[a-z]+\d+$/;
const ZONE = /^([a-z]+-[a-z]+\d+)-[a-z]$/;

// 部品のうち、どのリージョンにも属さないもの
const GLOBAL_PARTS = new Set(['google_compute_firewall', 'google_compute_global_address', 'google_compute_url_map', 'google_compute_backend_service', 'google_compute_backend_bucket', 'google_compute_health_check', 'google_compute_instance_template', 'google_dns_record_set', 'google_dns_policy']);

/** location の値を、枠の名前にする */
export function regionOfLocation(location) {
  const value = location.toLowerCase();
  if (value === GLOBAL_REGION) return GLOBAL_REGION;
  if (REGION.test(value)) return value;
  return value.match(ZONE)?.[1] ?? location.toUpperCase();
}

/** 属性に書かれた場所。種類によって属性の名前が違う */
function writtenLocation(v) {
  const candidates = [v.zone, v.location, v.region, v.location_id, v.locations?.[0], v.cluster?.[0]?.zone, v.config?.replace?.(/^regional-/, '')];
  return candidates.find((value) => typeof value === 'string' && value !== '');
}

/** provider の属性。定数ならそれ、変数ならその値 */
function providerValue(plan, providerKey, attr) {
  const expr = plan.configuration?.provider_config?.[providerKey]?.expressions?.[attr];
  if (typeof expr?.constant_value === 'string') return expr.constant_value;
  const varName = (expr?.references ?? []).find((r) => r.startsWith('var.'))?.slice(4);
  const fromVar = varName ? plan.variables?.[varName]?.value : null;
  return typeof fromVar === 'string' ? fromVar : null;
}

// google-beta は別の provider の設定になる。書かれていなければ google の設定を使う
const PROVIDER_KEYS = ['google', 'google-beta'];
const providerKeys = (providerKey) => [...new Set([providerKey, ...PROVIDER_KEYS].filter(Boolean))];
const providerValueOf = (plan, providerKey, attr) => providerKeys(providerKey).map((key) => providerValue(plan, key, attr)).find(Boolean) ?? null;
/** provider の場所。ゾーンとリージョンは、同じ provider に書かれたものを優先する */
const providerLocation = (plan, providerKey) => providerKeys(providerKey).map((key) => providerValue(plan, key, 'zone') ?? providerValue(plan, key, 'region')).find(Boolean) ?? null;

/** リソースごとのリージョン。グローバルな種類以外は、属性 → provider の順に読む */
export function resourceRegion(r, plan) {
  if (rowOf(r)?.global || GLOBAL_PARTS.has(r.type)) return GLOBAL_REGION;
  const location = writtenLocation(r.values) ?? providerLocation(plan, r.providerKey);
  return location ? regionOfLocation(location) : null;
}

/** 主リージョン。provider の region が無ければ、リソースに書かれた場所から決める */
export function primaryRegion(plan, index) {
  const fromResources = () => [...index.values()].filter((r) => r.type.startsWith('google_') && !rowOf(r)?.global).map((r) => writtenLocation(r.values)).find(Boolean);
  const location = providerValueOf(plan, null, 'region') ?? providerValueOf(plan, null, 'zone') ?? fromResources();
  return location ? regionOfLocation(location) : GLOBAL_REGION;
}

/** 枠になるプロジェクト。リソースの project を優先し、無ければ provider から。分からなければ null（既定） */
export function resourceProject(plan, providerKey, r) {
  const own = r?.values?.project;
  return typeof own === 'string' && own !== '' ? own : providerValueOf(plan, providerKey, 'project');
}

/** プロジェクト → provider の alias（枠の名前に使う） */
export function projectAliases(plan) {
  const entries = Object.entries(plan.configuration?.provider_config ?? {}).filter(([, p]) => p.name === 'google' || p.name === 'google-beta');
  return Object.fromEntries(entries.map(([key, p]) => [providerValueOf(plan, key, 'project'), p.alias]).filter(([project, alias]) => project && alias));
}
