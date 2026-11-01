// 入口（Terraform）: terraform show -json の出力。OpenTofu と Terragrunt の各ユニットの plan も同じ形。
import { scanStack } from '../terraform/source.mjs';

const OPENTOFU_REGISTRY = 'registry.opentofu.org/';
const PLAN_COMMAND = 'terraform show -json plan.out > plan.json';

/** 入力を読めないときのエラー。次に打つコマンドを添える */
export const inputError = (label, what) => new Error(`${label}: ${what}\n次のコマンド: ${PLAN_COMMAND}`);

/**
 * OpenTofu の plan は terraform_version に OpenTofu の版が入り、形も同じなので、区別できるのはプロバイダの取得元だけ。
 * プロバイダが無い plan や、取得元に registry.terraform.io を明示した plan は Terraform と区別できない
 */
const isOpenTofu = (doc) => Object.values(doc.configuration?.provider_config ?? {}).some((p) => p.full_name?.startsWith(OPENTOFU_REGISTRY));

// locals は plan に入らない。for_each の map が読めず、線が総当たりになったり欠けたりする
const NO_SOURCE = 'tf-dir なし（線の過不足の恐れ）';

export const terraform = Object.freeze({
  id: 'terraform',
  detect: ({ doc }) => Boolean(doc?.format_version && (doc.configuration || doc.planned_values)),
  read: ({ doc, dir }) => ({ plan: { ...doc, generated_from: isOpenTofu(doc) ? 'tofu show -json' : 'terraform show -json' }, ...(dir ? scanStack(dir) : { sources: {}, notes: [NO_SOURCE] }) }),
});
