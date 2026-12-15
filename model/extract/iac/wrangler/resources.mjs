import { reference } from '../intermediate.mjs';

const listOf = (value) => (Array.isArray(value) ? value : value == null ? [] : [value]);
const usable = (value) => typeof value === 'string' && value !== '';
const labelOf = (value) => value.replace(/[^\w-]/g, '_');

const binding = (type, name, fields) => ({ type, name, ...Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)) });

// https://github.com/cloudflare/workers-sdk/blob/4bdaacb4b8dd9ed85df1b3b2ff3653758be82178/packages/wrangler/src/deployment-bundle/auto-provisioned-name.ts
const provisionedName = (worker, bindingName) => `${worker.name}-${String(bindingName).toLowerCase().replaceAll('_', '-')}`;

const readOf = (type, name, values) => ({ address: `data.${type}.${labelOf(name)}`, type, name: labelOf(name), values });

const databaseRead = (b, worker) => {
  const name = usable(b.database_name) ? b.database_name : provisionedName(worker, b.binding);
  return readOf('cloudflare_d1_database', name, { name, database_id: b.database_id });
};

const BINDINGS = Object.freeze([
  ['kv_namespaces', (b, w) => (usable(b.id) ? { binding: binding('kv_namespace', b.binding, { namespace_id: b.id }) } : { binding: binding('kv_namespace', b.binding, {}), read: readOf('cloudflare_workers_kv_namespace', provisionedName(w, b.binding), { title: provisionedName(w, b.binding) }) })],
  ['r2_buckets', (b, w) => ({ binding: binding('r2_bucket', b.binding, { bucket_name: usable(b.bucket_name) ? b.bucket_name : provisionedName(w, b.binding), jurisdiction: b.jurisdiction }) })],
  ['d1_databases', (b, w) => (!usable(b.database_name) && usable(b.database_id) ? { binding: binding('d1', b.binding, { id: b.database_id }) } : { binding: binding('d1', b.binding, {}), read: databaseRead(b, w) })],
  ['services', (b) => ({ binding: binding('service', b.binding, { service: b.service, entrypoint: b.entrypoint }) })],
  ['hyperdrive', (b) => ({ binding: binding('hyperdrive', b.binding, { id: b.id }) })],
  ['vectorize', (b) => ({ binding: binding('vectorize', b.binding, { index_name: b.index_name }) })],
  ['analytics_engine_datasets', (b) => ({ binding: binding('analytics_engine', b.binding, { dataset: b.dataset }) })],
  ['mtls_certificates', (b) => ({ binding: binding('mtls_certificate', b.binding, { certificate_id: b.certificate_id }) })],
  ['dispatch_namespaces', (b, w) => ({ binding: binding('dispatch_namespace', b.binding, { namespace: usable(b.namespace) ? b.namespace : provisionedName(w, b.binding) }) })],
  ['secrets_store_secrets', (b) => ({ binding: binding('secrets_store_secret', b.binding, { store_id: b.store_id, secret_name: b.secret_name }) })],
  ['ai_search', (b, w) => ({ binding: binding('ai_search', b.binding, { instance_name: usable(b.instance_name) ? b.instance_name : provisionedName(w, b.binding) }) })],
  ['ai_search_namespaces', (b) => ({ binding: binding('ai_search_namespace', b.binding, { namespace: b.namespace }) })],
  ['flagship', (b) => ({ binding: binding('flagship', b.binding, { app_id: b.app_id }) })],
  ['pipelines', (b) => ({ binding: binding('pipelines', b.binding, { pipeline: b.pipeline }) })],
  ['vpc_services', (b) => ({ binding: binding('vpc_service', b.binding, { service_id: b.service_id }) })],
  ['send_email', (b) => ({ binding: binding('send_email', b.name, { destination_address: b.destination_address }) })],
]);

function bindingsOf(worker) {
  const listed = BINDINGS.flatMap(([key, make]) => listOf(worker[key]).map((b) => make(b, worker)));
  const plain = (b) => ({ binding: b });
  const queues = listOf(worker.queues?.producers).map((b) => plain(binding('queue', b.binding, { queue_name: b.queue })));
  const objects = listOf(worker.durable_objects?.bindings).map((b) => plain(binding('durable_object_namespace', b.name, { class_name: b.class_name, script_name: b.script_name })));
  const workflows = listOf(worker.workflows).map((b) => plain(binding('workflow', b.binding, { workflow_name: b.name, class_name: b.class_name, script_name: b.script_name })));
  const single = ['ai', 'browser', 'images'].filter((key) => worker[key]?.binding).map((key) => plain(binding(key, worker[key].binding, {})));
  const vars = Object.entries(worker.vars ?? {}).map(([name, value]) => plain(typeof value === 'string' ? binding('plain_text', name, { text: value }) : binding('json', name, { json: JSON.stringify(value) })));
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
  const made = bindingsOf(worker);
  return [
    { type: 'cloudflare_workers_script', name: label, values: { script_name: worker.name, ...account, compatibility_date: worker.compatibility_date, main_module: worker.main, bindings: made.map((m) => m.binding), tail_consumers: listOf(worker.tail_consumers).map((t) => ({ service: t.service, environment: t.environment })) }, ...(made.some((m) => m.read) ? { expressions: { bindings: referenceTo(made.map((m) => m.read).filter(Boolean)) } } : {}) },
    { type: 'cloudflare_workers_script_subdomain', name: label, values: { script_name: worker.name, enabled: workersDev, ...account } },
    ...routes,
    ...(crons.length ? [{ type: 'cloudflare_workers_cron_trigger', name: label, values: { script_name: worker.name, schedules: crons.map((cron) => ({ cron })), ...account } }] : []),
    ...listOf(worker.queues?.consumers).map((c, i) => ({ type: 'cloudflare_queue_consumer', name: `${label}_${i}`, values: { queue_name: c.queue, script_name: worker.name, dead_letter_queue: c.dead_letter_queue, ...account } })),
    ...listOf(worker.workflows)
      .filter((w) => !usable(w.script_name) && usable(w.name))
      .map((w) => ({ type: 'cloudflare_workflow', name: labelOf(w.name), values: { workflow_name: w.name, class_name: w.class_name, script_name: worker.name, ...account } })),
  ];
}

