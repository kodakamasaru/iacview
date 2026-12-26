import { factsOf, readInput } from './input.mjs';

export const ARM_SCHEMA = 'https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#';

export const armTemplate = (fields = {}) => ({ $schema: ARM_SCHEMA, ...fields });

export const armRead = (fields, name = 'template.json') => readInput(armTemplate(fields), { name });

export const armFacts = (fields, name = 'template.json') => factsOf(armTemplate(fields), { name });
