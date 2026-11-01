// .tf ファイルから次の2つを取り出す。plan JSON にはどちらも含まれないため。
//   - 各 resource / data ブロックの位置とコード片（詳細パネルで「ここに書いてある」を出すため）
//   - locals の各値が参照しているもの（plan JSON の configuration には locals の中身が無いので、参照を辿るのに使う）
// モジュールのコードは terraform init が .terraform/modules/ に置くので、modules.json を見て一緒に読む。
// JSON 構文（*.tf.json、CDK for Terraform の cdk.tf.json）は HCL の形にしてから同じように読む。
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { jsonBlockLine, jsonToHcl } from './json-syntax.mjs';

const BLOCK_START = /^(resource|data)\s+"([\w-]+)"\s+"([\w-]+)"\s*\{/;
// module の呼び出しブロック（引数のコードを、モジュールの中のポリシーなどを読むのに使う）
const MODULE_BLOCK_START = /^module\s+"([\w-]+)"\s*\{/;
const LOCALS_START = /^locals\s*\{/;
const DYNAMIC_START = /^\s*dynamic\s+"([\w-]+)"\s*\{/;
const LOCAL_ENTRY = /^\s*([A-Za-z_][\w-]*)\s*=(?!=)/;

// 参照になりうる文字列（module.x.y / data.t.n / var.x / local.x / type.name）
const REF_PATTERN = /\b(module\.[\w-]+(?:\.[\w-]+)?|data\.[\w-]+\.[\w-]+|var\.[\w-]+|local\.[\w-]+|[a-z][a-z0-9]*_[a-z0-9_]+\.[A-Za-z_][\w-]*)/g;

// コード片に直書きされた機密値を伏せる（ソースをそのまま図と一緒に配布してしまわないように）
const SECRET_WORD = '[\\w-]*(?:password|secret|token|private_key|access_key)[\\w-]*';
const SECRET_ASSIGNMENT = new RegExp(`(^|[\\s{,])("?${SECRET_WORD}"?\\s*=\\s*)"[^"]*"`, 'gim');
// { name = "DB_PASSWORD", value = "..." } の形（コンテナの環境変数など）
const SECRET_PAIR = new RegExp(`("?name"?\\s*[=:]\\s*"${SECRET_WORD}"\\s*,?\\s*"?value"?\\s*[=:]\\s*)"[^"]*"`, 'gi');

export function maskSecrets(code) {
  return code.replace(SECRET_ASSIGNMENT, '$1$2"********"').replace(SECRET_PAIR, '$1"********"');
}

const HEREDOC_START = /<<[-~]?\s*(\w+)\s*$/;

/** 1 行からコメントを除く。文字列は行をまたがない。文字列の ${...} の中はコードに戻り、その中にも文字列を書ける */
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

/** コメント（#、//、/* *\/）を除く。行の数は変えない。文字列とヒアドキュメントの中はそのまま */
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

/**
 * コード片のうち、ある属性（"input = jsonencode({...})" など）の中の文字列リテラル。
 * ${...} の補間はワイルドカード（*）にする。plan で値が未確定のときに、ソースから行き先を推定するのに使う
 */
export function attributeLiterals(code, attr) {
  const lines = code.split('\n');
  const start = lines.findIndex((l) => new RegExp(`^\\s*${attr}\\s*=(?!=)`).test(l));
  if (start < 0) return [];
  const text = lines.slice(start, blockEnd(lines, start) + 1).join('\n');
  return [...new Set([...text.matchAll(STRING_LITERAL)].map((m) => m[1].replace(/\$\{[^}]*\}/g, '*')))];
}

/** コード片のうち、ある属性（"statements = [...]" など）の範囲の文字列。無ければ空文字 */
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

/** 開き括弧の行から、対応する閉じ括弧の行までを返す（文字列中の括弧も ${} で対になるので数えるだけで足りる） */
export function blockEnd(lines, start) {
  let depth = 0;
  for (let i = start; i < lines.length; i += 1) {
    depth += bracketDelta(lines[i]);
    if (depth === 0) return i;
  }
  return lines.length - 1;
}

export function refsInText(text) {
  return [...new Set([...text.matchAll(REF_PATTERN)].map((m) => m[1]))];
}

const INDEXED_REF_PATTERN = new RegExp(`${REF_PATTERN.source}(\\[(?:"[^"\\n]*"|\\d+)\\])?`, 'g');

/** refsInText と同じで、書かれた添字を残す（aws_s3_bucket.this["images"]） */
function indexedRefsInText(text) {
  return [...new Set([...text.matchAll(INDEXED_REF_PATTERN)].map((m) => `${m[1]}${m[2] ?? ''}`))];
}

/**
 * @param {string} prefix モジュールのアドレス（"module.vpc." など。ルートは ""）
 * @returns {Record<string, { file: string, line: number, code: string }>}
 */
export function scanSource(fileName, text, prefix = '') {
  const lines = text.split('\n');
  return Object.fromEntries(
    lines.flatMap((line, i) => {
      const m = line.match(BLOCK_START);
      const mod = m ? null : line.match(MODULE_BLOCK_START);
      if (!m && !mod) return [];
      const address = m ? `${prefix}${m[1] === 'data' ? `data.${m[2]}.${m[3]}` : `${m[2]}.${m[3]}`}` : `${prefix}module.${mod[1]}`;
      const code = maskSecrets(lines.slice(i, blockEnd(lines, i) + 1).join('\n'));
      return [[address, { file: fileName, line: i + 1, code }]];
    }),
  );
}

/**
 * resource ブロックの中の dynamic ブロックに出てくる参照（plan JSON の configuration には dynamic の中身が出ないため）
 * @returns {Record<string, Record<string, string[]>>} ブロックのアドレス → dynamic の名前 → 参照
 */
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

const DYNAMIC_FOR_EACH = /^\s*for_each\s*=\s*(.+?)\s*\?\s*(.+?)\s*:\s*(.+?)\s*$/;
const KEY_COMPARE = /^each\.key\s*(==|!=)\s*"([^"]+)"$/;
const KEY_CONTAINS = /^contains\(\[([^\]]*)\],\s*each\.key\)$/;
const EMPTY_COLLECTION = /^(\[\s*\]|\{\s*\})$/;

