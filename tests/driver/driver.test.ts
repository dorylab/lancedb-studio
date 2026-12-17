import { mkdir, mkdtemp, readdir, rm, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, test } from 'vitest';
import { createFixture } from '../../fixtures/create.mjs';
import { open, hello, test as probe } from '../../driver/src';
import { PAGE_BYTES, preview } from '../../driver/src/preview';
import manifest from '../../dory.manifest.json';

test('only approved read-only features are advertised', () => {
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
        expect(one.listTables({})).toEqual(['categories', 'products']);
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
        await expect(related({ offset: -1 })).rejects.toThrow('range');
        await expect(one.invoke({ method: 'restore', args: { table } })).rejects.toThrow('Unsupported');
        await expect(one.scan({ table: '../outside' })).rejects.toThrow('Unknown table');
        await expect(one.scan({ table, limit: 201 })).rejects.toThrow('range');
        await expect(one.scan({ table, columns: ['id', 'id'] })).rejects.toThrow('projection');
        await expect(one.scan({ table, columns: ['missing'] })).rejects.toThrow('projection');
        await expect(one.scan({ table }, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
        await expect(open(a, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
        expect(await versions()).toEqual(first);
        expect(await readdir(root, { recursive: true })).toEqual(before);
        await one.close();
        await expect(one.scan({ table })).rejects.toThrow('closed');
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
