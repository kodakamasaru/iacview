# CI/CD: CodePipeline（ソース → ビルド → デプロイ）。CodeBuild がイメージを作って ECR に送り、ECS にデプロイする

variable "name" {
  type = string
}

variable "apps" {
  type = list(string)
}

variable "repositories" {
  type = map(object({
    arn            = string
    repository_url = string
  }))
}

variable "artifacts" {
  type = object({
    arn    = string
    bucket = string
  })
}

variable "source_connection_arn" {
  type = string
}

variable "cluster_name" {
  type = string
}

variable "service_names" {
  type = map(string)
}

variable "deployed_role_arns" {
  type = list(string)
}

resource "aws_iam_role" "codebuild" {
  name = "${var.name}-codebuild"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "codebuild.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
}

resource "aws_iam_role_policy" "codebuild" {
  role = aws_iam_role.codebuild.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["ecr:GetAuthorizationToken"], Resource = "*" },
      { Effect = "Allow", Action = ["ecr:BatchCheckLayerAvailability", "ecr:InitiateLayerUpload", "ecr:UploadLayerPart", "ecr:CompleteLayerUpload", "ecr:PutImage"], Resource = [for r in var.repositories : r.arn] },
      { Effect = "Allow", Action = ["s3:GetObject", "s3:PutObject"], Resource = "${var.artifacts.arn}/*" },
    ]
  })
}

resource "aws_codebuild_project" "app" {
  for_each     = toset(var.apps)
  name         = "${var.name}-build-${each.key}"
  service_role = aws_iam_role.codebuild.arn
  artifacts {
    type = "CODEPIPELINE"
  }
  source {
    type      = "CODEPIPELINE"
    buildspec = "apps/${each.key}/buildspec.yml"
  }
  environment {
    compute_type    = "BUILD_GENERAL1_MEDIUM"
    image           = "aws/codebuild/amazonlinux2-aarch64-standard:3.0"
    type            = "ARM_CONTAINER"
    privileged_mode = true
    environment_variable {
      name  = "REPOSITORY_URI"
      value = var.repositories[each.key].repository_url
    }
  }
}

resource "aws_iam_role" "pipeline" {
  name = "${var.name}-pipeline"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "codepipeline.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
}

resource "aws_iam_role_policy" "pipeline" {
  role = aws_iam_role.pipeline.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["codebuild:StartBuild", "codebuild:BatchGetBuilds"], Resource = [for p in aws_codebuild_project.app : p.arn] },
      { Effect = "Allow", Action = ["s3:GetObject", "s3:PutObject"], Resource = "${var.artifacts.arn}/*" },
      { Effect = "Allow", Action = ["ecs:UpdateService", "ecs:DescribeServices", "ecs:RegisterTaskDefinition"], Resource = "*" },
      { Effect = "Allow", Action = ["iam:PassRole"], Resource = var.deployed_role_arns },
      { Effect = "Allow", Action = ["codestar-connections:UseConnection"], Resource = var.source_connection_arn },
    ]
  })
}

resource "aws_codepipeline" "app" {
  name     = "${var.name}-app"
  role_arn = aws_iam_role.pipeline.arn

  artifact_store {
    type     = "S3"
    location = var.artifacts.bucket
  }

  stage {
    name = "Source"
    action {
      name             = "Source"
      category         = "Source"
      owner            = "AWS"
      provider         = "CodeStarSourceConnection"
      version          = "1"
      output_artifacts = ["source"]
      configuration = {
        ConnectionArn    = var.source_connection_arn
        FullRepositoryId = "example/shop"
        BranchName       = "main"
      }
    }
  }

  stage {
    name = "Build"
    dynamic "action" {
      for_each = aws_codebuild_project.app
      content {
        name             = "Build-${action.key}"
        category         = "Build"
        owner            = "AWS"
        provider         = "CodeBuild"
        version          = "1"
        input_artifacts  = ["source"]
        output_artifacts = ["image-${action.key}"]
        configuration    = { ProjectName = action.value.name }
      }
    }
  }

  stage {
    name = "Deploy"
    dynamic "action" {
      for_each = var.service_names
      content {
        name            = "Deploy-${action.key}"
        category        = "Deploy"
        owner           = "AWS"
        provider        = "ECS"
        version         = "1"
        input_artifacts = ["image-${action.key}"]
        configuration   = { ClusterName = var.cluster_name, ServiceName = action.value }
      }
    }
  }
}
