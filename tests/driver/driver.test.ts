import { mkdir, mkdtemp, readdir, rm, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, test } from 'vitest';
import { createFixture } from '../../fixtures/create.mjs';
import { open, hello, test as probe } from '../../driver/src';
import { PAGE_BYTES, preview } from '../../driver/src/preview';
import manifest from '../../dory.manifest.json';

test('driver capabilities match the installed manifest', () => {
    const { capabilities, methods } = manifest.driver;
    expect(hello()).toEqual({ protocolVersion: 1, capabilities, methods });
    expect(manifest.workspace.views.map((view) => view.id)).toEqual(['datasets', 'versions', 'sql', 'explorer']);
    expect(manifest.workspace.mode).toBe('composed');
});
test('rejects missing, remote and symlink-only paths without creating a database', async ({ onTestFinished }) => {
    const directory = await mkdtemp(join(tmpdir(), 'directory-'));
    onTestFinished(() => rm(directory, { recursive: true, force: true }));
    await expect(probe({ directory: join(directory, 'missing') })).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(open({ directory: 's3://remote' })).rejects.toThrow('absolute local');
    await expect(open({ directory })).rejects.toThrow('INVALID_DIRECTORY');
    expect(await readdir(directory)).toEqual([]);
    const fixture = await createFixture(directory, 'sample', 100);
    await mkdir(join(directory, 'fake.lance'));
    await symlink(join(fixture, 'products.lance'), join(directory, 'example.lance'));
    await expect(probe({ directory })).rejects.toThrow('INVALID_DIRECTORY');
});

