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

# ---------- 分析基盤（BI） ----------

module "analytics" {
  source      = "./modules/analytics"
  name        = local.name
  buckets     = aws_s3_bucket.this
  kms_key_arn = aws_kms_key.data.arn
  vpc_id      = aws_vpc.main.id
  subnet_ids  = aws_subnet.data[*].id
}
