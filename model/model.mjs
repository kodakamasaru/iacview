import { extractFacts } from './extract/facts.mjs';
import { evaluate } from './evaluate/evaluate.mjs';
import { deriveModel } from './derive/model.mjs';

export function buildModel(plan, sources = {}, options = {}) {
  const facts = extractFacts(plan, sources, options);
  return deriveModel(facts, evaluate(facts));
}
