# LanceDB Studio

LanceDB Studio is a read-only workspace app for Dory Desktop on macOS Apple Silicon. Open an existing local database, browse tables or image galleries, compare records with an existing vector and review table history. Use **Datasets**, **Versions** and **Explorer** in the Dory sidebar. In Studio, the resource panel contains a table filter, a table list and the read-only indicator. On narrow screens, choose **Show tables** to open the panel.

![A local product gallery and similar records](assets/studio.png)

## Build and verify

Use Node 24 and npm 11 on an Apple Silicon Mac. The browser test uses an installed Chrome or Playwright Chromium with `CHROME_CHANNEL=chromium`. No LanceDB SDK is needed in Dory. The public Dory SDK and protocol packages are pinned as versioned tarballs under `vendor/` until npm distribution is available.

```sh
npm ci --ignore-scripts
npm --prefix driver ci --omit=dev --omit=optional --ignore-scripts
npm --prefix frontend ci --ignore-scripts
npm test
npm run build
npm run typecheck
npm run test:ui
npm run test:release
```

The UI test loads the real static site in a separate-origin iframe, with a test parent that implements the SDK message protocol and talks to a real local driver. It exercises paging, images, similarity, version history, theme changes, Chinese strings and narrow screens. The test parent simulates Dory switching between the two static pages and a placeholder for Explorer. It verifies that both workspace modes hide the internal menu and that the second gallery page, selection, scroll position and table filter return after navigation. The release test builds the default and legacy manifests in temporary directories, signs catalogs with a one-use key, checks both digests, detects modified content and runs each packaged native driver. These tests complement signed Electron acceptance in the Dory project.

Run `npm run fixtures` for two fresh databases under `.tmp/fixtures/A` and `.tmp/fixtures/B`. Choose another destination with `npm run fixtures -- .tmp/demo`. The generator never replaces data. Both databases have a `products` table with 123 records, separate IDs, two committed versions, three-dimensional vectors, synthetic PNGs, nulls and invalid bytes. Select the first product in A and choose **Find similar**. Expect IDs 2–11 with squared L2 distances from 1 through 100. The categories table has no vector.

## Runtime contract

- `dory.manifest.json` targets Dory Host API 1. Only the Node driver reads the selected path. It verifies existing local tables before connecting, pins a version on the first read of each table and releases handles on close. Reconnect to pick up writes from other tools.
- `scan` defaults to 50 records, stops at 200 records or the message size limit and accepts projected fields. Pass the returned `nextOffset` to continue. Embedded PNG, JPEG, GIF and WebP bytes can be viewed locally. Large binaries and long vectors use a compact placeholder until their record is selected. The UI never downloads external images.
- `searchSimilar` takes a table and either a zero-based record offset or an existing ID in the id field. It uses a fixed-size floating-point vector, excludes the selected row by its internal ID and returns up to ten matches with squared L2 distance. No models, cloud access or API keys are needed. `listVersions` returns version IDs, timestamps and available row counts.
- The Dory App SDK applies the host’s theme variables to the document root. Changes to the primary color and light or dark mode restyle the resource panel, records, gallery, details and version history in place. Older hosts that send only the mode use Studio’s fallback palette.
- Dory provides a session-bound MessageChannel. The frontend has no Electron preload, file picker or native dependencies. Studio reports the active table via `workspace.saveViewState` as soon as the first table loads or the selection changes. Dory shares the table across views within the connection. Each view keeps its own table filter. Datasets also saves page cursors, the selected record, layout and scroll position. Closing the app disposes the channel and cancels outstanding requests.

## Build independent releases

```sh
npm run pack:app
npm run pack:app -- --version 0.1.8 --key "$CATALOG_KEY_PATH" --revision 8 \
    --changelog 'LanceDB now shows its logo when you choose a data source.'
```

Build the site first. Release packages use the `composed` mode and menu order from `dory.manifest.json`. For a legacy manifest fixture, run `npm run pack:app -- --mode full --output .tmp/compat`. Both modes use the same frontend. Updating Studio through App Center keeps the app and driver identifiers stable so existing connections continue to work.

Packing installs only the locked production driver dependencies in a temporary directory with lifecycle scripts, optional models and executable links disabled. The Apple Silicon native binding is a direct dependency. For a Developer ID signature on the native module, pass `--identity "$CODESIGN_IDENTITY"` on a configured Mac. This is independent from catalog signing.

Each build writes a gzip tar archive with the `.doryapp` extension, a catalog entry and the screenshot under `dist/<version>/<mode>/`. The archive contains the manifest, static site, data source icon, screenshot, compiled native module and JS runtime. Each entry binds the compressed bytes (`sha256`) and the sorted paths and hashes of the extracted regular files (`contentSha256`). Links are forbidden. Without a signing key the output is a staging artifact only. A private Ed25519 PEM file and a monotonically increasing catalog revision produce `catalog.json` and the detached base64 `catalog.json.sig`. Use only the approved key whose public half is trusted by the Dory build. Keep private keys outside this checkout.

The data source icon at `assets/icon.png` is the [official LanceDB documentation icon](https://docs.lancedb.com/mintlify-assets/_mintlify/favicons/lancedb-bcbb4faf/AJCI1CXWoYDPZbb4/_generated/favicon/android-chrome-192x192.png). Dory can display it offline from the signed package.

The manual GitHub Actions release workflow reads the PEM from the protected release environment secret `DORY_APP_CATALOG_SIGNING_KEY` on the default branch. It uploads release artifacts to the workflow run and has read-only repository permissions. Keep previous assets immutable for rollback. Use separate versions or separate test profiles for different layouts.

## App Center media

Run `npm run capture:media` after the static build to regenerate the four 2× previews in `assets/` from a fresh sample database. Review the gallery, table, similarity results and version history before committing them. Normal UI tests save their captures under `.tmp/`.

`npm run pack:app` includes the reviewed previews in the release output. The signed `catalog-media.json` contains the PNG logo as base64 and the ordered HTTPS screenshot URLs. Its revision, app ID and package SHA-256 match the signed v1 catalog. Legacy clients still use the single `studio.png` screenshot.

For an existing release, generate just the media files from the original signed catalog and its adjacent `.sig` file. This verifies the catalog with the supplied key and leaves the archive and v1 catalog unchanged.

```sh
npm run pack:media -- --catalog dist/0.1.8/composed/catalog.json \
    --key "$CATALOG_KEY_PATH" --output .tmp/release-media
```

Host `studio-gallery.png`, `studio-table.png`, `studio-similar.png` and `studio-versions.png` alongside `studio.png` on the GitHub Release tagged `v<version>`. The archive and legacy screenshot URLs can be overridden with `--url` and `--screenshot` when packing the app. Serve `catalog-media.json` and `catalog-media.json.sig` next to `catalog.json` and `catalog.json.sig` at the catalog endpoint.

The package script produces a one-app catalog. For a shared catalog, merge each app’s `entry.json` and `media-entry.json` into the respective indexes, use the same revision for both and sign each index separately. Never replace a shared catalog with a single-app fixture.
