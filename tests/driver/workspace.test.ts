import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { test, expect } from 'vitest';
import type { BackendMethods } from '@dory/generated';
import { open } from '../../driver/src';
import { embeddingModels } from '../../driver/src/snapshots';
const fromDriver = createRequire(new URL('../../driver/package.json', import.meta.url));
const { connect, Index, blob } = fromDriver('@lancedb/lancedb');
const { Field, Schema, Utf8, Int32, Float32, FixedSizeList } = fromDriver('apache-arrow');

type Cleanup = { onTestFinished: (callback: () => Promise<void>) => void };
const table = 'samples';
const columns = ['index', 'title'];
async function sample({ onTestFinished }: Cleanup) {
    const directory = await mkdtemp(join(tmpdir(), 'studio-rows-'));
    const db = await connect(directory);
    const vec = (size: number) => new FixedSizeList(size, new Field('item', new Float32(), true));
    const schema = new Schema([
        new Field('index', new Int32()),
        new Field('title', new Utf8(), true),
        new Field('vector', vec(3)),
        new Field('other', vec(2)),
        new Field('body', new Utf8()),
    ]);
    const rows = Array.from({ length: 500 }, (_, i) => ({
        index: i,
        title: i === 0 ? null : i === 1 ? "a'b" : i % 3 ? 'Mobile phone' : 'Camera bag',
        vector: [Math.cos(i * 0.1), Math.sin(i * 0.1), (i % 15) / 10],
        other: [1, i % 7],
        body: i === 1 ? 'x'.repeat(100000) : 'Notes',
    }));
    const t = await db.createTable(table, rows, { schema });
    await (await t.tags()).create('baseline', 1);
    await t.createIndex('title', { config: Index.fts() });
    await t.createIndex('vector', { config: Index.ivfFlat({ numPartitions: 2, distanceType: 'cosine' }) });
    const indexed = await t.version();
    await t.add([{ ...rows[10], index: 501 }]);
    const version = await t.version();
    t.close();
    db.close();
    const before = await readdir(directory, { recursive: true });
    const session = await open({ directory });
    onTestFinished(async () => {
        await session.close();
        const after = await readdir(directory, { recursive: true });
        await rm(directory, { recursive: true, force: true });
        expect(after.sort()).toEqual(before.sort());
    });
    const invoke = <K extends keyof BackendMethods>(method: K, args: BackendMethods[K]['input'], signal?: AbortSignal) =>
        session.invoke({ method, args }, signal) as Promise<BackendMethods[K]['output']>;
    return { invoke, version, indexed, session };
}

