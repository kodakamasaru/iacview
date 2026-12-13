export function stripIndex(address) {
  return address.replace(/\[[^\]]*\]/g, '');
}

export const moduleKeys = (address) => [...address.matchAll(/module\.[^.[]+\[(?:"([^"]+)"|(\d+))\]/g)].map((m) => m[1] ?? m[2]);

export function instanceKey(address) {
  const m = address.match(/\[(?:"([^"]+)"|(\d+))\]$/);
  return m ? (m[1] ?? m[2]) : null;
}
