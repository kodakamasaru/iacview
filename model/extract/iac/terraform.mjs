// 入口（Terraform）: terraform show -json の出力。OpenTofu と Terragrunt の各ユニットの plan も同じ形。
import { scanStack } from '../terraform/source.mjs';

export const terraform = Object.freeze({
  id: 'terraform',
  detect: ({ doc }) => Boolean(doc?.format_version && (doc.configuration || doc.planned_values)),
  read: ({ doc, dir }) => ({ plan: doc, ...(dir ? scanStack(dir) : { sources: {} }) }),
});
