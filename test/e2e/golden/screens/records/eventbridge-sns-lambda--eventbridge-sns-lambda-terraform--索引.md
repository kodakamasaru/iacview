# eventbridge-sns-lambda/eventbridge-sns-lambda-terraform の索引

| 種類 | 名前 | VPC・サブネット | 問題 |
| --- | --- | --- | --- |
| EventBridge Rule | MyEventRule | VPC外 |  |
| SNS | MySNSTopic | VPC外 |  |
| Lambda | TopicSubscriberFunction | VPC外 | ▲ 1 |
| IAM Role | lambda_iam_role | VPC外 |  |
