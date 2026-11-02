# terraform-aws-modules/s3-bucket の source_policy_documents の組み立てを小さくしたもの
variable "bucket" { type = string }
variable "policy" {
  type    = string
  default = null
}
variable "attach_policy" {
  type    = bool
  default = false
}
variable "attach_deny" {
  type    = bool
  default = false
}
resource "aws_s3_bucket" "this" { bucket = var.bucket }
resource "aws_s3_bucket_policy" "this" {
  bucket = aws_s3_bucket.this.id
  policy = data.aws_iam_policy_document.combined.json
}
data "aws_iam_policy_document" "combined" {
  source_policy_documents = compact([
    var.attach_deny ? data.aws_iam_policy_document.deny[0].json : "",
    var.attach_policy ? var.policy : ""
  ])
}
data "aws_iam_policy_document" "deny" {
  count = var.attach_deny ? 1 : 0
  statement {
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.this.arn, "${aws_s3_bucket.this.arn}/*"]
    principals {
      type        = "*"
      identifiers = ["*"]
    }
    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
}
