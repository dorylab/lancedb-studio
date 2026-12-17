# LanceDB Studio driver benchmarks

This benchmark measures elapsed time at the native driver boundary on one machine. It includes Arrow conversion and preview serialization. It excludes App Kit IPC, QuickJS validation, UI rendering and network transfer. Data generation occurs immediately before the trials, so these numbers describe a warm file cache. They do not predict cold storage or end-to-end UI latency.

## Reproduce

Use Node 24 on a supported driver platform. After installing the root dependencies, run the following from the project root.

```sh
npm run setup:driver
node scripts/benchmark.mjs
```

The script bundles the current driver source and creates a temporary local database using a seeded random generator. It creates all data and indexes in that database and removes it after the run. Allow at least 2 GiB of temporary space. The script never needs credentials, user tables or model access.

Each of 40 sequential trials opens a fresh driver connection. It projects 50 rows of ID, split and title from the 100,000-row table, omitting the 768-dimensional Float32 embedding. The next page offset varies by trial. The vector query uses that page's first row as its seed and requests 20 cosine neighbors with 8 probes over an IVF_FLAT index of 128 partitions. Its measurement includes the seed lookup, query plan, candidate ranking and materialization of selected columns. The script checks that the plan used the index and that exactly 20 other rows were returned.

The other table has one million scalar rows. Each trial reads 50 rows at a different offset between 500,000 and 890,000, then filters by the matching ID lower bound and validation split. The script verifies returned values and fails if the first three P95 targets are missed. Timing thresholds apply only to these local synthetic workloads.

## Measurements

Run on 2026-12-17 using Apple M3, 16 GiB memory, macOS arm64 (Darwin 24.4.0), Node 24.14.1 and LanceDB JS 0.42.1. Times are milliseconds. P95 uses nearest rank, the 38th fastest result in 40 trials.

| Operation                                               | Median |   P95 | Maximum | P95 target |
| ------------------------------------------------------- | -----: | ----: | ------: | ---------: |
| Open connection, inspect snapshot, first projected page |   4.20 | 10.04 |   67.71 |    < 1,000 |
| Subsequent projected page                               |   0.59 |  1.23 |    2.34 |      < 500 |
| Indexed Top 20                                          |   8.15 | 15.80 |   49.02 |    < 1,000 |
| One million rows, deep page                             |   0.83 |  2.40 |    7.10 |          — |
| One million rows, filtered page                         |  10.49 | 21.03 |   22.11 |          — |

A second run after adding stable sorting and per-hit response budgets also passed. The same five operations recorded P95 times of 39.66, 3.04, 30.97, 3.66 and 23.05 ms, respectively. Local timing varies with concurrent load. Neither run measures index recall, media decoding or sorted-page latency.
