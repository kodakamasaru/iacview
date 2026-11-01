// 試作: GCP の plan を、今の正本の語彙に変換する（製品コードではない）
import { readFileSync, writeFileSync } from 'node:fs';
const p = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const cfg = new Map(p.configuration.root_module.resources.map((r) => [r.address, r]));
const all = p.planned_values.root_module.resources;
const of = (t) => all.filter((r) => r.type === t);
const refs = (e) => (e?.references ?? []).filter((x) => /^google_[\w]+\.\w+$/.test(x));
const ref = (a, k) => refs(cfg.get(a).expressions[k])[0];
const ROLE = { google_compute_network: 'network', google_compute_subnetwork: 'subnet', google_service_account: 'identity', google_compute_router_nat: 'nat' };
const NODES = new Set(['google_compute_network', 'google_compute_instance', 'google_sql_database_instance', 'google_storage_bucket', 'google_cloud_run_v2_service', 'google_service_account', 'google_compute_router_nat']);
const SERVICE = { google_storage_bucket: 'storage', google_sql_database_instance: 'cloudsql', google_cloud_run_v2_service: 'run', google_compute_instance: 'compute' };
const region = 'asia-northeast1';
const rels = []; const rel = (type, from, to, extra = {}) => rels.push({ id: `${type}:${from}->${to}${extra.key ? `@${extra.key}` : ''}`, type, from, to, basis: extra.basis ?? 'declared', detail: extra.detail ?? {}, evidence: extra.evidence ?? [{ address: from }] });
const netOf = (a) => ref(a, 'network');
const instances = of('google_compute_instance');
const nicSubnet = (i) => refs(cfg.get(i.address).expressions.network_interface?.[0]?.subnetwork)[0];
const saOf = (i) => refs(cfg.get(i.address).expressions.service_account?.[0]?.email)[0];
for (const s of of('google_compute_subnetwork')) rel('in-vpc', s.address, netOf(s.address));
for (const i of instances) { rel('in-subnet', i.address, nicSubnet(i)); const net = netOf(nicSubnet(i)); rel('in-vpc', i.address, net); if (saOf(i)) rel('runs-as', i.address, saOf(i), { detail: { as: 'サービスアカウント' } }); }
const run = of('google_cloud_run_v2_service');
for (const r of run) { const sa = refs(cfg.get(r.address).expressions.template?.[0]?.service_account)[0]; if (sa) rel('runs-as', r.address, sa, { detail: { as: 'サービスアカウント' } }); }
const nat = of('google_compute_router_nat');
for (const n of nat) rel('in-vpc', n.address, netOf(ref(n.address, 'router')));
// ファイアウォール: 対象はタグかサービスアカウント。実体への解決はタグの値の一致
const ports = (fw) => fw.values.allow.flatMap((a) => a.ports.map((x) => { const [from, to = from] = x.split('-').map(Number); return { protocol: a.protocol, from, to }; }));
const accessPorts = new Map();
for (const fw of of('google_compute_firewall')) {
  const tags = fw.values.target_tags ?? []; const tsa = refs(cfg.get(fw.address).expressions.target_service_accounts);
  const targets = instances.filter((i) => (i.values.tags ?? []).some((t) => tags.includes(t)) || tsa.includes(saOf(i)));
  for (const t of targets) rel('in-firewall', t.address, fw.address);
  const ev = [{ address: fw.address }];
  for (const c of fw.values.source_ranges ?? []) ports(fw).forEach((pt, n) => { rel('firewall-allow', `cidr:${c}`, fw.address, { key: `${fw.address}#${n}`, detail: { rule: fw.address, ports: pt, cidr: c }, evidence: ev }); if (c === '0.0.0.0/0') for (const t of targets) accessPorts.set(t.address, [...(accessPorts.get(t.address) ?? []), { pt, ev }]); });
  for (const sa of refs(cfg.get(fw.address).expressions.source_service_accounts)) ports(fw).forEach((pt, n) => { for (const src of instances.filter((i) => saOf(i) === sa)) rel('in-firewall', src.address, `sa-group:${sa}`); rel('firewall-allow', `sa-group:${sa}`, fw.address, { key: `${fw.address}#${n}`, detail: { rule: fw.address, ports: pt }, evidence: ev }); });
}
const exposure = new Map();
for (const i of instances) { const external = i.values.network_interface[0].access_config.length > 0; const open = accessPorts.get(i.address) ?? []; const pub = external && open.length > 0; exposure.set(i.address, pub ? 'public' : 'private'); if (pub) rel('internet-access', 'internet', i.address, { basis: 'resolved', detail: { via: 'network', ports: open.map((o) => o.pt) }, evidence: open.flatMap((o) => o.ev), key: i.address }); }
const sql = of('google_sql_database_instance');
for (const d of sql) { const ip = d.values.settings[0].ip_configuration[0]; const nets = ip.authorized_networks ?? []; const pub = ip.ipv4_enabled && nets.some((n) => n.value === '0.0.0.0/0'); exposure.set(d.address, pub ? 'public' : 'private'); if (pub) rel('internet-access', 'internet', d.address, { basis: 'declared', detail: { via: 'policy', ports: [] }, evidence: [{ text: '承認済みネットワーク', address: d.address }] }); }
// 権限: member をリソースへの関係に解決する
const byEmail = (member) => of('google_service_account').find((s) => member === `serviceAccount:${s.values.email ?? `${s.values.account_id}@demo-project.iam.gserviceaccount.com`}`)?.address;
for (const m of of('google_storage_bucket_iam_member')) {
  const bucket = ref(m.address, 'bucket');
  if (m.values.member === 'allUsers') { exposure.set(bucket, 'public'); rel('internet-access', 'internet', bucket, { basis: 'declared', detail: { via: 'policy', ports: [] }, evidence: [{ text: 'allUsers に公開', address: m.address }] }); continue; }
  const sa = refs(cfg.get(m.address).expressions.member)[0];
  rel('grant', sa, bucket, { basis: 'resolved', detail: { scope: { targets: 'listed', actions: 'listed' }, actions: [m.values.role], services: ['storage'] }, evidence: [{ address: m.address }] });
}
const WIDE = new Set(['roles/editor', 'roles/owner']);
for (const m of of('google_project_iam_member')) { const sa = refs(cfg.get(m.address).expressions.member)[0]; { const level = WIDE.has(m.values.role) ? 'all' : 'unknown'; rel('grant', sa, `preset:${m.values.role}`, { basis: 'resolved', detail: { scope: { targets: level, actions: level }, actions: [], services: [], known: true }, evidence: [{ address: m.address }] }); } }
for (const m of of('google_cloud_run_v2_service_iam_member')) if (m.values.member === 'allUsers') { const r = ref(m.address, 'name'); exposure.set(r, 'public'); rel('internet-access', 'internet', r, { basis: 'declared', detail: { via: 'endpoint', ports: [] }, evidence: [{ text: 'allUsers に公開', address: m.address }] }); }
const resources = all.map((r) => { const v = r.values; const node = NODES.has(r.type); return {
  id: r.address, type: r.type, managed: true, name: r.name, nameHints: [r.name], node, displayName: v.name ?? v.account_id ?? r.name, values: { ...(v.name ? { name: v.name } : {}), ...(v.ip_cidr_range ? { cidr: v.ip_cidr_range } : {}), ...(v.zone ? { zone: v.zone } : {}) },
  service: SERVICE[r.type] ?? null, region, ...(ROLE[r.type] ? { role: ROLE[r.type] } : {}), ...(exposure.has(r.address) ? { exposure: exposure.get(r.address) } : {}), ...(node ? { summary: '', settings: [], attrs: {}, related: [] } : {}) }; });
writeFileSync(process.argv[3], JSON.stringify({ schema: 'infralens.facts/2', meta: { region, accounts: {}, prefix: '', generatedFrom: 'terraform show -json', toolVersion: p.terraform_version }, resources, relations: rels, sources: {}, sourceAliases: {} }, null, 2));
console.log('resources', resources.length, 'nodes', resources.filter((r) => r.node).length, 'relations', rels.length);
