import { awsCloud } from '../../clouds/aws/extract/cloud.mjs';
import { azureCloud } from '../../clouds/azure/extract/cloud.mjs';
import { cloudflareCloud } from '../../clouds/cloudflare/extract/cloud.mjs';
import { datadogCloud } from '../../clouds/datadog/extract/cloud.mjs';
import { gcpCloud } from '../../clouds/gcp/extract/cloud.mjs';
import { isToolType } from '../../iac/tools.mjs';

const REQUIRED = 'required';
const OPTIONAL = 'optional';

const CLOUD_KEYS = Object.freeze({
  owns: REQUIRED,
  reads: REQUIRED,
  isNode: REQUIRED,
  role: REQUIRED,
  variant: REQUIRED,
  networkOnly: REQUIRED,
  offPath: REQUIRED,
  displayName: REQUIRED,
  service: REQUIRED,
  factValues: REQUIRED,
  structural: REQUIRED,
  region: REQUIRED,
  account: REQUIRED,
  accountAliases: REQUIRED,
  primaryRegion: REQUIRED,
  settings: REQUIRED,
  prepare: REQUIRED,
  context: REQUIRED,
  relations: REQUIRED,
  exposure: REQUIRED,
  unreadIdentities: REQUIRED,
  identifierAttrs: OPTIONAL,
  alwaysMarkedSensitive: OPTIONAL,
  schemaSensitive: OPTIONAL,
  detached: OPTIONAL,
});

function registered(cloud, n) {
  const missing = Object.keys(CLOUD_KEYS).filter((key) => CLOUD_KEYS[key] === REQUIRED && cloud[key] === undefined);
  const unknown = Object.keys(cloud).filter((key) => !Object.hasOwn(CLOUD_KEYS, key));
  if (missing.length || unknown.length) throw new Error(`クラウドの形の不一致 ${JSON.stringify({ cloud: n, missing, unknown })}`);
  return cloud;
}

export const CLOUDS = Object.freeze([awsCloud, gcpCloud, azureCloud, cloudflareCloud, datadogCloud].map(registered));

export const NO_CLOUD = Object.freeze({
  reads: isToolType,
  isNode: () => false,
  role: () => undefined,
  variant: () => undefined,
  networkOnly: () => false,
  offPath: () => false,
  displayName: (r) => r.name,
  service: () => null,
  factValues: () => ({}),
  structural: new Set(),
  region: () => null,
  account: () => null,
  primaryRegion: () => 'リージョン不明',
  settings: () => ({ summary: '', settings: [] }),
});

export const cloudOf = (type) => CLOUDS.find((c) => c.owns(type)) ?? NO_CLOUD;
export const isNodeResource = (r) => cloudOf(r.type).isNode(r);
export const displayNameOf = (r) => cloudOf(r.type).displayName(r);
