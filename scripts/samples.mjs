#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, relative, resolve } from 'node:path';
import { extractFacts } from '../model/extract/facts.mjs';
import { evaluate } from '../model/evaluate/evaluate.mjs';
import { deriveModel } from '../model/derive/model.mjs';
import { scanStack } from '../model/extract/terraform/source.mjs';
import { coverageOf, recallOf } from './coverage.mjs';

const ROOT = resolve(new URL('..', import.meta.url).pathname);
const WORK = join(ROOT, 'samples/.work');

function readJson(name, fallback) {
  const path = join(ROOT, 'samples', name);
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : fallback;
}
const MANIFEST = Object.freeze({
  samples: [...readJson('samples.json').samples, ...readJson('samples.local.json', { samples: [] }).samples],
});
const REAL_FIXTURES = join(ROOT, 'test/fixtures/real');
const EXPECTED_FILE = 'expected.json';
const fixtureExpectations = () =>
  (existsSync(REAL_FIXTURES) ? readdirSync(REAL_FIXTURES) : []).flatMap((id) => {
    const path = join(REAL_FIXTURES, id, EXPECTED_FILE);
    return existsSync(path) ? Object.entries(JSON.parse(readFileSync(path, 'utf8'))).map(([dir, expected]) => [`${id}/${dir}`, expected]) : [];
  });
const EXPECTATIONS = Object.freeze({ ...readJson('expectations.json'), ...Object.fromEntries(fixtureExpectations()), ...readJson('expectations.local.json', {}) });
const MOTO = process.env.MOTO_ENDPOINT ?? 'http://localhost:5055';
const LOG_TAIL_LINES = 25;
const STEP_TIMEOUT_MS = 5 * 60 * 1000;

const PROXY_THAT_BLOCKS_REAL_AWS = Object.freeze({ HTTPS_PROXY: 'http://127.0.0.1:9', HTTP_PROXY: 'http://127.0.0.1:9', NO_PROXY: 'localhost,127.0.0.1' });

const CREDENTIALS_FILE = join(WORK, 'aws-credentials');

const AWS_ENV = Object.freeze({
  AWS_ENDPOINT_URL: MOTO,
  AWS_SHARED_CREDENTIALS_FILE: CREDENTIALS_FILE,
  AWS_CONFIG_FILE: CREDENTIALS_FILE,
  AWS_ACCESS_KEY_ID: 'test',
  AWS_SECRET_ACCESS_KEY: 'test',
  AWS_REGION: 'us-east-1',
  AWS_DEFAULT_REGION: 'us-east-1',
  TF_IN_AUTOMATION: '1',
  TF_INPUT: '0',
});

function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, ...opts, env: { ...process.env, ...opts.env } });
  const timedOut = res.error?.code === 'ETIMEDOUT';
  const note = timedOut ? `\n[infralens] ${opts.timeout / 1000}秒で打ち切りました（moto が未対応の API で再試行が続いている可能性）` : '';
  return { ok: res.status === 0, out: `${res.stdout ?? ''}${res.stderr ?? ''}${note}` };
}

function tail(text) {
  return text.trim().split('\n').slice(-LOG_TAIL_LINES).join('\n');
}

function sparseDirs(sample) {
  return [...sample.stacks.map((s) => s.dir), ...(sample.include ?? [])];
}

function srcDirOf(sample) {
  if (sample.local) return join(ROOT, sample.local);
  const key = createHash('sha1').update(`${sample.repo}@${sample.ref}`).digest('hex').slice(0, 10);
  return join(WORK, 'src', key);
}

function stackDir(sample, stack) {
  return join(srcDirOf(sample), stack.dir);
}

function outDir(sample) {
  const dir = join(WORK, 'out', sample.id);
  mkdirSync(dir, { recursive: true });
  return dir;
}

function stackSlug(stack) {
  return stack.dir === '.' ? 'root' : stack.dir.replaceAll('/', '__');
}