test('immutable parallel version/tag handles expose per-version fields, counts and indexes', async (ctx) => {
    const { invoke, version, indexed } = await sample(ctx);
    const [first, second, latest] = await Promise.all([
        invoke('describeSnapshot', { table, tag: 'baseline' }),
        invoke('describeSnapshot', { table, version: indexed }),
        invoke('describeSnapshot', { table }),
    ]);
    expect(first).toMatchObject({ version: 1, total: 500, latest: version, indexes: [], tags: [{ name: 'baseline', version: 1 }] });
    expect(second.indexes).toEqual(expect.arrayContaining([expect.objectContaining({ metric: 'cosine', indexed: 500, unindexed: 0 })]));
    expect(latest).toMatchObject({ version, total: 501 });
    expect(latest.indexes).toEqual(expect.arrayContaining([expect.objectContaining({ metric: 'cosine', indexed: 500, unindexed: 1 })]));
    expect(latest.fields).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'vector', dimensions: 2, name: 'other' })]));
    await expect(invoke('describeSnapshot', { table, tag: 'unavailable' })).rejects.toThrow('SNAPSHOT_UNAVAILABLE');
    await expect(invoke('describeSnapshot', { table, version: 9 })).rejects.toThrow('SNAPSHOT_UNAVAILABLE');
});
test('filter, sort, project, select and export consistently use the pinned row IDs', async (ctx) => {
    const { invoke, version } = await sample(ctx);
    const input = { table, version, columns, offset: 0, limit: 2 };
    const result = await invoke('queryRows', {
        ...input,
        sort: { column: 'index', ascending: false },
        filter: [
            { column: 'title', op: 'contains', value: 'Camera' },
            { column: 'index', op: 'lte', value: '51' },
            { column: 'index', op: 'eq', value: '501', join: 'or' },
        ],
    });
    expect(result.hasMore).toBe(true);
    expect(result.rows.map(({ row }) => row.index)).toEqual([501, 51]);
    expect(Object.keys(result.rows[0].row)).toEqual(columns);
    const sorted: string[] = [];
    for (let offset = 0; offset < 501; offset += 50) {
        const ordered = await invoke('queryRows', { ...input, offset, limit: 50, sort: { column: 'title', ascending: true } });
        sorted.push(...ordered.rows.map((entry) => entry.rowId));
    }
    expect(new Set(sorted).size).toBe(501);
    const rowIds = result.rows.map((r) => r.rowId).reverse();
    const selected = await invoke('queryRows', { ...input, rowIds });
    expect(selected.rows).toEqual([...result.rows].reverse());
    const [first] = selected.rows;
    const detail = await invoke('readRow', { table, version, rowId: first.rowId, columns: ['index', 'other'] });
    expect(detail).toEqual({ index: 51, other: [1, 2] });
    const vector = await invoke('queryRows', { ...input, rowIds, columns: ['other'] });
    expect(vector.rows[0].row.other).toMatchObject({ length: 2, invalid: 0, norm: Math.sqrt(5), samples: [1, 2] });
    const quote = await invoke('queryRows', {
        ...input,
        filter: [
            { column: 'title', op: 'eq', value: "a'b" },
            { column: 'title', op: 'isNull', join: 'or' },
        ],
    });
    expect(quote.rows.map((r) => r.row.index)).toEqual([0, 1]);
    const article = { ...input, columns: ['body'], rowIds: [quote.rows[1].rowId] };
    expect((await invoke('queryRows', article)).rows[0].row.body).toHaveLength(65537);
    expect((await invoke('exportRows', article)).rows[0].row.body).toHaveLength(100000);
    await expect(invoke('exportRows', { ...article, columns: ['vector'] })).rejects.toThrow('UNSUPPORTED_EXPORT_COLUMN');
    await expect(invoke('queryRows', { ...input, rowIds: ['-1'] })).rejects.toThrow();
    await expect(invoke('queryRows', { ...input, filter: [{ column: 'missing', op: 'eq', value: '1' }] })).rejects.toThrow();
    await expect(invoke('queryRows', input, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
});
test('search uses FTS, vector index, exact and RRF paths, excludes seed and sanitizes plans', async (ctx) => {
    const { invoke, version, indexed } = await sample(ctx);
    const input = {
        table,
        version: indexed,
        columns,
        limit: 15,
        vectorColumn: 'vector',
        metric: 'cosine',
        rowId: '6',
        mode: 'vector',
    } as const;
    const ann = await invoke('searchRows', { ...input, nprobes: 4 });
    expect(ann.path).toBe('index');
    expect((await invoke('searchRows', { ...input, metric: undefined })).sdkCode).toContain('.distanceType("cosine")');
    expect(ann.rows).toHaveLength(15);
    expect(ann.rows.every((row) => row.rowId !== '6')).toBe(true);
    expect(ann.sdkCode).toContain('.nprobes(4)');
    expect(ann.plan).not.toMatch(/uri=|studio-rows-/);
    const scan = await invoke('searchRows', { ...input, exact: true });
    expect(scan.path).toBe('scan');
    expect(scan.sdkCode).toContain('.bypassVectorIndex()');
    expect(scan.plan).not.toContain('elapsed=');
    const analyzed = await invoke('searchRows', { ...input, exact: true, analyze: true });
    expect(analyzed.plan).toMatch(/elapsed=.+(?:µs|ms|ns|s)/);
    expect(analyzed.plan).toContain('output_rows=');
    expect(analyzed.plan).not.toMatch(/uri=|studio-rows-/);
    const mixed = await invoke('searchRows', { ...input, version });
    expect(mixed.path).toBe('mixed');
    const words = { table, version, columns, limit: 10, text: 'camera', textColumn: 'title' };
    const text = await invoke('searchRows', { ...words, mode: 'fts' });
    expect(text.rows).toHaveLength(10);
    expect(text.rows.every((hit) => hit.row.title === 'Camera bag' && Number.isFinite(hit.score))).toBe(true);
    const hybrid = await invoke('searchRows', { ...input, ...words, mode: 'hybrid', filter: [{ column: 'index', op: 'lt', value: '30' }] });
    expect(hybrid.rows).toHaveLength(10);
    expect(hybrid.rows.every((hit) => Number(hit.row.index) < 30 && hit.rowId !== '6')).toBe(true);
    expect(hybrid.rows[0].score).toBeGreaterThanOrEqual(hybrid.rows.at(-1)!.score!);
    expect(hybrid.sdkCode).toContain('scores');
    const raw = { ...input, rowId: undefined, vectorColumn: 'other', metric: 'dot', vector: [1, 2] } as const;
    await expect(invoke('searchRows', { ...raw, vector: [1, 2] })).resolves.toMatchObject({ path: 'scan' });
    await expect(invoke('searchRows', { ...raw, vector: [1] })).rejects.toThrow('Invalid vector');
    await expect(invoke('searchRows', { ...input, vector: [0, 0, 0], rowId: undefined })).rejects.toThrow('Cosine');
    await expect(invoke('searchRows', { ...words, mode: 'fts', version: 1 })).rejects.toThrow('Missing text index');
});

test('blob v2 shows bytes then loads a bounded image for explicit detail', async ({ onTestFinished }) => {
    const directory = await mkdtemp(join(tmpdir(), 'studio-blob-'));
    const db = await connect(directory);
    const bytes = Buffer.alloc(125000);
    bytes.set(Buffer.from('89504e470d0a1a0a', 'hex'));
    const images = await db.createTable('pictures', [{ picture: bytes }, { picture: null }], { schema: new Schema([blob('picture')]) });
    images.close();
    db.close();
    const session = await open({ directory });
    onTestFinished(async () => {
        await session.close();
        await rm(directory, { recursive: true, force: true });
    });
    const args = { table: 'pictures', version: 1, columns: ['picture'] };
    const list = (await session.invoke({
        method: 'queryRows',
        args: { ...args, offset: 0, limit: 2 },
    })) as BackendMethods['queryRows']['output'];
    expect(list.rows[0].row.picture).toMatchObject({ bytes: 125000 });
    expect(list.rows[1].row.picture).toBeNull();
    expect(await session.invoke({ method: 'readRow', args: { ...args, rowId: list.rows[0].rowId } })).toMatchObject({
        picture: expect.stringMatching(/^data:image\/png;base64,/),
    });
});

test('on-demand JPEG and PNG thumbnails preserve aspect ratios, byte budgets and placeholders', async ({ onTestFinished }) => {
    const { PNG } = fromDriver('pngjs');
    const jpeg = fromDriver('jpeg-js');
    const directory = await mkdtemp(join(tmpdir(), 'studio-thumb-'));
    const db = await connect(directory);
    const image = new PNG({ width: 640, height: 320 });
    let seed = 11;
    for (let i = 0; i < image.data.length; i++) image.data[i] = (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 24;
    const png = PNG.sync.write(image),
        jpg = jpeg.encode(image, 95).data;
    const images = await db.createTable('pictures', [{ picture: png }, { picture: jpg }, { picture: Buffer.from('bad') }], {
        schema: new Schema([blob('picture')]),
    });
    images.close();
    db.close();
    const session = await open({ directory });
    onTestFinished(async () => {
        await session.close();
        await rm(directory, { recursive: true, force: true });
    });
    const args = { table: 'pictures', version: 1, columns: ['picture'], thumbnail: true };
    const thumbnail = async (rowId: string) =>
        ((await session.invoke({ method: 'readRow', args: { ...args, rowId } })) as { picture: unknown }).picture;
    for (const rowId of ['0', '1']) {
        const data = await thumbnail(rowId);
        expect(data).toMatch(/^data:image\/png;base64,/);
        const reduced = PNG.sync.read(Buffer.from(String(data).split(',')[1], 'base64'));
        expect([reduced.width, reduced.height]).toEqual([160, 80]);
    }
    expect(await thumbnail('2')).toEqual({ bytes: 3, mime: null });
});

test('audio and video remain metadata until an explicit, bounded detail request', async ({ onTestFinished }) => {
    const directory = await mkdtemp(join(tmpdir(), 'studio-media-'));
    const db = await connect(directory);
    const wav = Buffer.from('RIFFxxxxWAVEfmt ');
    const mp4 = Buffer.concat([Buffer.alloc(4), Buffer.from('ftypmp42')]);
    const samples = [wav, mp4, Buffer.concat([wav, Buffer.alloc(3000000)])].map((media) => ({ media }));
    const clips = await db.createTable('clips', samples, { schema: new Schema([blob('media')]) });
    clips.close();
    db.close();
    const session = await open({ directory });
    onTestFinished(async () => {
        await session.close();
        await rm(directory, { recursive: true, force: true });
    });
    const args = { table: 'clips', version: 1, columns: ['media'] };
    const list = (await session.invoke({
        method: 'queryRows',
        args: { ...args, offset: 0, limit: 3 },
    })) as BackendMethods['queryRows']['output'];
    expect(list.rows[0].row.media).toEqual({ bytes: wav.length, mime: 'audio/wav' });
    expect(list.rows[1].row.media).toEqual({ bytes: mp4.length, mime: 'video/mp4' });
    const detail = (rowId: string) => session.invoke({ method: 'readRow', args: { ...args, rowId } });
    expect(await detail('0')).toEqual({ media: 'data:audio/wav;base64,' + wav.toString('base64') });
    expect(await detail('1')).toEqual({ media: 'data:video/mp4;base64,' + mp4.toString('base64') });
    expect(await detail('2')).toMatchObject({ media: { bytes: wav.length + 3000000 } });
});

test('model metadata exposes identifiers only for both Lance schema conventions', () => {
    const model = embeddingModels(
        JSON.stringify([
            { vectorColumn: 'v1', model: { model: 'text-embedding-3-small', apiKey: 'hidden' } },
            { vector_column: 'v2', model: { name: 'model-v2' } },
            { vector_column: 'v3', model: { apiKey: 'hidden' } },
        ]),
    );
    expect([...model]).toEqual([
        ['v1', 'text-embedding-3-small'],
        ['v2', 'model-v2'],
    ]);
    expect(embeddingModels('{').size).toBe(0);
});
test('bounded rerank projection follows snapshot IDs and never exports preview, extra columns or embeddings', async (ctx) => {
    const { version, invoke, session } = await sample(ctx);
    const rows = (await invoke('queryRows', { table, version, columns, offset: 0, limit: 5 })).rows;
    const read = (fields: string[], indexes: number[], v = version) =>
        session.invoke({ method: 'readRerankFields', args: { table, version: v, fields, rowIds: indexes.map((i) => rows[i].rowId) } });
    expect(await read(['body', 'title'], [3, 2])).toEqual(['Notes\nCamera bag', 'Notes\nMobile phone']);
    await expect(read(['title'], [0])).rejects.toThrow('RERANK_TEXT_MISSING');
    await expect(read(['body'], [1])).rejects.toThrow('MESSAGE_TOO_LARGE');
    await expect(read(['other'], [2])).rejects.toThrow();
    await expect(read(['title'], [2, 2])).rejects.toThrow();
    await expect(read(['title'], [2], version + 1)).rejects.toThrow();
    const search = await invoke('searchRows', {
        table,
        version,
        columns,
        mode: 'vector',
        vector: [0.1234567, 0.3, 0.9],
        generated: true,
        vectorColumn: 'vector',
        limit: 3,
    });
    expect(search.rows).toHaveLength(3);
    expect(search.sdkCode).not.toContain('0.1234567');
});

test('Work ranking exposes scalar values with rank, score or distance and no replay or embedding', async (ctx) => {
    const { session, indexed } = await sample(ctx);
    const { tableResultSchema } = await import('@getdory/app-protocol');
    const read = async (args: Record<string, unknown>) =>
        tableResultSchema.parse(await session.invoke({ method: 'workSearch', args: { table, columns, topK: 10, ...args } }));
    const vector = { mode: 'vector', version: indexed, rowId: '6', metric: 'cosine', vectorColumn: 'vector' };
    const terms = { mode: 'fts', text: 'camera', textColumn: 'title' };
    const ann = await read(vector);
    expect(ann).toMatchObject({ scope: 'topK', topK: 10, version: indexed, replayable: false, approximate: true });
    expect(ann.rows).toHaveLength(10);
    expect(ann.rows.every((row, i) => row.rank === i + 1 && row.rowId !== '6' && typeof row.distance === 'number')).toBe(true);
    expect(ann.columns.map((c) => c.name)).toEqual([...columns, 'rowId', 'rank', 'distance', 'searchMode', 'metric']);
    const exact = await read({ ...vector, exact: true });
    expect(exact.approximate).toBe(false);
    const fts = await read(terms);
    expect(fts.rows).toHaveLength(10);
    expect(fts.rows.every((row) => row.title === 'Camera bag' && typeof row.score === 'number')).toBe(true);
    expect(fts.approximate).toBe(false);
    const hybrid = await read({ ...vector, ...terms, mode: 'hybrid' });
    expect(hybrid.rows).toHaveLength(10);
    expect(hybrid.rows[0]).toMatchObject({ searchMode: 'hybrid', rank: 1, score: expect.any(Number) });
    const raw = await read({ mode: 'vector', metric: 'l2', vectorColumn: 'other', vector: [1, 2], topK: 1000 });
    expect(raw.topK).toBe(1000);
    expect(raw.rows).toHaveLength(200);
    expect(JSON.stringify(raw)).not.toMatch(/\[1,2\]|sdkCode|plan|vectorColumn/);
    await expect(read({ ...vector, version: undefined })).rejects.toThrow();
    await expect(read({ ...vector, vector: [1, 2, 3] })).rejects.toThrow();
    await expect(read({ ...terms, topK: 0 })).rejects.toThrow();
    await expect(read({ ...terms, columns: ['vector'] })).rejects.toThrow();
    await expect(read({ ...terms, version: 1 })).rejects.toThrow('Missing text index');
});
