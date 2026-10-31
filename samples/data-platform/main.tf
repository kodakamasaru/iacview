# 図の検証用の合成サンプル: BI・データ基盤（Kinesis → S3 データレイク → Glue / Athena / Redshift / EMR / MWAA）
# データの流れが長い構成で、データ視点の線と VPC の外のサービスの配置を確かめる。
terraform {
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }
}

provider "aws" {
  region                      = "ap-northeast-1"
  access_key                  = "mock"
  secret_key                  = "mock"
  skip_credentials_validation = true
  skip_requesting_account_id  = true
  skip_metadata_api_check     = true
}

locals {
  name  = "lake"
  zones = ["raw", "curated", "mart", "athena-results", "airflow"]
  assume = { for s in ["firehose", "glue", "redshift", "elasticmapreduce", "airflow", "ec2"] : s => jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "${s}.amazonaws.com" }, Action = "sts:AssumeRole" }]
  }) }
}

module "vpc" {
  source = "../_shared/vpc"
  name   = local.name
  cidr   = "10.40.0.0/16"
  public = true
}

module "vpc_public" {
  source     = "../_shared/tier"
  name       = local.name
  tier       = "public"
  vpc_id     = module.vpc.vpc_id
  cidr       = module.vpc.cidr
  netnum     = 0
  azs        = ["ap-northeast-1a", "ap-northeast-1c"]
  public     = true
  igw_id     = module.vpc.igw_id
  create_nat = true
}

module "vpc_compute" {
  source  = "../_shared/tier"
  name    = local.name
  tier    = "compute"
  vpc_id  = module.vpc.vpc_id
  cidr    = module.vpc.cidr
  netnum  = 10
  azs     = ["ap-northeast-1a", "ap-northeast-1c"]
  nat_ids = module.vpc_public.nat_ids
}

module "vpc_warehouse" {
  source = "../_shared/tier"
  name   = local.name
  tier   = "warehouse"
  vpc_id = module.vpc.vpc_id
  cidr   = module.vpc.cidr
  netnum = 20
  azs    = ["ap-northeast-1a", "ap-northeast-1c"]
}

resource "aws_security_group" "compute" {
  name   = "${local.name}-compute"
  vpc_id = module.vpc.vpc_id
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_security_group" "redshift" {
  name   = "${local.name}-redshift"
  vpc_id = module.vpc.vpc_id
  ingress {
    from_port       = 5439
    to_port         = 5439
    protocol        = "tcp"
    security_groups = [aws_security_group.compute.id]
  }
}

resource "aws_kms_key" "lake" {
  description = "${local.name} data"
}

resource "aws_s3_bucket" "zone" {
  for_each = toset(local.zones)
  bucket   = "${local.name}-${each.key}"
}

resource "aws_s3_bucket_server_side_encryption_configuration" "zone" {
  for_each = aws_s3_bucket.zone
  bucket   = each.value.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm     = "aws:kms"
      kms_master_key_id = aws_kms_key.lake.arn
    }
  }
}

# ---------- 取り込み: Kinesis → Firehose → raw ----------

resource "aws_kinesis_stream" "events" {
  name             = "${local.name}-events"
  retention_period = 48
  stream_mode_details {
    stream_mode = "ON_DEMAND"
  }
}

resource "aws_iam_role" "firehose" {
  name               = "${local.name}-firehose"
  assume_role_policy = local.assume["firehose"]
}

resource "aws_iam_role_policy" "firehose" {
  role = aws_iam_role.firehose.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["kinesis:GetRecords", "kinesis:GetShardIterator", "kinesis:DescribeStream"], Resource = aws_kinesis_stream.events.arn },
      { Effect = "Allow", Action = ["s3:PutObject"], Resource = "${aws_s3_bucket.zone["raw"].arn}/*" },
      { Effect = "Allow", Action = ["kms:GenerateDataKey"], Resource = aws_kms_key.lake.arn },
    ]
  })
}

resource "aws_kinesis_firehose_delivery_stream" "raw" {
  name        = "${local.name}-raw"
  destination = "extended_s3"
  kinesis_source_configuration {
    kinesis_stream_arn = aws_kinesis_stream.events.arn
    role_arn           = aws_iam_role.firehose.arn
  }
  extended_s3_configuration {
    role_arn   = aws_iam_role.firehose.arn
    bucket_arn = aws_s3_bucket.zone["raw"].arn
  }
}

# ---------- 変換: Glue（raw → curated → mart） ----------

resource "aws_iam_role" "glue" {
  name               = "${local.name}-glue"
  assume_role_policy = local.assume["glue"]
}

resource "aws_iam_role_policy_attachment" "glue" {
  role       = aws_iam_role.glue.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSGlueServiceRole"
}

resource "aws_iam_role_policy" "glue" {
  role = aws_iam_role.glue.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["s3:GetObject", "s3:ListBucket"], Resource = [aws_s3_bucket.zone["raw"].arn, "${aws_s3_bucket.zone["raw"].arn}/*", "${aws_s3_bucket.zone["curated"].arn}/*"] },
      { Effect = "Allow", Action = ["s3:PutObject"], Resource = ["${aws_s3_bucket.zone["curated"].arn}/*", "${aws_s3_bucket.zone["mart"].arn}/*"] },
      { Effect = "Allow", Action = ["kms:Decrypt", "kms:GenerateDataKey"], Resource = aws_kms_key.lake.arn },
    ]
  })
}