function selected(ids) {
  return ids.length ? MANIFEST.samples.filter((s) => ids.includes(s.id)) : MANIFEST.samples;
}

function fetchSample(sample) {
  if (sample.local) return { ok: true, note: 'local' };
  const dir = srcDirOf(sample);
  if (existsSync(join(dir, '.git'))) {
    const add = run('git', ['-C', dir, 'sparse-checkout', 'add', ...sparseDirs(sample)]);
    return add.ok ? { ok: true, note: 'cached' } : { ok: false, note: tail(add.out) };
  }
  mkdirSync(dir, { recursive: true });
  const steps = [
    ['git', ['init', '-q', dir]],
    ['git', ['-C', dir, 'remote', 'add', 'origin', sample.repo]],
    ['git', ['-C', dir, 'sparse-checkout', 'set', ...sparseDirs(sample)]],
    ['git', ['-C', dir, 'fetch', '-q', '--depth', '1', '--filter=blob:none', 'origin', sample.ref]],
    ['git', ['-C', dir, 'checkout', '-q', 'FETCH_HEAD']],
  ];
  for (const [cmd, args] of steps) {
    const res = run(cmd, args);
    if (!res.ok) return { ok: false, note: tail(res.out) };
  }
  return { ok: true, note: 'fetched' };
}

function ensureCredentialsFile(profiles = []) {
  mkdirSync(WORK, { recursive: true });
  const section = (name) => `[${name}]\naws_access_key_id = test\naws_secret_access_key = test\nregion = us-east-1\n`;
  const text = ['default', ...profiles].map(section).join('\n');
  writeFileSync(CREDENTIALS_FILE, text);
}

const TF_ARCH = Object.freeze({ x64: 'amd64', arm64: 'arm64' });

function terraformBin(version) {
  if (!version) return { ok: true, bin: 'terraform' };
  const dir = join(WORK, 'bin', version);
  const bin = join(dir, 'terraform');
  if (existsSync(bin)) return { ok: true, bin };
  mkdirSync(dir, { recursive: true });
  const zip = `terraform_${version}_${process.platform}_${TF_ARCH[process.arch]}.zip`;
  const base = `https://releases.hashicorp.com/terraform/${version}`;
  const steps = [
    ['curl', ['-sSfL', '-o', join(dir, zip), `${base}/${zip}`]],
    ['curl', ['-sSfL', '-o', join(dir, 'SHA256SUMS'), `${base}/terraform_${version}_SHA256SUMS`]],
    ['sh', ['-c', `grep ' ${zip}$' SHA256SUMS | shasum -a 256 -c -`], { cwd: dir }],
    ['unzip', ['-oq', zip, 'terraform'], { cwd: dir }],
  ];
  for (const [cmd, args, opts] of steps) {
    const res = run(cmd, args, opts);
    if (!res.ok) return { ok: false, detail: `terraform ${version} の取得に失敗: ${tail(res.out)}` };
  }
  return { ok: true, bin };
}

const SEED_SCRIPT = `
import json, sys, boto3
for s in json.load(sys.stdin):
    c = boto3.client(s["service"], endpoint_url="${MOTO}", region_name=s.get("region", "us-east-1"), aws_access_key_id="test", aws_secret_access_key="test")
    try:
        getattr(c, s["method"])(**s["params"])
    except c.exceptions.ClientError as e:
        if "AlreadyExists" not in str(e) and "ResourceExists" not in str(e):
            raise
`;

function resetMoto() {
  const res = spawnSync('curl', ['-s', '-f', '-X', 'POST', `${MOTO}/moto-api/reset`], { encoding: 'utf8' });
  return { ok: res.status === 0, detail: tail(`${res.stdout}${res.stderr}`) };
}

function seedMoto(sample) {
  if (!sample.seed?.length) return { ok: true };
  const res = spawnSync('uvx', ['--with', 'boto3', 'python', '-c', SEED_SCRIPT], { input: JSON.stringify(sample.seed), encoding: 'utf8' });
  return { ok: res.status === 0, detail: tail(`${res.stdout}${res.stderr}`) };
}