const PAGES_INHERITED = new Set(['name', 'pages_build_output_dir', 'compatibility_date', 'compatibility_flags', 'send_metrics', 'limits', 'placement', 'upload_source_maps', 'account_id']);

function pagesDeployment(config, own) {
  if (!own) return config;
  const inherited = Object.fromEntries(Object.entries(config).filter(([key]) => PAGES_INHERITED.has(key)));
  const overridesBindings = Object.keys(own).some((key) => !PAGES_INHERITED.has(key));
  const bindings = overridesBindings ? {} : Object.fromEntries(Object.entries(config).filter(([key]) => !PAGES_INHERITED.has(key) && key !== 'env'));
  return { ...inherited, ...bindings, ...own };
}

const byBinding = (list, value) => Object.fromEntries(listOf(list).filter((b) => usable(b?.binding)).map((b) => [b.binding, withoutUndefined(value(b))]));

function pagesReads(deployment) {
  const databases = listOf(deployment.d1_databases).filter((b) => usable(b?.binding) && usable(b.database_name)).map((b) => databaseRead(b, deployment));
  const objects = listOf(deployment.durable_objects?.bindings).filter((b) => usable(b?.script_name)).map((b) => readOf('cloudflare_workers_script', b.script_name, { script_name: b.script_name }));
  return [...databases, ...objects];
}

function pagesBindings(deployment) {
  return {
    compatibility_date: deployment.compatibility_date,
    compatibility_flags: deployment.compatibility_flags,
    kv_namespaces: byBinding(deployment.kv_namespaces, (b) => ({ namespace_id: b.id })),
    d1_databases: byBinding(deployment.d1_databases, (b) => (usable(b.database_name) ? {} : { id: b.database_id })),
    r2_buckets: byBinding(deployment.r2_buckets, (b) => ({ name: b.bucket_name, jurisdiction: b.jurisdiction })),
    services: byBinding(deployment.services, (b) => ({ service: b.service, environment: b.environment, entrypoint: b.entrypoint })),
    queue_producers: byBinding(deployment.queues?.producers, (b) => ({ name: b.queue })),
    hyperdrive_bindings: byBinding(deployment.hyperdrive, (b) => ({ id: b.id })),
    vectorize_bindings: byBinding(deployment.vectorize, (b) => ({ index_name: b.index_name })),
    analytics_engine_datasets: byBinding(deployment.analytics_engine_datasets, (b) => ({ dataset: b.dataset })),
    durable_object_namespaces: Object.fromEntries(listOf(deployment.durable_objects?.bindings).filter((b) => usable(b?.name)).map((b) => [b.name, {}])),
    ai_bindings: deployment.ai?.binding ? { [deployment.ai.binding]: {} } : {},
    env_vars: Object.fromEntries(Object.entries(deployment.vars ?? {}).map(([name, value]) => [name, { type: 'plain_text', value: typeof value === 'string' ? value : JSON.stringify(value) }])),
  };
}

const asData = (reads) => [...new Map(reads.map((read) => [read.address, read])).values()].map(({ type, name, values }) => ({ type, name, mode: 'data', values }));
const referenceTo = (reads) => reference(reads.flatMap((read) => [`${read.address}.id`, read.address]));

export function pagesResources(config) {
  if (!usable(config.name)) return [];
  const env = config.env ?? {};
  const deployments = ['production', 'preview'].map((name) => [name, pagesDeployment(config, env[name])]);
  const reads = deployments.flatMap(([, deployment]) => pagesReads(deployment));
  const account = usable(config.account_id) ? { account_id: config.account_id } : {};
  const project = {
    type: 'cloudflare_pages_project',
    name: labelOf(config.name),
    values: withoutUndefined({ name: config.name, ...account, deployment_configs: Object.fromEntries(deployments.map(([name, deployment]) => [name, pagesBindings(deployment)])) }),
    ...(reads.length ? { expressions: { deployment_configs: referenceTo(reads) } } : {}),
  };
  return [...asData(reads).map((r) => ({ ...r, values: withoutUndefined(r.values) })), project];
}

function withoutUndefined(value) {
  return JSON.parse(JSON.stringify(value));
}

const readResources = (workers) => asData(workers.flatMap((w) => bindingsOf(w).map((m) => m.read).filter(Boolean)));

export function toResources(workers) {
  const named = workers.filter((w) => usable(w.name));
  return [...zoneResources(named), ...readResources(named), ...named.flatMap(workerResources)].map((r) => ({ ...r, values: withoutUndefined(r.values) }));
}

export function withoutDuplicateReads(resources) {
  const keyOf = (r) => `${r.mode ?? 'managed'}.${r.type}.${r.name}`;
  const merged = Map.groupBy(resources, keyOf);
  return [...merged.values()].map(([first, ...rest]) => (rest.length && first.mode === 'data' ? { ...first, values: Object.assign({}, ...[first, ...rest].map((r) => r.values)) } : first));
}
