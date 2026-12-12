import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractFacts } from '../../../model/extract/facts.mjs';
import { evaluate } from '../../../model/evaluate/evaluate.mjs';
import { mergeStacks, readStack } from '../../../model/extract/iac/load.mjs';

const DIR = fileURLToPath(new URL('../../fixtures/terragrunt/', import.meta.url));
const factsOf = ({ plan, sources, ...rest }) => extractFacts(plan, sources, rest);

function resultOf(facts) {
  const nameOf = (id) => facts.resources.find((r) => r.id === id).displayName;
  const short = (id) => id.replace(/^module\.(vpc|app)\./, '');
  return {
    findings: evaluate(facts).map((x) => `${x.severity} ${x.rule} ${nameOf(x.target)} ${x.message}`).sort(),
    exposure: facts.resources.filter((r) => r.exposure).map((r) => `${r.displayName} ${r.exposure}`).sort(),
    relations: facts.relations.map((r) => `${r.type} ${short(r.from)} -> ${short(r.to)}`).sort(),
  };
}

const whole = resultOf(factsOf(readStack(`${DIR}whole/plan.json`, `${DIR}whole`)));

test('基準の構成で、ユニットをまたぐ置き場所と公開を読む', () => {
  assert.deepEqual(whole.exposure, ['tg-main public', 'tg-web public']);
  assert.ok(whole.relations.includes('in-subnet aws_instance.web -> aws_subnet.a'));
  assert.ok(whole.relations.includes('in-firewall aws_db_instance.d -> aws_security_group.ssh'));
  assert.ok(whole.relations.includes('runs-as aws_lambda_function.fn -> aws_iam_role.fn'));
});

test('mock_outputs の値でも、terragrunt.hcl の inputs で 1 つの plan と同じ結果になる', () => {
  assert.deepEqual(resultOf(factsOf(readStack(`${DIR}mock`))), whole);
});

test('適用済みの値でも、terragrunt.hcl の inputs で 1 つの plan と同じ結果になる', () => {
  assert.deepEqual(resultOf(factsOf(readStack(`${DIR}applied`))), whole);
});

test('相対パスのディレクトリでも、ユニットをつなぐ', () => {
  assert.deepEqual(resultOf(factsOf(readStack(relative(process.cwd(), `${DIR}mock`)))), whole);
});

test('terragrunt.hcl が無くても、適用済みの ID と ARN の一致で 1 つの plan と同じ結果になる', () => {
  const stacks = ['vpc', 'app'].map((name) => ({ name, ...readStack(`${DIR}applied/${name}/tfplan.json`) }));
  assert.deepEqual(resultOf(factsOf(mergeStacks(stacks))), whole);
});

test('mock_outputs の値は、terragrunt.hcl が無いと解決できず、unknown になる', () => {
  const stacks = ['vpc', 'app'].map((name) => ({ name, ...readStack(`${DIR}mock/${name}/tfplan.json`) }));
  const result = resultOf(factsOf(mergeStacks(stacks)));
  assert.deepEqual(result.exposure, ['tg-main unknown', 'tg-web unknown']);
  assert.equal(result.relations.some((r) => r.startsWith('in-subnet')), false);
});

test('.terragrunt-cache の .tf を、ユニットのソースとして読む', () => {
  const { sources, locals } = readStack(`${DIR}mock`);
  assert.equal(sources['module.app.aws_instance.web'].file, 'main.tf');
  assert.match(sources['module.vpc.aws_vpc.main'].code, /10\.0\.0\.0\/16/);
  assert.deepEqual(locals['module.app'].sg_ids, ['var.sg_ids']);
});

test('まとめた plan の入口と版を残す', () => {
  const { meta } = factsOf(readStack(`${DIR}mock`));
  assert.deepEqual([meta.generatedFrom, meta.toolVersion], ['terragrunt + terraform show -json', '1.5.7']);
});

test('plan の無いユニットは読めなかったものとして残し、親の設定だけの terragrunt.hcl は数えない', () => {
  const dir = mkdtempSync(join(tmpdir(), 'infralens-terragrunt-'));
  try {
    cpSync(`${DIR}mock`, dir, { recursive: true });
    cpSync(`${DIR}mock/root.hcl`, `${dir}/terragrunt.hcl`);
    rmSync(`${dir}/vpc/tfplan.json`);
    const { unreadModules, plan } = readStack(dir);
    assert.deepEqual(unreadModules, ['module.vpc']);
    assert.equal(plan.terraform_version, '1.5.7');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('名前の順で先のユニットに plan が無くても、まとめた plan の版と主リージョンは plan のあるユニットのもの', () => {
  const dir = mkdtempSync(join(tmpdir(), 'infralens-terragrunt-'));
  try {
    cpSync(`${DIR}mock`, dir, { recursive: true });
    rmSync(`${dir}/app/tfplan.json`);
    const stack = readStack(dir);
    assert.deepEqual(stack.unreadModules, ['module.app']);
    assert.equal(stack.plan.terraform_version, '1.5.7');
    assert.equal(factsOf(stack).meta.region, factsOf(readStack(`${DIR}mock`)).meta.region);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('plan が 1 つも無ければ、取り方を示して止める', () => {
  const dir = mkdtempSync(join(tmpdir(), 'infralens-terragrunt-'));
  try {
    cpSync(`${DIR}mock/vpc/terragrunt.hcl`, `${dir}/terragrunt.hcl`);
    assert.throws(() => readStack(dir), /plan なし/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('terragrunt.hcl の無いディレクトリは対応していない', () => {
  assert.throws(() => readStack(`${DIR}whole`), /対応していないディレクトリ/);
});
