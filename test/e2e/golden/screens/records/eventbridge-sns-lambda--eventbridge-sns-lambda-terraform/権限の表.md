# eventbridge-sns-lambda/eventbridge-sns-lambda-terraform の権限の表

## 操作者で見る

EventBridge Rule

#### MyEventRule

ポリシー
default

| 操作対象 | 許可内容 |
| --- | --- |
| MySNSTopic | 書き込み |

Lambda

#### TopicSubscriberFunction

▲ 1
ロール
lambda_iam_role

| 操作対象 | 許可内容 | ポリシー |
| --- | --- | --- |
| 不明 | ログ出力 | AWSLambdaBasicExecutionRole |
| すべてのリソース | ログ出力 | AWSLambdaBasicExecutionRole |

SNS

#### MySNSTopic

ポリシー
TopicSubscriberFunction

| 操作対象 | 許可内容 |
| --- | --- |
| TopicSubscriberFunction Lambda | 実行 |

## 操作対象で見る

Lambda

#### TopicSubscriberFunction

▲ 1
操作者
MySNSTopic
ポリシー
TopicSubscriberFunction

| 許可内容 |
| --- |
| 実行 |

SNS

#### MySNSTopic

操作者
MyEventRule EventBridge Rule
ポリシー
default

| 許可内容 |
| --- |
| 書き込み |

## ロールで見る

IAM Role

#### lambda_iam_role

操作者
TopicSubscriberFunction Lambda

| 操作対象 | 許可内容 | ポリシー |
| --- | --- | --- |
| 不明 | ログ出力 | AWSLambdaBasicExecutionRole |
| すべてのリソース | ログ出力 | AWSLambdaBasicExecutionRole |
