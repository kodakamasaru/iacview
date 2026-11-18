// 抽出（アドレス）: インスタンスのアドレスを読む。

/** インスタンスのアドレスから、count / for_each のキーを落としたブロックのアドレス */
export function stripIndex(address) {
  return address.replace(/\[[^\]]*\]/g, '');
}

/** インスタンスのアドレスの末尾のキー（x.y["db"] → "db"） */
export function instanceKey(address) {
  const m = address.match(/\[(?:"([^"]+)"|(\d+))\]$/);
  return m ? (m[1] ?? m[2]) : null;
}
