// JSON 構文の Terraform（*.tf.json、CDK for Terraform の cdk.tf.json）を HCL の形にする。
// plan の読み取りはソースの式も使うので、書き方が JSON でも同じ結果になるように、ソースを読む仕組みを 1 つに保つ。
// resource、data、module、locals のブロックだけを出す。JSON では属性とブロックが区別できないので、すべて属性として書く。
const IDENTIFIER = /^[A-Za-z_][\w-]*$/;
const COMMENT_KEY = '//';

/** 全体が 1 つの ${...} の文字列なら、中の式 */
function wholeInterpolation(text) {
  if (!text.startsWith('${') || !text.endsWith('}')) return null;
  let depth = 0;
  for (let i = 1; i < text.length; i += 1) {
    depth += { '{': 1, '}': -1 }[text[i]] ?? 0;
    if (depth === 0) return i === text.length - 1 ? text.slice(2, -1) : null;
  }
  return null;
}

/** 文字列。${...} の中は HCL の式なので、JSON の引用符の付け方をしない */
function stringValue(text) {
  const expr = wholeInterpolation(text);
  if (expr !== null) return expr.replaceAll('\n', ' ');
  return text.includes('${') ? `"${text.replaceAll('\n', '\\n')}"` : JSON.stringify(text);
}

function value(v, indent) {
  if (typeof v === 'string') return stringValue(v);
  if (v == null || typeof v !== 'object') return String(v);
  const inner = `${indent}  `;
  if (Array.isArray(v)) return `[\n${v.map((item) => `${inner}${value(item, inner)},`).join('\n')}\n${indent}]`;
  return `{\n${attributes(v, inner).join('\n')}\n${indent}}`;
}

const list = (v) => [v].flat();

/** dynamic は、dynamic "名前" { ... } のブロックにする（ソースの読み取りが見ている形）。オブジェクトでも配列でも書ける */
const dynamicBlocks = (dynamic, indent) =>
  list(dynamic).flatMap((named) =>
    Object.entries(named).flatMap(([name, bodies]) => list(bodies).flatMap((body) => [`${indent}dynamic "${name}" {`, ...attributes(body, `${indent}  `), `${indent}}`])),
  );

function attributes(body, indent) {
  return Object.entries(body)
    .filter(([key]) => key !== COMMENT_KEY)
    .flatMap(([key, v]) => {
      if (key === 'dynamic') return dynamicBlocks(v, indent);
      return [`${indent}${IDENTIFIER.test(key) ? key : JSON.stringify(key)} = ${value(v, indent)}`];
    });
}

const block = (header, body) => [`${header} {`, ...attributes(body, '  '), '}'].join('\n');

function labeledBlocks(kind, section) {
  return list(section).flatMap((types) =>
    Object.entries(types ?? {}).flatMap(([type, named]) =>
      list(named).flatMap((names) => Object.entries(names).flatMap(([name, bodies]) => list(bodies).map((body) => block(`${kind} "${type}" "${name}"`, body)))),
    ),
  );
}

const modules = (section) => list(section).flatMap((named) => Object.entries(named ?? {}).flatMap(([name, bodies]) => list(bodies).map((body) => block(`module "${name}"`, body))));
const locals = (section) => list(section).filter(Boolean).map((body) => block('locals', body));

/** @param {string} text JSON 構文のファイルの内容。読めなければ空文字 */
export function jsonToHcl(text) {
  let doc;
  try {
    doc = JSON.parse(text);
  } catch {
    return '';
  }
  return [...labeledBlocks('resource', doc.resource), ...labeledBlocks('data', doc.data), ...modules(doc.module), ...locals(doc.locals)].join('\n');
}

/** ブロックのアドレス（aws_vpc.main、data.x.y、module.a）が書かれた、JSON のファイルの行 */
export function jsonBlockLine(text, address) {
  const parts = address.split('.');
  const path = parts[0] === 'data' || parts[0] === 'module' ? parts : ['resource', ...parts];
  const lines = text.split('\n');
  const line = path.reduce((from, key) => {
    const found = lines.findIndex((l, i) => i >= from && l.includes(`"${key}"`));
    return found < 0 ? from : found;
  }, 0);
  return line + 1;
}
