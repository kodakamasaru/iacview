#!/usr/bin/env node
// https://cloud.google.com/icons
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const ROOT = resolve(new URL('../../..', import.meta.url).pathname);
const iconFile = (name) => join(ROOT, 'clouds/gcp/icons', name, `gcp-${name}.svg`);

const core = (folder, file) => `core-products-icons/Unique Icons/${folder}/SVG/${file}-512-color.svg`;
const coreRgb = (folder, file) => `core-products-icons/Unique Icons/${folder}/SVG/${file}-512-color-rgb.svg`;
const category = (folder, file) => `category-icons/Category Icons/${folder}/SVG/${file}-512-color.svg`;
const legacy = (name) => `google-cloud-legacy-icons/${name}/${name}.svg`;

export const GCP_ICON_FILES = Object.freeze({
  'compute-engine': coreRgb('Compute Engine', 'ComputeEngine'),
  gke: core('GKE', 'GKE'),
  'cloud-run': coreRgb('Cloud Run', 'CloudRun'),
  'cloud-sql': core('Cloud SQL', 'CloudSQL'),
  spanner: core('Cloud Spanner', 'CloudSpanner'),
  'cloud-storage': core('Cloud Storage', 'Cloud_Storage'),
  bigquery: core('BigQuery', 'BigQuery'),
  alloydb: core('AlloyDB', 'AlloyDB'),
  'vertex-ai': core('Vertex AI', 'VertexAI'),
  looker: core('Looker', 'Looker'),
  apigee: coreRgb('Apigee', 'Apigee'),
  scc: core('Security Command Center', 'SecurityCommandCenter'),
  anthos: core('Anthos', 'Anthos'),
  'distributed-cloud': core('Distributed Cloud', 'DistributedCloud'),
  'ai-hypercomputer': core('AI Hypercomputer', 'AIHypercomputer'),
  web3: category('Web3', 'Web3'),
  'ai-ml': category('AI _ Machine Learning', 'AIMachineLearning'),
  agents: category('Agents', 'Agents'),
  databases: category('Databases', 'Databases'),
  storage: category('Storage', 'Storage'),
  'data-analytics': category('Data Analytics', 'DataAnalytics'),
  'developer-tools': `category-icons/Category Icons/Developer Tools/SVG/Developer_Tools-512-color.svg`,
  'integration-services': category('Integration Services', 'IntegrationServices'),
  'media-services': category('Media Services', 'MediaServices'),
  'management-tools': category('Management Tools', 'ManagementTools'),
  'web-mobile': category('Web & Mobile', 'WebMobile'),
  vpc: legacy('virtual_private_cloud'),
  'cloud-router': legacy('cloud_router'),
  'cloud-nat': legacy('cloud_nat'),
  'cloud-vpn': legacy('cloud_vpn'),
  'private-service-connect': legacy('private_service_connect'),
  'private-connectivity': legacy('private_connectivity'),
  'load-balancing': legacy('cloud_load_balancing'),
  'cloud-armor': legacy('cloud_armor'),
  'cloud-dns': legacy('cloud_dns'),
  'cloud-domains': legacy('cloud_domains'),
  'network-connectivity-center': legacy('network_connectivity_center'),
  'network-security': legacy('network_security'),
  'service-discovery': legacy('service_discovery'),
  beyondcorp: legacy('beyondcorp'),
  'cloud-endpoints': legacy('cloud_endpoints'),
  'api-gateway': legacy('cloud_api_gateway'),
  'persistent-disk': legacy('persistent_disk'),
  'cloud-functions': legacy('cloud_functions'),
  'app-engine': legacy('app_engine'),
  dataflow: legacy('dataflow'),
  dataproc: legacy('dataproc'),
  'dataproc-metastore': legacy('dataproc_metastore'),
  'cloud-composer': legacy('cloud_composer'),
  'data-fusion': legacy('cloud_data_fusion'),
  'cloud-tpu': legacy('cloud_tpu'),
  'vmware-engine': legacy('vmware_engine'),
  transfer: legacy('transfer'),
  connectors: legacy('connectors'),
  'ai-platform': legacy('ai_platform'),
  'document-ai': legacy('document_ai'),
  dialogflow: legacy('dialogflow'),
  'dialogflow-cx': legacy('dialogflow_cx'),
  memorystore: legacy('memorystore'),
  bigtable: legacy('bigtable'),
  firestore: legacy('firestore'),
  'analytics-hub': legacy('analytics_hub'),
  'data-catalog': legacy('data_catalog'),
  dataplex: legacy('dataplex'),
  datastream: legacy('datastream'),
  'database-migration': legacy('database_migration_service'),
  'cloud-healthcare': legacy('cloud_healthcare_api'),
  filestore: legacy('filestore'),
  pubsub: legacy('pubsub'),
  'cloud-scheduler': legacy('cloud_scheduler'),
  'cloud-tasks': legacy('cloud_tasks'),
  eventarc: legacy('eventarc'),
  workflows: legacy('workflows'),
  'cloud-asset-inventory': legacy('cloud_asset_inventory'),
  'cloud-logging': legacy('cloud_logging'),
  'cloud-monitoring': legacy('cloud_monitoring'),
  'artifact-registry': legacy('artifact_registry'),
  'container-registry': legacy('container_registry'),
  'cloud-build': legacy('cloud_build'),
  'cloud-deploy': legacy('cloud_deploy'),
  'deployment-manager': legacy('cloud_deployment_manager'),
  iam: legacy('identity_and_access_management'),
  'secret-manager': legacy('secret_manager'),
  kms: legacy('key_management_service'),
  'certificate-manager': legacy('certificate_manager'),
  'certificate-authority': legacy('certificate_authority_service'),
  'managed-ad': legacy('managed_service_for_microsoft_active_directory'),
  'access-context-manager': legacy('access_context_manager'),
  'binary-authorization': legacy('binary_authorization'),
  'identity-platform': legacy('identity_platform'),
  security: legacy('security'),
  dlp: legacy('data_loss_prevention_api'),
});

// https://github.com/cytoscape/cytoscape.js/blob/master/src/extensions/renderer/canvas/drawing-images.mjs
function withIntrinsicSizeOfViewBox(svg) {
  const [, w, h] = svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/) ?? [];
  if (!w) throw new Error('viewBox なし');
  const open = svg.indexOf('<svg');
  const end = svg.indexOf('>', open);
  const head = svg.slice(open, end).replace(/\s(?:width|height)="[^"]*"/g, '');
  return `${svg.slice(0, open)}${head.replace('<svg', `<svg width="${w}" height="${h}"`)}${svg.slice(end)}`;
}

const dir = process.argv[2];
if (!dir) {
  process.stderr.write('usage: clouds/gcp/scripts/icons.mjs <展開したディレクトリ>\n');
  process.exit(1);
}
for (const [name, file] of Object.entries(GCP_ICON_FILES)) {
  mkdirSync(dirname(iconFile(name)), { recursive: true });
  writeFileSync(iconFile(name), withIntrinsicSizeOfViewBox(readFileSync(join(dir, file), 'utf8')));
}
process.stdout.write(`${Object.keys(GCP_ICON_FILES).length} 個のアイコンをコピーしました\n`);
