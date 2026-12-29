import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { tableMetadataSchema, tableResultSchema } from '@getdory/app-protocol';
import { createFixture } from '../../fixtures/create.mjs';
import { open } from '../../driver/src';

const fromDriver = createRequire(new URL('../../driver/package.json', import.meta.url));
const { connect } = fromDriver('@lancedb/lancedb');
const { Field, Schema, Int64, Utf8, Bool } = fromDriver('apache-arrow');

type Cleanup = { onTestFinished: (callback: () => Promise<void>) => void };
async function fixture({ onTestFinished }: Cleanup) {
    const root = await mkdtemp(join(tmpdir(), 'studio-work-'));
    onTestFinished(() => rm(root, { recursive: true, force: true }));
    const directory = await createFixture(root, 'sample', 0);
    async function invoke(method: string, args: Record<string, unknown>, signal?: AbortSignal) {
        const session = await open({ directory });
        try {
            return await session.invoke({ method, args }, signal);
        } finally {
            await session.close();
        }
    }
    const result = async (method: string, args: Record<string, unknown>) => tableResultSchema.parse(await invoke(method, args));
    return { directory, invoke, result };
}

const table = 'products';
const request = { table, columns: ['id', 'name'], pageSize: 50, filter: [{ column: 'id', op: 'lte', value: '120' }] };

test('Work pins filtered pages across sessions, with exact counts and cursor scope', async (ctx) => {
    const { invoke, result, directory } = await fixture(ctx);
    const metadata = tableMetadataSchema.parse(await invoke('describeMetadata', { table }));
    expect(metadata).toMatchObject({ coverage: 'complete', origin: 'declared' });
    expect(metadata.columns.map((c) => c.name)).toEqual(['id', 'name', 'thumbnail', 'vector']);
    expect(metadata.columns[0]).toMatchObject({ type: 'Int32', nullable: false });
    expect(metadata.columns[2]).toMatchObject({ nullable: true });
    const count = await result('workCount', { table, filter: request.filter });
    expect(count).toMatchObject({ scope: 'complete', rows: [{ count: 120 }], replayable: true });
    const first = await result('workQuery', request);
    expect(first).toMatchObject({ version: 2, replayable: true, scope: 'partial', page: { rowKey: 'rowId', offset: 0, total: 120 } });
    const doryPage = { cursor: first.page?.nextCursor, version: first.version };
    const db = await connect(directory);
    try {
        const products = await db.openTable(table);
        await products.add([{ id: 124, name: 'Inserted', thumbnail: null, vector: [1, 2, 3] }]);
        products.close();
    } finally {
        db.close();
    }
    const second = await result('workQuery', { ...request, doryPage });
    const last = await result('workQuery', { ...request, doryPage: { cursor: second.page?.nextCursor, version: second.version } });
    expect([first, second, last].map((r) => r.rows.length)).toEqual([50, 50, 20]);
    expect(last.version).toEqual(first.version);
    expect(last.page).toEqual({ offset: 100, total: 120, rowKey: 'rowId' });
    const rows = [first, second, last].flatMap((r) => r.rows);
    expect(new Set(rows.map((r) => r.rowId)).size).toBe(120);
    expect(rows.map((r) => r.id)).toEqual(Array.from({ length: 120 }, (_, i) => i + 1));
    expect((await result('workCount', { table })).rows).toEqual([{ count: 124 }]);
    expect(await result('workCount', { table, version: 2 })).toMatchObject({ rows: [{ count: 123 }], replayable: false });
    for (const extra of [
        { doryPage, filter: [] },
        { doryPage, pageSize: 10 },
        { doryPage, columns: ['name'] },
        { doryPage: { ...doryPage, version: 3 } },
        { doryPage: { ...doryPage, cursor: 'bogus' } },
    ])
        await expect(result('workQuery', { ...request, ...extra })).rejects.toThrow('CURSOR_EXPIRED');
    await expect(invoke('workQuery', request, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
    for (const columns of [['id', 'id'], ['missing'], ['thumbnail'], ['vector']]) {
        await expect(result('workQuery', { table, columns })).rejects.toThrow();
    }
    await expect(result('workQuery', { ...request, pageSize: 0 })).rejects.toThrow();
    await expect(result('workCount', { table, filter: [{ column: 'unknown', op: 'eq', value: 'x' }] })).rejects.toThrow();
    const empty = await result('workQuery', { ...request, filter: [{ column: 'id', op: 'lt', value: '0' }] });
    expect(empty.rows).toEqual([]);
    expect(empty.columns).toEqual(first.columns);
    expect(empty.scope).toBe('complete');
});

test('lossless scalar snapshots reserve a separate row identity and shrink oversized pages', async (ctx) => {
    const { result, directory } = await fixture(ctx);
    const db = await connect(directory);
    const schema = new Schema([
        new Field('id', new Int64()),
        new Field('rowId', new Utf8()),
        new Field('notes', new Utf8(), true),
        new Field('active', new Bool()),
    ]);
    const rows = [
        { id: 9223372036854775807n, rowId: '0001', notes: 'A'.repeat(30000), active: true },
        { id: 5000n, rowId: '0002', notes: 'B'.repeat(30000), active: false },
        { id: 5001n, rowId: '0003', notes: null, active: false },
    ];
    try {
        const t = await db.createTable('exact', rows, { schema });
        t.close();
    } finally {
        db.close();
    }
    const query = { table: 'exact', columns: ['id', 'rowId', 'notes', 'active'] };
    const first = await result('workQuery', query);
    expect(first.page?.rowKey).toBe('_rowId');
    expect(first.rows).toEqual([{ ...rows[0], id: '9223372036854775807', _rowId: '0' }]);
    const next = await result('workQuery', { ...query, doryPage: { cursor: first.page?.nextCursor, version: first.version } });
    expect(next.rows[0].notes).toEqual(rows[1].notes);
    expect(next.rows[1]).toEqual({ ...rows[2], id: '5001', _rowId: '2' });
});
