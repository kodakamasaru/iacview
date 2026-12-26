import { readFileSync } from 'node:fs';

const SENSITIVE_IN_PROVIDER_SCHEMA = JSON.parse(readFileSync(new URL('./sensitive-attributes.json', import.meta.url), 'utf8'));

export const schemaSensitive = (type) => SENSITIVE_IN_PROVIDER_SCHEMA[type] ?? [];
