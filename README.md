# LanceDB Studio

[English](README.md) · [简体中文](README.zh.md) · [日本語](README.ja.md) · [Español](README.es.md) · [Agent](AGENTS.md)

Read-only Dory App for local LanceDB tables. In Datasets, select **products → Gallery → Product 001 → Find similar**. The generated fixture has 123 rows, 10 nearest records (IDs 2–11), two missing or corrupt images and two historical versions. Use the Dory sidebar to switch to Versions or the built-in Explorer.

## Local setup

Use Node 24 and npm on Apple Silicon macOS or glibc Linux x64/arm64. Before npm publication set `KIT` to the folder containing the matching six release tarballs. The first install of other dependencies may need the network.

```sh
for file in "$KIT"/*.tgz; do npm cache add "$file"; done
npm ci --ignore-scripts --prefer-offline
npm run setup:driver
npm run generate
npm run preview -- --locale en
```

The sample directory is generated under `fixtures/data`. Dory runs the native driver with your OS account. Use only the sample until you explicitly grant a separate directory. Run `npm run dev -- --desktop` to pair with Dory and approve the project. Stop with Ctrl+C.

## Development

Start from the public blank-datasource template. The React pages use `frontend/src`. Shared Zod contracts generate `@dory/generated` client types. Edit the isolated TypeScript handlers in `backend/src/handlers` or the independent native driver in `driver/src`. Save a component to refresh it in the browser. A Backend update replaces the handler while the open page stays mounted. Use the Inspector to check the revision.

```sh
npm run docs -- datasource --locale en
npm run docs -- api.driver --locale en
npm run doctor -- --locale en
```

Ask an Agent to improve missing-image accessibility, keep the four locales and themes, test the sample and report the preview URL and package path.

## Verify and package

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

Build on the target platform. Linux needs GNU binutils for strip. App Kit selects the locked native binding in `driver/package.json` and creates `.dory/build` and the local `dist/*.doryapp`. Publish and sign only under separate authorization.
