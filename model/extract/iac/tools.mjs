const TOOL_TYPE = /^(?:random_|time_|tls_|null_resource$|null_data_source$|terraform_data$|local_file$|local_sensitive_file$)/;

export const isToolType = (type) => TOOL_TYPE.test(type);
