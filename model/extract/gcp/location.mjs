import { rowOf } from './catalog.mjs';

const GLOBAL_REGION = 'global';

const REGION = /^[a-z]+-[a-z]+\d+$/;
const ZONE = /^([a-z]+-[a-z]+\d+)-[a-z]$/;

const GLOBAL_PARTS = new Set(['google_compute_firewall', 'google_compute_global_address', 'google_compute_url_map', 'google_compute_backend_service', 'google_compute_backend_bucket', 'google_compute_health_check', 'google_compute_instance_template', 'google_dns_record_set', 'google_dns_policy']);

export function regionOfLocation(location) {
  const value = location.toLowerCase();
  if (value === GLOBAL_REGION) return GLOBAL_REGION;
  if (REGION.test(value)) return value;
  return value.match(ZONE)?.[1] ?? location.toUpperCase();
}

function writtenLocation(v) {
  const candidates = [v.zone, v.location, v.region, v.location_id, v.locations?.[0], v.cluster?.[0]?.zone, v.config?.replace?.(/^regional-/, '')];
  return candidates.find((value) => typeof value === 'string' && value !== '');
}

function providerValue(plan, providerKey, attr) {
  const expr = plan.configuration?.provider_config?.[providerKey]?.expressions?.[attr];
  if (typeof expr?.constant_value === 'string') return expr.constant_value;
  const varName = (expr?.references ?? []).find((r) => r.startsWith('var.'))?.slice(4);
  const fromVar = varName ? plan.variables?.[varName]?.value : null;
  return typeof fromVar === 'string' ? fromVar : null;
}

const PROVIDER_KEYS = ['google', 'google-beta'];
const providerKeys = (providerKey) => [...new Set([providerKey, ...PROVIDER_KEYS].filter(Boolean))];
const providerValueOf = (plan, providerKey, attr) => providerKeys(providerKey).map((key) => providerValue(plan, key, attr)).find(Boolean) ?? null;
const providerLocation = (plan, providerKey) => providerKeys(providerKey).map((key) => providerValue(plan, key, 'zone') ?? providerValue(plan, key, 'region')).find(Boolean) ?? null;

export function resourceRegion(r, plan) {
  if (rowOf(r)?.global || GLOBAL_PARTS.has(r.type)) return GLOBAL_REGION;
  const location = writtenLocation(r.values) ?? providerLocation(plan, r.providerKey);
  return location ? regionOfLocation(location) : null;
}

export function primaryRegion(plan, index) {
  const fromResources = () => [...index.values()].filter((r) => r.type.startsWith('google_') && !rowOf(r)?.global).map((r) => writtenLocation(r.values)).find(Boolean);
  const location = providerValueOf(plan, null, 'region') ?? providerValueOf(plan, null, 'zone') ?? fromResources();
  return location ? regionOfLocation(location) : GLOBAL_REGION;
}

export function resourceProject(plan, providerKey, r) {
  const own = r?.values?.project;
  return typeof own === 'string' && own !== '' ? own : providerValueOf(plan, providerKey, 'project');
}

export function projectAliases(plan) {
  const entries = Object.entries(plan.configuration?.provider_config ?? {}).filter(([, p]) => p.name === 'google' || p.name === 'google-beta');
  return Object.fromEntries(entries.map(([key, p]) => [providerValueOf(plan, key, 'project'), p.alias]).filter(([project, alias]) => project && alias));
}
