import { refsOf, sameStack } from '../plan.mjs';
import { isSupportedType } from './catalog.mjs';

const WORKERS = Object.freeze([['cloudflare_workers_script', 'script_name'], ['cloudflare_worker', 'name']]);
const QUEUES = Object.freeze([['cloudflare_queue', 'queue_id'], ['cloudflare_queue', 'id']]);
const QUEUE_NAMES = Object.freeze([['cloudflare_queue', 'queue_name']]);
const BUCKETS = Object.freeze([['cloudflare_r2_bucket', 'name']]);

const NAMED_ATTRIBUTES = Object.freeze({
  cloudflare_workers_route: { script: WORKERS },
  cloudflare_workers_custom_domain: { service: WORKERS },
  cloudflare_workers_cron_trigger: { script_name: WORKERS },
  cloudflare_workers_script_subdomain: { script_name: WORKERS },
  cloudflare_workers_deployment: { script_name: WORKERS },
  cloudflare_workflow: { script_name: WORKERS },
  cloudflare_queue_consumer: { queue_id: QUEUES, script_name: WORKERS },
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

function bindingTargets(r, candidates) {
  return (Array.isArray(r.values?.bindings) ? r.values.bindings : []).flatMap((binding) =>
    Object.entries(BINDING_TARGETS[binding?.type] ?? {}).flatMap(([key, pairs]) => namedIn(candidates, pairs, binding[key])),
  );
}

function resolvedNames(r, index, candidates) {
  const named = Object.entries(NAMED_ATTRIBUTES[r.type] ?? {})
    .filter(([attr]) => refsOf(r.expressions?.[attr], index).length === 0)
    .map(([attr, pairs]) => [attr, withResolved(r.expressions?.[attr], namedIn(candidates, pairs, r.values?.[attr]))]);
  const bindings = BINDING_HOLDERS.has(r.type) ? [['bindings', withResolved(r.expressions?.bindings, bindingTargets(r, candidates))]] : [];
  return Object.fromEntries([...named, ...bindings].filter(([, expr]) => expr !== undefined));
}

export function withNamedRefs(index) {
  const candidates = [...index.values()].filter((r) => r.mode === 'managed' && isSupportedType(r.type));
  return new Map(
    [...index.entries()].map(([address, r]) => {
      if (r.mode !== 'managed' || !(r.type in NAMED_ATTRIBUTES || BINDING_HOLDERS.has(r.type))) return [address, r];
      const local = candidates.filter((c) => c.address !== address && sameStack(c, r));
      return [address, Object.freeze({ ...r, expressions: { ...r.expressions, ...resolvedNames(r, index, local) } })];
    }),
  );
}
