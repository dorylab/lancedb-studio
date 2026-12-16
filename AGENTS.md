# Working on LanceDB Studio

Use the developer's language. Follow the [English](docs/develop.md), [简体中文](docs/develop.zh.md), [日本語](docs/develop.ja.md) or [Español](docs/develop.es.md) workflow. The optional `dory-app-dev` skill can run this workflow. A Dory source checkout is unnecessary.

## Contract

- Preserve the `dory.lancedb-studio` App ID, `lancedb` driver ID and Dory App API v1 `datasource` type. Use the public `@getdory/app-sdk` 0.6.0. Inspect `dory.manifest.json` and the pinned package versions. Run `npm run --silent docs -- datasource --json` and `npm run --silent docs -- api.driver --json` for offline contracts.
- The driver in `driver/` owns LanceDB access. Keep its handshake aligned with `catalog.list`, `schema.read`, `data.scan` and the methods `searchSimilar` and `listVersions`. Read existing tables only. Preserve limits, cancellation, pinned versions and independent connections. Never create a database on a failed open.
- The frontend uses the SDK exclusively. Keep the React + Vite page entries and the stable SDK provider in `src/main.tsx`. Preserve static exports, Composed and Full layouts, Explorer navigation and per-view state. Update `src/i18n/strings.ts` for en, zh, ja and es including accessible labels, and keep the manifest's localized titles in sync. Use Dory tokens in `src/studio.css`. Leave identifiers, table names and record data unchanged.

- Add typed procedures to `shared/contract.ts` and handlers to `backend/index.ts`. Use `app.backend.invoke` in the UI, and bound `ctx.data.scan` or approved `ctx.driver.invoke` methods in handlers. Call `app.storage` and `app.workspace` from the frontend. Match each handler to the minimum page and driver grants. Never pass directories, raw vectors, credentials or real service tokens into a fixture.

## Run and deliver

1. Use Node 24 on Apple Silicon macOS or glibc Linux x64/arm64. Run `npm ci --ignore-scripts`, `npm run setup:driver` and `npx --no-install playwright install --only-shell chromium` as needed. Use the Developer Kit prerelease package source while the pinned packages are unpublished.
2. Run `npm run --silent preview -- --locale en --json` for the local fixture. Check table, gallery, details, similarity, history and translated controls. The trusted CLI runs the native driver with the user's OS permissions. Use only the sample fixture by default. For a requested Desktop session run `npm run dev -- --desktop`. Accessing a real directory requires separate explicit authorization.
3. Run `npm test`, `npm run check`, `npm run build`, `npm run typecheck`, `npm run test:ui` and `npm run test:release`. Run `npm run lint` and keep builds on the target runner. Confirm the test fixture remains intact.
4. Use `npm run package` to stage the native archive. Preserve the platform-aware packer, including locked driver installs and Linux stripping. Keep private keys outside the repository. Never sign a production build or publish without separate authorization. Return the preview and restart command, checks and results, target, archive path and limitations. Never share session secrets or real data.
