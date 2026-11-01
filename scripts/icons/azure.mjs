#!/usr/bin/env node
// Microsoft の Azure Public Service Icons（https://learn.microsoft.com/azure/architecture/icons/ の配布物）から、
// 図で使うものだけを viewer/public/icons/azure-*.svg にコピーする。配布物は npm に無いので、展開した場所を引数で渡す。
//   node scripts/icons/azure.mjs <最新の版の Icons> <V22 の Icons>
// Microsoft Purview は V23 で配布物から外れたので、V22 から取る。同じ名前は最新の版を優先する。
// 図形は変えない。Cytoscape は viewBox だけの SVG を正しい大きさで描けないので、viewBox と同じ width / height だけをそろえる。
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(new URL('../..', import.meta.url).pathname);
const DEST = join(ROOT, 'viewer/public/icons');
const SOURCES = process.argv.slice(2, 4);
// 種類の表の外で使うもの（枠のアイコン）
const FRAME_ICONS = Object.freeze(['subscriptions', 'subnet']);

// コピー先の名前（azure- を除く）→ 配布物のファイル名の、番号と icon-service- より後ろ。無いものは名前の表記のとおり
const SPECIAL = Object.freeze({
  'expressroute-circuits': 'ExpressRoute-Circuits',
  'expressroute-direct': 'ExpressRoute-Direct',
  'hd-insight-clusters': 'HD-Insight-Clusters',
  'cdn-profiles': 'CDN-Profiles',
  'dns-zones': 'DNS-Zones',
  'dns-private-resolver': 'DNS-Private-Resolver',
  'ddos-protection-plans': 'DDoS-Protection-Plans',
  'vm-scale-sets': 'VM-Scale-Sets',
  'sql-server': 'SQL-Server',
  'sql-database': 'SQL-Database',
  'sql-elastic-pools': 'SQL-Elastic-Pools',
  'sql-managed-instance': 'SQL-Managed-Instance',
  'azure-database-postgresql-server': 'Azure-Database-PostgreSQL-Server',
  'azure-database-postgresql-server-group': 'Azure-Database-PostgreSQL-Server-Group',
  'azure-database-mysql-server': 'Azure-Database-MySQL-Server',
  'azure-database-mariadb-server': 'Azure-Database-MariaDB-Server',
  'azure-cosmos-db': 'Azure-Cosmos-DB',
  'azure-documentdb': 'Azure-DocumentDB',
  'azure-netapp-files': 'Azure-NetApp-Files',
  'azure-ad-b2c': 'Azure-AD-B2C',
  'azure-api-for-fhir': 'Azure-API-for-FHIR',
  'ai-foundry': 'AI-Foundry',
  'api-management-services': 'API-Management-Services',
  'signalr': 'SignalR',
  'pubsub': 'pubsub',
  'iot-hub': 'IoT-Hub',
  'iot-central-applications': 'IoT-Central-Applications',
  'devtest-labs': 'DevTest-Labs',
  'nat': 'NAT',
  'azureattestation': 'AzureAttestation',
  'web-application-firewall-policies': 'Web-Application-Firewall-Policies(WAF)',
  'azure-vmware-solution': 'Azure-VMware-Solution',
  'microsoft-dev-box': 'Microsoft-Dev-Box',
  'azure-maps-accounts': 'Azure-Maps-Accounts',
  'front-door-and-cdn-profiles': 'Front-Door-and-CDN-Profiles',
  'virtual-wans': 'Virtual-WANs',
  'virtual-wan-hub': 'Virtual-WAN-Hub',
  'azure-red-hat-openshift': 'Azure-Red-Hat-OpenShift',
  'elastic-san': 'Elastic-SAN',
  'power-bi-embedded': 'Power-BI-Embedded',
  'device-update-iot-hub': 'Device-Update-IoT-Hub',
});

/** 配布物の SVG の名前 → パス。同じ名前は分類の違いだけなので、最初のもの */
function iconFiles(dir) {
  return new Map(readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return [...iconFiles(path)];
    const name = entry.match(/icon-service-(.+)\.svg$/)?.[1];
    return name ? [[name, path]] : [];
  }));
}

function withSize(svg) {
  const [, w, h] = svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/) ?? [];
  if (!w) return svg;
  const head = svg.slice(0, svg.indexOf('>')).replace(/\s(?:width|height)="[^"]*"/g, '');
  return `${head.replace('<svg ', `<svg width="${w}" height="${h}" `)}${svg.slice(svg.indexOf('>'))}`;
}

const titled = (slug) => slug.split('-').map((word) => word[0].toUpperCase() + word.slice(1)).join('-');

const wanted = [...new Set([...readFileSync(join(ROOT, 'model/derive/azure/services.mjs'), 'utf8').matchAll(/row\('[^']+', '[^']+', '([^']+)'/g)].map((m) => m[1]))];
const files = new Map(SOURCES.toReversed().flatMap((dir) => [...iconFiles(dir)]));
const missing = [...wanted, ...FRAME_ICONS].filter((slug) => {
  const path = files.get(SPECIAL[slug] ?? titled(slug));
  if (!path) return true;
  writeFileSync(join(DEST, `azure-${slug}.svg`), withSize(readFileSync(path, 'utf8')));
  return false;
});
if (missing.length) {
  process.stderr.write(`見つからないアイコン: ${missing.join(', ')}\n`);
  process.exit(1);
}
process.stdout.write(`${wanted.length} 個のアイコンをコピーしました\n`);
