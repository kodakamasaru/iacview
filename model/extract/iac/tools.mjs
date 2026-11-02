// 入口（Terraform）: クラウドの実体を持たない道具のプロバイダ（値の生成、待ち時間、ローカルのファイル）の種類
const TOOL_TYPE = /^(?:random_|time_|tls_|null_resource$|null_data_source$|terraform_data$|local_file$|local_sensitive_file$)/;

export const isToolType = (type) => TOOL_TYPE.test(type);
