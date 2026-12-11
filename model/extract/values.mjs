export function parsedJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function stringsIn(value) {
  if (typeof value === 'string') {
    const parsed = parsedJson(value);
    return [value, ...(parsed != null && typeof parsed === 'object' ? stringsIn(parsed) : [])];
  }
  return value != null && typeof value === 'object' ? Object.values(value).flatMap(stringsIn) : [];
}

export const anyUnknown = (mask) => mask === true || (mask != null && typeof mask === 'object' && Object.values(mask).some(anyUnknown));

export const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
