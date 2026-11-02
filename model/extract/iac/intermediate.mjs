// 抽出（中間形）: 抽出器の内側で使う形は terraform show -json の部分集合にそろえる。
// Terraform 以外の入口は、ここで組み立てて渡す。type は Terraform の種類名を共通の語彙として使い、
// 同じ実体は IaC が違っても同じ type と同じ属性名になるように、入口が変換する。

/** 定数の式 */
export const constant = (value) => ({ constant_value: value });
/** 参照の式。ref はアドレス（aws_vpc.main）または属性付き（aws_vpc.main.id） */
export const reference = (...refs) => ({ references: refs.flat() });

/**
 * @param {{ resources: Array<{ type: string, name: string, label?: string, values?: object, unknown?: object, sensitive?: object, expressions?: object, mode?: string, providerKey?: string }>,
 *   generatedFrom: string, version?: string, providers?: object, variables?: object }} stack
 *   resources の type と name で、アドレスは <type>.<name> になる。label は表示に使う元の名前（アドレスに使えない文字を含むとき）。
 *   unknown は apply まで決まらない値（after_unknown と同じ形）、sensitive は伏せる値（sensitive_values と同じ形）。
 *   conditional は、作られるかどうかが読めないリソース。そのリソースに由来する関係は推定になる
 */
export function toPlan({ resources, generatedFrom, version, providers = {}, variables = {} }) {
  const entry = ({ type, name, label, mode = 'managed', providerKey, conditional }) => ({ address: `${mode === 'data' ? 'data.' : ''}${type}.${name}`, type, name: label ?? name, mode, ...(providerKey ? { provider_config_key: providerKey } : {}), ...(conditional ? { conditional } : {}) });
  return {
    generated_from: generatedFrom,
    terraform_version: version,
    variables,
    configuration: { provider_config: providers, root_module: { resources: resources.map((r) => ({ ...entry(r), expressions: r.expressions ?? {} })) } },
    planned_values: { root_module: { resources: resources.map((r) => ({ ...entry(r), values: r.values ?? {}, ...(r.sensitive ? { sensitive_values: r.sensitive } : {}) })) } },
    resource_changes: resources.filter((r) => r.unknown).map((r) => ({ ...entry(r), change: { after: r.values ?? {}, after_unknown: r.unknown } })),
  };
}
