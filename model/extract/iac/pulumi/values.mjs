// 入口（Pulumi）: 値を Terraform の形にする。
//   秘密      → 伏せた値の印 SENSITIVE。平文は値として中間形に入れない（伏せる文字列の一覧にだけ渡す）
//   未確定    → UNKNOWN。values から除き、after_unknown と同じ形の木にする
//   属性      → snake_case。ブロックは配列、map のキーはそのまま
import { SENSITIVE } from '../../sensitive.mjs';

const SIGNATURE = '4dabf18193072939515e22adb298388d';
const SIG_SECRET = '1b47061264138c4ac30d75fd1eb44270';
const SIG_RESOURCE = '5cf8f73096256a8f31e491e813e4eb8e';
const SIG_OUTPUT = 'd0e6a833031e9bbcd3f4e8bde6ca49a4';
const ASSET_SIGNATURE = 'c44067f5952c0a294b673a41bacd8c17';
const UNKNOWN_TEXT = '04da6b54-80e4-46f7-96ec-b56ff0331ba9';
// preview --json は秘密をこの文字列で出す
const SECRET_TEXT = '[secret]';

export const UNKNOWN = Symbol('unknown');

const isObject = (v) => v != null && typeof v === 'object' && !Array.isArray(v);

/** 目印の付いた値（秘密、リソースの参照、Output、ファイル）を解く */
function fromMarker(value) {
  const signature = value[SIGNATURE] ?? value[ASSET_SIGNATURE];
  if (signature === SIG_SECRET) return SENSITIVE;
  if (signature === SIG_RESOURCE) return value.id || value.urn;
  if (signature === SIG_OUTPUT) {
    if (value.secret) return SENSITIVE;
    return 'value' in value ? plainValue(value.value) : UNKNOWN;
  }
  return value.path ?? value.uri ?? value.text ?? value.hash ?? null;
}

/** 目印と内部の項目（__defaults、__meta など）を取り除く */
export function plainValue(value) {
  if (value === UNKNOWN_TEXT) return UNKNOWN;
  if (value === SECRET_TEXT) return SENSITIVE;
  if (Array.isArray(value)) return value.map(plainValue);
  if (!isObject(value)) return value;
  if (SIGNATURE in value || ASSET_SIGNATURE in value) return fromMarker(value);
  return Object.fromEntries(Object.entries(value).filter(([k]) => !k.startsWith('__')).map(([k, v]) => [k, plainValue(v)]));
}

/**
 * --show-secrets の出力に入る秘密の平文。値としては中間形に入れないが、秘密でない属性に同じ文字列が書かれていたら伏せるので、一覧だけ渡す
 * plaintext は JSON で書かれている
 */
export function secretPlaintexts(value) {
  if (Array.isArray(value)) return value.flatMap(secretPlaintexts);
  if (!isObject(value)) return [];
  if (value[SIGNATURE] === SIG_SECRET && typeof value.plaintext === 'string') return [value.plaintext.replace(/^"(.*)"$/s, (_, inner) => JSON.parse(`"${inner}"`))];
  return Object.values(value).flatMap(secretPlaintexts);
}

/** Pulumi のプロパティを Terraform の属性にする。plainValue の後に使う */
export function toAttributes(props, translation, type, path = '') {
  return Object.fromEntries(
    Object.entries(props).map(([name, value]) => {
      const here = `${path}${name}`;
      return [translation.attr(type, here, name), toAttribute(value, name, here, translation, type)];
    }),
  );
}

function toAttribute(value, name, path, translation, type) {
  if (Array.isArray(value)) return value.map((v) => (isObject(v) ? toAttributes(v, translation, type, `${path}.`) : v));
  if (!isObject(value) || translation.isMap(type, path, name)) return value;
  // Terraform の MaxItems 1 のブロックは、Pulumi では 1 つのオブジェクトになっている
  return [toAttributes(value, translation, type, `${path}.`)];
}

/** values と after_unknown の形に分ける。リストの要素が未確定なら、リスト全体を未確定として扱う */
export function splitUnknown(value) {
  if (value === UNKNOWN) return { unknown: true };
  if (Array.isArray(value)) {
    const parts = value.map(splitUnknown);
    const known = parts.filter((p) => 'known' in p).map((p) => p.known);
    if (parts.some((p) => p.unknown === true)) return { known, unknown: true };
    const unknown = parts.map((p) => p.unknown ?? false);
    return { known, ...(unknown.some(Boolean) ? { unknown } : {}) };
  }
  if (!isObject(value)) return { known: value };
  const parts = Object.entries(value).map(([k, v]) => [k, splitUnknown(v)]);
  const unknown = parts.filter(([, p]) => p.unknown).map(([k, p]) => [k, p.unknown]);
  return { known: Object.fromEntries(parts.filter(([, p]) => 'known' in p).map(([k, p]) => [k, p.known])), ...(unknown.length ? { unknown: Object.fromEntries(unknown) } : {}) };
}
