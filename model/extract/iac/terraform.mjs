import { scanStack } from '../terraform/source.mjs';

const OPENTOFU_REGISTRY = 'registry.opentofu.org/';
const PLAN_COMMAND = 'terraform show -json plan.out > plan.json';

export const inputError = (label, what) => new Error(`${label}: ${what}\n次のコマンド: ${PLAN_COMMAND}`);

const isOpenTofu = (doc) => Object.values(doc.configuration?.provider_config ?? {}).some((p) => p.full_name?.startsWith(OPENTOFU_REGISTRY));

export const terraform = Object.freeze({
  id: 'terraform',
  detect: ({ doc }) => Boolean(doc?.format_version && (doc.configuration || doc.planned_values)),
  read: ({ doc, dir }) => ({ plan: { ...doc, generated_from: isOpenTofu(doc) ? 'tofu show -json' : 'terraform show -json' }, ...(dir ? scanStack(dir) : { sources: {} }) }),
});
