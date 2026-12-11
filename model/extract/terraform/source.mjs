import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { jsonBlockLine, jsonToHcl } from './json-syntax.mjs';

const BLOCK_START = /^(resource|data)\s+"([\w-]+)"\s+"([\w-]+)"\s*\{/;
const MODULE_BLOCK_START = /^module\s+"([\w-]+)"\s*\{/;
const LOCALS_START = /^locals\s*\{/;
const DYNAMIC_START = /^\s*dynamic\s+"([\w-]+)"\s*\{/;
const LOCAL_ENTRY = /^\s*([A-Za-z_][\w-]*)\s*=(?!=)/;

const REF_PATTERN = /\b(module\.[\w-]+(?:\.[\w-]+)?|data\.[\w-]+\.[\w-]+|var\.[\w-]+|local\.[\w-]+|[a-z][a-z0-9]*_[a-z0-9_]+\.[A-Za-z_][\w-]*)/g;

const MASKED = '"********"';

const HEREDOC_START = /<<[-~]?\s*(\w+)\s*$/;

function codeOfLine(line, comment) {
  let code = '';
  let quoted = false;
  const templates = [];
  for (let i = 0; i < line.length; i += 1) {
    const pair = line.slice(i, i + 2);
    if (comment.open) {
      if (pair !== '*/') continue;
      comment.open = false;
      i += 1;
      continue;
    }
    if (quoted && (pair[0] === '\\' || pair === '${')) {
      code += pair;
      i += 1;
      if (pair === '${') {
        templates.push(0);
        quoted = false;
      }
      continue;
    }
    if (!quoted && (pair[0] === '#' || pair === '//')) return code;
    if (!quoted && pair === '/*') {
      comment.open = true;
      i += 1;
      continue;
    }
    if (line[i] === '"') quoted = !quoted;
    else if (!quoted && templates.length) {
      const depth = templates.at(-1) + ({ '{': 1, '}': -1 }[line[i]] ?? 0);
      if (depth < 0) {
        templates.pop();
        quoted = true;
      } else templates[templates.length - 1] = depth;
    }
    code += line[i];
  }
  return code;
}

export function stripComments(text) {
  const comment = { open: false };
  let heredoc = null;
  return text
    .split('\n')
    .map((line) => {
      if (heredoc) {
        if (line.trim() === heredoc) heredoc = null;
        return line;
      }
      const code = codeOfLine(line, comment);
      heredoc = code.match(HEREDOC_START)?.[1] ?? null;
      return code;
    })
    .join('\n');
}

const STRING_LITERAL = /"((?:[^"\\]|\\.)*)"/g;

export function attributeLiterals(code, attr) {
  const lines = code.split('\n');
  const start = lines.findIndex((l) => new RegExp(`^\\s*${attr}\\s*=(?!=)`).test(l));
  if (start < 0) return [];
  const text = lines.slice(start, blockEnd(lines, start) + 1).join('\n');
  return [...new Set([...text.matchAll(STRING_LITERAL)].map((m) => m[1].replace(/\$\{[^}]*\}/g, '*')))];
}

export function attributeText(code, attr) {
  const lines = code.split('\n');
  const start = lines.findIndex((l) => new RegExp(`^\\s*${attr}\\s*=(?!=)`).test(l));
  return start < 0 ? '' : lines.slice(start, blockEnd(lines, start) + 1).join('\n');
}

function bracketDelta(line) {
  const opens = (line.match(/[{[(]/g) ?? []).length;
  const closes = (line.match(/[}\])]/g) ?? []).length;
  return opens - closes;
}

const HEREDOC_AT = /<<[-~]?(\w+)[ \t]*\r?(?=\n)/y;

function stringEnd(text, start) {
  for (let i = start + 1; i < text.length; i += 1) {
    if (text[i] === '\n') return i;
    if (text[i] === '"') return i + 1;
    if (text[i] === '\\') i += 1;
    else if (text.startsWith('$${', i) || text.startsWith('%%{', i)) i += 2;
    else if (text.startsWith('${', i) || text.startsWith('%{', i)) i = closingBracket(text, i + 2);
  }
  return text.length;
}

