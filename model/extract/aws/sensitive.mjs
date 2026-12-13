import { readFileSync } from 'node:fs';

const SENSITIVE_IN_PROVIDER_SCHEMA = JSON.parse(readFileSync(new URL('./sensitive-attributes.json', import.meta.url), 'utf8'));
const SENSITIVE_IN_SEPARATE_TERRAFORM_RESOURCE = Object.freeze({
  aws_secretsmanager_secret: ['secret_string', 'generate_secret_string'],
});
const SENSITIVE_OF_TYPE = { ...SENSITIVE_IN_PROVIDER_SCHEMA, ...SENSITIVE_IN_SEPARATE_TERRAFORM_RESOURCE };

export const schemaSensitive = (type) => SENSITIVE_OF_TYPE[type] ?? [];
