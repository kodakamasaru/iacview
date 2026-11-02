// 1 ファイルの HTML に埋め込まれたデータ。開発サーバーでは空
export function embedded(id) {
  const text = globalThis.document?.getElementById(id)?.textContent;
  return text ? JSON.parse(text) : null;
}
