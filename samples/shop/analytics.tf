# 分析基盤（BI）: クリックストリーム（Kinesis → Firehose）と注文イベント（Firehose）を S3 のデータレイクに集め、
# Glue で整形して Athena / QuickSight / Redshift Serverless で分析する

# ---------- 収集 ----------

resource "aws_kinesis_stream" "clickstream" {
  name             = "${local.name}-clickstream"
  retention_period = 24
  stream_mode_details {
    stream_mode = "ON_DEMAND"
  }
}

resource "aws_iam_role" "firehose" {
  name = "${local.name}-firehose"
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
      { Effect = "Allow", Action = ["s3:PutObject", "s3:GetBucketLocation"], Resource = [aws_s3_bucket.this["lake_raw"].arn, "${aws_s3_bucket.this["lake_raw"].arn}/*"] },
      { Effect = "Allow", Action = ["kms:GenerateDataKey"], Resource = aws_kms_key.data.arn },
    ]
  })
}

resource "aws_kinesis_firehose_delivery_stream" "clickstream" {
  name        = "${local.name}-clickstream"
  destination = "extended_s3"
  kinesis_source_configuration {
    kinesis_stream_arn = aws_kinesis_stream.clickstream.arn
    role_arn           = aws_iam_role.firehose.arn
  }
  extended_s3_configuration {
    role_arn   = aws_iam_role.firehose.arn
    bucket_arn = aws_s3_bucket.this["lake_raw"].arn
    prefix     = "clickstream/"
  }
}

resource "aws_kinesis_firehose_delivery_stream" "orders" {
  name        = "${local.name}-orders"
  destination = "extended_s3"
  extended_s3_configuration {
    role_arn   = aws_iam_role.firehose.arn
    bucket_arn = aws_s3_bucket.this["lake_raw"].arn
    prefix     = "orders/"
  }
}

# ---------- 整形（Glue） ----------

resource "aws_glue_catalog_database" "lake" {
  name = "${local.name}_lake"
}

resource "aws_iam_role" "glue" {
  name = "${local.name}-glue"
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
      { Effect = "Allow", Action = ["s3:GetObject", "s3:ListBucket"], Resource = [aws_s3_bucket.this["lake_raw"].arn, "${aws_s3_bucket.this["lake_raw"].arn}/*"] },
      { Effect = "Allow", Action = ["s3:PutObject"], Resource = "${aws_s3_bucket.this["lake_curated"].arn}/*" },
      { Effect = "Allow", Action = ["s3:GetObject"], Resource = "${aws_s3_bucket.this["artifacts"].arn}/glue/*" },
      { Effect = "Allow", Action = ["kms:Decrypt", "kms:GenerateDataKey"], Resource = aws_kms_key.data.arn },
    ]
  })
}

resource "aws_glue_crawler" "raw" {
  name          = "${local.name}-raw"
  database_name = aws_glue_catalog_database.lake.name
  role          = aws_iam_role.glue.arn
  schedule      = "cron(0 2 * * ? *)"
  s3_target {
    path = "s3://${aws_s3_bucket.this["lake_raw"].bucket}/"
  }
}

resource "aws_glue_job" "curate" {
  name     = "${local.name}-curate"
  role_arn = aws_iam_role.glue.arn
  command {
    script_location = "s3://${aws_s3_bucket.this["artifacts"].bucket}/glue/curate.py"
  }
  default_arguments = {
    "--SOURCE_PATH" = "s3://${aws_s3_bucket.this["lake_raw"].bucket}/"
    "--TARGET_PATH" = "s3://${aws_s3_bucket.this["lake_curated"].bucket}/"
  }
}

resource "aws_glue_trigger" "after_crawl" {
  name = "${local.name}-after-crawl"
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
  name = "${local.name}-bi"
  configuration {
    result_configuration {
      output_location = "s3://${aws_s3_bucket.this["athena_results"].bucket}/"
    }
  }
}

resource "aws_quicksight_data_source" "athena" {
  data_source_id = "${local.name}-athena"
  name           = "${local.name} lake"
  type           = "ATHENA"
  parameters {
    athena {
      work_group = aws_athena_workgroup.bi.name
    }
  }
}

resource "aws_redshiftserverless_namespace" "dwh" {
  namespace_name = "${local.name}-dwh"
  db_name        = "dwh"
  kms_key_id     = aws_kms_key.data.arn
  iam_roles      = [aws_iam_role.redshift.arn]
}

resource "aws_redshiftserverless_workgroup" "dwh" {
  namespace_name     = aws_redshiftserverless_namespace.dwh.namespace_name
  workgroup_name     = "${local.name}-dwh"
  base_capacity      = 8
  subnet_ids         = aws_subnet.data[*].id
  security_group_ids = [aws_security_group.dwh.id]
}

resource "aws_security_group" "dwh" {
  name   = "${local.name}-dwh"
  vpc_id = aws_vpc.main.id
}

resource "aws_iam_role" "redshift" {
  name = "${local.name}-redshift"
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
      { Effect = "Allow", Action = ["s3:GetObject", "s3:ListBucket"], Resource = [aws_s3_bucket.this["lake_curated"].arn, "${aws_s3_bucket.this["lake_curated"].arn}/*"] },
      { Effect = "Allow", Action = ["glue:GetTable", "glue:GetDatabase"], Resource = "*" },
    ]
  })
}
