// Run from any directory after npm run setup:driver. No user data is read.
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir, cpus, totalmem, release } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const driverRoot = resolve(import.meta.dirname, '../driver');
const fromDriver = createRequire(join(driverRoot, 'package.json'));
const { connect, Index } = fromDriver('@lancedb/lancedb');
const { Field, Schema, Int32, Utf8, Float32, FixedSizeList } = fromDriver('apache-arrow');
const trials = 40;
const columns = ['id', 'split', 'title'];
const table = 'embeddings';
const dimensions = 768;
let seed = 431;
function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
}
async function generate(directory) {
    const db = await connect(directory);
    try {
        for (const name of ['events', table]) {
            const vectors = name === table;
            const count = vectors ? 100_000 : 1_000_000;
            const size = vectors ? 2_000 : 50_000;
            const schema = new Schema([
                new Field('id', new Int32()),
                new Field('split', new Utf8()),
                new Field('title', new Utf8()),
                ...(vectors ? [new Field('vector', new FixedSizeList(dimensions, new Field('item', new Float32())))] : []),
            ]);
            let handle;
            try {
                for (let start = 0; start < count; start += size) {
                    const rows = Array.from({ length: size }, (_, i) => {
                        const id = start + i;
                        return {
                            id,
                            split: id % 5 ? 'train' : 'validation',
                            title: 'Item ' + id,
                            ...(vectors ? { vector: Array.from({ length: dimensions }, () => random() - 0.5) } : {}),
                        };
                    });
                    if (handle) await handle.add(rows);
                    else handle = await db.createTable(name, rows, { schema });
                }
                if (vectors) await handle.createIndex('vector', { config: Index.ivfFlat({ numPartitions: 128, distanceType: 'cosine' }) });
                assert.equal(await handle.countRows(), count);
                console.log(name + ' ready, ' + count + ' rows');
            } finally {
                handle?.close();
            }
        }
    } finally {
        db.close();
    }
}

async function run(api, directory) {
    const measurements = new Map();
    const time = async (name, fn) => {
        const start = performance.now();
        const result = await fn();
        if (!measurements.has(name)) measurements.set(name, []);
        measurements.get(name).push(performance.now() - start);
        return result;
    };
    const scalar = { table: 'events', columns, offset: 0, limit: 50 };
    for (let t = 0; t < trials; t++) {
        let session;
        const invoke = (method, args) => session.invoke({ method, args });
        try {
            const { version } = await time('open + describe + projected first page', async () => {
                session = await api.open({ directory });
                const info = await invoke('describeSnapshot', { table });
                assert.equal(info.total, 100000);
                const page = await invoke('queryRows', { table, version: info.version, columns, offset: 0, limit: 50 });
                assert.equal(page.rows.length, 50);
                assert.deepEqual(Object.keys(page.rows[0].row), columns);
                return info;
            });
            const offset = 50 * (1 + ((t * 127) % 1999));
            const projected = await time('projected page', () => invoke('queryRows', { table, version, columns, offset, limit: 50 }));
            assert.equal(projected.rows[0].row.id, offset);
            const hits = await time('indexed Top 20', () =>
                invoke('searchRows', {
                    table,
                    version,
                    columns,
                    mode: 'vector',
                    metric: 'cosine',
                    vectorColumn: 'vector',
                    rowId: projected.rows[0].rowId,
                    limit: 20,
                    nprobes: 8,
                }),
            );
            assert.equal(hits.path, 'index');
            assert.equal(hits.rows.length, 20);
            assert.ok(hits.rows.every((hit) => hit.rowId !== projected.rows[0].rowId));
            const events = await invoke('describeSnapshot', { table: 'events' });
            assert.equal(events.total, 1000000);
            const start = 500000 + t * 10000;
            const rows = await time('1M deep page', () => invoke('queryRows', { ...scalar, version: events.version, offset: start }));
            assert.equal(rows.rows[0].row.id, start);
            const filtered = await time('1M filtered page', () =>
                invoke('queryRows', {
                    ...scalar,
                    version: events.version,
                    filter: [
                        { column: 'id', op: 'gte', value: String(start) },
                        { column: 'split', op: 'eq', value: 'validation' },
                    ],
                }),
            );
            assert.equal(filtered.rows[0].row.id, start);
            assert.equal(filtered.rows[49].row.id, start + 245);
        } finally {
            await session?.close();
        }
    }
    const report = [];
    for (const [name, samples] of measurements) {
        samples.sort((a, b) => a - b);
        const ms = (p) => +samples[Math.ceil(p * samples.length) - 1].toFixed(2);
        report.push({ name, n: samples.length, median: ms(0.5), p95: ms(0.95), max: ms(1) });
    }
    console.table(report);
    for (const [index, threshold] of [1000, 500, 1000].entries()) {
        assert.ok(report[index].p95 < threshold, report[index].name + ' exceeded ' + threshold + ' ms at P95');
    }
}

const directory = await mkdtemp(join(tmpdir(), 'studio-bench-'));
const stage = await mkdtemp(join(driverRoot, '.bench-'));
try {
    console.log({
        node: process.version,
        platform: process.platform,
        os: release(),
        arch: process.arch,
        cpu: cpus()[0].model,
        memoryGiB: totalmem() / 2 ** 30,
    });
    const outfile = join(stage, 'index.cjs');
    await build({
        entryPoints: [join(driverRoot, 'src/index.ts')],
        outfile,
        platform: 'node',
        format: 'cjs',
        bundle: true,
        packages: 'external',
    });
    const api = fromDriver(outfile);
    await generate(directory);
    await run(api, directory);
} finally {
    await rm(stage, { recursive: true, force: true });
    await rm(directory, { recursive: true, force: true });
}
