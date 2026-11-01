# アイコンについて

## AWS

`aws-*.svg` と `internet.svg` は [AWS Architecture Icons](https://aws.amazon.com/architecture/icons/)（2026年1月30日版）です。
npm パッケージ [aws-icons](https://www.npmjs.com/package/aws-icons) に収録されたものを、ファイル名を短くしてコピーしています（Cytoscape で正しい大きさに描画させるため、`viewBox` と同じ `width` / `height` 属性だけ追加しています）。

AWS Architecture Icons の利用条件は AWS の上記ページに従います。

## Azure

`azure-*.svg` は Microsoft の [Azure Public Service Icons](https://learn.microsoft.com/azure/architecture/icons/)（V24）です。`scripts/icons/azure.mjs` で配布物からコピーしています（図形は変えず、`viewBox` と同じ `width` / `height` だけそろえています）。

Microsoft Purview（`azure-azure-purview-accounts.svg`）は V23 で配布物から外れたので、V22 のものです。

Microsoft は、これらのアイコンをアーキテクチャ図、トレーニング資料、ドキュメントで使うことを許可しています。許可された用途に限って複製・配布・表示でき、そのほかの権利は Microsoft が留保します。切り抜き・反転・回転・変形はできず、そのアイコンが表す Microsoft の製品を示すためにだけ使えます。利用条件は上記のページに従います。

## Google Cloud

`gcp-*.svg` は [Google Cloud 公式のアイコン](https://cloud.google.com/icons) です。同ページで配布されている `core-products-icons.zip`、`category-icons.zip`、`google-cloud-legacy-icons.zip` から `scripts/icons/gcp.mjs` でコピーしています（`viewBox` と同じ `width` / `height` 属性だけ変えています）。製品のアイコンが無いサービスは、分類のアイコンを使っています。

配布物と配布ページに利用許諾の文面はありません。ページの案内は「図や技術文書などに使うための公式ライブラリ」です。利用条件は同ページと Google のブランド利用の案内に従います。
