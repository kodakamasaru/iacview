import { refsOf, sameStack } from '../../../../model/extract/plan/plan.mjs';
import { synthesized } from '../../../../model/extract/plan/synthesized.mjs';
import { isSupportedType, READ_IDENTITIES } from '../types/catalog.mjs';

const WORKERS = Object.freeze([['cloudflare_workers_script', 'script_name'], ['cloudflare_worker', 'name']]);
const QUEUES = Object.freeze([['cloudflare_queue', 'queue_id'], ['cloudflare_queue', 'id']]);
const QUEUE_NAMES = Object.freeze([['cloudflare_queue', 'queue_name']]);
const BUCKETS = Object.freeze([['cloudflare_r2_bucket', 'name']]);
const NAMESPACES = Object.freeze([['cloudflare_workers_kv_namespace', 'id'], ['cloudflare_workers_kv_namespace', 'namespace_id']]);
const DATABASES = Object.freeze([['cloudflare_d1_database', 'id'], ['cloudflare_d1_database', 'uuid'], ['cloudflare_d1_database', 'database_id']]);
const HYPERDRIVES = Object.freeze([['cloudflare_hyperdrive_config', 'id']]);

const ZONES = Object.freeze([['cloudflare_zone', 'id'], ['cloudflare_zone', 'name']]);

const NAMED_ATTRIBUTES = Object.freeze({
  cloudflare_workers_route: { script: WORKERS, zone_id: ZONES },
  cloudflare_workers_custom_domain: { service: WORKERS, zone_id: ZONES, zone_name: ZONES },
  cloudflare_workers_cron_trigger: { script_name: WORKERS },
  cloudflare_workers_script_subdomain: { script_name: WORKERS },
  cloudflare_workers_deployment: { script_name: WORKERS },
  cloudflare_workflow: { script_name: WORKERS },
  cloudflare_queue_consumer: { queue_id: QUEUES, queue_name: QUEUE_NAMES, script_name: WORKERS },
  cloudflare_r2_bucket_event_notification: { bucket_name: BUCKETS, queue_id: QUEUES },
  cloudflare_r2_managed_domain: { bucket_name: BUCKETS },
  cloudflare_r2_custom_domain: { bucket_name: BUCKETS, zone_id: ZONES },
  cloudflare_worker_version: { worker_id: [['cloudflare_worker', 'id']] },
  cloudflare_pages_domain: { project_name: [['cloudflare_pages_project', 'name']] },
  cloudflare_ai_search_instance: { ai_gateway_id: [['cloudflare_ai_gateway', 'id']] },
  cloudflare_pipeline_sink: { 'config.bucket': BUCKETS },
  cloudflare_zero_trust_access_ai_controls_mcp_portal: { 'servers.server_id': [['cloudflare_zero_trust_access_ai_controls_mcp_server', 'id']] },
});

const BINDING_TARGETS = Object.freeze({
  kv_namespace: { namespace_id: NAMESPACES },
  r2_bucket: { bucket_name: BUCKETS },
  d1: { id: DATABASES, database_id: DATABASES },
  queue: { queue_name: QUEUE_NAMES },
  service: { service: WORKERS },
  durable_object_namespace: { script_name: WORKERS },
  tail_consumer: { service: WORKERS },
  hyperdrive: { id: HYPERDRIVES },
  workflow: { workflow_name: [['cloudflare_workflow', 'workflow_name']] },
  secrets_store_secret: { store_id: [['cloudflare_secrets_store', 'id']] },
  dispatch_namespace: { namespace: [['cloudflare_workers_for_platforms_dispatch_namespace', 'namespace_name'], ['cloudflare_workers_for_platforms_dispatch_namespace', 'name']] },
  mtls_certificate: { certificate_id: [['cloudflare_mtls_certificate', 'id']] },
  pipelines: { pipeline: [['cloudflare_pipeline', 'name'], ['cloudflare_pipeline', 'id']] },
  vpc_service: { service_id: [['cloudflare_connectivity_directory_service', 'service_id'], ['cloudflare_connectivity_directory_service', 'id']] },
  vpc_network: { tunnel_id: [['cloudflare_zero_trust_tunnel_cloudflared', 'id']] },
  flagship: { app_id: [['cloudflare_flagship_app', 'id']] },
  ai_search: { instance_name: [['cloudflare_ai_search_instance', 'id']] },
  ai_search_namespace: { namespace: [['cloudflare_ai_search_namespace', 'name']] },
});

const BINDING_HOLDERS = new Set(['cloudflare_workers_script', 'cloudflare_worker_version']);

