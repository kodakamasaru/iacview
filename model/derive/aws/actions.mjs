const METADATA_OP = /^(GetQueueAttributes|GetQueueUrl|GetBucketLocation|GetBucketAcl|GetBucketPolicy|GetBucketVersioning|GetEncryptionConfiguration|GetAuthorizationToken|Describe|List)/;
const CONSUMER_OP = /^(ReceiveMessage|DeleteMessage|DeleteMessageBatch|ChangeMessageVisibility|GetRecords|GetShardIterator|SubscribeToShard)/;
const READ_VERB = /^(Get|Query|Scan|BatchGet|Select|Read|Consume|Pull)/;
const WRITE_VERB = /^(Put|Update|Write|Send|Delete|BatchWrite|Create|Publish|Invoke|Start|Run|Execute|Upload|Push)/;

const BASELINE_PURPOSE = Object.freeze([
  [/^logs:(?:CreateLogGroup|CreateLogStream|PutLogEvents|DescribeLogGroups|DescribeLogStreams)$/, 'ログ出力'],
  [/^xray:(?:PutTraceSegments|PutTelemetryRecords|GetSamplingRules|GetSamplingTargets|GetSamplingStatisticSummaries)$/, 'トレース送信'],
  [/^cloudwatch:PutMetricData$/, 'メトリクス送信'],
  [/^ec2:(?:CreateNetworkInterface|DeleteNetworkInterface|DescribeNetworkInterfaces|DescribeSubnets|DescribeSecurityGroups|DescribeVpcs|DescribeDhcpOptions|AssignPrivateIpAddresses|UnassignPrivateIpAddresses)$/, 'VPC 接続'],
  [/^sts:GetCallerIdentity$/, '認証'],
  [/^ecr:GetAuthorizationToken$/, 'イメージ取得'],
]);

const purposeOf = (action) => BASELINE_PURPOSE.find(([pattern]) => pattern.test(action))?.[1] ?? null;

function kindOf(action) {
  const op = action.split(':')[1] ?? '';
  if (op === '*') return 'all';
  if (CONSUMER_OP.test(op)) return 'consume';
  if (READ_VERB.test(op) && !METADATA_OP.test(op)) return 'read';
  return WRITE_VERB.test(op) ? 'write' : null;
}

export const awsActions = Object.freeze({
  isBaseline: (action) => purposeOf(action) !== null,
  baselinePurpose: purposeOf,
  kindOf,
});