function heredocEnd(text, start, tag) {
  for (let i = text.indexOf('\n', start); i >= 0; i = text.indexOf('\n', i + 1)) {
    const next = text.indexOf('\n', i + 1);
    const end = next < 0 ? text.length : next;
    if (text.slice(i + 1, end).trim() === tag) return end;
  }
  return text.length;
}

function tokenEnd(text, i) {
  if (text[i] === '"') return stringEnd(text, i);
  if (text[i] === '#' || text.startsWith('//', i)) {
    const end = text.indexOf('\n', i);
    return end < 0 ? text.length : end;
  }
  if (text.startsWith('/*', i)) {
    const end = text.indexOf('*/', i);
    return end < 0 ? text.length : end + 2;
  }
  HEREDOC_AT.lastIndex = i;
  const heredoc = text[i] === '<' ? HEREDOC_AT.exec(text) : null;
  return heredoc ? heredocEnd(text, i, heredoc[1]) : i;
}

function scanTo(text, start, stops) {
  let depth = 0;
  for (let i = start; i < text.length; i += 1) {
    const end = tokenEnd(text, i);
    if (end > i) {
      i = end - 1;
      continue;
    }
    if ('{[('.includes(text[i])) depth += 1;
    else if ('}])'.includes(text[i])) {
      if (depth === 0) return i;
      depth -= 1;
    } else if (depth === 0 && stops.includes(text[i])) return i;
  }
  return text.length;
}

const closingBracket = (text, start) => scanTo(text, start, '');

const expressionEnd = (text, start) => scanTo(text, start, '\n,');

const JOINED = new WeakMap();

function joinedLines(lines) {
  if (!JOINED.has(lines)) {
    let offset = 0;
    const offsets = lines.map((line) => {
      const at = offset;
      offset += line.length + 1;
      return at;
    });
    JOINED.set(lines, { text: lines.join('\n'), offsets });
  }
  return JOINED.get(lines);
}

export function blockEnd(lines, start) {
  const { text, offsets } = joinedLines(lines);
  const end = expressionEnd(text, offsets[start]);
  let line = start;
  while (offsets[line + 1] <= end) line += 1;
  return line;
}

