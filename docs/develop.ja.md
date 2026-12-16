# LanceDB Studio の開発

[English](develop.md) · [简体中文](develop.zh.md) · [日本語](develop.ja.md) · [Español](develop.es.md) · [エージェント向けガイド](../AGENTS.md)

Studio は読み取り専用の Dory データソースアプリです。Next.js でデータセットとバージョン履歴のページを静的に生成し、Node ドライバーで既存の LanceDB ディレクトリを読み取ります。Node 24 と npm を使用します。Apple Silicon 搭載 Mac と glibc 版 Linux x64/arm64 に対応し、Linux では GNU binutils も必要です。

## サンプルデータベースで起動する

固定バージョンが npm に公開されるまでは、対応する開発キットの展開先を `KIT` に指定し、アーカイブをキャッシュします。他の依存関係の取得にはインターネット接続が必要な場合があります。

```sh
for file in "$KIT"/*.tgz; do npm cache add "$file"; done
```

プロジェクトのルートで次のコマンドを実行します。

```sh
npm ci --ignore-scripts
npm run setup:driver
npm --prefix frontend ci --ignore-scripts
npm run docs -- datasource --locale ja
npm run preview -- --locale ja
```

初回起動時に CLI が `.tmp/fixtures/A` にサンプルを作成します。ドライバーは利用者の OS 権限で動くため、信頼できるコードのみを実行してください。**products → ギャラリー → Product 001 → 類似レコードを検索** の順に選ぶと、ID 2〜11 の 10 件が表示されます。「バージョン履歴」で **products** を選ぶと 2 件が表示されます。静的エクスポートに成功すると画面が再読み込みされます。終了時は Ctrl+C を押します。

Apple Silicon 搭載 Mac で `npm run dev -- --desktop` を実行し、Dory でプロジェクトを承認します。問題があれば `npm run doctor` で確認します。別途許可を得た場合のみ、上記の Desktop コマンドに `--directory /absolute/path` を付けて既存のテスト用コピーを読み取ります。実際のパスを画面側に渡さないでください。

## エージェントへの依頼

> Studio で画像がない場合の代替表示に読み上げ用ラベルを追加してください。ドライバーは読み取り専用に保ち、サンプルで両レイアウト、両テーマ、全 4 言語をテストし、プレビューとパッケージを用意してください。

[AGENTS.md](../AGENTS.md) を確認します。`npm run --silent docs -- api.driver --locale ja --json` でローカルの API 仕様を参照できます。自動化用の `npm run --silent preview -- --locale ja --json` は 1 行に 1 件の JSON イベントを出力します。ローカル URL は公開しないでください。

- `dory.manifest.json` とドライバーのハンドシェイクを一致させます。`app.getContext()` で許可されたメソッドを確認し、`data.scan` でレコードを読み取ります。`searchSimilar` と `listVersions` は `driver.invoke` で呼び出します。
- `frontend/app/strings.ts` とマニフェストの翻訳を同時に更新します。Composed では Dory、Full では Studio がメニューを描画します。Explorer は SDK 経由で開きます。ホストのテーマ変数、元のデータ、ビュー別の状態を維持します。

## 検証とパッケージ作成

再ビルドの前にプレビューを停止します。リリーステストでは一時鍵で両レイアウトを検証し、読み取り前後のサンプルデータベースのハッシュ値を比較します。

```sh
npx --no-install playwright install --only-shell chromium
npm test && npm run check
npm run build && npm run typecheck && npm run test:ui
npm run test:release
npm run package
```

対象環境でネイティブパッケージを作成します。`dist/local/<version>/composed/` 内のパス、テスト結果、再起動コマンドを報告します。正式な署名と公開には別途承認が必要です。[リリース手順](../README.md#build-independent-releases)を参照してください。