/** 条件式を { keys, when } にする（自分のキーが keys に含まれるかが when と一致するときに真）。読み取れなければ null */
function keyCondition(condition) {
  const compare = condition.match(KEY_COMPARE);
  if (compare) return { keys: [compare[2]], when: compare[1] === '==' };
  const contains = condition.match(KEY_CONTAINS);
  return contains ? { keys: [...contains[1].matchAll(STRING_LITERAL)].map((m) => m[1]), when: true } : null;
}

/** dynamic の for_each = <条件> ? [...] : [] から、ブロックが展開されるインスタンスの条件を読む */
function dynamicGuard(line) {
  const m = line.match(DYNAMIC_FOR_EACH);
  const condition = m ? keyCondition(m[1]) : null;
  if (!condition) return null;
  const [thenEmpty, elseEmpty] = [EMPTY_COLLECTION.test(m[2]), EMPTY_COLLECTION.test(m[3])];
  if (thenEmpty === elseEmpty) return null;
  return thenEmpty ? { ...condition, when: !condition.when } : condition;
}

/**
 * dynamic ブロックが、一部の for_each のインスタンスでしか展開されないときの条件。
 *   dynamic "load_balancer" { for_each = each.key == "gateway" ? [1] : [] ... }
 * @returns {Record<string, Record<string, { keys: string[], when: boolean }>>} ブロックのアドレス → dynamic の名前 → 条件
 */
export function parseDynamicGuards(text, prefix = '') {
  const lines = text.split('\n');
  return Object.fromEntries(
    lines.flatMap((line, start) => {
      const m = line.match(BLOCK_START);
      if (!m) return [];
      const [, mode, type, name] = m;
      const end = blockEnd(lines, start);
      const guards = {};
      for (let i = start + 1; i < end; i += 1) {
        const d = lines[i].match(DYNAMIC_START);
        const guard = d ? lines.slice(i + 1, blockEnd(lines, i)).map(dynamicGuard).find(Boolean) : null;
        if (guard) guards[d[1]] = guard;
      }
      return Object.keys(guards).length ? [[`${prefix}${mode === 'data' ? `data.${type}.${name}` : `${type}.${name}`}`, guards]] : [];
    }),
  );
}

