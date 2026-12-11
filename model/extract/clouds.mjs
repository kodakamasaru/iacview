import { awsCloud } from './aws/cloud.mjs';
import { azureCloud } from './azure/cloud.mjs';
import { datadogCloud } from './datadog/cloud.mjs';
import { gcpCloud } from './gcp/cloud.mjs';
import { isToolType } from './iac/tools.mjs';

export const CLOUDS = Object.freeze([awsCloud, gcpCloud, azureCloud, datadogCloud]);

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
