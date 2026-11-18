// 抽出（値の木）: plan の値と after_unknown の木を読む道具。クラウドの知識は持たない。

export function parsedJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** 値の木の中の文字列をすべて集める。文字列が JSON なら中の値も */
export function stringsIn(value) {
  if (typeof value === 'string') {
    const parsed = parsedJson(value);
    return [value, ...(parsed != null && typeof parsed === 'object' ? stringsIn(parsed) : [])];
  }
  return value != null && typeof value === 'object' ? Object.values(value).flatMap(stringsIn) : [];
}

/** after_unknown のどこかに true があるか（部分的に未確定な集合やブロック） */
export const anyUnknown = (mask) => mask === true || (mask != null && typeof mask === 'object' && Object.values(mask).some(anyUnknown));

/** 正規表現の中で文字どおりに読む形にする */
export const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
