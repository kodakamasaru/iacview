# CI/CD: CodePipeline（ソース → ビルド → デプロイ）。CodeBuild がイメージを作って ECR に送り、ECS にデプロイする

resource "aws_iam_role" "codebuild" {
  name = "${local.name}-codebuild"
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
      { Effect = "Allow", Action = ["ecr:BatchCheckLayerAvailability", "ecr:InitiateLayerUpload", "ecr:UploadLayerPart", "ecr:CompleteLayerUpload", "ecr:PutImage"], Resource = [for r in aws_ecr_repository.app : r.arn] },
      { Effect = "Allow", Action = ["s3:GetObject", "s3:PutObject"], Resource = "${aws_s3_bucket.this["artifacts"].arn}/*" },
    ]
  })
}

resource "aws_codebuild_project" "app" {
  for_each     = toset(local.apps)
  name         = "${local.name}-build-${each.key}"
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
      value = aws_ecr_repository.app[each.key].repository_url
    }
  }
}

resource "aws_iam_role" "pipeline" {
  name = "${local.name}-pipeline"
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
      { Effect = "Allow", Action = ["s3:GetObject", "s3:PutObject"], Resource = "${aws_s3_bucket.this["artifacts"].arn}/*" },
      { Effect = "Allow", Action = ["ecs:UpdateService", "ecs:DescribeServices", "ecs:RegisterTaskDefinition"], Resource = "*" },
      { Effect = "Allow", Action = ["iam:PassRole"], Resource = concat([aws_iam_role.ecs_execution.arn], [for r in aws_iam_role.task : r.arn]) },
      { Effect = "Allow", Action = ["codestar-connections:UseConnection"], Resource = "arn:aws:codestar-connections:${local.region}:${local.account_id}:connection/shop-github" },
    ]
  })
}

resource "aws_codepipeline" "app" {
  name     = "${local.name}-app"
  role_arn = aws_iam_role.pipeline.arn

  artifact_store {
    type     = "S3"
    location = aws_s3_bucket.this["artifacts"].bucket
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
        ConnectionArn    = "arn:aws:codestar-connections:${local.region}:${local.account_id}:connection/shop-github"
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
      for_each = { web = aws_ecs_service.web, admin = aws_ecs_service.admin, catalog = aws_ecs_service.catalog }
      content {
        name            = "Deploy-${action.key}"
        category        = "Deploy"
        owner           = "AWS"
        provider        = "ECS"
        version         = "1"
        input_artifacts = ["image-${action.key}"]
        configuration   = { ClusterName = aws_ecs_cluster.main.name, ServiceName = action.value.name }
      }
    }
  }
}