const STATE_FILES = Object.freeze(['terraform.tfstate', 'terraform.tfstate.backup', '.terraform.tfstate.lock.info']);

function forgetStateBecauseMotoResetEmptiesIt(dir) {
  STATE_FILES.forEach((f) => rmSync(join(dir, f), { force: true }));
}

function planStack(sample, stack, terraform) {
  const dir = stackDir(sample, stack);
  const out = outDir(sample);
  const slug = stackSlug(stack);
  const initDownloadsProvidersAndModules = AWS_ENV;
  const isolated = { ...AWS_ENV, ...PROXY_THAT_BLOCKS_REAL_AWS };
  writeOverride(dir, sample.providerVersion, stack.override);
  Object.entries(stack.moduleOverrides ?? {}).forEach(([rel, hcl]) => writeOverride(join(dir, rel), undefined, hcl));
  const varArgs = Object.entries(stack.vars ?? {}).flatMap(([k, v]) => ['-var', `${k}=${v}`]);
  const log = [];
  const step = (args, stepEnv = isolated) => {
    const res = run(terraform, args, { cwd: dir, env: stepEnv, timeout: STEP_TIMEOUT_MS, killSignal: 'SIGKILL' });
    log.push(`$ terraform ${args.join(' ')}\n${res.out}`);
    return res;
  };

  forgetStateBecauseMotoResetEmptiesIt(dir);
  const init = step(['init', '-input=false', '-no-color', '-upgrade'], initDownloadsProvidersAndModules);
  if (!init.ok) return finish(false, 'init');
  const plan = step(['plan', '-input=false', '-no-color', '-out', 'infralens.plan', ...varArgs]);
  if (!plan.ok) return finish(false, 'plan');
  const show = run(terraform, ['show', '-json', 'infralens.plan'], { cwd: dir, env: isolated });
  if (!show.ok) return finish(false, 'show');
  writeFileSync(join(out, `${slug}.plan.json`), show.out);
  if (stack.apply) {
    const apply = step(['apply', '-input=false', '-no-color', '-auto-approve', 'infralens.plan']);
    if (!apply.ok) return finish(false, 'apply');
  }
  if (stack.settle) return settle();
  return finish(true, stack.apply ? 'planned+applied' : 'planned');

  function settle() {
    const apply = step(['apply', '-input=false', '-no-color', '-auto-approve', 'infralens.plan']);
    const replan = step(['plan', '-input=false', '-no-color', '-refresh=false', '-out', 'infralens.plan', ...varArgs]);
    if (!replan.ok) return finish(true, 'settle失敗（未適用の plan のまま）');
    const reshow = run(terraform, ['show', '-json', 'infralens.plan'], { cwd: dir, env: isolated });
    if (!reshow.ok) return finish(false, 'show');
    writeFileSync(join(out, `${slug}.plan.json`), reshow.out);
    return finish(true, apply.ok ? 'settled' : 'settled（apply は途中まで）');
  }

  function finish(ok, phase) {
    writeFileSync(join(out, `${slug}.log`), log.join('\n\n'));
    return { ok, phase, detail: ok ? '' : tail(log.at(-1) ?? '') };
  }
}

const OVERRIDE_FILE = 'infralens_override.tf';

function writeOverride(dir, version, extra) {
  const path = join(dir, OVERRIDE_FILE);
  const parts = [
    version ? `terraform {\n  required_providers {\n    aws = {\n      source  = "hashicorp/aws"\n      version = "${version}"\n    }\n  }\n}\n` : '',
    extra ?? '',
  ].filter(Boolean);
  if (parts.length === 0) {
    if (existsSync(path)) rmSync(path);
    return;
  }
  writeFileSync(path, `# infralens が網羅率の測定用に生成（samples.json の providerVersion / override）\n${parts.join('\n')}`);
}

