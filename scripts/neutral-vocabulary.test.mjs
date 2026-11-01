// 層の共通部分に、IaC とクラウドの語を残さない。コードもコメントも画面の文言も見る。
// 固有の語を置いてよいのは <層>/<クラウド名>/ と extract/iac/、extract/terraform/ だけ。登録の import と、式の文法の import は例外
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OWNED = /\/(?:aws|gcp|azure|fixtures)\/|^model\/extract\/(?:iac|terraform)\/|\.test\.(?:mjs|js)$/;
const WORDS = /\b(?:aws|AWS|Amazon|iam|IAM|arn|ARN|vpc|VPC|vnet|VNet|igw|IGW|ecs|ECS|ec2|EC2|eks|EKS|gke|GKE|alb|ALB|nlb|NLB|rds|RDS|s3|S3|sqs|SQS|sns|SNS|lambda|Lambda|fargate|Fargate|gcp|GCP|azure|Azure|google|Google|terraform|Terraform|hcl|HCL|cloudformation|CloudFormation|pulumi|Pulumi|sg|SG|sgs|Scheduler|Step Functions|EventBridge|CloudFront|CloudWatch|DynamoDB|Route ?53|Kinesis|KMS|ECR|API Gateway|AppSync|BigQuery|Firestore|GCS|Pub\/Sub|Cloud Run|Cloud SQL|Cosmos|Key Vault|NSG|ASG|AKS|Terragrunt|OpenTofu|Bicep|CDK)\b|\b(?:aws|google|azurerm|azuread)_|AWS::|セキュリティグループ|インターネットゲートウェイ|管理ポリシー/;
const REGISTRATION = /^import \{ \w+ \} from '\.\/(?:aws|gcp|azure|terraform)\/[\w-]+\.mjs';$/;

function* walk(dir) {
  for (const entry of readdirSync(join(ROOT, dir))) {
    const path = `${dir}/${entry}`;
    if (statSync(join(ROOT, path)).isDirectory()) yield* walk(path);
    else if (/\.(?:mjs|js|css)$/.test(entry)) yield path;
  }
}

const neutralFiles = [...walk('model'), ...walk('viewer/src')].filter((path) => !OWNED.test(`/${relative('.', path)}`) && !OWNED.test(path));

test('層の共通部分に、IaC とクラウドの語が無い', () => {
  const found = neutralFiles.flatMap((path) =>
    readFileSync(join(ROOT, path), 'utf8')
      .split('\n')
      .flatMap((line, i) => (WORDS.test(line) && !REGISTRATION.test(line.trim()) ? [`${path}:${i + 1}: ${line.trim()}`] : [])),
  );
  assert.deepEqual(found, []);
});
