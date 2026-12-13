// https://developer.hashicorp.com/terraform/internals/json-format#change-representation
const ENDING_ACTIONS = new Set(['delete', 'forget']);

export const isGoneAfterApply = (change) => {
  const actions = change.change?.actions ?? [];
  return actions.length > 0 && actions.every((action) => ENDING_ACTIONS.has(action));
};
