# アイコンについて

## AWS

`aws-*.svg` と `internet.svg` は [AWS Architecture Icons](https://aws.amazon.com/architecture/icons/)（2026年1月30日版）です。
npm パッケージ [aws-icons](https://www.npmjs.com/package/aws-icons) に収録されたものを、ファイル名を短くしてコピーしています（Cytoscape で正しい大きさに描画させるため、`viewBox` と同じ `width` / `height` 属性だけ追加しています）。

AWS Architecture Icons の利用条件は AWS の上記ページに従います。

## Azure

`azure-*.svg` は Microsoft の [Azure Public Service Icons](https://learn.microsoft.com/azure/architecture/icons/)（V24）です。`clouds/azure/scripts/icons.mjs` で配布物からコピーしています（図形は変えず、`viewBox` と同じ `width` / `height` だけそろえています）。

Microsoft Purview（`azure-azure-purview-accounts.svg`）は V23 で配布物から外れたので、V22 のものです。

Microsoft は、これらのアイコンをアーキテクチャ図、トレーニング資料、ドキュメントで使うことを許可しています。許可された用途に限って複製・配布・表示でき、そのほかの権利は Microsoft が留保します。切り抜き・反転・回転・変形はできず、そのアイコンが表す Microsoft の製品を示すためにだけ使えます。利用条件は上記のページに従います。

## Google Cloud

`gcp-*.svg` は [Google Cloud 公式のアイコン](https://cloud.google.com/icons) です。同ページで配布されている `core-products-icons.zip`、`category-icons.zip`、`google-cloud-legacy-icons.zip` から `clouds/gcp/scripts/icons.mjs` でコピーしています（`viewBox` と同じ `width` / `height` 属性だけ変えています）。製品のアイコンが無いサービスは、分類のアイコンを使っています。

配布物と配布ページに利用許諾の文面はありません。ページの案内は「図や技術文書などに使うための公式ライブラリ」です。利用条件は同ページと Google のブランド利用の案内に従います。

## Cloudflare

`cloudflare-*.svg` は [cloudflare/cloudflare-docs](https://github.com/cloudflare/cloudflare-docs/tree/fdfea8bce2d2279c4429b97e8927fe03c7201000/src/icons) の製品アイコンです。`clouds/cloudflare/scripts/icons.mjs` でコピーし、次の変更を加えています。

- `viewBox` と同じ `width` / `height` 属性を付ける
- 色を Cloudflare のオレンジ（`#F38020`）にする（ルートの `color` と `fill`、黒の `fill`）

元の文書と画像は Cloudflare, Inc. の著作物で、Creative Commons Attribution 4.0 International（https://creativecommons.org/licenses/by/4.0/ 、https://github.com/cloudflare/cloudflare-docs/blob/production/LICENSE ）で公開されています。この許諾は商標の権利を含まないので、Cloudflare のロゴは使っていません。
