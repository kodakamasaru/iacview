import { readStack } from '../../model/extract/iac/load.mjs';
import { extractFacts } from '../../model/extract/facts.mjs';
import { evaluate } from '../../model/evaluate/evaluate.mjs';
import { deriveModel } from '../../model/derive/model.mjs';

const asBuffer = (input) => Buffer.from(typeof input === 'string' ? input : JSON.stringify(input));

export const planDocument = (plan) => ({ format_version: '1.2', ...plan });

export function readInput(input, { dir, name = 'input.json' } = {}) {
  return input === undefined ? readStack(name, dir) : readStack(name, dir, asBuffer(input));
}

export function factsOf(input, options) {
  const { plan, sources, ...scanned } = readInput(input, options);
  return extractFacts(plan, sources, scanned);
}

export function factsOfPath(path, dir) {
  const { plan, sources, ...scanned } = readStack(path, dir);
  return extractFacts(plan, sources, scanned);
}

export const modelOf = (facts, config) => deriveModel(facts, evaluate(facts, config));

export const buildModel = (plan, sources = {}, options = {}) => modelOf(extractFacts(plan, sources, options));

export const constant = (value) => ({ constant_value: value });
