# iacview

Terraform の plan から、視点を切り替えられる AWS 構成図を作るツール。返答は日本語で書く。

## 構成（必ず守る）

```
IaC → 抽出器 → 正本 → 評価器 → 表示器
```

| 層 | 場所 | 持ってよいもの | 持ってはいけないもの |
|---|---|---|---|
| 抽出器 | `model/extract/`、`clouds/<クラウド>/extract/`、`iac/` | plan とソースから読めること、決まった手順で解決できること | 図の形、「危ない」の判定 |
| 正本 | `facts`（問い合わせは `model/facts/`） | 事実と、その確度（`basis`） | 判定、表示 |
| 評価器 | `model/evaluate/` | 「危ない」の判定とルール。正本だけを読む。任意で、差し替えられる | plan の参照、図の形 |
| 表示器 | `model/derive/`、`clouds/<クラウド>/display/`、`viewer/` | 視点・枠・線・マークの描き方。findings をそのまま描く | 判定（重大度を決める、問題かどうかを決める） |

## 技術に依存しない

クラウド 1 つの物は `clouds/<クラウド>/`、IaC 1 つの物は `iac/<IaC>/` に、読み取り・表示の表・テスト・テストの見本・作る道具まで集める。根元の `test/fixtures/` に置くのは、書き方どうしを比べる見本と、全体を通す見本だけ。中の `extract/` と `display/` は別の層のままで、互いに読めない（lint で落ちる）。

- 評価器は IaC もクラウドも知らない。種類名や固有の概念で分岐せず、抽出器が解決した事実を読む
- 表示器の共通部分と viewer も種類名で分岐しない。種類の表は `clouds/<クラウド>/display/` に置く
- 抽出器の新しいコードも、クラウドの知識は `clouds/<クラウド>/extract/` に置き、中立な仕組みと混ぜない
- 同じ実体は、IaC が違っても同じ事実にする
- 読めないものは `unknown` にし、「問題なし」と区別する

詳細は `docs/technology-neutral.md`。

## 実装の前に

機能を足す・直すときは、**コードを書く前に、どの層の仕事かを答えに書く**。迷ったら次の順に判断する。

1. Terraform を読めば分かる事実か → 抽出器
2. 「良い・悪い」「危ない」を決めているか → 評価器
3. どう見せるかだけか → 表示器

推定を事実として正本に入れない（推定には `basis: 'inferred'` と `rule` を付ける。`test/invariants.test.mjs` が全 fixture で確かめる）。

## 失敗は仕組みで防ぐ

同じ失敗を文章の注意書きで防がない。lint、テスト、型、API の形に入れる。新しい失敗を見つけたら、まず検査にできないかを考える。

