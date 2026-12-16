# LanceDB Studio

Developer guides · [English](docs/develop.md) · [简体中文](docs/develop.zh.md) · [日本語](docs/develop.ja.md) · [Español](docs/develop.es.md) · [AGENTS.md](AGENTS.md)

LanceDB Studio is a read-only data source app for Dory Desktop on macOS Apple Silicon and self-hosted Dory on Linux (glibc x64 or arm64). Open an existing local database, browse tables or image galleries, compare records with an existing vector and review table history. Use **Datasets**, **Versions** and **Explorer** in the Dory sidebar. In Studio, the resource panel contains a table filter, a table list and the read-only indicator. On narrow screens, choose **Show tables** to open the panel.

![A local product gallery and similar records](assets/studio.png)

## Select a database

On Desktop, install Studio in App Center and choose an existing database directory on your Mac.

On Web, the server administrator installs Studio once. Mount each existing database read-only into the server and authorize the directory in Dory. For example, a Docker volume mapping can use `/srv/data/products:/datasets/products:ro`. Make sure the server user can read the files. Organization members use connections that Dory authorizes for them. The driver runs on the server and the browser needs no local database files.

## Build and verify

Build on the target platform using Node 24 and npm 11. Linux also needs GNU binutils for `strip`. The browser test uses Playwright Chromium by default. To run an installed Google Chrome instead, set `CHROME_CHANNEL=chrome`. No LanceDB SDK is needed in Dory. The public `@getdory` SDK, protocol and developer kit versions are pinned in the npm lockfiles.

```sh
npm ci --ignore-scripts
npm run setup:driver
npx --no-install playwright install --with-deps --only-shell chromium
npm test
npm run build
npm run typecheck
npm run test:ui
npm run test:release
```

## Local development

After the two dependency setup steps above, use `npm run dev` to open Studio in Dory Desktop. Use `npm run preview` to open a browser with sample data. The CLI creates a sample database in `.tmp/fixtures/A` on first use, runs the driver locally and hot updates the React frontend and isolated backend independently. Press Ctrl+C to stop it. To try another existing database, run `npm run dev -- --desktop --directory /absolute/path`. Run `npm run doctor` for diagnostics and `npm run check` to verify the manifest, driver handshake and types.

Run `npm run package` to build a local, unsigned archive in `dist/local/<version>/composed/`. This keeps the local build separate from the catalog and archives staged by the release workflow.

## Acceptance tests

The UI test loads the real static site with a test parent that implements the SDK message protocol and runs the compiled QuickJS backend against a real local driver. Desktop uses a separate origin. Web uses an opaque sandbox, a per-navigation nonce and a MessageChannel initiated by Studio. The Web content security policy blocks direct network calls. It exercises paging, images, similarity, version history, theme changes, all four languages and narrow screens. The test parent simulates Dory switching between the two static pages and a placeholder for Explorer. It verifies that Studio renders its own navigation only in Full mode and that the second gallery page, selection, scroll position and table filter return after navigation. The release test builds the Composed and Full manifests in temporary directories, signs catalogs with a one-use key, checks both digests, detects modified content and runs each packaged native driver. Each driver reads all 123 records and checks the images, nearest neighbors and version history. A digest of the sample database must match before and after the test. These tests complement signed Electron acceptance in the Dory project.

Run `npm run fixtures` for two fresh databases under `.tmp/fixtures/A` and `.tmp/fixtures/B`. Choose another destination with `npm run fixtures -- .tmp/demo`. The generator never replaces data. Both databases have a `products` table with 123 records, separate IDs, two committed versions, three-dimensional vectors, synthetic PNGs, nulls and invalid bytes. Select the first product in A and choose **Find similar**. Expect IDs 2–11 with squared L2 distances from 1 through 100. The categories table has no vector.

## Runtime contract

- React, TypeScript and Vite compile the three static HTML entries for the host. The SDK provider starts in `src/main.tsx`. The UI uses the typed `app.backend.invoke` surface from `shared/contract.ts`. The sandboxed backend in `backend/` handles page requests, projected details, similarity and history through the current Driver session. It has no service or network grant.
- Exercise the Web sandbox on macOS with `STUDIO_WEB=1 npm run build` and `STUDIO_WEB=1 npm run test:ui`, then repeat `npm run build` to restore Desktop paths before packaging. The native binding is always installed for the target platform by the release packer.

- `dory.manifest.json` declares `type: "datasource"` and Dory App API v1. The native driver negotiates its own `protocolVersion` on startup. Only the Node driver reads the selected path. It verifies existing local tables before connecting, pins a version on the first read of each table and releases handles on close. Reconnect to pick up writes from other tools.
- `scan` defaults to 50 records, stops at 200 records or the message size limit and accepts projected fields. Pass the returned `nextOffset` to continue. Embedded PNG, JPEG, GIF and WebP bytes can be viewed locally. Large binaries and long vectors use a compact placeholder until their record is selected. The UI never downloads external images.
- `searchSimilar` takes a table and either a zero-based record offset or an existing ID in the id field. It uses a fixed-size floating-point vector, excludes the selected row by its internal ID and returns up to ten matches with squared L2 distance. No models, cloud access or API keys are needed. `listVersions` returns version IDs, timestamps and available row counts.
- The Dory App SDK applies the host’s theme variables to the document root. Changes to the primary color and light or dark mode restyle the resource panel, records, gallery, details and version history in place.
- Dory provides a session-bound MessageChannel. The frontend has no Electron preload, file picker or native dependencies. Studio reads the current grants through `dory.app.getContext()` and restores each view with `dory.storage.get()`. It reports the active table via `dory.storage.set()` as soon as the first table loads or the selection changes. Dory shares the table across views within the connection. Each view keeps its own table filter. Datasets also saves page cursors, the selected record, layout and scroll position. Closing the app disposes the channel and cancels outstanding requests.

