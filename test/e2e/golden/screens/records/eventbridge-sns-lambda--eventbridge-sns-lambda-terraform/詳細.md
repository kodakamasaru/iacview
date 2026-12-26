# eventbridge-sns-lambda/eventbridge-sns-lambda-terraform の各リソースの詳細

EventBridge Rule

#### MyEventRule

aws_cloudwatch_event_rule.MyEventRule

##### 設定

**event_bus_name**
default
**event_pattern**
**account**
123456789012
**source**
demo.sns
**region**
us-east-1

##### つながり

###### 出力（1 件）

- SNS MySNSTopic イベント 依存 sns:Publish 権限

###### 関連（3 件）

- caller_identity current
- cloudwatch_event_target MyRuleTarget
- sns_topic_policy default

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
aws_cloudwatch_event_rule.MyEventRule main.tf:41

```
resource "aws_cloudwatch_event_rule" "MyEventRule" {
  event_pattern = <<PATTERN
{
  "account": ["${data.aws_caller_identity.current.account_id}"],
  "source": ["demo.sns"]
}
PATTERN
}
```

---

SNS

#### MySNSTopic

aws_sns_topic.MySNSTopic

##### 設定

**content_based_deduplication**
false
**fifo_topic**
false
**name**
MySNSTopic
**region**
us-east-1

##### つながり

###### 入力（1 件）

- EventBridge Rule MyEventRule イベント 依存 sns:Publish 権限

###### 出力（1 件）

- Lambda TopicSubscriberFunction lambda 依存 lambda:InvokeFunction 権限

###### 関連（4 件）

- cloudwatch_event_target MyRuleTarget
- lambda_permission TopicSubscriberFunction
- sns_topic_policy default
- sns_topic_subscription sns-topic

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
aws_sns_topic.MySNSTopic main.tf:61

```
resource "aws_sns_topic" "MySNSTopic" {
  name = "MySNSTopic"
}
```

---

Lambda

#### TopicSubscriberFunction

nodejs24.x · x86_64 · 128MB / 3秒
aws_lambda_function.lambda_function

##### 問題（1 件）

- ▲ 無制限の権限（logs:CreateLogGroup/CreateLogStream/PutLogEvents）（broad-permission）

##### 設定

**ランタイム**
nodejs24.x
**メモリ**
128 MB
**タイムアウト**
3秒
全項目（10 件）
**function_name**
TopicSubscriberFunction
**handler**
app.handler
**memory_size**
128
**package_type**
Zip
**publish**
false
**region**
us-east-1
**reserved_concurrent_executions**
-1
**role**
aws_iam_role.lambda_iam_role.arn（未確定）
**runtime**
nodejs24.x
**timeout**
3

##### つながり

###### 入力（1 件）

- SNS MySNSTopic lambda 依存 lambda:InvokeFunction 権限

###### 関連（4 件）

- IAM Role lambda_iam_role
- archive_file lambda_zip_file
- lambda_permission TopicSubscriberFunction
- sns_topic_subscription sns-topic

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
aws_lambda_function.lambda_function main.tf:100

```
resource "aws_lambda_function" "lambda_function" {
  function_name    = "TopicSubscriberFunction"
  filename         = data.archive_file.lambda_zip_file.output_path
  source_code_hash = data.archive_file.lambda_zip_file.output_base64sha256
  handler          = "app.handler"
  role             = aws_iam_role.lambda_iam_role.arn
  runtime          = "nodejs24.x"
}
```

---

IAM Role

#### lambda_iam_role

trust: lambda
aws_iam_role.lambda_iam_role

##### 設定

**信頼する相手**
lambda.amazonaws.com
**マネージドポリシー**
arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole
**最大セッション**
1時間
全項目（7 件）
**assume_role_policy**
**Statement**
**Action**
sts:AssumeRole
**Effect**
Allow
**Principal**
**Service**
lambda.amazonaws.com
**Version**
2012-10-17
**max_session_duration**
3600
**name_prefix**
LambdaSNSRole-
**path**
/

##### つながり

###### 入力（1 件）

- Lambda TopicSubscriberFunction 実行ロール 権限の利用

###### 出力（1 件）

- 定義済みの権限 AWSLambdaBasicExecutionRole 定義済みの権限

###### 関連（1 件）

- iam_role_policy_attachment lambda_basic_execution

##### 視点

索引 NW 処理フロー デプロイ 権限
ソース
aws_iam_role.lambda_iam_role main.tf:109

```
resource "aws_iam_role" "lambda_iam_role" {
  name_prefix = "LambdaSNSRole-"

  assume_role_policy = <<EOF
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Action": "sts:AssumeRole",
      "Principal": {
        "Service": "lambda.amazonaws.com"
      },
      "Effect": "Allow",
      "Sid": ""
    }
  ]
}
EOF
}
```
