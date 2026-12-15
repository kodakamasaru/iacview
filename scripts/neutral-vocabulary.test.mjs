import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OWNED = /^model\/(?:extract|derive)\/[^/]+\/|\/fixtures\/|\.test\.(?:mjs|js)$/;
const WORDS = /\b(?:aws|AWS|Amazon|iam|IAM|arn|ARN|vpc|VPC|vnet|VNet|igw|IGW|ecs|ECS|ec2|EC2|eks|EKS|gke|GKE|alb|ALB|nlb|NLB|rds|RDS|s3|S3|sqs|SQS|sns|SNS|lambda|Lambda|fargate|Fargate|gcp|GCP|azure|Azure|google|Google|cloudflare|Cloudflare|terraform|Terraform|hcl|HCL|cloudformation|CloudFormation|pulumi|Pulumi|sg|SG|sgs|Scheduler|Step Functions|EventBridge|CloudFront|CloudWatch|DynamoDB|Route ?53|Kinesis|KMS|ECR|API Gateway|AppSync|BigQuery|Firestore|GCS|Pub\/Sub|Cloud Run|Cloud SQL|Cosmos|Key Vault|NSG|ASG|AKS|Terragrunt|OpenTofu|Wrangler|wrangler|Bicep|CDK)\b|\b(?:aws|google|azurerm|azuread|cloudflare)_|AWS::|セキュリティグループ|インターネットゲートウェイ|管理ポリシー/;
const REGISTRATION = /^import \{ [\w, ]+ \} from '\.\/[\w-]+\/[\w-]+\.mjs';$/;

function* walk(dir) {
  for (const entry of readdirSync(join(ROOT, dir))) {
    const path = `${dir}/${entry}`;
    if (statSync(join(ROOT, path)).isDirectory()) yield* walk(path);
    else if (/\.(?:mjs|js|css)$/.test(entry)) yield path;
  }
}

const neutralFiles = [...walk('model'), ...walk('viewer/src')].filter((path) => !OWNED.test(path));

test('層の共通部分に、IaC とクラウドの語が無い', () => {
  const found = neutralFiles.flatMap((path) =>
    readFileSync(join(ROOT, path), 'utf8')
      .split('\n')
      .flatMap((line, i) => (WORDS.test(line) && !REGISTRATION.test(line.trim()) ? [`${path}:${i + 1}: ${line.trim()}`] : [])),
  );
  assert.deepEqual(found, []);
});

const subdirectories = (dir) => readdirSync(join(ROOT, dir)).filter((entry) => statSync(join(ROOT, dir, entry)).isDirectory());

test('技術ごとの置き場所は、抽出器と表示器の直下だけ。表示器の置き場所は登録されたクラウドだけ', () => {
  assert.deepEqual(['model/evaluate', 'model/facts', 'viewer/src'].flatMap((dir) => subdirectories(dir).map((entry) => `${dir}/${entry}`)), []);
  const clouds = subdirectories('model/extract').filter((entry) => statSync(join(ROOT, 'model/extract', entry, 'cloud.mjs'), { throwIfNoEntry: false }));
  assert.deepEqual(subdirectories('model/derive').filter((entry) => !clouds.includes(entry)), []);
});