test('independent snapshots enforce projection, offset, row and cancellation limits', async ({ onTestFinished }) => {
    const root = await mkdtemp(join(tmpdir(), 'studio-'));
    onTestFinished(() => rm(root, { recursive: true, force: true }));
    const a = { directory: await createFixture(root, 'a', 0) };
    const b = { directory: await createFixture(root, 'b', 1000) };
    const before = await readdir(root, { recursive: true });
    const [one, two] = await Promise.all([open(a), open(b)]);
    try {
        const table = 'products';
        expect(await one.listTables({})).toEqual(['categories', 'products']);
        const versions = () => one.invoke({ method: 'listVersions', args: { table } });
        const first = await versions();
        await probe(a);
        const page = await one.scan({ table, limit: 3 });
        expect(page.rows[0].thumbnail).toMatch(/^data:image\/png;base64,/);
        expect(page.rows[1].thumbnail).toBeNull();
        expect(page.rows[2].thumbnail).toEqual({ bytes: 13, mime: null });
        expect(page.rows[0].vector).toEqual([0, 0, 1]);
        expect(Buffer.byteLength(JSON.stringify(page))).toBeLessThan(PAGE_BYTES);
        for (const offset of [0, 50, 100]) {
            const [p, q] = await Promise.all([one, two].map((session) => session.scan({ table, offset, columns: ['id'] })));
            expect(q.rows).toEqual(p.rows.map((row) => ({ id: Number(row.id) + 1000 })));
        }
        const related = (args: Record<string, unknown>) => one.invoke({ method: 'searchSimilar', args: { table, ...args } });
        expect(await related({ offset: 0 })).toEqual(await related({ recordId: 1 }));
        await expect(related({ table: 'categories', offset: 0 })).rejects.toThrow('vector column');
        await expect(related({ recordId: 800 })).rejects.toThrow('usable vector');
        await expect(related({ offset: -1 })).rejects.toThrow('Invalid query range');
        await expect(one.invoke({ method: 'restore', args: { table } })).rejects.toThrow('FORBIDDEN');
        await expect(one.scan({ table: '../outside' })).rejects.toThrow('Unknown table');
        await expect(one.scan({ table, limit: 201 })).rejects.toThrow('INVALID_REQUEST');
        await expect(one.scan({ table, columns: ['id', 'id'] })).rejects.toThrow('INVALID_REQUEST');
        await expect(one.scan({ table, columns: ['missing'] })).rejects.toThrow('projection');
        await expect(one.scan({ table }, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
        await expect(open(a, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
        expect(await versions()).toEqual(first);
        expect(await readdir(root, { recursive: true })).toEqual(before);
        await one.close();
        await expect(one.scan({ table })).rejects.toThrow('SESSION_CLOSED');
        expect((await two.scan({ table, columns: ['id'], limit: 1 })).rows).toEqual([{ id: 1001 }]);
    } finally {
        await Promise.all([one.close(), two.close()]);
    }
});

test('large images and vectors are placeholders until requested', () => {
    const bytes = Buffer.alloc(160000);
    bytes.set(Buffer.from('89504e470d0a1a0a', 'hex'));
    expect(preview(bytes)).toEqual({ bytes: bytes.length, mime: 'image/png' });
    expect(preview(bytes, true)).toMatch(/^data:image\/png;base64,/);
    expect(preview(Buffer.from('<svg/>'))).toEqual({ bytes: 6, mime: null });
    expect(preview(Array(1024).fill(1))).toEqual({ length: 1024 });
    expect(preview(2n ** 60n)).toBe('1152921504606846976');
});

test('Driver appends a validated local row without changing a pinned Studio snapshot', async ({ onTestFinished }) => {
    const root = await mkdtemp(join(tmpdir(), 'studio-append-'));
    onTestFinished(() => rm(root, { recursive: true, force: true }));
    const directory = await createFixture(root, 'sample', 0);
    const studio = await open({ directory });
    const method = 'insert';
    const table = 'products';
    const row = { id: 124, name: 'New product', thumbnail: null, vector: [1, 2, 3] };
    const args = { table, version: 2, values: row };
    const insert = (input: Record<string, unknown>, signal?: AbortSignal) => Reflect.apply(studio.insert, studio, [input, signal]);
    try {
        expect(studio.capabilities().capabilities).toContain('data.insert');
        expect((await studio.scan({ table, limit: 1 })).total).toBe(123);
        await expect(studio.invoke({ method, args })).rejects.toThrow('FORBIDDEN');
        await expect(studio.invoke({ method, args: { ...args, workWrite: true } })).rejects.toThrow('FORBIDDEN');
        await expect(insert(args, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
        await expect(insert({ ...args, table: '../other' })).rejects.toThrow('Unknown table');
        await expect(insert({ ...args, mode: 'overwrite' })).rejects.toThrow('INVALID_REQUEST');
        await expect(insert({ ...args, version: 1 })).rejects.toThrow('SNAPSHOT_UNAVAILABLE');
        for (const invalid of [
            [row],
            { id: 1 },
            { ...row, extra: true },
            { ...row, name: null },
            { ...row, id: 2 ** 31 },
            { ...row, vector: [1, 2] },
            { ...row, vector: [0, 1e79, 0] },
            { ...row, name: 'x'.repeat(16384) },
        ])
            await expect(insert({ ...args, values: invalid })).rejects.toThrow('INVALID');
        expect(await insert(args)).toEqual({ affected: 1 });
        expect(await studio.query({ table, filter: { id: 124 }, limit: 1 })).toMatchObject({
            version: 3,
            total: 124,
            rows: [{ values: row }],
            hasMore: false,
        });
        expect(await studio.query({ table, version: 2, filter: { id: 124 }, limit: 1 })).toMatchObject({
            version: 2,
            total: 123,
            rows: [],
        });
        await expect(insert(args)).rejects.toThrow('SNAPSHOT_UNAVAILABLE');
        expect((await studio.scan({ table, limit: 1 })).total).toBe(123);
    } finally {
        await studio.close();
    }
    const latest = await open({ directory });
    try {
        expect(await latest.scan({ table, offset: 123 })).toMatchObject({ total: 124, rows: [row] });
    } finally {
        await latest.close();
    }
});

test('Driver updates and deletes exactly the inspected row ID at the latest version', async ({ onTestFinished }) => {
    const root = await mkdtemp(join(tmpdir(), 'studio-modify-'));
    onTestFinished(() => rm(root, { recursive: true, force: true }));
    const directory = await createFixture(root, 'sample', 0);
    const studio = await open({ directory });
    const table = 'products';
    const query = async (version: number, id: number) => {
        const args = {
            table,
            version,
            columns: ['id', 'name'],
            filter: [{ column: 'id', op: 'eq', value: String(id) }],
            offset: 0,
            limit: 2,
        };
        const page = (await studio.invoke({ method: 'queryRows', args })) as {
            rows: { rowId: string; row: { id: number; name: string } }[];
        };
        return page.rows;
    };
    const change = (method: 'update' | 'delete', args: Record<string, unknown>, signal?: AbortSignal) =>
        Reflect.apply(studio[method], studio, [args, signal]);
    const update = 'update';
    const remove = 'delete';
    const versions = () => studio.invoke({ method: 'listVersions', args: { table } });
    try {
        expect((await studio.scan({ table, limit: 1 })).total).toBe(123);
        const [{ rowId }] = await query(2, 101);
        expect(rowId).not.toBe('101');
        const target = { table, version: 2, id: rowId };
        const patch = { name: "Joe's product", vector: [3, 2, 1] };
        for (const method of [update, remove] as const) {
            await expect(studio.invoke({ method, args: { ...target, workWrite: true } })).rejects.toThrow('FORBIDDEN');
            await expect(change(method, target, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
        }
        for (const rowId of ['0 OR TRUE', -1, 1, '00', '18446744073709551616']) {
            await expect(change(remove, { ...target, id: rowId })).rejects.toThrow('Invalid row ID');
        }
        for (const bad of [{}, { missing: 123 }, { vector: [2.5] }, { name: null }, { name: 'x'.repeat(16384) }, { id: 'id+1' }]) {
            await expect(change(update, { ...target, values: bad })).rejects.toThrow('INVALID');
        }
        await expect(change(remove, { ...target, id: '2147483647' })).rejects.toThrow('RECORD_UNAVAILABLE');
        await expect(change(remove, { ...target, where: 'TRUE' })).rejects.toThrow('INVALID_REQUEST');
        await expect(change(update, { ...target, version: 1, values: patch })).rejects.toThrow('SNAPSHOT_UNAVAILABLE');
        const writes = await Promise.allSettled([change(update, { ...target, values: patch }), change(remove, target)]);
        expect(writes[0]).toEqual({ status: 'fulfilled', value: { affected: 1 } });
        expect(await studio.query({ table, filter: { id: 101 }, limit: 1 })).toMatchObject({ version: 3, rows: [{ values: patch }] });
        expect(await studio.query({ ...target, limit: 1 })).toMatchObject({
            version: 2,
            rows: [{ id: rowId, values: { name: 'Product 101' } }],
        });
        expect(writes[1].status).toBe('rejected');
        expect((await query(2, 101))[0].row.name).toBe('Product 101');
        expect(await versions()).toContainEqual(expect.objectContaining({ version: 3 }));
        const [changed] = await query(3, 101);
        expect(changed.row.name).toBe(patch.name);
        await expect(change(remove, target)).rejects.toThrow('SNAPSHOT_UNAVAILABLE');
        expect(await change(remove, { table, version: 3, id: changed.rowId })).toEqual({ affected: 1 });
        await expect(change(remove, { table, version: 3, id: changed.rowId })).rejects.toThrow('SNAPSHOT_UNAVAILABLE');
        expect(await versions()).toContainEqual(expect.objectContaining({ version: 4 }));
        expect(await studio.query({ table, filter: { id: 101 }, limit: 1 })).toMatchObject({ version: 4, rows: [] });
        expect(await query(4, 101)).toEqual([]);
        expect((await query(4, 102))[0].row.name).toBe('Product 102');
        expect((await studio.scan({ table, limit: 1 })).total).toBe(123);
    } finally {
        await studio.close();
    }
    const latest = await open({ directory });
    try {
        expect((await latest.scan({ table, limit: 1 })).total).toBe(122);
    } finally {
        await latest.close();
    }
});
