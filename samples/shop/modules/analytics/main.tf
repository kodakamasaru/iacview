# 分析基盤（BI）: クリックストリーム（Kinesis → Firehose）と注文イベント（Firehose）を S3 のデータレイクに集め、
# Glue で整形して Athena / QuickSight / Redshift Serverless で分析する

variable "name" {
  type = string
}

variable "buckets" {
  type = map(object({
    arn    = string
    bucket = string
  }))
}

variable "kms_key_arn" {
  type = string
}

variable "vpc_id" {
  type = string
}

variable "subnet_ids" {
  type = list(string)
}

# ---------- 収集 ----------

resource "aws_kinesis_stream" "clickstream" {
  name             = "${var.name}-clickstream"
  retention_period = 24
  stream_mode_details {
    stream_mode = "ON_DEMAND"
  }
}

resource "aws_iam_role" "firehose" {
  name = "${var.name}-firehose"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "firehose.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
}

resource "aws_iam_role_policy" "firehose" {
  role = aws_iam_role.firehose.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["kinesis:GetRecords", "kinesis:GetShardIterator", "kinesis:DescribeStream"], Resource = aws_kinesis_stream.clickstream.arn },
      { Effect = "Allow", Action = ["s3:PutObject", "s3:GetBucketLocation"], Resource = [var.buckets["lake_raw"].arn, "${var.buckets["lake_raw"].arn}/*"] },
      { Effect = "Allow", Action = ["kms:GenerateDataKey"], Resource = var.kms_key_arn },
    ]
  })
}

resource "aws_kinesis_firehose_delivery_stream" "clickstream" {
  name        = "${var.name}-clickstream"
  destination = "extended_s3"
  kinesis_source_configuration {
    kinesis_stream_arn = aws_kinesis_stream.clickstream.arn
    role_arn           = aws_iam_role.firehose.arn
  }
  extended_s3_configuration {
    role_arn   = aws_iam_role.firehose.arn
    bucket_arn = var.buckets["lake_raw"].arn
    prefix     = "clickstream/"
  }
}

resource "aws_kinesis_firehose_delivery_stream" "orders" {
  name        = "${var.name}-orders"
  destination = "extended_s3"
  extended_s3_configuration {
    role_arn   = aws_iam_role.firehose.arn
    bucket_arn = var.buckets["lake_raw"].arn
    prefix     = "orders/"
  }
}

# ---------- 整形（Glue） ----------

resource "aws_glue_catalog_database" "lake" {
  name = "${var.name}_lake"
}

resource "aws_iam_role" "glue" {
  name = "${var.name}-glue"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "glue.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
}

resource "aws_iam_role_policy_attachment" "glue_service" {
  role       = aws_iam_role.glue.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSGlueServiceRole"
}

resource "aws_iam_role_policy" "glue" {
  role = aws_iam_role.glue.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["s3:GetObject", "s3:ListBucket"], Resource = [var.buckets["lake_raw"].arn, "${var.buckets["lake_raw"].arn}/*"] },
      { Effect = "Allow", Action = ["s3:PutObject"], Resource = "${var.buckets["lake_curated"].arn}/*" },
      { Effect = "Allow", Action = ["s3:GetObject"], Resource = "${var.buckets["artifacts"].arn}/glue/*" },
      { Effect = "Allow", Action = ["kms:Decrypt", "kms:GenerateDataKey"], Resource = var.kms_key_arn },
    ]
  })
}

resource "aws_glue_crawler" "raw" {
  name          = "${var.name}-raw"
  database_name = aws_glue_catalog_database.lake.name
  role          = aws_iam_role.glue.arn
  schedule      = "cron(0 2 * * ? *)"
  s3_target {
    path = "s3://${var.buckets["lake_raw"].bucket}/"
  }
}

resource "aws_glue_job" "curate" {
  name     = "${var.name}-curate"
  role_arn = aws_iam_role.glue.arn
  command {
    script_location = "s3://${var.buckets["artifacts"].bucket}/glue/curate.py"
  }
  default_arguments = {
    "--SOURCE_PATH" = "s3://${var.buckets["lake_raw"].bucket}/"
    "--TARGET_PATH" = "s3://${var.buckets["lake_curated"].bucket}/"
  }
}

resource "aws_glue_trigger" "after_crawl" {
  name = "${var.name}-after-crawl"
  type = "CONDITIONAL"
  actions {
    job_name = aws_glue_job.curate.name
  }
  predicate {
    conditions {
      crawler_name = aws_glue_crawler.raw.name
      crawl_state  = "SUCCEEDED"
    }
  }
}

# ---------- 分析（Athena / QuickSight / Redshift Serverless） ----------

resource "aws_athena_workgroup" "bi" {
  name = "${var.name}-bi"
  configuration {
    result_configuration {
      output_location = "s3://${var.buckets["athena_results"].bucket}/"
    }
  }
}

resource "aws_quicksight_data_source" "athena" {
  data_source_id = "${var.name}-athena"
  name           = "${var.name} lake"
  type           = "ATHENA"
  parameters {
    athena {
      work_group = aws_athena_workgroup.bi.name
    }
  }
}

resource "aws_redshiftserverless_namespace" "dwh" {
  namespace_name = "${var.name}-dwh"
  db_name        = "dwh"
  kms_key_id     = var.kms_key_arn
  iam_roles      = [aws_iam_role.redshift.arn]
}

resource "aws_redshiftserverless_workgroup" "dwh" {
  namespace_name     = aws_redshiftserverless_namespace.dwh.namespace_name
  workgroup_name     = "${var.name}-dwh"
  base_capacity      = 8
  subnet_ids         = var.subnet_ids
  security_group_ids = [aws_security_group.dwh.id]
}

resource "aws_security_group" "dwh" {
  name   = "${var.name}-dwh"
  vpc_id = var.vpc_id
}

resource "aws_iam_role" "redshift" {
  name = "${var.name}-redshift"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "redshift.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
}

resource "aws_iam_role_policy" "redshift" {
  role = aws_iam_role.redshift.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["s3:GetObject", "s3:ListBucket"], Resource = [var.buckets["lake_curated"].arn, "${var.buckets["lake_curated"].arn}/*"] },
      { Effect = "Allow", Action = ["glue:GetTable", "glue:GetDatabase"], Resource = "*" },
    ]
  })
}

output "clickstream" {
  value = { name = aws_kinesis_stream.clickstream.name, arn = aws_kinesis_stream.clickstream.arn }
}

output "orders" {
  value = { name = aws_kinesis_firehose_delivery_stream.orders.name, arn = aws_kinesis_firehose_delivery_stream.orders.arn }
}

output "workgroup" {
  value = { name = aws_athena_workgroup.bi.name, arn = aws_athena_workgroup.bi.arn }
}