const ATTRIBUTE_HEAD = /(?:"([^"\n]*)"|([\w-]+))[ \t]*(?:=(?![=>])|:)/y;
const BLOCK_HEAD = /([\w-]+)((?:[ \t]+"[^"\n]*")*)[ \t]*\{/y;
const WORD = /[\w-]+/y;

function matchAt(pattern, text, i) {
  pattern.lastIndex = i;
  return pattern.exec(text);
}

function bodyItems(text, [start, end]) {
  const items = [];
  for (let i = start; i < end; ) {
    const attribute = matchAt(ATTRIBUTE_HEAD, text, i);
    const block = attribute ? null : matchAt(BLOCK_HEAD, text, i);
    if (attribute) {
      const valueEnd = expressionEnd(text, ATTRIBUTE_HEAD.lastIndex);
      items.push({ name: attribute[1] ?? attribute[2], labels: [], range: [ATTRIBUTE_HEAD.lastIndex, valueEnd] });
      i = valueEnd;
    } else if (block) {
      const close = closingBracket(text, BLOCK_HEAD.lastIndex);
      items.push({ name: block[1], labels: [...block[2].matchAll(STRING_LITERAL)].map((m) => m[1]), block: true, range: [BLOCK_HEAD.lastIndex, close] });
      i = close + 1;
    } else if (text[i] === '{') {
      const close = closingBracket(text, i + 1);
      items.push({ name: '', labels: [], block: true, range: [i + 1, close] });
      i = close + 1;
    } else i = Math.max(tokenEnd(text, i), matchAt(WORD, text, i) ? WORD.lastIndex : 0, i + 1);
  }
  return items;
}

function rangesOf(text, body, [key, ...rest]) {
  return bodyItems(text, body).flatMap((item) => {
    if (item.name === 'dynamic' && item.labels[0] === key) return [item.range];
    if (item.name !== key) return [];
    return item.block && rest.length ? rangesOf(text, item.range, rest) : [item.range];
  });
}

function outermost(found) {
  const ranges = [...new Map(found.map((range) => [range.join(), range])).values()];
  return ranges.filter((r) => !ranges.some((o) => o !== r && o[0] <= r[0] && r[1] <= o[1]));
}

export function maskExpressions(code, paths) {
  const head = code.match(BLOCK_START) ?? code.match(MODULE_BLOCK_START);
  if (!head) return code;
  const bare = stripComments(code);
  const body = [head[0].length, closingBracket(bare, head[0].length)];
  const found = paths.map((path) => path.filter((key) => typeof key === 'string')).filter((path) => path.length).flatMap((path) => rangesOf(bare, body, path));
  if (!found.length) return code;
  return outermost(found).toSorted((a, b) => b[0] - a[0]).reduce((text, [start, end]) => `${text.slice(0, start)} ${MASKED}${text[start - 1] === '{' ? ' ' : ''}${text.slice(end)}`, bare);
}

function refsInText(text) {
  return [...new Set([...text.matchAll(REF_PATTERN)].map((m) => m[1]))];
}

const INDEXED_REF_PATTERN = new RegExp(`${REF_PATTERN.source}(\\[(?:"[^"\\n]*"|\\d+)\\])?`, 'g');

function indexedRefsInText(text) {
  return [...new Set([...text.matchAll(INDEXED_REF_PATTERN)].map((m) => `${m[1]}${m[2] ?? ''}`))];
}

export function scanSource(fileName, text, prefix = '') {
  const lines = text.split('\n');
  return Object.fromEntries(
    lines.flatMap((line, i) => {
      const m = line.match(BLOCK_START);
      const mod = m ? null : line.match(MODULE_BLOCK_START);
      if (!m && !mod) return [];
      const address = m ? `${prefix}${m[1] === 'data' ? `data.${m[2]}.${m[3]}` : `${m[2]}.${m[3]}`}` : `${prefix}module.${mod[1]}`;
      const code = lines.slice(i, blockEnd(lines, i) + 1).join('\n');
      return [[address, { file: fileName, line: i + 1, code }]];
    }),
  );
}

export function parseDynamics(text, prefix = '') {
  const lines = text.split('\n');
  return Object.fromEntries(
    lines.flatMap((line, start) => {
      const m = line.match(BLOCK_START);
      if (!m) return [];
      const [, mode, type, name] = m;
      const end = blockEnd(lines, start);
      const dynamics = {};
      for (let i = start + 1; i < end; i += 1) {
        const d = lines[i].match(DYNAMIC_START);
        if (!d) continue;
        const dEnd = blockEnd(lines, i);
        const iterator = new RegExp(`^${d[1]}\\.`);
        const refs = refsInText(lines.slice(i, dEnd + 1).join('\n')).filter((r) => !iterator.test(r));
        dynamics[d[1]] = [...new Set([...(dynamics[d[1]] ?? []), ...refs])];
      }
      if (Object.keys(dynamics).length === 0) return [];
      return [[`${prefix}${mode === 'data' ? `data.${type}.${name}` : `${type}.${name}`}`, dynamics]];
    }),
  );
}

const MODULE_START = /^module\s+"([\w-]+)"\s*\{/;
const MAP_ARGUMENT = /^\s*([\w-]+)\s*=\s*\{\s*$/;
const MAP_ENTRY = /^\s*"?([\w.-]+)"?\s*=(?!=)/;

function childBlocks(lines, start, end, pattern) {
  const found = [];
  let depth = 0;
  for (let i = start + 1; i < end; i += 1) {
    const m = depth === 0 ? lines[i].match(pattern) : null;
    if (m) {
      const close = blockEnd(lines, i);
      found.push({ name: m[1], start: i, end: close });
      i = close;
      continue;
    }
    depth += bracketDelta(lines[i]);
  }
  return found;
}

export function parseModuleMapArgs(text, extract = refsInText) {
  const lines = text.split('\n');
  return Object.fromEntries(
    lines.flatMap((line, start) => {
      const m = line.match(MODULE_START);
      if (!m) return [];
      const end = blockEnd(lines, start);
      const args = childBlocks(lines, start, end, MAP_ARGUMENT).map((arg) => [
        arg.name,
        Object.fromEntries(childBlocks(lines, arg.start, arg.end, MAP_ENTRY).map((e) => [e.name, extract(lines.slice(e.start, e.end + 1).join('\n').replace(MAP_ENTRY, ''))])),
      ]);
      return [[m[1], Object.fromEntries(args.filter(([, entries]) => Object.keys(entries).length))]];
    }),
  );
}

const KEYED_ENTRY = /^\s*(?:"([^"]+)"|([\w.-]+))\s*=(?!=)/;

export function parseLocalMaps(text, extract = indexedRefsInText) {
  const lines = text.split('\n');
  const result = {};
  lines.forEach((line, start) => {
    if (!LOCALS_START.test(line)) return;
    childBlocks(lines, start, blockEnd(lines, start), MAP_ARGUMENT).forEach((map) => {
      const entries = keyedEntries(lines, map, extract);
      if (entries.length) result[map.name] = Object.fromEntries(entries);
    });
  });
  return result;
}

export function parseTopLevelMap(text, start, extract) {
  const lines = text.split('\n');
  const line = lines.findIndex((l) => start.test(l));
  return line < 0 ? {} : Object.fromEntries(keyedEntries(lines, { start: line, end: blockEnd(lines, line) }, extract));
}

function keyedEntries(lines, map, extract) {
  const entries = [];
  let depth = 0;
  for (let i = map.start + 1; i < map.end; i += 1) {
    const m = depth === 0 ? lines[i].match(KEYED_ENTRY) : null;
    if (m) {
      const end = blockEnd(lines, i);
      entries.push([m[1] ?? m[2], extract(lines.slice(i, end + 1).join('\n').replace(KEYED_ENTRY, ''))]);
      i = end;
      continue;
    }
    depth += bracketDelta(lines[i]);
  }
  return entries;
}

function forEachMaps(lines, start) {
  return childBlocks(lines, start, blockEnd(lines, start), MAP_ARGUMENT).filter((c) => c.name === 'for_each');
}

export function parseInlineForEach(text, prefix = '') {
  const lines = text.split('\n');
  return Object.fromEntries(
    lines.flatMap((line, start) => {
      const m = line.match(BLOCK_START);
      if (!m) return [];
      const [, mode, type, name] = m;
      const entries = forEachMaps(lines, start).flatMap((map) => keyedEntries(lines, map, refsInText));
      return entries.length ? [[`${prefix}${mode === 'data' ? `data.${type}.${name}` : `${type}.${name}`}`, Object.fromEntries(entries)]] : [];
    }),
  );
}

function literalsInText(text) {
  return [...new Set([...text.matchAll(STRING_LITERAL)].map((m) => m[1]).filter((v) => !v.includes('${')))];
}

export const parseLocalMapLiterals = (text) => parseLocalMaps(text, literalsInText);

export const parseModuleMapLiterals = (text) => parseModuleMapArgs(text, literalsInText);

function perBlock(text, prefix, read) {
  const lines = text.split('\n');
  return Object.fromEntries(
    lines.flatMap((line, start) => {
      const m = line.match(BLOCK_START);
      if (!m) return [];
      const [, mode, type, name] = m;
      const found = read(lines.slice(start, blockEnd(lines, start) + 1).join('\n'));
      return Object.keys(found).length ? [[`${prefix}${mode === 'data' ? `data.${type}.${name}` : `${type}.${name}`}`, found]] : [];
    }),
  );
}

const INDEX_TEMPLATE = /\b((?:data\.)?[a-z][a-z0-9_]*\.[\w-]+)\["([^"\n]*\$\{each\.key\}[^"\n]*)"\]/g;

export function parseIndexTemplates(text, prefix = '') {
  return perBlock(text, prefix, (code) => [...code.matchAll(INDEX_TEMPLATE)].reduce((acc, [, block, template]) => ({ ...acc, [block]: [...new Set([...(acc[block] ?? []), template])] }), {}));
}

const INDIRECT_INDEX = /\b((?:data\.)?[a-z][a-z0-9_]*\.[\w-]+)\[\s*local\.([\w-]+)\[each\.key\][^\]\n]*\]/g;

export function parseIndirectIndexes(text, prefix = '') {
  return perBlock(text, prefix, (code) => [...code.matchAll(INDIRECT_INDEX)].reduce((acc, [, block, local]) => ({ ...acc, [block]: [...new Set([...(acc[block] ?? []), local])] }), {}));
}

const LOCAL_USE = /\blocal\.([\w-]+)(?:\[\s*(each\.key|"[^"\n]*")\s*\])?/g;

export function parseLocalLookups(text, prefix = '') {
  return perBlock(text, prefix, (code) => {
    const uses = Map.groupBy(code.matchAll(LOCAL_USE), ([, local]) => local);
    return Object.fromEntries([...uses].filter(([, found]) => found.every(([, , key]) => key)).map(([local, found]) => [local, [...new Set(found.map(([, , key]) => key.replaceAll('"', '')))]]));
  });
}

export function parseLocals(text) {
  const lines = text.split('\n');
  const result = {};
  lines.forEach((line, start) => {
    if (!LOCALS_START.test(line)) return;
    const end = blockEnd(lines, start);
    let depth = 0;
    let current = null;
    for (let i = start + 1; i < end; i += 1) {
      const entry = depth === 0 ? lines[i].match(LOCAL_ENTRY) : null;
      if (entry) {
        current = entry[1];
        result[current] = [];
      }
      if (current) result[current] = [...new Set([...result[current], ...refsInText(lines[i].replace(LOCAL_ENTRY, ''))])];
      depth += bracketDelta(lines[i]);
    }
  });
  return result;
}

export function parseLocalTexts(text) {
  const code = stripComments(text);
  const locals = bodyItems(code, [0, code.length]).filter((item) => item.block && item.name === 'locals' && item.labels.length === 0);
  return Object.fromEntries(locals.flatMap((block) => bodyItems(code, block.range).filter((item) => !item.block).map((item) => [item.name, code.slice(...item.range).trim()])));
}

const isJsonSyntax = (f) => f.endsWith('.tf.json');

function tfFiles(dir) {
  return existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.tf') || isJsonSyntax(f)).sort() : [];
}

function hclText(path) {
  const text = readFileSync(path, 'utf8');
  return isJsonSyntax(path) ? jsonToHcl(text) : text;
}

function withJsonLines(sources, path, prefix) {
  const text = readFileSync(path, 'utf8');
  return Object.fromEntries(Object.entries(sources).map(([address, source]) => [address, { ...source, line: jsonBlockLine(text, address.slice(prefix.length)) }]));
}

export function moduleCalls(text) {
  const lines = text.split('\n');
  return lines.flatMap((line, i) => {
    const name = line.match(/^\s*module\s+"([\w-]+)"\s*\{/)?.[1];
    if (!name) return [];
    const source = lines.slice(i, blockEnd(lines, i) + 1).join('\n').match(/(?:^|[\s{])source\s*=\s*"([^"]+)"/)?.[1];
    return source ? [{ name, source }] : [];
  });
}

function moduleDirs(stackDir) {
  const manifest = join(stackDir, '.terraform/modules/modules.json');
  const entries = existsSync(manifest) ? JSON.parse(readFileSync(manifest, 'utf8')).Modules ?? [] : [];
  const known = new Map(entries.filter((m) => m.Key).map((m) => [m.Key.split('.').map((k) => `module.${k}`).join('.'), join(stackDir, m.Dir)]));
  const unread = [];
  const walk = (dir, prefix) =>
    tfFiles(dir).flatMap((f) => moduleCalls(hclText(join(dir, f)))).flatMap(({ name, source }) => {
      const address = `${prefix}module.${name}`;
      const child = known.get(address) ?? (/^\.\.?\//.test(source) ? resolve(dir, source) : null);
      if (!child || !existsSync(child)) {
        unread.push(address);
        return [];
      }
      return [[address, child], ...walk(child, `${address}.`)];
    });
  return { dirs: [['', stackDir], ...new Map([...known, ...walk(stackDir, '')])], unread };
}

export function scanStack(stackDir) {
  const { dirs, unread } = moduleDirs(stackDir);
  const scanned = dirs.reduce(
    (acc, [modulePath, dir]) => {
      const prefix = modulePath ? `${modulePath}.` : '';
      const files = tfFiles(dir).map((f) => ({ f, text: hclText(join(dir, f)) }));
      const label = (f) => relative(stackDir, join(dir, f)).replace(/^\.terraform\/modules\//, '');
      const sourcesOf = (f, text) => (isJsonSyntax(f) ? withJsonLines(scanSource(label(f), text, prefix), join(dir, f), prefix) : scanSource(label(f), text, prefix));
      const sources = files.reduce((s, { f, text }) => ({ ...s, ...sourcesOf(f, text) }), {});
      const locals = files.reduce((l, { text }) => ({ ...l, ...parseLocals(text) }), {});
      const localTexts = files.reduce((l, { text }) => ({ ...l, ...parseLocalTexts(text) }), {});
      const localMaps = files.reduce((l, { text }) => ({ ...l, ...parseLocalMaps(text) }), {});
      const localMapLiterals = files.reduce((l, { text }) => ({ ...l, ...parseLocalMapLiterals(text) }), {});
      const dynamics = files.reduce((d, { text }) => ({ ...d, ...parseDynamics(text, prefix) }), {});
      const indexTemplates = files.reduce((t, { text }) => ({ ...t, ...parseIndexTemplates(text, prefix) }), {});
      const indirectIndexes = files.reduce((t, { text }) => ({ ...t, ...parseIndirectIndexes(text, prefix) }), {});
      const localLookups = files.reduce((t, { text }) => ({ ...t, ...parseLocalLookups(text, prefix) }), {});
      const inlineForEach = files.reduce((t, { text }) => ({ ...t, ...parseInlineForEach(text, prefix) }), {});
      const byChildModule = (parse) =>
        Object.fromEntries(Object.entries(files.reduce((a, { text }) => ({ ...a, ...parse(text) }), {})).map(([name, args]) => [`${prefix}module.${name}`, args]));
      return {
        sources: { ...acc.sources, ...sources },
        locals: { ...acc.locals, [modulePath]: locals },
        localTexts: { ...acc.localTexts, [modulePath]: localTexts },
        localMaps: { ...acc.localMaps, [modulePath]: localMaps },
        localMapLiterals: { ...acc.localMapLiterals, [modulePath]: localMapLiterals },
        dynamics: { ...acc.dynamics, ...dynamics },
        indexTemplates: { ...acc.indexTemplates, ...indexTemplates },
        indirectIndexes: { ...acc.indirectIndexes, ...indirectIndexes },
        localLookups: { ...acc.localLookups, ...localLookups },
        inlineForEach: { ...acc.inlineForEach, ...inlineForEach },
        moduleMapArgs: { ...acc.moduleMapArgs, ...byChildModule(parseModuleMapArgs) },
        moduleMapLiterals: { ...acc.moduleMapLiterals, ...byChildModule(parseModuleMapLiterals) },
      };
    },
    { sources: {}, locals: {}, localTexts: {}, localMaps: {}, localMapLiterals: {}, dynamics: {}, indexTemplates: {}, indirectIndexes: {}, localLookups: {}, inlineForEach: {}, moduleMapArgs: {}, moduleMapLiterals: {} },
  );
  return { ...scanned, unreadModules: unread };
}

export function scanSourceDir(dir) {
  return scanStack(dir).sources;
}
