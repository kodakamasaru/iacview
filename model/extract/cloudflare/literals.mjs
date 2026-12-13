import { refsOf, sameStack } from '../plan.mjs';
import { synthesized } from '../synthesized.mjs';
import { isSupportedType } from './catalog.mjs';

const WORKERS = Object.freeze([['cloudflare_workers_script', 'script_name'], ['cloudflare_worker', 'name']]);
const QUEUES = Object.freeze([['cloudflare_queue', 'queue_id'], ['cloudflare_queue', 'id']]);
const QUEUE_NAMES = Object.freeze([['cloudflare_queue', 'queue_name']]);
const BUCKETS = Object.freeze([['cloudflare_r2_bucket', 'name']]);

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
  cloudflare_r2_custom_domain: { bucket_name: BUCKETS },
  cloudflare_worker_version: { worker_id: [['cloudflare_worker', 'id']] },
});

const BINDING_TARGETS = Object.freeze({
  kv_namespace: { namespace_id: [['cloudflare_workers_kv_namespace', 'id']] },
  r2_bucket: { bucket_name: BUCKETS },
  d1: { id: [['cloudflare_d1_database', 'id'], ['cloudflare_d1_database', 'uuid']], database_id: [['cloudflare_d1_database', 'id'], ['cloudflare_d1_database', 'uuid']] },
  queue: { queue_name: QUEUE_NAMES },
  service: { service: WORKERS },
  durable_object_namespace: { script_name: WORKERS },
  tail_consumer: { service: WORKERS },
  hyperdrive: { id: [['cloudflare_hyperdrive_config', 'id']] },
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

const usable = (value) => typeof value === 'string' && value !== '';

function namedIn(candidates, pairs, value) {
  if (!usable(value)) return [];
  return candidates.filter((c) => pairs.some(([type, key]) => c.type === type && c.values?.[key] === value)).map((c) => c.address);
}

const withResolved = (expr, found) => (found.length ? { ...(expr ?? {}), resolved: [...new Set([...(expr?.resolved ?? []), ...found])] } : expr);

const HOSTS_OF_ZONE = Object.freeze({ cloudflare_workers_route: 'pattern', cloudflare_workers_custom_domain: 'hostname' });

const hostOf = (value) => (usable(value) ? value.replace(/^\*?\.?/, '').split('/')[0].toLowerCase() : null);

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
});

const labelOf = (value) => value.replace(/[^\w-]/g, '_');

const sameAccount = (a, b) => !a.cloudflareAccount || !b.cloudflareAccount || a.cloudflareAccount === b.cloudflareAccount;

function bindingsOf(r) {
  const bindings = Array.isArray(r.values?.bindings) ? r.values.bindings : [];
  const tails = Array.isArray(r.values?.tail_consumers) ? r.values.tail_consumers.map((t) => ({ ...t, type: 'tail_consumer' })) : [];
  return [...bindings, ...tails];
}

function lookupsOf(r, index) {
  const named = Object.entries(NAMED_ATTRIBUTES[r.type] ?? {})
    .filter(([attr]) => refsOf(r.expressions?.[attr], index).length === 0)
    .map(([attr, pairs]) => ({ attr: attr === 'zone_name' ? 'zone_id' : attr, pairs, value: r.values?.[attr] }));
  const bindings = BINDING_HOLDERS.has(r.type)
    ? bindingsOf(r).flatMap((binding) => Object.entries(BINDING_TARGETS[binding?.type] ?? {}).map(([key, pairs]) => ({ attr: binding.type === 'tail_consumer' ? 'tail_consumers' : 'bindings', pairs, value: binding[key], label: /(?:^|_)id$/.test(key) ? binding.name : undefined })))
    : [];
  return [...named, ...bindings].filter((l) => usable(l.value));
}

function resolverOf(index) {
  const candidates = [...index.values()].filter((c) => isSupportedType(c.type) && (c.mode === 'managed' || c.type === 'cloudflare_zone'));
  const canonical = (address) => index.get(address)?.sameAs ?? address;
  return (r, pairs, value) => {
    const pool = (near) => candidates.filter((c) => c.address !== r.address && sameStack(c, r) === near && sameAccount(c, r));
    const local = namedIn(pool(true), pairs, value).map(canonical);
    if (local.length) return { found: [...new Set(local)], remote: false };
    return { found: [...new Set(namedIn(pool(false), pairs, value).map(canonical))], remote: true };
  };
}

function withZoneTwins(index) {
  const managed = [...index.values()].filter((z) => z.type === 'cloudflare_zone' && z.mode === 'managed');
  const twinOf = (z) => managed.find((m) => sameAccount(m, z) && ((usable(z.values?.name) && m.values?.name === z.values.name) || (usable(z.values?.id) && m.values?.id === z.values.id)));
  return new Map(
    [...index.entries()].map(([address, r]) => {
      if (r.type !== 'cloudflare_zone' || r.mode !== 'data' || !twinOf(r)) return [address, r];
      return [address, Object.freeze({ ...r, sameAs: twinOf(r).address })];
    }),
  );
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
  const missing = (r, pairs, value, label) => {
    const [type] = pairs.find(([t]) => t in SYNTHESIZED_TYPES) ?? [];
    if (!type) return [];
    const key = `${r.cloudflareAccount ?? ''}|${type}|${value}`;
    if (!synthetic.has(key)) {
      const prefix = r.modulePath ? `${r.modulePath}.` : '';
      const base = `${prefix}${type}.${labelOf(usable(label) ? label : value)}`;
      const taken = (address) => index.has(address) || [...synthetic.values()].some((s) => s.address === address);
      const address = [base, ...Array.from({ length: synthetic.size + 1 }, (_, i) => `${base}_${i + 2}`)].find((a) => !taken(a));
      synthetic.set(key, synthesized(r, { address, type, values: { [SYNTHESIZED_TYPES[type]]: value }, cloudflareAccount: r.cloudflareAccount, outsideInput: true }));
    }
    return [synthetic.get(key).address];
  };
  const updated = new Map(
    [...index.entries()].map(([address, r]) => {
      if (r.mode !== 'managed' || !isSupportedType(r.type)) return [address, r];
      const expressions = twins.size ? mapResolved(r.expressions, (a) => index.get(a)?.sameAs ?? a) : r.expressions;
      const viaTwin = allTwinRefs(r.expressions, twins).map((a) => index.get(a).sameAs).filter((a) => !sameStack(index.get(a), r));
      const looked = lookupsOf(r, index).map((l) => {
        const { found, remote } = resolve(r, l.pairs, l.value);
        if (found.length) return { attr: l.attr, found, inferred: remote ? found : [] };
        return { attr: l.attr, found: missing(r, l.pairs, l.value, l.label), inferred: [] };
      });
      const hosts = r.type in HOSTS_OF_ZONE && refsOf(expressions?.zone_id, index).length === 0 && !looked.some((l) => l.attr === 'zone_id' && l.found.length) ? zonesByHost(r, zones.filter((z) => sameAccount(z, r))) : [];
      const all = [...looked, ...(hosts.length ? [{ attr: 'zone_id', found: hosts, inferred: hosts.filter((h) => !sameStack(index.get(h), r)) }] : [])];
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

export const withNamedRefs = (index) => withLookups(withZoneTwins(index));
