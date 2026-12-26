import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const TEST_FOLDER = /\/test\//;
const WORDS = /\b(?:aws|AWS|Amazon|iam|IAM|arn|ARN|vpc|VPC|vnet|VNet|igw|IGW|ecs|ECS|ec2|EC2|eks|EKS|gke|GKE|alb|ALB|nlb|NLB|rds|RDS|s3|S3|sqs|SQS|sns|SNS|lambda|Lambda|fargate|Fargate|gcp|GCP|azure|Azure|google|Google|cloudflare|Cloudflare|terraform|Terraform|hcl|HCL|cloudformation|CloudFormation|pulumi|Pulumi|sg|SG|sgs|Scheduler|Step Functions|EventBridge|CloudFront|CloudWatch|DynamoDB|Route ?53|Kinesis|KMS|ECR|API Gateway|AppSync|BigQuery|Firestore|GCS|Pub\/Sub|Cloud Run|Cloud SQL|Cosmos|Key Vault|NSG|ASG|AKS|Terragrunt|OpenTofu|Wrangler|wrangler|Bicep|CDK)\b|\b(?:aws|google|azurerm|azuread|cloudflare)_|AWS::|セキュリティグループ|インターネットゲートウェイ|管理ポリシー/;
const REGISTRATION = /^import \{ [\w, ]+ \} from '(?:\.\.\/)+(?:clouds|iac)\/[\w/-]+\.mjs';$/;

function* walk(dir) {
  for (const entry of readdirSync(join(ROOT, dir))) {
    const path = `${dir}/${entry}`;
    if (statSync(join(ROOT, path)).isDirectory()) yield* walk(path);
    else if (/\.(?:mjs|js|css)$/.test(entry)) yield path;
  }
}

const neutralFiles = [...walk('model'), ...walk('viewer/src')].filter((path) => !TEST_FOLDER.test(path));

test('層の共通部分に、IaC とクラウドの語が無い', () => {
  const found = neutralFiles.flatMap((path) =>
    readFileSync(join(ROOT, path), 'utf8')
      .split('\n')
      .flatMap((line, i) => (WORDS.test(line) && !REGISTRATION.test(line.trim()) ? [`${path}:${i + 1}: ${line.trim()}`] : [])),
  );
  assert.deepEqual(found, []);
});

const subdirectories = (dir) => readdirSync(join(ROOT, dir)).filter((entry) => entry !== 'test' && statSync(join(ROOT, dir, entry)).isDirectory());
const everyFolder = (dir) => [dir, ...subdirectories(dir).flatMap((entry) => everyFolder(`${dir}/${entry}`))];

test('技術ごとの置き場所は clouds と iac だけ。どのクラウドにも抽出器がある', () => {
  const technologies = new Set([...subdirectories('clouds'), ...subdirectories('iac')]);
  assert.deepEqual([...everyFolder('model'), ...everyFolder('viewer/src')].filter((path) => technologies.has(path.split('/').at(-1))), []);
  assert.deepEqual(subdirectories('clouds').filter((cloud) => !statSync(join(ROOT, 'clouds', cloud, 'extract/cloud.mjs'), { throwIfNoEntry: false })), []);
});
