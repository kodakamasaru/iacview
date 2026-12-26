const IDENTIFIER = /^[A-Za-z_][\w-]*$/;
const COMMENT_KEY = '//';

function wholeInterpolation(text) {
  if (!text.startsWith('${') || !text.endsWith('}')) return null;
  let depth = 0;
  for (let i = 1; i < text.length; i += 1) {
    depth += { '{': 1, '}': -1 }[text[i]] ?? 0;
    if (depth === 0) return i === text.length - 1 ? text.slice(2, -1) : null;
  }
  return null;
}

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

export function jsonToHcl(text) {
  let doc;
  try {
    doc = JSON.parse(text);
  } catch {
    return '';
  }
  return [...labeledBlocks('resource', doc.resource), ...labeledBlocks('data', doc.data), ...modules(doc.module), ...locals(doc.locals)].join('\n');
}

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
