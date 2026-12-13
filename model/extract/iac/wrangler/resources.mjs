import { reference } from '../intermediate.mjs';

const listOf = (value) => (Array.isArray(value) ? value : value == null ? [] : [value]);
const usable = (value) => typeof value === 'string' && value !== '';
const labelOf = (value) => value.replace(/[^\w-]/g, '_');

const binding = (type, name, fields) => ({ type, name, ...Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)) });

const BINDINGS = Object.freeze([
  ['kv_namespaces', (b) => binding('kv_namespace', b.binding, { namespace_id: b.id })],
  ['r2_buckets', (b) => binding('r2_bucket', b.binding, { bucket_name: b.bucket_name, jurisdiction: b.jurisdiction })],
  ['d1_databases', (b) => binding('d1', b.binding, { id: b.database_id })],
  ['services', (b) => binding('service', b.binding, { service: b.service, entrypoint: b.entrypoint })],
  ['hyperdrive', (b) => binding('hyperdrive', b.binding, { id: b.id })],
  ['vectorize', (b) => binding('vectorize', b.binding, { index_name: b.index_name })],
  ['analytics_engine_datasets', (b) => binding('analytics_engine', b.binding, { dataset: b.dataset })],
  ['mtls_certificates', (b) => binding('mtls_certificate', b.binding, { certificate_id: b.certificate_id })],
  ['dispatch_namespaces', (b) => binding('dispatch_namespace', b.binding, { namespace: b.namespace })],
  ['secrets_store_secrets', (b) => binding('secrets_store_secret', b.binding, { store_id: b.store_id, secret_name: b.secret_name })],
  ['ai_search', (b) => binding('ai_search', b.binding, { instance_name: b.instance_name })],
  ['ai_search_namespaces', (b) => binding('ai_search_namespace', b.binding, { namespace: b.namespace })],
  ['flagship', (b) => binding('flagship', b.binding, { app_id: b.app_id })],
  ['pipelines', (b) => binding('pipelines', b.binding, { pipeline: b.pipeline })],
  ['vpc_services', (b) => binding('vpc_service', b.binding, { service_id: b.service_id })],
  ['send_email', (b) => binding('send_email', b.name, { destination_address: b.destination_address })],
]);

function bindingsOf(worker) {
  const listed = BINDINGS.flatMap(([key, make]) => listOf(worker[key]).map(make));
  const queues = listOf(worker.queues?.producers).map((b) => binding('queue', b.binding, { queue_name: b.queue }));
  const objects = listOf(worker.durable_objects?.bindings).map((b) => binding('durable_object_namespace', b.name, { class_name: b.class_name, script_name: b.script_name }));
  const workflows = listOf(worker.workflows).map((b) => binding('workflow', b.binding, { workflow_name: b.name, class_name: b.class_name, script_name: b.script_name }));
  const single = ['ai', 'browser', 'images'].filter((key) => worker[key]?.binding).map((key) => binding(key, worker[key].binding, {}));
  const vars = Object.entries(worker.vars ?? {}).map(([name, value]) => (typeof value === 'string' ? binding('plain_text', name, { text: value }) : binding('json', name, { json: JSON.stringify(value) })));
  return [...listed, ...queues, ...objects, ...workflows, ...single, ...vars];
}

const routesOf = (worker) => [...listOf(worker.route), ...listOf(worker.routes)].map((r) => (typeof r === 'string' ? { pattern: r } : r)).filter((r) => usable(r?.pattern));

const zoneOf = (route) => (usable(route.zone_name) ? { name: route.zone_name } : usable(route.zone_id) ? { id: route.zone_id, zone_id: route.zone_id } : null);
const zoneLabel = (zone) => labelOf(zone.name ?? zone.id);

function zoneRef(route) {
  const zone = zoneOf(route);
  if (!zone) return {};
  const address = `data.cloudflare_zone.${zoneLabel(zone)}`;
  return { expressions: { zone_id: reference(`${address}.id`, address) } };
}

function routeResources(worker, label) {
  return routesOf(worker).map((route, i) =>
    route.custom_domain
      ? { type: 'cloudflare_workers_custom_domain', name: `${label}_${i}`, values: { hostname: route.pattern, service: worker.name, zone_name: route.zone_name, environment: worker.environment, account_id: worker.account_id }, ...zoneRef(route) }
      : { type: 'cloudflare_workers_route', name: `${label}_${i}`, values: { pattern: route.pattern, script: worker.name }, ...zoneRef(route) },
  );
}

function zoneResources(workers) {
  const zones = workers.flatMap(routesOf).map(zoneOf).filter(Boolean);
  return [...new Map(zones.map((zone) => [zoneLabel(zone), zone])).entries()].map(([name, values]) => ({ type: 'cloudflare_zone', name, mode: 'data', values }));
}

function workerResources(worker) {
  const label = labelOf(worker.name);
  const account = usable(worker.account_id) ? { account_id: worker.account_id } : {};
  const routes = routeResources(worker, label);
  const workersDev = typeof worker.workers_dev === 'boolean' ? worker.workers_dev : routes.length === 0;
  const crons = listOf(worker.triggers?.crons);
  return [
    { type: 'cloudflare_workers_script', name: label, values: { script_name: worker.name, ...account, compatibility_date: worker.compatibility_date, main_module: worker.main, bindings: bindingsOf(worker), tail_consumers: listOf(worker.tail_consumers).map((t) => ({ service: t.service, environment: t.environment })) } },
    { type: 'cloudflare_workers_script_subdomain', name: label, values: { script_name: worker.name, enabled: workersDev, ...account } },
    ...routes,
    ...(crons.length ? [{ type: 'cloudflare_workers_cron_trigger', name: label, values: { script_name: worker.name, schedules: crons.map((cron) => ({ cron })), ...account } }] : []),
    ...listOf(worker.queues?.consumers).map((c, i) => ({ type: 'cloudflare_queue_consumer', name: `${label}_${i}`, values: { queue_name: c.queue, script_name: worker.name, dead_letter_queue: c.dead_letter_queue, ...account } })),
    ...listOf(worker.workflows)
      .filter((w) => !usable(w.script_name) && usable(w.name))
      .map((w) => ({ type: 'cloudflare_workflow', name: labelOf(w.name), values: { workflow_name: w.name, class_name: w.class_name, script_name: worker.name, ...account } })),
  ];
}

const withoutUndefined = (value) => JSON.parse(JSON.stringify(value));

export function toResources(workers) {
  const named = workers.filter((w) => usable(w.name));
  return [...zoneResources(named), ...named.flatMap(workerResources)].map((r) => ({ ...r, values: withoutUndefined(r.values) }));
}
