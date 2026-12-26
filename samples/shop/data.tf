# データ層: Aurora（RDS Proxy 経由）、DynamoDB、ElastiCache、OpenSearch、S3、KMS、Secrets Manager

resource "aws_kms_key" "data" {
  description         = "${local.name} data encryption"
  enable_key_rotation = true
}

resource "aws_secretsmanager_secret" "db" {
  name       = "${local.name}/aurora/app"
  kms_key_id = aws_kms_key.data.arn
}

resource "aws_secretsmanager_secret" "payment_api" {
  name       = "${local.name}/payment/api-key"
  kms_key_id = aws_kms_key.data.arn
}

# ---------- Aurora + RDS Proxy ----------

resource "aws_db_subnet_group" "data" {
  name       = "${local.name}-data"
  subnet_ids = aws_subnet.data[*].id
}

resource "aws_rds_cluster" "orders" {
  cluster_identifier          = "${local.name}-orders"
  engine                      = "aurora-postgresql"
  engine_version              = "16.4"
  database_name               = "orders"
  master_username             = "app"
  manage_master_user_password = true
  db_subnet_group_name        = aws_db_subnet_group.data.name
  vpc_security_group_ids      = [aws_security_group.aurora.id]
  storage_encrypted           = true
  kms_key_id                  = aws_kms_key.data.arn
  skip_final_snapshot         = true
}

resource "aws_rds_cluster_instance" "orders" {
  count              = 2
  identifier         = "${local.name}-orders-${count.index}"
  cluster_identifier = aws_rds_cluster.orders.id
  instance_class     = "db.r6g.large"
  engine             = aws_rds_cluster.orders.engine
}

resource "aws_iam_role" "rds_proxy" {
  name = "${local.name}-rds-proxy"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "rds.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
}

resource "aws_iam_role_policy" "rds_proxy" {
  role = aws_iam_role.rds_proxy.id
  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = ["secretsmanager:GetSecretValue"], Resource = aws_secretsmanager_secret.db.arn }]
  })
}

resource "aws_db_proxy" "orders" {
  name                   = "${local.name}-orders"
  engine_family          = "POSTGRESQL"
  role_arn               = aws_iam_role.rds_proxy.arn
  vpc_subnet_ids         = aws_subnet.data[*].id
  vpc_security_group_ids = [aws_security_group.proxy.id]
  require_tls            = true
  auth {
    auth_scheme = "SECRETS"
    iam_auth    = "REQUIRED"
    secret_arn  = aws_secretsmanager_secret.db.arn
  }
}

resource "aws_db_proxy_default_target_group" "orders" {
  db_proxy_name = aws_db_proxy.orders.name
}

resource "aws_db_proxy_target" "orders" {
  db_proxy_name         = aws_db_proxy.orders.name
  target_group_name     = aws_db_proxy_default_target_group.orders.name
  db_cluster_identifier = aws_rds_cluster.orders.id
}

# ---------- DynamoDB ----------

resource "aws_dynamodb_table" "carts" {
  name         = "${local.name}-carts"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "userId"
  attribute {
    name = "userId"
    type = "S"
  }
  ttl {
    attribute_name = "expiresAt"
    enabled        = true
  }
}

resource "aws_dynamodb_table" "products" {
  name             = "${local.name}-products"
  billing_mode     = "PAY_PER_REQUEST"
  hash_key         = "productId"
  stream_enabled   = true
  stream_view_type = "NEW_AND_OLD_IMAGES"
  attribute {
    name = "productId"
    type = "S"
  }
}

resource "aws_dynamodb_table" "inventory" {
  name         = "${local.name}-inventory"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "sku"
  attribute {
    name = "sku"
    type = "S"
  }
}

# ---------- ElastiCache / OpenSearch ----------

resource "aws_elasticache_subnet_group" "data" {
  name       = "${local.name}-data"
  subnet_ids = aws_subnet.data[*].id
}

resource "aws_elasticache_replication_group" "sessions" {
  replication_group_id       = "${local.name}-sessions"
  description                = "web sessions and product cache"
  engine                     = "redis"
  node_type                  = "cache.t4g.small"
  num_cache_clusters         = 2
  automatic_failover_enabled = true
  subnet_group_name          = aws_elasticache_subnet_group.data.name
  security_group_ids         = [aws_security_group.redis.id]
  at_rest_encryption_enabled = true
  transit_encryption_enabled = true
}

resource "aws_opensearch_domain" "products" {
  domain_name    = "${local.name}-products"
  engine_version = "OpenSearch_2.13"
  cluster_config {
    instance_type  = "r6g.large.search"
    instance_count = 2
  }
  ebs_options {
    ebs_enabled = true
    volume_size = 50
  }
  vpc_options {
    subnet_ids         = aws_subnet.data[*].id
    security_group_ids = [aws_security_group.search.id]
  }
  encrypt_at_rest {
    enabled    = true
    kms_key_id = aws_kms_key.data.arn
  }
}

# ---------- S3 ----------

locals {
  buckets = {
    static         = "${local.name}-static-site"
    uploads        = "${local.name}-user-uploads"
    images         = "${local.name}-product-images"
    lake_raw       = "${local.name}-datalake-raw"
    lake_curated   = "${local.name}-datalake-curated"
    athena_results = "${local.name}-athena-results"
    artifacts      = "${local.name}-pipeline-artifacts"
    logs           = "${local.name}-access-logs"
  }
}

resource "aws_s3_bucket" "this" {
  for_each = local.buckets
  bucket   = each.value
}

resource "aws_s3_bucket_server_side_encryption_configuration" "lake" {
  for_each = toset(["lake_raw", "lake_curated"])
  bucket   = aws_s3_bucket.this[each.key].id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm     = "aws:kms"
      kms_master_key_id = aws_kms_key.data.arn
    }
  }
}

resource "aws_s3_bucket_public_access_block" "this" {
  for_each                = local.buckets
  bucket                  = aws_s3_bucket.this[each.key].id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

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