function planPaths(sample) {
  const out = outDir(sample);
  return sample.stacks
    .map((stack) => ({ stack, slug: stackSlug(stack), plan: join(out, `${stackSlug(stack)}.plan.json`) }))
    .filter(({ plan }) => existsSync(plan));
}

function modelSample(sample) {
  const viewerDir = join(ROOT, 'viewer/public/samples');
  mkdirSync(viewerDir, { recursive: true });
  return planPaths(sample).map(({ stack, slug, plan }) => {
    try {
      const planJson = JSON.parse(readFileSync(plan, 'utf8'));
      const { sources, ...scanned } = scanStack(stackDir(sample, stack));
      const facts = extractFacts(planJson, sources, scanned);
      writeFileSync(join(outDir(sample), `${slug}.facts.json`), JSON.stringify(facts));
      const model = deriveModel(facts, evaluate(facts));
      const text = JSON.stringify(model);
      writeFileSync(join(outDir(sample), `${slug}.model.json`), text);
      writeFileSync(join(viewerDir, `${sample.id}--${slug}.json`), text);
      const recall = recallOf(model, EXPECTATIONS[`${sample.id}/${stack.dir}`]);
      return { id: sample.id, stack: stack.dir, ok: true, phase: 'modeled', coverage: coverageOf(planJson, model), recall };
    } catch (err) {
      return { id: sample.id, stack: stack.dir, ok: false, phase: 'model', detail: err.stack };
    }
  });
}

const SOURCE_FILE = /\.tf(\.json)?$/;
const LEGAL_FILE = /^(LICENSE|NOTICE)/i;

function sourceFilesUnder(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '.terraform' ? [] : sourceFilesUnder(path);
    return SOURCE_FILE.test(entry.name) && entry.name !== OVERRIDE_FILE ? [path] : [];
  });
}

function downloadedModuleFiles(stackDir) {
  const manifest = join(stackDir, '.terraform/modules/modules.json');
  if (!existsSync(manifest)) return [];
  const dirs = (JSON.parse(readFileSync(manifest, 'utf8')).Modules ?? []).filter((m) => m.Key && m.Dir.startsWith('.terraform/')).map((m) => join(stackDir, m.Dir));
  return [manifest, ...new Set(dirs.flatMap((dir) => readdirSync(dir).filter((f) => SOURCE_FILE.test(f)).map((f) => join(dir, f))))];
}

function freezeSample(sample) {
  if (sample.local) return [{ id: sample.id, ok: false, note: '手元のサンプルは対象外' }];
  const plans = planPaths(sample);
  if (plans.length !== sample.stacks.length) return [{ id: sample.id, ok: false, note: 'plan がありません（plan を先に実行）' }];
  const src = srcDirOf(sample);
  const dest = join(REAL_FIXTURES, sample.id);
  rmSync(dest, { recursive: true, force: true });
  const copy = (path) => {
    const target = join(dest, relative(src, path));
    mkdirSync(dirname(target), { recursive: true });
    cpSync(path, target);
  };
  readdirSync(src).filter((f) => LEGAL_FILE.test(f)).forEach((f) => copy(join(src, f)));
  [...new Set(sparseDirs(sample))].flatMap((dir) => sourceFilesUnder(join(src, dir))).forEach(copy);
  sample.stacks.flatMap((stack) => downloadedModuleFiles(stackDir(sample, stack))).forEach(copy);
  plans.forEach(({ stack, plan }) => cpSync(plan, join(dest, stack.dir, 'plan.json')));
  const expected = Object.fromEntries(sample.stacks.map((stack) => [stack.dir, EXPECTATIONS[`${sample.id}/${stack.dir}`] ?? {}]));
  writeFileSync(join(dest, EXPECTED_FILE), `${JSON.stringify(expected, null, 2)}\n`);
  return [{ id: sample.id, ok: true, note: relative(ROOT, dest) }];
}

