# LanceDB Studio

Read the guide in the user's language [English](README.md), [简体中文](README.zh.md), [日本語](README.ja.md), [Español](README.es.md). Use the optional `dory-app-dev` skill for changes from a feature request. Dory source is unnecessary.

## Project

- This Data Source App uses Dory App API v1, schema 2 and the public `@getdory` 1.1.0 SDK packages. Use `defineDriver` with the manifest capabilities. Keep Studio and object storage read-only. Test approved record changes on temporary local fixtures only. Preserve `dory.lancedb-studio`, `lancedb`, Datasets, Versions and the host Explorer. Composed navigation belongs to the Dory sidebar. In full mode Studio renders its own page controls.
- React uses the stable DoryProvider in `frontend/src/main.tsx`, typed `useDory<BackendMethods>()`, TanStack Query and CSS Modules. Import generated types from `@dory/generated`. Keep themes, accessibility labels, all four dictionaries, localized menu titles and per-view state aligned.
- Change Zod procedures in `shared/contract.ts`, then run `npm run generate`. Backend handlers in `backend/src/handlers` run in QuickJS with ES-only types and bound capabilities. Request only the necessary page, table and method grants. No arbitrary network requests or Node imports.
- TypeScript under `driver/src` alone uses the native SDK. Maintain `catalog.list`, `schema.read`, `data.scan`, `searchSimilar` and `listVersions`. Validate existing local directories before connecting. Pin a table snapshot, check cancellation, page projections at 50 rows by default and bound previews. Never write to a user's database.

## Develop and verify

1. Use Node 24 and the two npm locks. Follow the local guide for prerelease tarballs. Run `npm run --silent docs -- datasource --json` and `npm run --silent docs -- api.driver --json`.
2. Run `npm run preview -- --locale en --json`. Check both views in a browser, pagination, details, missing images, Top 10 similarity and history. Keep the default generated `fixtures/data` directory isolated. Never include secrets, real paths or database records in examples or diagnostics. Native development drivers run with the developer's OS permissions.
3. Use `npm run dev -- --desktop` for explicit Desktop requests. Real data, external services, production signing and publication each need separate user authorization.
4. Run `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm test`, `npm run test:e2e`, `npm run check`, `npm run build`, and `npm run package`. Verify the platform-matched artifact and record missing platforms. Return the sample preview, restart command, checks and package location in the user's language. Never share a session token.
