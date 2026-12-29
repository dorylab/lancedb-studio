# LanceDB Studio

[English](README.md) · [简体中文](README.zh.md) · [日本語](README.ja.md) · [Español](README.es.md) · [Agent](AGENTS.md)

LanceDB Studio 1.5.0 provides a read-only Dory workspace. Start with a mislabelled image, find similar training examples, compare indexed and exact retrieval, and save the records you want to review. No model credentials are needed for the sample.

On a compatible Dory host, authorized Work actions can append, update or delete one row at a time in an existing local table. In confirmation mode, review the arguments before approving. Use the latest table version and supply all fields for an insert. Before an update or deletion, use `query` to read the row and take its exact internal `id` from the same version. After a change, read the latest version again. Each request is limited to 16 KiB. Tables with automatic embeddings and object storage remain read-only.

[Table](assets/studio-table.png) · [Gallery](assets/studio-gallery.png) · [Search comparison](assets/studio-similar.png) · [Embeddings](assets/studio-embeddings.png) · [SQL](assets/studio-sql.png) · [Save a query](assets/studio-sql-save.png) · [Version history](assets/studio-history.png) · [Filters](assets/studio-filter.png) · [Dark mode](assets/studio-filter-dark.png) · [Explorer](assets/studio-explorer.png) · [Version differences](assets/studio-versions.png)

## Analyze data in Work

Dory 0.45.0 and later can reuse snapshots in Chart and Report. Local and object storage connections support these read-only methods.

- `workCount` counts matching rows at the source. Use `workQuery` to fetch scalar columns. For example, `{"table":"products","columns":["id","name"],"pageSize":50}` reads the 123 sample rows at a pinned version. Optionally pass a `filter` such as `[{"column":"id","op":"lte","value":"120"}]`. Eligible latest-version queries support manual refresh.
- `workSearch` supports `vector`, `fts` and `hybrid`. Specify `topK` in both the tool and its arguments. Text retrieval requires a full-text index. Supply a matching `version` for a seed `rowId`. Response size can shorten results below the 200-hit maximum. Searches and explicitly versioned queries retain fixed snapshots.
- Knowledge reads field definitions through `describeMetadata`. Schema checks leave Markdown unchanged.

## Start the offline demo

Use Node 24 and npm on Apple Silicon macOS or glibc Linux x64/arm64. The matching SDK and App Kit are pinned in `vendor/`. Installing other dependencies may need network access.

```sh
npm ci --ignore-scripts --prefer-offline
npm run setup:driver
npm run generate
npm run demo:preview -- --locale en
```

The preview uses a disposable project. It loads `fixtures/demo/data` if present, otherwise it generates its own sample. Run `npm run demo` once to prepare a reusable copy. Press Ctrl+C to stop. The native development driver runs with your OS permissions. Keep real directories and services separate until explicitly authorized.

## Investigate an incorrect label

1. Open **Datasets → images → Gallery**. Among 5,000 synthetic tokens, the round amber token with `id = 1` is labelled `Square`. Open it and choose **Find similar** with `image_embedding`.
2. Add `split = train` in **Search** after choosing the seed, which belongs to the evaluation split. Run Top 20 with cosine distance, enable comparison with an exact scan, and inspect missing rows and rank changes. Check the execution plan and copy the JavaScript SDK query. Opting into runtime analysis executes the search again.
3. Try a full-text search for `amber` on `caption`. Hybrid search combines text and vector rankings with reciprocal rank fusion. Image vectors use pooled pixel colors and `text_embedding` uses hashed words.
4. In **Versions**, compare the current snapshot with `baseline` (4,900 records, no indexes) and `indexed` (before 100 records were appended). Replaying a vector search on another version reuses the source vector. The original record may appear because internal row IDs are scoped to a snapshot.
5. Inspect schema and index coverage, run statistics, or project a sample with PCA or UMAP in 2D or 3D. Select points, save a review set, and export snapshot IDs as JSON or selected scalar columns as CSV or JSONL.

## Search Playground

[Compare two searches](assets/playground.png) · [Dory Desktop](assets/playground-desktop.png) · [Field authorization](assets/playground-consent.png) · [Semantic search on Web](assets/playground-web.png)

Open **Datasets → images → Search**. Enter `amber triangle` as query text and choose `text_embedding`. The offline preview uses the same 64-dimensional word hash as the demo. Confirm the matching vector space. Add a comparison, choose Hybrid for B, enable the reranker on `caption` and run all groups.

Compare up to four groups. Reranking follows retrieval and optional RRF fusion. Select up to eight text fields and 200 candidates, with limits of 4 KiB per document and 512 KiB in total. Rate the pooled results to see Precision and nDCG. Partial matches count as relevant for Precision. ANN Recall compares indexed results with the exact scan before reranking. Saved experiments include settings, labels and metrics. Query text is opt-in. Re-enter raw vectors and run manually after opening. Labels are specific to the query and snapshot.

