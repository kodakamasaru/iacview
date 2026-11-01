// 表示器（AWS）: IAM の操作を、図の線の読み方に分ける。問題かどうかは決めない。
//   'service:Operation' の形の操作だけを読む。読めない操作は線にしない

// 全リソースへの許可でも図に出す意味が薄い操作（ログ出力や ENI の作成など、どの関数にも付く基本の実行権限）
const BASELINE_ACTION = /^(logs|xray|cloudwatch|ec2|sts):|^ecr:GetAuthorizationToken$/;
// メタデータの取得（中身は読まない）。権限視点には出すが、データの流れにはしない
const METADATA_OP = /^(GetQueueAttributes|GetQueueUrl|GetBucketLocation|GetBucketAcl|GetBucketPolicy|GetBucketVersioning|GetEncryptionConfiguration|GetAuthorizationToken|Describe|List)/;
// メッセージの受け取りと、その後処理（受け取ったメッセージの削除・可視性の延長）。線はキュー・ストリーム → 受け取る側
const CONSUMER_OP = /^(ReceiveMessage|DeleteMessage|DeleteMessageBatch|ChangeMessageVisibility|GetRecords|GetShardIterator|SubscribeToShard)/;
const READ_VERB = /^(Get|Query|Scan|BatchGet|Select|Read|Consume|Pull)/;
const WRITE_VERB = /^(Put|Update|Write|Send|Delete|BatchWrite|Create|Publish|Invoke|Start|Run|Execute|Upload|Push)/;

// 基本の実行権限の用途
const BASELINE_PURPOSE = Object.freeze([
  [/^logs:/, 'ログ出力'],
  [/^xray:/, 'トレース送信'],
  [/^cloudwatch:/, 'メトリクス送信'],
  [/^ec2:/, 'VPC 接続'],
  [/^sts:/, '認証'],
  [/^ecr:GetAuthorizationToken$/, 'イメージ取得'],
]);

/** @returns {'all' | 'consume' | 'read' | 'write' | null} */
function kindOf(action) {
  const op = action.split(':')[1] ?? '';
  if (op === '*') return 'all';
  if (CONSUMER_OP.test(op)) return 'consume';
  if (READ_VERB.test(op) && !METADATA_OP.test(op)) return 'read';
  return WRITE_VERB.test(op) ? 'write' : null;
}

export const awsActions = Object.freeze({
  isBaseline: (action) => BASELINE_ACTION.test(action),
  baselinePurpose: (action) => BASELINE_PURPOSE.find(([pattern]) => pattern.test(action))?.[1] ?? null,
  kindOf,
});