## Build independent releases

```sh
npm run pack:app
npm run pack:app -- --version 0.4.0 --key "$CATALOG_KEY_PATH" --revision 9 \
    --changelog 'Browse read-only LanceDB databases in self-hosted Dory on Linux.'
```

Build the site first. Linux exports static assets under `/dory-app/dory.lancedb-studio/<version>/`. Desktop uses the root of its dedicated origin. When overriding the manifest version, export `STUDIO_VERSION` before the build and pass the same version to `pack:app`. Packaging checks the asset paths before creating an archive. Release packages use the `composed` mode and menu order from `dory.manifest.json`. To let Studio render the navigation, run `npm run pack:app -- --mode full`. Both modes use the same frontend. Updating Studio through App Center keeps the app and driver identifiers stable so existing connections continue to work.

Packing installs only the locked production driver dependencies in a temporary directory with lifecycle scripts, optional models and executable links disabled. A temporary copy of the driver lock promotes just the platform-specific binding. On Linux the build strips debug symbols to fit Dory’s per-file limit and checks that Node can load the result. For a Developer ID signature on the native module, pass `--identity "$CODESIGN_IDENTITY"` on a configured Mac. This is independent from catalog signing.

Each build writes a gzip tar archive with the `.doryapp` extension, a catalog entry and the screenshot under `dist/<version>/<mode>/`. The archive contains the manifest, static site, data source icon, screenshot, compiled native module and JS runtime. Each entry binds the compressed bytes (`sha256`) and the sorted paths and hashes of the extracted regular files (`contentSha256`). Links are forbidden. Without a signing key the output is a staging artifact only. A private Ed25519 PEM file and a monotonically increasing catalog revision produce `catalog.json` and the detached base64 `catalog.json.sig`. Use only the approved key whose public half is trusted by the Dory build. Keep private keys outside this checkout.

The data source icon at `assets/icon.png` is the [official LanceDB documentation icon](https://docs.lancedb.com/mintlify-assets/_mintlify/favicons/lancedb-bcbb4faf/AJCI1CXWoYDPZbb4/_generated/favicon/android-chrome-192x192.png). Dory can display it offline from the signed package.

The release workflow builds and tests three archives independently. A manual run on the default branch combines them in the protected release environment using `DORY_APP_CATALOG_SIGNING_KEY`. The workflow has read-only repository access and uploads the complete `studio-release` artifact to the run.

To combine the archives locally, put each `.doryapp` and its matching `entry.json` under `artifacts/studio-darwin-arm64/`, `artifacts/studio-linux-x64/` and `artifacts/studio-linux-arm64/`. Run the following command with the next catalog revision and an unused output directory.

```sh
npm run pack:catalog -- --version 0.4.0 --key "$CATALOG_KEY_PATH" --revision 9 --output dist/release
```

This checks target metadata, byte sizes and SHA-256 against the three entries and signs the catalog and media index at one revision. Keep previous assets immutable for rollback. Use separate versions or separate test profiles for different layouts.

## App Center media

Run `npm run capture:media` after the static build to regenerate the four 2× previews in `assets/` from a fresh sample database. Review the gallery, table, similarity results and version history before committing them. Normal UI tests save their captures under `.tmp/`.

`npm run pack:app` includes the reviewed previews in the release output. The signed `catalog-media.json` contains the PNG logo as base64 and the ordered HTTPS screenshot URLs. Its revision, app ID and package SHA-256 match the signed v1 catalog. The signed catalog also specifies `studio.png` as its primary screenshot.

For an existing release, generate just the media files from the original signed catalog and its adjacent `.sig` file. This verifies the catalog with the supplied key and leaves the archive and v1 catalog unchanged.

```sh
npm run pack:media -- --catalog dist/0.4.0/composed/catalog.json \
    --key "$CATALOG_KEY_PATH" --output .tmp/release-media
```

Host `studio-gallery.png`, `studio-table.png`, `studio-similar.png` and `studio-versions.png` alongside `studio.png` on the GitHub Release tagged `v<version>`. The archive and primary screenshot URLs can be overridden with `--url` and `--screenshot` when packing the app. Serve `catalog-media.json` and `catalog-media.json.sig` next to `catalog.json` and `catalog.json.sig` at the catalog endpoint.

The combined catalog includes three Studio packages, each with a matching media entry. For a shared catalog, merge all package and media entries with those of the other apps at the same revision and sign each index separately.