const VIEW_LABEL = Object.freeze({ network: 'NW', permission: '権限', data: 'Data' });

function printReport(rows) {
  const pct = (n, d) => (d ? `${Math.round((n / d) * 100)}%` : '-');
  rows.filter((r) => r.coverage).forEach(({ id, stack, coverage: c, recall }) => {
    process.stdout.write(`\n■ ${id} (${stack})\n`);
    recall.forEach((r) => {
      process.stdout.write(`  正解 ${VIEW_LABEL[r.view]} ${r.hit}/${r.total}${r.missing.length ? `  ✗ ${r.missing.join(' | ')}` : ' ✓'}\n`);
    });
    process.stdout.write(`  リソース ${c.total} 件 / ノード ${c.nodes} / 説明あり ${c.explained} (${pct(c.explained, c.total)})\n`);
    process.stdout.write(`  エッジ NW ${c.edges.network} / IAM ${c.edges.iam} / Data ${c.edges.data}（推定 ${c.inferred}）\n`);
    if (c.unexplained.length) process.stdout.write(`  説明なしの種類: ${c.unexplained.map(([t, n]) => `${t}×${n}`).join(', ')}\n`);
  });
  const all = rows.flatMap((r) => r.recall ?? []);
  const hit = all.reduce((n, r) => n + r.hit, 0);
  const total = all.reduce((n, r) => n + r.total, 0);
  process.stdout.write(`\n=== 正解の線・ノードの再現率: ${hit}/${total} (${pct(hit, total)})\n`);
  Object.keys(VIEW_LABEL).forEach((view) => {
    const v = all.filter((r) => r.view === view);
    const h = v.reduce((n, r) => n + r.hit, 0);
    const t = v.reduce((n, r) => n + r.total, 0);
    process.stdout.write(`    ${VIEW_LABEL[view]}: ${h}/${t} (${pct(h, t)})\n`);
  });
}

const [command, ...ids] = process.argv.slice(2);
const commands = {
  model: () => selected(ids).flatMap(modelSample),
  report: () => {
    const rows = selected(ids).flatMap(modelSample);
    printReport(rows);
    return rows;
  },
  fetch: () => selected(ids).map((s) => ({ id: s.id, ...fetchSample(s) })),
  freeze: () => selected(ids).filter((s) => !s.local).flatMap(freezeSample),
  plan: () =>
    selected(ids).flatMap((s) => {
      ensureCredentialsFile(s.profiles);
      const tf = terraformBin(s.terraform);
      if (!tf.ok) return [{ id: s.id, ok: false, phase: 'terraform', detail: tf.detail }];
      const reset = resetMoto();
      if (!reset.ok) return [{ id: s.id, ok: false, phase: 'reset', detail: `moto に接続できません（${MOTO}）\n${reset.detail}` }];
      const seeded = seedMoto(s);
      if (!seeded.ok) return [{ id: s.id, ok: false, phase: 'seed', detail: seeded.detail }];
      for (const stack of s.stacks) {
        const res = planStack(s, stack, tf.bin);
        if (!res.ok) return [{ id: s.id, stack: stack.dir, ...res }];
        if (stack === s.stacks.at(-1)) return [{ id: s.id, stack: stack.dir, ...res }];
      }
      return [];
    }),
};

if (!commands[command]) {
  process.stderr.write(`usage: samples.mjs <${Object.keys(commands).join('|')}> [id...]\n`);
  process.exit(1);
}
const results = commands[command]();
results.forEach((r) => {
  process.stdout.write(`${r.ok ? 'ok  ' : 'FAIL'} ${r.id}${r.stack ? ` (${r.stack})` : ''} ${r.phase ?? r.note ?? ''}\n`);
  if (!r.ok && (r.detail || r.note)) process.stdout.write(`${(r.detail || r.note).replace(/^/gm, '     ')}\n`);
});
process.exit(results.every((r) => r.ok) ? 0 : 1);