const PAGES_TARGETS = Object.freeze({
  kv_namespaces: { namespace_id: NAMESPACES },
  d1_databases: { id: DATABASES },
  r2_buckets: { name: BUCKETS },
  services: { service: WORKERS },
  queue_producers: { name: QUEUE_NAMES },
  hyperdrive_bindings: { id: HYPERDRIVES },
});

const isIdKey = (key) => /(?:^|_)id$/.test(key);
const objectOf = (value) => (value != null && typeof value === 'object' && !Array.isArray(value) ? value : {});

const usable = (value) => typeof value === 'string' && value !== '';

function namedIn(candidates, pairs, value) {
  if (!usable(value)) return [];
  return candidates.filter((c) => pairs.some(([type, key]) => c.type === type && c.values?.[key] === value)).map((c) => c.address);
}

const withResolved = (expr, found) => (found.length ? { ...(expr ?? {}), resolved: [...new Set([...(expr?.resolved ?? []), ...found])] } : expr);

const HOSTS_OF_ZONE = Object.freeze({ cloudflare_workers_route: 'pattern', cloudflare_workers_custom_domain: 'hostname', cloudflare_pages_domain: 'name', cloudflare_r2_custom_domain: 'domain' });

const hostOf = (value) => (usable(value) ? value.replace(/^[a-z]+:\/\//, '').replace(/^\*?\.?/, '').split('/')[0].toLowerCase() : null);

function sharedSuffix(hosts) {
  const [first, ...rest] = hosts.map((h) => h.split('.').reverse());
  const differs = first.findIndex((label, i) => rest.some((labels) => labels[i] !== label));
  return first.slice(0, differs === -1 ? first.length : differs).reverse().join('.');
}

function zoneNamesById(index) {
  const hosts = Map.groupBy(
    [...index.values()].filter((r) => r.mode === 'managed' && r.type in HOSTS_OF_ZONE && usable(r.values?.zone_id) && hostOf(r.values?.[HOSTS_OF_ZONE[r.type]])),
    (r) => r.values.zone_id,
  );
  return new Map([...hosts].map(([id, list]) => [id, sharedSuffix(list.map((r) => hostOf(r.values[HOSTS_OF_ZONE[r.type]])))]).filter(([, name]) => name.includes('.')));
}

function zonesByHost(r, zones) {
  const host = hostOf(r.values?.[HOSTS_OF_ZONE[r.type]]);
  if (!host) return [];
  const owning = zones.filter((z) => usable(z.values?.name) && (host === z.values.name || host.endsWith(`.${z.values.name}`)));
  const longest = Math.max(...owning.map((z) => z.values.name.length));
  return owning.filter((z) => z.values.name.length === longest).map((z) => z.address);
}

const SYNTHESIZED_TYPES = Object.freeze({
  cloudflare_workers_kv_namespace: 'id',
  cloudflare_r2_bucket: 'name',
  cloudflare_d1_database: 'id',
  cloudflare_queue: 'queue_name',
  cloudflare_workers_script: 'script_name',
  cloudflare_hyperdrive_config: 'id',
  cloudflare_workflow: 'workflow_name',
  cloudflare_pages_project: 'name',
});

const labelOf = (value) => value.replace(/[^\w-]/g, '_');

const sameAccount = (a, b) => !a.cloudflareAccount || !b.cloudflareAccount || a.cloudflareAccount === b.cloudflareAccount;

function bindingsOf(r) {
  const bindings = Array.isArray(r.values?.bindings) ? r.values.bindings : [];
  const tails = Array.isArray(r.values?.tail_consumers) ? r.values.tail_consumers.map((t) => ({ ...t, type: 'tail_consumer' })) : [];
  return [...bindings, ...tails];
}

function pagesBindingsOf(r) {
  if (r.type !== 'cloudflare_pages_project') return [];
  return Object.values(objectOf(r.values?.deployment_configs)).flatMap((config) =>
    Object.entries(PAGES_TARGETS).flatMap(([kind, keys]) =>
      Object.entries(objectOf(objectOf(config)[kind])).flatMap(([name, binding]) => Object.entries(keys).map(([key, pairs]) => ({ attr: 'deployment_configs', pairs, value: objectOf(binding)[key], label: isIdKey(key) ? name : undefined }))),
    ),
  );
}

const pointsAtResource = (expr) => (expr?.references ?? []).some((a) => /(?:^|\.)cloudflare_\w+\.[^.]+/.test(a));

function valuesAt(value, keys) {
  if (Array.isArray(value)) return value.flatMap((v) => valuesAt(v, keys));
  if (!keys.length) return [value];
  return valuesAt(objectOf(value)[keys[0]], keys.slice(1));
}

const PLATFORM_HOSTS = Object.freeze([
  { pattern: /(?:^|\.)([a-z0-9-]+)\.pages\.dev$/, pairs: [['cloudflare_pages_project', 'name']] },
  { pattern: /^([a-z0-9-]+)\.[a-z0-9-]+\.workers\.dev$/, pairs: WORKERS },
  { pattern: /^([0-9a-f-]+)\.cfargotunnel\.com$/, pairs: [['cloudflare_zero_trust_tunnel_cloudflared', 'id']] },
]);

function platformHostsOf(r, index) {
  if (r.type !== 'cloudflare_dns_record' || refsOf(r.expressions?.content, index).length || !usable(r.values?.content)) return [];
  const host = r.values.content.toLowerCase().replace(/\.$/, '');
  return PLATFORM_HOSTS.flatMap(({ pattern, pairs }) => {
    const [, name] = host.match(pattern) ?? [];
    return name ? [{ attr: 'content', pairs, value: name, guessed: true }] : [];
  });
}

function lookupsOf(r, index) {
  const named = Object.entries(NAMED_ATTRIBUTES[r.type] ?? {}).flatMap(([path, pairs]) => {
    const [top, ...rest] = path.split('.');
    if (refsOf(r.expressions?.[top], index).length || pointsAtResource(r.expressions?.[top])) return [];
    return valuesAt(r.values?.[top], rest).map((value) => ({ attr: top === 'zone_name' ? 'zone_id' : top, pairs, value }));
  });
  const bindings = BINDING_HOLDERS.has(r.type)
    ? bindingsOf(r).flatMap((binding) => Object.entries(BINDING_TARGETS[binding?.type] ?? {}).map(([key, pairs]) => ({ attr: binding.type === 'tail_consumer' ? 'tail_consumers' : 'bindings', pairs, value: binding[key], label: isIdKey(key) ? binding.name : undefined })))
    : [];
  return [...named, ...bindings, ...pagesBindingsOf(r), ...platformHostsOf(r, index)].filter((l) => usable(l.value));
}

function resolverOf(index) {
  const candidates = [...index.values()].filter((c) => isSupportedType(c.type) && (c.mode === 'managed' || (c.type in READ_IDENTITIES && !c.sameAs)));
  const canonical = (address) => index.get(address)?.sameAs ?? address;
  return (r, pairs, value) => {
    const pool = (near) => candidates.filter((c) => c.address !== r.address && sameStack(c, r) === near && sameAccount(c, r));
    const local = namedIn(pool(true), pairs, value).map(canonical);
    if (local.length) return { found: [...new Set(local)], remote: false };
    return { found: [...new Set(namedIn(pool(false), pairs, value).map(canonical))], remote: true };
  };
}

function withReadTwins(index) {
  const all = [...index.values()];
  const reads = all.filter((r) => r.mode === 'data' && r.type in READ_IDENTITIES).toSorted((a, b) => a.address.localeCompare(b.address));
  const managed = all.filter((r) => r.mode === 'managed');
  const same = (read, other, pairs) => sameAccount(read, other) && pairs.some(([own, theirs, type = read.type]) => other.type === type && usable(read.values?.[own]) && other.values?.[theirs] === read.values[own]);
  const ownPairs = (type) => READ_IDENTITIES[type].map(([own]) => [own, own, type]);
  const twinOf = (read) => managed.find((m) => same(read, m, READ_IDENTITIES[read.type])) ?? reads.find((other) => other.address < read.address && same(read, other, ownPairs(read.type)));
  const canonical = new Map();
  for (const read of reads) {
    const twin = twinOf(read);
    if (twin) canonical.set(read.address, canonical.get(twin.address) ?? twin.address);
  }
  return new Map([...index.entries()].map(([address, r]) => [address, canonical.has(address) ? Object.freeze({ ...r, sameAs: canonical.get(address) }) : r]));
}

function mapResolved(expr, fn) {
  if (Array.isArray(expr)) return expr.map((e) => mapResolved(e, fn));
  if (expr == null || typeof expr !== 'object') return expr;
  const nested = Object.fromEntries(Object.entries(expr).map(([k, v]) => [k, k === 'resolved' ? v : mapResolved(v, fn)]));
  return Array.isArray(expr.resolved) ? { ...nested, resolved: [...new Set(expr.resolved.map(fn))] } : nested;
}

function withLookups(index) {
  const resolve = resolverOf(index);
  const zones = [...index.values()].filter((z) => z.type === 'cloudflare_zone' && !z.sameAs);
  const twins = new Set([...index.values()].filter((r) => r.sameAs).map((r) => r.address));
  const synthetic = new Map();
  const zoneNames = zoneNamesById(index);
  const synthesize = (r, type, key, label, values) => {
    if (!synthetic.has(key)) {
      const prefix = r.modulePath ? `${r.modulePath}.` : '';
      const base = `${prefix}${type}.${labelOf(label)}`;
      const taken = (address) => index.has(address) || [...synthetic.values()].some((s) => s.address === address);
      const address = [base, ...Array.from({ length: synthetic.size + 1 }, (_, i) => `${base}_${i + 2}`)].find((a) => !taken(a));
      synthetic.set(key, synthesized(r, { address, type, values, cloudflareAccount: r.cloudflareAccount, outsideInput: true }));
    }
    return [synthetic.get(key).address];
  };
  const missing = (r, pairs, value, label) => {
    const [type] = pairs.find(([t]) => t in SYNTHESIZED_TYPES) ?? [];
    if (!type) return [];
    return synthesize(r, type, `${r.cloudflareAccount ?? ''}|${type}|${value}`, usable(label) ? label : value, { [SYNTHESIZED_TYPES[type]]: value });
  };
  const hostZone = (r) => {
    const host = hostOf(r.values?.[HOSTS_OF_ZONE[r.type]]);
    const id = r.values?.zone_id;
    if (usable(id)) return synthesize(r, 'cloudflare_zone', `${r.cloudflareAccount ?? ''}|cloudflare_zone|${id}`, zoneNames.get(id) ?? host ?? id, { id });
    return host ? synthesize(r, 'cloudflare_zone', `${r.cloudflareAccount ?? ''}|cloudflare_zone|host:${host}`, host, {}) : [];
  };
  const updated = new Map(
    [...index.entries()].map(([address, r]) => {
      if (r.mode !== 'managed' || !isSupportedType(r.type)) return [address, r];
      const expressions = twins.size ? mapResolved(r.expressions, (a) => index.get(a)?.sameAs ?? a) : r.expressions;
      const viaTwin = allTwinRefs(r.expressions, twins).map((a) => index.get(a).sameAs).filter((a) => !sameStack(index.get(a), r));
      const looked = lookupsOf(r, index).map((l) => {
        const { found, remote } = resolve(r, l.pairs, l.value);
        if (found.length) return { attr: l.attr, found, inferred: remote || l.guessed ? found : [] };
        return { attr: l.attr, found: l.guessed ? [] : missing(r, l.pairs, l.value, l.label), inferred: [] };
      });
      const unzoned = r.type in HOSTS_OF_ZONE && refsOf(expressions?.zone_id, index).length === 0 && !looked.some((l) => l.attr === 'zone_id' && l.found.length);
      const hosts = unzoned ? zonesByHost(r, zones.filter((z) => sameAccount(z, r))) : [];
      const guessed = unzoned && !hosts.length ? hostZone(r) : [];
      const all = [...looked, ...(hosts.length ? [{ attr: 'zone_id', found: hosts, inferred: hosts.filter((h) => !sameStack(index.get(h), r)) }] : []), ...(guessed.length ? [{ attr: 'zone_id', found: guessed, inferred: guessed }] : [])];
      if (!all.length && expressions === r.expressions && !viaTwin.length) return [address, r];
      const grouped = Map.groupBy(all, (l) => l.attr);
      const resolvedExpressions = Object.fromEntries([...grouped].map(([attr, list]) => [attr, withResolved(expressions?.[attr], list.flatMap((l) => l.found))]));
      const inferred = [...viaTwin, ...all.flatMap((l) => l.inferred)];
      return [address, Object.freeze({ ...r, expressions: { ...expressions, ...resolvedExpressions }, valueTargets: new Set([...(r.valueTargets ?? []), ...inferred]) })];
    }),
  );
  return new Map([...updated, ...[...synthetic.values()].map((s) => [s.address, s])]);
}

function allTwinRefs(expr, twins) {
  if (Array.isArray(expr)) return expr.flatMap((e) => allTwinRefs(e, twins));
  if (expr == null || typeof expr !== 'object') return [];
  return [...(Array.isArray(expr.resolved) ? expr.resolved.filter((a) => twins.has(a)) : []), ...Object.entries(expr).filter(([k]) => k !== 'resolved').flatMap(([, v]) => allTwinRefs(v, twins))];
}

export const withNamedRefs = (index) => withLookups(withReadTwins(index));
