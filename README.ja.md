# LanceDB Studio

[English](README.md) · [简体中文](README.zh.md) · [日本語](README.ja.md) · [Español](README.es.md) · [Agent](AGENTS.md)

LanceDB Studio 1.5.0 は Dory で読み取り専用の閲覧・検索画面を提供します。誤ったラベルが付いた画像から類似する学習データを探し、インデックス検索と全件走査の結果を比較して、確認したいレコードを保存できます。サンプルにモデルの API キーは不要です。

対応する Dory では、書き込み権限のあるユーザーが Work から既存のローカルテーブルに対して 1 行ずつ追加・更新・削除できます。確認モードでは、承認前に操作内容を確認してください。最新バージョンを使用し、追加時は全フィールドを指定します。更新・削除の前に `query` で対象の行を読み取り、そのバージョンの内部 `id` を使用します。操作後は最新バージョンを再取得してください。リクエストの上限は 16 KiB です。自動で埋め込みを生成するテーブルとオブジェクトストレージは読み取り専用です。

[テーブル](assets/studio-table.png) · [ギャラリー](assets/studio-gallery.png) · [検索結果の比較](assets/studio-similar.png) · [ベクトル空間](assets/studio-embeddings.png) · [SQL](assets/studio-sql.png) · [クエリの保存](assets/studio-sql-save.png) · [バージョン履歴](assets/studio-history.png) · [フィルター](assets/studio-filter.png) · [ダークモード](assets/studio-filter-dark.png) · [エクスプローラー](assets/studio-explorer.png) · [バージョン差分](assets/studio-versions.png)

## Work でデータを分析する

Dory 0.45.0 以降では Chart と Report でスナップショットを再利用できます。ローカルとオブジェクトストレージのどちらでも以下の読み取り専用メソッドを使用できます。

- `workCount` はデータソース側で条件に合う行数を集計します。`workQuery` でスカラー列を取得します。`{"table":"products","columns":["id","name"],"pageSize":50}` はサンプルの 123 行を同じバージョンから取得します。`filter` に `[{"column":"id","op":"lte","value":"120"}]` などを指定できます。再実行可能な最新バージョンのクエリは手動で更新できます。
- `workSearch` は `vector`、`fts`、`hybrid` に対応します。ツールと引数の両方に `topK` を指定します。全文検索には全文インデックスが必要です。`rowId` を使う場合は対応する `version` も指定します。最大 200 件で応答サイズにも制限があります。検索とバージョン指定のクエリは固定スナップショットとして保存されます。
- Knowledge は `describeMetadata` でフィールド定義を読み取ります。構造の確認で Markdown は変更されません。

## オフラインデモを起動する

Apple Silicon Mac または glibc 版 Linux x64/arm64 で Node 24 と npm を使います。対応する SDK と App Kit は `vendor/` に含まれます。

```sh
npm ci --ignore-scripts --prefer-offline
npm run setup:driver
npm run generate
npm run demo:preview -- --locale ja
```

プレビューは一時プロジェクトで動作します。`fixtures/demo/data` があればコピーして使い、なければ一時プロジェクトにサンプルを生成します。再利用する場合は `npm run demo` を一度実行します。停止は Ctrl+C です。ネイティブドライバーは OS のユーザー権限で動作します。実データのディレクトリと外部サービスは個別に許可してください。

## 誤ったラベルを調べる

1. **データセット → images → ギャラリー** を開きます。自動生成した 5,000 枚の図形のうち、`id = 1` の琥珀色の円には `Square` というラベルが付いています。画像を開き、`image_embedding` を選んで **類似レコードを検索** をクリックします。
2. 元の画像は評価用です。画像を選んだ後で **検索** に `split = train` を追加し、コサイン距離で上位 20 件を取得します。全件走査との比較を有効にして、漏れや順位の変化を確認します。実行計画の表示や JavaScript SDK コードのコピーもできます。実行時の分析を選ぶと検索を再実行します。
3. `caption` で `amber` を全文検索します。ハイブリッド検索では、全文検索とベクトル検索の順位を RRF で統合します。画像ベクトルは画素の色を集計して作り、`text_embedding` は単語のハッシュから作ります。
4. **バージョン履歴** から、最新のスナップショットを `baseline`（4,900 件、インデックスなし）と `indexed`（100 件追加する前の状態）と比較します。別のバージョンで再実行すると元のベクトルが使われます。内部行 ID の有効範囲は各スナップショットなので、元のレコードが結果に含まれることがあります。
5. スキーマ、インデックスのカバー率、統計を確認します。PCA または UMAP の 2D・3D 散布図で点を選び、確認用に保存します。バージョンと行 ID の一覧は JSON 形式、選択したスカラー列は CSV または JSONL 形式で出力できます。

## 検索実験

[検索結果の比較](assets/playground.png) · [Dory Desktop](assets/playground-desktop.png) · [フィールドの送信許可](assets/playground-consent.png) · [Web のセマンティック検索](assets/playground-web.png)

**データセット → images → 検索** で `text_embedding` を選び、`amber triangle` を入力します。プレビューでは同じ 64 次元の単語ハッシュを使います。モデルの一致を確認して比較グループを追加し、B でハイブリッド検索と `caption` の再ランキングを有効にして一括実行します。

最大 4 グループを比較できます。再ランキングは最大 200 件、8 列、1 件あたり 4 KiB、合計 512 KiB までです。全結果を評価すると Precision と nDCG が表示されます。実験の設定と評価を保存でき、検索文の保存は任意です。再実行は手動で、評価はスナップショットごとに独立しています。

