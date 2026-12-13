const withoutPrototype = (_key, value) => (value && typeof value === 'object' && !Array.isArray(value) ? Object.assign(Object.create(null), value) : value);

export const parsedData = (text) => JSON.parse(text, withoutPrototype);

export function embedded(id) {
  const text = globalThis.document?.getElementById(id)?.textContent;
  return text ? parsedData(text) : null;
}