resource "aws_glue_catalog_database" "lake" {
  name = local.name
}

resource "aws_glue_crawler" "raw" {
  name          = "${local.name}-raw"
  role          = aws_iam_role.glue.arn
  database_name = aws_glue_catalog_database.lake.name
  s3_target {
    path = "s3://${aws_s3_bucket.zone["raw"].bucket}/"
  }
}

resource "aws_glue_job" "transform" {
  for_each = { curate = "raw_to_curated", mart = "curated_to_mart" }
  name     = "${local.name}-${each.key}"
  role_arn = aws_iam_role.glue.arn
  command {
    script_location = "s3://${aws_s3_bucket.zone["airflow"].bucket}/jobs/${each.value}.py"
  }
}

# ---------- 分析: Athena ----------

resource "aws_athena_workgroup" "bi" {
  name = "${local.name}-bi"
  configuration {
    result_configuration {
      output_location = "s3://${aws_s3_bucket.zone["athena-results"].bucket}/"
    }
  }
}

# ---------- DWH: Redshift（mart から COPY） ----------

resource "aws_iam_role" "redshift" {
  name               = "${local.name}-redshift"
  assume_role_policy = local.assume["redshift"]
}

resource "aws_iam_role_policy" "redshift" {
  role = aws_iam_role.redshift.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["s3:GetObject", "s3:ListBucket"], Resource = [aws_s3_bucket.zone["mart"].arn, "${aws_s3_bucket.zone["mart"].arn}/*"] },
      { Effect = "Allow", Action = ["kms:Decrypt"], Resource = aws_kms_key.lake.arn },
    ]
  })
}

resource "aws_redshift_subnet_group" "main" {
  name       = local.name
  subnet_ids = module.vpc_warehouse.ids
}

resource "aws_redshift_cluster" "main" {
  cluster_identifier        = local.name
  publicly_accessible       = false
  node_type                 = "ra3.xlplus"
  cluster_type              = "multi-node"
  number_of_nodes           = 2
  master_username           = "admin"
  manage_master_password    = true
  skip_final_snapshot       = true
  cluster_subnet_group_name = aws_redshift_subnet_group.main.name
  vpc_security_group_ids    = [aws_security_group.redshift.id]
  iam_roles                 = [aws_iam_role.redshift.arn]
}

# ---------- 重いバッチ: EMR ----------

resource "aws_iam_role" "emr" {
  name               = "${local.name}-emr"
  assume_role_policy = local.assume["elasticmapreduce"]
}

resource "aws_iam_role" "emr_ec2" {
  name               = "${local.name}-emr-ec2"
  assume_role_policy = local.assume["ec2"]
}

resource "aws_iam_role_policy_attachment" "emr" {
  role       = aws_iam_role.emr.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonEMRServicePolicy_v2"
}

resource "aws_iam_role_policy" "emr_ec2" {
  role = aws_iam_role.emr_ec2.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["s3:GetObject"], Resource = "${aws_s3_bucket.zone["curated"].arn}/*" },
      { Effect = "Allow", Action = ["s3:PutObject"], Resource = "${aws_s3_bucket.zone["mart"].arn}/*" },
    ]
  })
}

resource "aws_iam_instance_profile" "emr" {
  name = "${local.name}-emr"
  role = aws_iam_role.emr_ec2.name
}

resource "aws_emr_cluster" "batch" {
  name          = "${local.name}-batch"
  release_label = "emr-7.1.0"
  applications  = ["Spark"]
  service_role  = aws_iam_role.emr.arn
  ec2_attributes {
    subnet_id                         = module.vpc_compute.ids[0]
    instance_profile                  = aws_iam_instance_profile.emr.arn
    emr_managed_master_security_group = aws_security_group.compute.id
    emr_managed_slave_security_group  = aws_security_group.compute.id
  }
  master_instance_group {
    instance_type = "m6g.xlarge"
  }
  core_instance_group {
    instance_type  = "m6g.xlarge"
    instance_count = 2
  }
}

# ---------- 全体の起動: MWAA ----------

resource "aws_iam_role" "mwaa" {
  name               = "${local.name}-mwaa"
  assume_role_policy = local.assume["airflow"]
}

resource "aws_iam_role_policy" "mwaa" {
  role = aws_iam_role.mwaa.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["s3:GetObject", "s3:ListBucket"], Resource = [aws_s3_bucket.zone["airflow"].arn, "${aws_s3_bucket.zone["airflow"].arn}/*"] },
      { Effect = "Allow", Action = ["glue:StartJobRun"], Resource = [for j in aws_glue_job.transform : j.arn] },
      { Effect = "Allow", Action = ["elasticmapreduce:AddJobFlowSteps"], Resource = aws_emr_cluster.batch.arn },
      { Effect = "Allow", Action = ["redshift-data:ExecuteStatement"], Resource = aws_redshift_cluster.main.arn },
    ]
  })
}

# MWAA の DAG 置き場はバージョニングが必須
resource "aws_s3_bucket_versioning" "airflow" {
  bucket = aws_s3_bucket.zone["airflow"].id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_mwaa_environment" "main" {
  name               = local.name
  dag_s3_path        = "dags/"
  source_bucket_arn  = aws_s3_bucket.zone["airflow"].arn
  execution_role_arn = aws_iam_role.mwaa.arn
  network_configuration {
    security_group_ids = [aws_security_group.compute.id]
    subnet_ids         = module.vpc_compute.ids
  }
}