- コメントは書かない。外部の制約は出典の URL だけを書く。コメントが要ると感じたら、名前と構造を疑う（共通リポジトリ [ai-code-rules](https://github.com/kodakamasaru/ai-code-rules) の `no-comments`）。コメントを消すだけの編集には Claude Code のフックが、コメントが要った理由を問い、実装を直すように返す（`scripts/hooks/comment-only-removal.mjs`）
- 1 つのフォルダに横に並べるファイルは 8 個まで。9 個目を置きたくなったら、足す物の単位でフォルダを分ける（同じ共通リポジトリの `no-crowded-folders`）
- 共通の決まりは `.github/workflows/rules.yml` が、版を固定した ai-code-rules を呼んで PR で確かめる
- テストは入口に入力を渡して出力を確かめる。実装の内部を import しない（`scripts/lint/test-entrances.mjs`）。テストは、確かめる物のフォルダの `test/` に置き、全体を通すものだけを根元の `test/` に置く。ビューアは `viewer/test/` の E2E で、描画された座標で確かめる
- 入口から届かないコードは残さない。どこからも読まれない export と変数は lint で落ちる（`scripts/lint/unused-exports.mjs`、biome の `noUnusedVariables`）。テストのためだけの表は本体に置かず、テストの隣の `fixtures/` に置く
- プロバイダのスキーマでほかのリソースを指す属性は、線になるか、線にしない理由を `clouds/<クラウド>/test/coverage/<クラウド>-references.json` に書く（`clouds/<クラウド>/test/` の `references.test.mjs`）。`未対応` はまだ線にしていないものの一覧。理由はテストが中身を確かめ、線になる属性は `<クラウド>-reference-lines.txt` に指す先の種類まで記録する
- 名前付きの線の表（`ATTRIBUTE_FLOWS`）は、スキーマのどの属性にも当たらない行と、指す先の種類の行だけで同じ線になる行を lint で落とす（`scripts/lint/flow-rows.mjs`）。誤った線は条件を足して直さず、行を消すか `CONNECTIONS` に明示する
- 層の依存と判定の語彙は `biome/`。落ちたらルールを緩めず、コードを正しい層に移す。ルールが効いていることは `scripts/lint/lint-rules.test.mjs` が確かめる

## 確認の仕方

- `pnpm run check`（lint、テスト、ビルド）。コミット時にも pre-commit が lint とテストを実行する
- 依存は pnpm で入れる（npm は `devEngines` で止まる）。公開から 2 日たたない版・信頼の格下げ・許していないビルドスクリプトは `pnpm-workspace.yaml` で拒み、緩めると `scripts/supply-chain/supply-chain.test.mjs` が落ちる
- 画面の見た目は golden で守る。`test/e2e/screens.test.mjs` は使い方に沿ったシナリオで操作して画面を撮り、`test/e2e/golden/` の画像と比べる。見た目を変えたら `pnpm run golden --update` で書き直してコミットする（Docker で CI と同じ Playwright のイメージの中で撮る。`pnpm run golden` は比べるだけ）。`IACVIEW_GOLDEN` を指定しない手元の `pnpm test` は、フォントなどが CI と違うので撮るだけで比べない
- golden は画像と文字の記録の 2 つ。画像は見た目、記録（`test/e2e/golden/screens/records/`）は全実例の索引・権限の表・詳細の中身を、人が読める Markdown で持つ。記録した場所は、どれかの画像にも写す。画面の切り替え・アイコンのファイル・差分の印のどれかを、どの画像も写さないとテストが落ちる（`test/e2e/screens.test.mjs` の最後）。アイコンは読める大きさで写ったものだけを数える。評価のルール（`iacview rules`）はどれも文字の記録に、問題の重大度の印はどれも画像に出ないと落ちる（初めは切ってあるルールも、テストが一覧から拾って有効にする。重さを変える例と無視する例は `test/fixtures/catalog/rules.json`）
- CI は Playwright のイメージの中で動き、golden と違う画面があると落ちる。ジョブのサマリーと PR のコメントに結果を出し、成果物 `e2e-report` の `index.html` で golden と今回の画面を並べて差分を見られる。コメントは PR に 1 つで push のたびに書き換え、main の CI は開いている PR の無い古い `e2e-report` を消す（`scripts/report/ci-report.mjs`、`scripts/report/report.mjs`）。手元では `pnpm test --report <dir>`
- 構成の見本（全部入り）は `test/fixtures/full/<クラウド>/<構成>/` に、ドキュメントの書き方で書いた IaC（`terraform/` と `workers/`）と、描くべき線・描かない線・評価の指摘の全部を `expected.json` に持つ。名前の無い線（`参照`）は `unnamed` に理由と書いたものだけを許し、実例（`test/fixtures/real/`）も同じに確かめる。`test/e2e/real-examples.test.mjs` が実例と同じに確かめ、指摘は過不足なく一致させる。名前やホスト名の文字列で結ぶ関係はここで守る。`plan.json` は `terraform plan -refresh=false` を偽のトークンで作り、`terraform show -json` で書く
- 公開リポジトリの実例は `test/e2e/real-examples.test.mjs` が、`test/fixtures/real/` の plan とソースから CLI で図を作り、描かれた線と機密値を確かめる。正解は各 fixture の `expected.json`。作り直しは `pnpm run samples plan <id>` のあと `pnpm run samples freeze <id>`