AI 対応の Dory 0.40.1 以降の設定で OpenAI 互換の埋め込みと Cohere または Jina 互換の再ランキングを追加します。初回に送信範囲を確認し、アプリセンターで許可を取り消せます。

ローカルでは `npm run retrieval` と `npm run retrieval:server` を実行し、`fixtures/retrieval/data` に接続します。OpenAI 互換の URL は `http://127.0.0.1:8787/v1` でキーは不要です。`words.vector` には `crc32-words-64`、`sentences.vector` には Apple の計算済みモデル `apple-sentence-en-v1` と例文 `Photographing stars at night` を使います。再ランキングは `term-overlap` と `body` を指定します。

## ホスト機能と上限

新版の Dory で接続すると、**SQL コンソール** が利用可能な場合はその画面が開き、利用できない場合は **データセット** が開きます。サイドバーには、利用可能な **SQL コンソール** と **エクスプローラー** が **データセット** と **バージョン履歴** より先に表示されます。`images` の v1 を選び、ツールバーの **SQL コンソールで開く** をクリックします。`SELECT count(*) FROM images` を実行すると 4,900 行、コンソールで v4 に切り替えて再実行すると 5,000 行と表示されます。

テーブルツリーの **+** で最大 4 テーブルを選び、それぞれのバージョンを指定できます。⌘S または Ctrl+S で SQL と各テーブルのバージョンを個人用クエリに保存します。インストール済みの接続で権限がある場合は、ナレッジベースにも追加できます。クエリ一覧から開くと元のスナップショットが復元されます。開発セッションでは個人用クエリをローカルに保存します。

SQL の実行と保存には Dory でインストール済みの接続を開きます。Dory の SQL コンソールがない単独プレビューでもデータセットを閲覧、検索できます。旧エディターの保存済みクエリは自動移行されません。

固定版の Kit で基本の閲覧と検索ができます。SQL、直接ダウンロード、音声と動画の再生には対応するホストが必要です。新しい Kit の依存関係をインストールし、CLI の絶対パスを指定してデモを実行できます。

```sh
DORY_APP_CLI=/path/to/upgraded/app-kit/src/cli.mjs npm run demo:preview -- --locale ja
```

- DuckDB は選択したスナップショットのスカラー列に対し、読み取り専用の SELECT または WITH を 1 文実行できます。入力の上限は 20 万行、64 MiB で、表示は最大 1,000 行です。ダウンロードできない環境では出力内容をプレビューできます。
- 既存の行または貼り付けたベクトルから最大 200 件を検索します。全文検索には既存の全文インデックスが必要です。次元削減は最大 20,000 行、ベクトル要素の合計は最大 2,400 万です。
- JPEG・PNG は 8 MB、800 万画素まで必要に応じてサムネイルを生成します。画像原本、音声、動画のプレビューは各 3 MB までです。再生可能な形式はブラウザーに依存します。外部 Blob URI は開きません。
- 選択できる行は最大 5,000 件です。ユーザーごとに 1 接続あたり検索条件や選択を合計 24 件まで保存でき、各項目は最大 144 KiB です。応答や出力は通信時の付加情報を含めて 4 MiB 以内に収めてください。プレビューの保存領域は一時的です。
- S3、MinIO、Agent、MCP の利用には Dory ホストでの設定と承認が必要です。認証情報はホストで管理します。デモではローカルサンプルだけを使います。

## 開発と検証

`driver/src` の `defineDriver` は `dory.manifest.json` から機能の宣言を読み込み、接続の管理とリクエストの検証を行います。ドライバーにはデータベース操作を実装し、Work での承認と再読み込みによる検証はホストに任せます。

通常のプレビューでは `fixtures/data` に 123 件の商品、欠損・破損画像 2 件、2 バージョンを生成します。**products → ギャラリー → Product 001 → 類似レコードを検索** で ID 2〜11 が返ります。プレビューを止めてから、ドキュメントと診断のコマンドを実行します。

```sh
npm run preview -- --locale ja
npm run docs -- datasource --locale ja
npm run docs -- api.driver --locale ja
npm run doctor -- --locale ja
```

React 画面は `frontend/src`、隔離された TypeScript ハンドラーは `backend/src/handlers`、ネイティブドライバーは `driver/src` にあります。`shared/contract.ts` を変更したら `npm run generate` で `@dory/generated` を更新します。デスクトップと接続するには `npm run dev -- --desktop` を実行して Dory で承認します。Inspector でリビジョンを確認できます。

```sh
npm run typecheck
npm run lint
npm run format:check
npm test
npx --no-install playwright install --only-shell chromium
npm run test:e2e
npm run check
npm run build
npm run package
```

ローカルにインストールするには `npm run package:local` を実行し、`dist/local` にある未署名の `local.lancedb-studio` を選びます。ドライバー ID は `local-lancedb` で、元の `dory.lancedb-studio` パッケージは `dist` に残ります。

対象プラットフォームでビルドしてください。Linux では `strip` 用の GNU binutils が必要です。App Kit は固定されたネイティブ依存を選び、`.dory/build` と `dist/*.doryapp` を生成します。署名と公開には個別の許可が必要です。

[ドライバーのベンチマーク](docs/benchmarks.md)には 768 次元のベクトル 10 万件とスカラー行 100 万件を使ったローカル測定 2 回分を掲載しています。`node scripts/benchmark.mjs` で再現できます。画面描画とネットワーク遅延は含みません。

新しい Kit でブラウザーテストを実行すると、テーブルの結合と JSONL のダウンロードも検証します。

```sh
DORY_APP_CLI=/path/to/upgraded/app-kit/src/cli.mjs npm run test:e2e
```
