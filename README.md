# LanceDB Studio

Desktop App probe for macOS Apple Silicon. The driver and Next.js UI have independent dependency trees. Run with Node 24 and npm 11.

```sh
npm --prefix driver ci --omit=optional
npm --prefix frontend ci
npm run fixtures
npm test
npm run build
npm --prefix frontend run typecheck
```

The fixture generator creates fresh databases under `.tmp/fixtures/A` and `.tmp/fixtures/B`. It never overwrites existing directories. The two databases have a common `products` table with disjoint primary keys.

For the signed desktop smoke test use `driver/index.cjs` with its installed dependencies, the database directory `.tmp/fixtures/A`, and the exported site under `frontend/out`. The driver's `probe(directory)` returns the first 50 product names and IDs along with the table list and versions. The UI exposes hydrated Datasets and Versions pages at `/datasets/` and `/versions/`.
