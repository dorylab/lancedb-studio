# LanceDB Studio

[English](README.md) · [简体中文](README.zh.md) · [日本語](README.ja.md) · [Español](README.es.md) · [Agent](AGENTS.md)

ローカルの LanceDB を読み取り専用で閲覧します。データセットで **products → ギャラリー → Product 001 → 類似レコードを検索** を選択します。サンプルは 123 行で、類似する 10 件の ID は 2〜11 です。欠損・破損画像が 2 件あり、履歴には 2 バージョンがあります。Dory のサイドバーから履歴と組み込みの Explorer を開けます。

## サンプルの起動

Apple Silicon Mac または glibc 版 Linux x64/arm64 で Node 24 と npm を使います。npm 公開前は対応する 6 個のパッケージを置いたディレクトリを `KIT` に設定します。初回の依存関係インストールにはネットワークが必要な場合があります。

```sh
for file in "$KIT"/*.tgz; do npm cache add "$file"; done
npm ci --ignore-scripts --prefer-offline
npm run setup:driver
npm run generate
npm run preview -- --locale ja
```

サンプルは `fixtures/data` に作成されます。ネイティブドライバーは OS のユーザー権限で動作します。実データのディレクトリは個別に許可してください。`npm run dev -- --desktop` で Dory を起動し、プロジェクトを承認します。停止は Ctrl+C です。

## 開発

公開テンプレート blank-datasource を利用しています。React 画面は `frontend/src`、共有 Zod 契約から生成する型は `@dory/generated`、隔離された TypeScript ハンドラーは `backend/src/handlers`、ネイティブドライバーは `driver/src` にあります。コンポーネントは保存時に更新されます。Backend だけの更新では画面は維持されます。Inspector でリビジョンを確認できます。

```sh
npm run docs -- datasource --locale ja
npm run docs -- api.driver --locale ja
npm run doctor -- --locale ja
```

Agent に画像がない場合の読み上げを改善し、4 言語とテーマを維持してサンプルをテストし、プレビュー URL とパッケージを報告するよう依頼できます。

## 検証とパッケージ作成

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

対象プラットフォームでビルドしてください。Linux では strip 用の GNU binutils が必要です。App Kit が `driver/package.json` の固定済みネイティブ依存を選択し、`.dory/build` と `dist/*.doryapp` を作成します。署名と公開には個別の許可が必要です。
