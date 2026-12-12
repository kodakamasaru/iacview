export function stripIndex(address) {
  return address.replace(/\[[^\]]*\]/g, '');
}

export function instanceKey(address) {
  const m = address.match(/\[(?:"([^"]+)"|(\d+))\]$/);
  return m ? (m[1] ?? m[2]) : null;
}