const MODULE_START = /^module\s+"([\w-]+)"\s*\{/;
const MAP_ARGUMENT = /^\s*([\w-]+)\s*=\s*\{\s*$/;
// キー = { ... } のブロックも、キー = 式（複数行のリストを含む）の属性も、キーごとに参照を拾う
const MAP_ENTRY = /^\s*"?([\w.-]+)"?\s*=(?!=)/;

/** ブロックの中で、深さ1（直下）にある行のうち pattern に合うものを、その行から閉じ括弧までの範囲と一緒に返す */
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

/**
 * module ブロックに渡している「キーごとの設定を並べた map」の、キーごとの参照。
 *   endpoints = { s3 = { ... }, rds = { security_group_ids = [module.rds_sg.id] } }
 * モジュール側は for_each = var.endpoints と each.value で使うので、インスタンスのキー（"rds"）ごとに参照を分けられる。
 * @returns {Record<string, Record<string, Record<string, string[]>>>} モジュール名 → 引数名 → キー → 参照
 */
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

// map のエントリ（キーは "GET /products/{id}" のように引用符付きで空白や記号を含んでもよい）
const KEYED_ENTRY = /^\s*(?:"([^"]+)"|([\w.-]+))\s*=(?!=)/;

/**
 * locals の中の map を、キーごとの参照に分ける。
 *   routes = { "GET /products" = { fn = module.list }, ... }
 * for_each = local.routes と each.value で使うと、インスタンスのキーごとに参照を分けられる
 * @returns {Record<string, Record<string, string[]>>} local の名前 → キー → 参照
 */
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

/** ファイルの直下の map（start に合う行から始まる）の、キーごとの extract の結果 */
export function parseTopLevelMap(text, start, extract) {
  const lines = text.split('\n');
  const line = lines.findIndex((l) => start.test(l));
  return line < 0 ? {} : Object.fromEntries(keyedEntries(lines, { start: line, end: blockEnd(lines, line) }, extract));
}

/** map の範囲（childBlocks の1件）の [キー, extract の結果] */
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

const MERGED_FOR_EACH = /^\s*(for_each)\s*=\s*merge\(\s*$/;
const BARE_MAP = /^\s*()\{\s*$/;

/** ブロック直下の for_each に行を分けて書いた map。merge(...) なら、その中の map すべて */
function forEachMaps(lines, start) {
  const end = blockEnd(lines, start);
  const map = childBlocks(lines, start, end, MAP_ARGUMENT).find((c) => c.name === 'for_each');
  if (map) return [map];
  return childBlocks(lines, start, end, MERGED_FOR_EACH).flatMap((merged) => childBlocks(lines, merged.start, merged.end, BARE_MAP));
}

/**
 * resource ブロックに直接書いた for_each = { key = 参照, ... } の、キーごとの参照
 * （plan JSON の for_each_expression では全キーの参照がまとめて並ぶため）
 * @returns {Record<string, Record<string, string[]>>} ブロックのアドレス → キー → 参照
 */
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

/** 補間を含まない文字列リテラル（x[each.value.key] の key に書かれた値を読むため） */
function literalsInText(text) {
  return [...new Set([...text.matchAll(STRING_LITERAL)].map((m) => m[1]).filter((v) => !v.includes('${')))];
}

/** parseLocalMaps と同じ形で、キーごとの文字列リテラル */
export const parseLocalMapLiterals = (text) => parseLocalMaps(text, literalsInText);

/** parseModuleMapArgs と同じ形で、キーごとの文字列リテラル */
export const parseModuleMapLiterals = (text) => parseModuleMapArgs(text, literalsInText);

const INDEX_TEMPLATE = /\b((?:data\.)?[a-z][a-z0-9_]*\.[\w-]+)\["([^"\n]*\$\{each\.key\}[^"\n]*)"\]/g;

/**
 * resource ブロックの中の x["${each.key}-worker"] のような添字（plan JSON には x と each.key しか残らないため）
 * @returns {Record<string, Record<string, string[]>>} ブロックのアドレス → 参照先のブロック → 添字のテンプレート
 */
export function parseIndexTemplates(text, prefix = '') {
  const lines = text.split('\n');
  return Object.fromEntries(
    lines.flatMap((line, start) => {
      const m = line.match(BLOCK_START);
      if (!m) return [];
      const [, mode, type, name] = m;
      const code = lines.slice(start, blockEnd(lines, start) + 1).join('\n');
      const templates = [...code.matchAll(INDEX_TEMPLATE)].reduce((acc, [, block, template]) => ({ ...acc, [block]: [...new Set([...(acc[block] ?? []), template])] }), {});
      if (Object.keys(templates).length === 0) return [];
      return [[`${prefix}${mode === 'data' ? `data.${type}.${name}` : `${type}.${name}`}`, templates]];
    }),
  );
}

const INDIRECT_INDEX = /\b((?:data\.)?[a-z][a-z0-9_]*\.[\w-]+)\[\s*local\.([\w-]+)\[each\.key\][^\]\n]*\]/g;

/**
 * resource ブロックの中の x[local.m[each.key]] のような添字（plan JSON には x と local.m と each.key しか残らず、x[each.key] と区別できないため）
 * @returns {Record<string, Record<string, string[]>>} ブロックのアドレス → 参照先のブロック → local の名前
 */
export function parseIndirectIndexes(text, prefix = '') {
  const lines = text.split('\n');
  return Object.fromEntries(
    lines.flatMap((line, start) => {
      const m = line.match(BLOCK_START);
      if (!m) return [];
      const [, mode, type, name] = m;
      const code = lines.slice(start, blockEnd(lines, start) + 1).join('\n');
      const found = [...code.matchAll(INDIRECT_INDEX)].reduce((acc, [, block, local]) => ({ ...acc, [block]: [...new Set([...(acc[block] ?? []), local])] }), {});
      if (Object.keys(found).length === 0) return [];
      return [[`${prefix}${mode === 'data' ? `data.${type}.${name}` : `${type}.${name}`}`, found]];
    }),
  );
}

const LOCAL_USE = /\blocal\.([\w-]+)(?:\[\s*(each\.key|"[^"\n]*")\s*\])?/g;

/**
 * resource ブロックの中で、常にキーを指定して引いている local（local.m[each.key]、local.m["a"]）
 * （plan JSON には local.m と each.key しか残らず、map 全体の参照と区別できないため）
 * @returns {Record<string, Record<string, string[]>>} ブロックのアドレス → local の名前 → キー（each.key はそのままの文字列）
 */
export function parseLocalLookups(text, prefix = '') {
  const lines = text.split('\n');
  return Object.fromEntries(
    lines.flatMap((line, start) => {
      const m = line.match(BLOCK_START);
      if (!m) return [];
      const [, mode, type, name] = m;
      const code = lines.slice(start, blockEnd(lines, start) + 1).join('\n');
      const uses = Map.groupBy(code.matchAll(LOCAL_USE), ([, local]) => local);
      const keyed = [...uses].filter(([, found]) => found.every(([, , key]) => key)).map(([local, found]) => [local, [...new Set(found.map(([, , key]) => key.replaceAll('"', '')))]]);
      return keyed.length ? [[`${prefix}${mode === 'data' ? `data.${type}.${name}` : `${type}.${name}`}`, Object.fromEntries(keyed)]] : [];
    }),
  );
}

/** locals { a = ..., b = ... } の各値に出てくる参照 */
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

const isJsonSyntax = (f) => f.endsWith('.tf.json');

function tfFiles(dir) {
  return existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.tf') || isJsonSyntax(f)).sort() : [];
}

/** ファイルの内容を HCL の形で返す */
function hclText(path) {
  const text = readFileSync(path, 'utf8');
  return isJsonSyntax(path) ? jsonToHcl(text) : text;
}

/** JSON 構文のコード片の行番号は、形を変える前のファイルのものにする */
function withJsonLines(sources, path, prefix) {
  const text = readFileSync(path, 'utf8');
  return Object.fromEntries(Object.entries(sources).map(([address, source]) => [address, { ...source, line: jsonBlockLine(text, address.slice(prefix.length)) }]));
}

/** module ブロックの名前と source */
export function moduleCalls(text) {
  const lines = text.split('\n');
  return lines.flatMap((line, i) => {
    const name = line.match(/^\s*module\s+"([\w-]+)"\s*\{/)?.[1];
    if (!name) return [];
    const source = lines.slice(i, blockEnd(lines, i) + 1).join('\n').match(/(?:^|[\s{])source\s*=\s*"([^"]+)"/)?.[1];
    return source ? [{ name, source }] : [];
  });
}

/**
 * モジュールのアドレス → ディレクトリ。terraform init が書く modules.json を優先し、無いものは .tf の source をたどる。
 * リモートのモジュールは modules.json が無いと中身が手元に無いので、読めなかったものとして返す
 */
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

/**
 * @returns {{ sources: Record<string, object>, locals: Record<string, Record<string, string[]>>, dynamics: Record<string, object>, unreadModules: string[] }}
 *   locals のキーはモジュールのアドレス（ルートは ""）。dynamics のキーはブロックのアドレス
 */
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
      const localMaps = files.reduce((l, { text }) => ({ ...l, ...parseLocalMaps(text) }), {});
      const localMapLiterals = files.reduce((l, { text }) => ({ ...l, ...parseLocalMapLiterals(text) }), {});
      const dynamics = files.reduce((d, { text }) => ({ ...d, ...parseDynamics(text, prefix) }), {});
      const dynamicGuards = files.reduce((d, { text }) => ({ ...d, ...parseDynamicGuards(text, prefix) }), {});
      const indexTemplates = files.reduce((t, { text }) => ({ ...t, ...parseIndexTemplates(text, prefix) }), {});
      const indirectIndexes = files.reduce((t, { text }) => ({ ...t, ...parseIndirectIndexes(text, prefix) }), {});
      const localLookups = files.reduce((t, { text }) => ({ ...t, ...parseLocalLookups(text, prefix) }), {});
      const inlineForEach = files.reduce((t, { text }) => ({ ...t, ...parseInlineForEach(text, prefix) }), {});
      // 子モジュールのアドレス（module.a.module.b）をキーにする
      const byChildModule = (parse) =>
        Object.fromEntries(Object.entries(files.reduce((a, { text }) => ({ ...a, ...parse(text) }), {})).map(([name, args]) => [`${prefix}module.${name}`, args]));
      return {
        sources: { ...acc.sources, ...sources },
        locals: { ...acc.locals, [modulePath]: locals },
        localMaps: { ...acc.localMaps, [modulePath]: localMaps },
        localMapLiterals: { ...acc.localMapLiterals, [modulePath]: localMapLiterals },
        dynamics: { ...acc.dynamics, ...dynamics },
        dynamicGuards: { ...acc.dynamicGuards, ...dynamicGuards },
        indexTemplates: { ...acc.indexTemplates, ...indexTemplates },
        indirectIndexes: { ...acc.indirectIndexes, ...indirectIndexes },
        localLookups: { ...acc.localLookups, ...localLookups },
        inlineForEach: { ...acc.inlineForEach, ...inlineForEach },
        moduleMapArgs: { ...acc.moduleMapArgs, ...byChildModule(parseModuleMapArgs) },
        moduleMapLiterals: { ...acc.moduleMapLiterals, ...byChildModule(parseModuleMapLiterals) },
      };
    },
    { sources: {}, locals: {}, localMaps: {}, localMapLiterals: {}, dynamics: {}, dynamicGuards: {}, indexTemplates: {}, indirectIndexes: {}, localLookups: {}, inlineForEach: {}, moduleMapArgs: {}, moduleMapLiterals: {} },
  );
  return { ...scanned, unreadModules: unread };
}

/** 互換用: ルートモジュールのコード片だけ */
export function scanSourceDir(dir) {
  return scanStack(dir).sources;
}
