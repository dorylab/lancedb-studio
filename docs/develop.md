# Develop LanceDB Studio

[English](develop.md) · [简体中文](develop.zh.md) · [日本語](develop.ja.md) · [Español](develop.es.md) · [Agent guide](../AGENTS.md)

Studio is a read-only Dory data source app. React + Vite exports the Datasets and Versions pages. The Node driver reads an existing LanceDB directory. Use Node 24 and npm on Apple Silicon macOS or glibc Linux x64/arm64. Linux requires GNU binutils.

## Start with a sample database

Before the pinned packages reach npm, set `KIT` to the matching extracted Developer Kit and cache its archives. Other dependencies may need internet access.

```sh
for file in "$KIT"/*.tgz; do npm cache add "$file"; done
```

Run these commands from the project root.

```sh
npm ci --ignore-scripts
npm run setup:driver
npm run docs -- datasource --locale en
npm run preview -- --locale en
```

The CLI creates the sample database in `.tmp/fixtures/A` on first use and runs the trusted project driver locally with your OS permissions. Choose **products → Gallery → Product 001 → Find similar**. Expect ten matches, IDs 2–11. Open **Versions** and select **products** to see both versions. Changes under `src/` and `backend/` hot update independently. Changes to `shared/contract.ts` check both sides. Keep the CLI running and press Ctrl+C to stop.

For Desktop on Apple Silicon macOS, run `npm run dev -- --desktop` and approve the project. Use `npm run doctor` to diagnose problems. Only after separate authorization, add `--directory /absolute/path` to that Desktop command to read an existing test copy. Never expose a real path to the frontend.

## Work with an Agent

> Make missing image placeholders accessible in Studio. Keep the driver read-only. Test both layouts, both themes and all four languages using the sample database. Return the preview and a local package.

Read [AGENTS.md](../AGENTS.md). Run `npm run --silent docs -- api.driver --locale en --json` for offline reference. For automation, `npm run --silent preview -- --locale en --json` streams one JSON event per line. Keep local URLs private.

- From the UI, call `app.backend.invoke` using the contract in `shared/contract.ts`. Only the isolated Backend calls `ctx.data.scan` and `ctx.driver.invoke`. The app requests no external service permission.
- Update `src/i18n/strings.ts` and the localized manifest titles together. Dory owns Composed navigation. Studio renders Full navigation and uses the SDK to open Explorer. Keep host theme tokens, raw values and per-view state intact.

## Verify and package

Stop the preview before rebuilding. The release test uses a temporary key, verifies both layouts and compares the sample database digest before and after reads.

```sh
npx --no-install playwright install --only-shell chromium
npm test && npm run check
npm run build && npm run typecheck && npm run test:ui
npm run test:release
npm run package
```

Use the native packer on the target platform. Return the archive path under `dist/local/<version>/composed/`, test outcomes and the command to restart the preview. Production signing and publishing require separate authorization. See [independent releases](../README.md#build-independent-releases).