Use an AI-capable Dory 0.40.1 or later. In **Settings → AI providers**, add OpenAI-compatible embedding and Cohere or Jina reranking models to a provider. Test them and set defaults by purpose. Check the first-use consent prompt. Revoke access in the App Center backend settings or development inspector. Always match the model used for the column, even when dimensions agree.

For a local test run `npm run retrieval` and `npm run retrieval:server`. Connect Desktop to `fixtures/retrieval/data`. Use an OpenAI-compatible provider at `http://127.0.0.1:8787/v1` with no key. Use `crc32-words-64` with `words.vector`, or `apple-sentence-en-v1` with `sentences.vector`. The latter serves only the supplied English queries and document text, using 512-dimensional Apple NaturalLanguage vectors precomputed locally with `fixtures/retrieval-embeddings.swift`. Try `Photographing stars at night`. Select `term-overlap` via the Cohere or Jina protocol with `body` for offline reranking. Stop the server with Ctrl+C.

## Host features and limits

Updated Dory hosts open the connection in **SQL Console** when available and fall back to **Datasets**. The sidebar lists the available **SQL Console** and **Explorer** views before **Datasets** and **Versions**. Select v1 of `images` and choose **Open in SQL Console** in the toolbar. Run `SELECT count(*) FROM images` to see 4,900 rows. Switch to v4 in the console and run it again to see 5,000.

Use **+** in the table tree to include up to four tables. Choose a version for each one. **Save Query** (⌘S or Ctrl+S) stores the SQL and its pinned versions in **My Queries**. With an installed connection and the required permissions, select **Add to knowledge base** to share it. Reopen it from **Queries** to use the same snapshots. Development sessions keep personal queries locally.

Open an installed connection in Dory to run and save SQL. Standalone previews without Dory's SQL Console support dataset browsing and search. Queries previously saved in the embedded editor are not automatically migrated.

Core browsing and search work with the pinned kit. SQL, direct downloads and media playback require a compatible host. For the isolated demo, supply the absolute path to an upgraded App Kit CLI with its dependencies installed.

```sh
DORY_APP_CLI=/path/to/upgraded/app-kit/src/cli.mjs npm run demo:preview -- --locale en
```

- DuckDB accepts a read-only SELECT or WITH query over selected scalar snapshots. Input is capped at 200,000 rows or 64 MiB. Up to 1,000 result rows are displayed. You can preview the export when file downloads are unavailable.
- Search accepts a source row or a pasted vector and returns at most 200 hits. Text search needs an existing full-text index. Projections sample up to 20,000 rows with a 24-million-component budget.
- JPEG and PNG covers are generated on demand for supported inputs up to 8 MB and 8 megapixels. Original image, audio and video previews are limited to 3 MB each and depend on browser codecs. External blob URIs are never fetched by the viewer.
- A selection holds up to 5,000 row IDs. Each connection supports 24 saved queries or selections per user, up to 144 KiB per item. A response or export must fit within 4 MiB including overhead. Preview storage is temporary.
- S3, MinIO, Agent and MCP access depend on Dory host configuration and authorization. Keep credentials in the host. The demo only reads local fixtures.

## Develop and test

In `driver/src`, `defineDriver` reads capabilities from `dory.manifest.json` and manages the connection lifecycle and request validation. Implement database operations in the driver. Dory handles Work approvals and verification.

For the smaller regression sample, run the standard preview and stop it before continuing. `fixtures/data` contains 123 products, two unavailable images and two versions. **products → Gallery → Product 001 → Find similar** returns IDs 2–11.

```sh
npm run preview -- --locale en
npm run docs -- datasource --locale en
npm run docs -- api.driver --locale en
npm run doctor -- --locale en
```

The React views live in `frontend/src`, isolated TypeScript handlers in `backend/src/handlers` and the native driver in `driver/src`. After changing `shared/contract.ts` run `npm run generate` to refresh `@dory/generated`. Use `npm run dev -- --desktop` for an approved development pairing. Check the active revision in the Inspector.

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

Run `npm run package:local` to install locally. Use the unsigned `local.lancedb-studio` package from `dist/local`. Its driver ID is `local-lancedb`. The original `dory.lancedb-studio` package stays in `dist`.

Build on the target platform. Linux requires GNU binutils for `strip`. App Kit selects the locked native binding and writes `.dory/build` and `dist/*.doryapp`. Signing and publication need separate authorization.

See [driver benchmarks](docs/benchmarks.md) for two local runs with 100,000 768-dimensional vectors and one million scalar rows. Run `node scripts/benchmark.mjs` to reproduce. Measurements exclude rendering and network latency.

Run the browser tests with the upgraded Kit to include a cross-table query and a JSONL download.

```sh
DORY_APP_CLI=/path/to/upgraded/app-kit/src/cli.mjs npm run test:e2e
```
