import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test, expect } from 'vitest';
import { resolveProjectManifest } from '@getdory/app-protocol';
import { compileBackend, runBackend } from '@getdory/app-kit/testing';
import type { BackendMethods } from '@dory/generated';
import { createFixture } from '../../fixtures/create.mjs';
import { open } from '../../driver/src';
import source from '../../dory.manifest.json';

async function fixture({ onTestFinished }: { onTestFinished: (fn: () => Promise<void>) => void }) {
    const root = await mkdtemp(join(tmpdir(), 'studio-backend-'));
    const connection = await open({ directory: await createFixture(root, 'sample', 0) });
    onTestFinished(async () => {
        await connection.close();
        await rm(root, { recursive: true, force: true });
    });
    const manifest = resolveProjectManifest(source);
    const bundle = await compileBackend(process.cwd(), manifest);
    if (!bundle) throw Error('Missing Backend');
    const storage = new Map<string, unknown>();
    const invoke = <K extends keyof BackendMethods>(
        method: K,
        input: BackendMethods[K]['input'],
        viewId = 'datasets',
        methods = source.driver.methods,
    ) =>
        runBackend({
            manifest,
            bundle,
            connection: { id: 'sample', name: 'Sample', driverId: 'lancedb' },
            features: { ...connection.capabilities(), methods },
            call: { method, input, viewId, stream: false },
            operation: async (name, args, signal) => {
                if (name === 'ai.listModels')
                    return [
                        {
                            id: 'word',
                            revision: '1',
                            name: 'Local',
                            model: 'words',
                            provider: 'Fixture',
                            purpose: 'embedding',
                            isDefault: true,
                        },
                    ];
                if (name === 'ai.embed') return [0, 0, 1];
                if (name === 'ai.rerank') return [{ index: 0, score: 0.55 }];
                if (name === 'kv.list') return [...storage.keys()].filter((k) => k.startsWith(String(args[0])));
                if (name === 'kv.get') return storage.get(String(args[0])) ?? null;
                if (name === 'kv.set') {
                    storage.set(String(args[0]), args[1]);
                    return null;
                }
                if (name === 'kv.delete') {
                    storage.delete(String(args[0]));
                    return null;
                }
                if (name === 'catalog.listTables') return connection.listTables({}, signal);
                if (name === 'catalog.describeTable') return connection.describeTable({ table: String(args[0]) }, signal);
                if (name === 'data.scan') return connection.scan(args[0] as Parameters<typeof connection.scan>[0], signal);
                if (name === 'driver.invoke')
                    return connection.invoke({ method: String(args[0]), args: args[1] as Record<string, unknown> }, signal);
                throw Error('FORBIDDEN');
            },
        }) as Promise<BackendMethods[K]['output']>;
    return { invoke, storage };
}

const table = 'products';
test('QuickJS reads 123 products, related rows and history through a restricted driver', async (context) => {
    const { invoke, storage } = await fixture(context);
    expect(await invoke('listDatasets', {})).toEqual(['categories', 'products']);
    const ids: unknown[] = [];
    for (const size of [50, 50, 23]) {
        const page = await invoke('getDatasetPage', { table, offset: ids.length });
        expect(page.rows).toHaveLength(size);
        expect(page.binary).toBe('thumbnail');
        expect(page.vector).toBe('vector');
        ids.push(...page.rows.map((row) => row.id));
        expect(page.nextOffset).toBe(ids.length);
    }
    expect(ids).toEqual(Array.from({ length: 123 }, (_, i) => i + 1));
    const detail = await invoke('getRecordDetails', { table, offset: 0, columns: ['thumbnail'] });
    expect(Object.keys(detail)).toEqual(['thumbnail']);
    expect(detail.thumbnail).toMatch(/^data:image\/png;base64,/);
    const related = await invoke('findSimilar', { table, offset: 0 });
    expect(related.map((hit) => hit.row.id)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(related.map((hit) => hit.distance)).toEqual(Array.from({ length: 10 }, (_, i) => (i + 1) ** 2));
    await expect(invoke('getVersions', { table })).rejects.toThrow('FORBIDDEN');
    await expect(invoke('findSimilar', { table, offset: 1 }, 'datasets', [])).rejects.toThrow('FORBIDDEN');
    expect((await invoke('getVersions', { table }, 'versions')).map((v) => v.version)).toEqual([2, 1]);
    await expect(invoke('getDatasetPage', { table, offset: -1 })).rejects.toThrow('INVALID_INPUT');
    const before = await invoke('describeSnapshot', { table, version: 1 }, 'versions');
    expect(before.total).toBe(100);
    const input = { table, version: 2, columns: ['id', 'vector'], offset: 0, limit: 2 };
    const page = await invoke('queryRows', { ...input, filter: [{ column: 'id', op: 'gt', value: '100' }] });
    expect(page.rows[0].row.id).toBe(101);
    const rowId = page.rows[0].rowId;
    expect((await invoke('readRow', { table, version: 2, rowId, columns: ['id'] })).id).toBe(101);
    const search: BackendMethods['searchRows']['input'] = {
        table,
        version: 2,
        columns: ['id'],
        mode: 'vector',
        metric: 'l2',
        rowId,
        vectorColumn: 'vector',
        limit: 20,
    };
    const replay = { id: '00000000-0000-4000-8000-000000000000' };
    expect(await invoke('getReplay', replay)).toBeNull();
    storage.set('studio.replay.v1.' + replay.id, search);
    expect(await invoke('getReplay', replay)).toEqual(search);
    await expect(invoke('getReplay', { id: 'x'.repeat(36) })).rejects.toThrow();
    const entry = { table, version: 2, name: 'Report', sql: 'SELECT id FROM products', sources: [{ table: 'categories', version: 1 }] };
    expect(await invoke('writeSqlLibrary', { entry, remove: false })).toEqual([entry]);
    expect(await invoke('readSqlLibrary', { table, version: 1 })).toEqual([]);
    expect(await invoke('readSqlLibrary', { table, version: 2 })).toEqual([entry]);
    expect(await invoke('writeSqlLibrary', { entry, remove: true })).toEqual([]);
    const hits = await invoke('searchRows', search);
    expect(hits.rows).toHaveLength(20);
    expect(hits.rows.every((hit) => hit.rowId !== rowId)).toBe(true);
    await expect(invoke('queryRows', input, 'datasets', ['searchRows'])).rejects.toThrow('FORBIDDEN');
    await expect(invoke('searchRows', { ...search, limit: 201 })).rejects.toThrow('INVALID_INPUT');
    const item: BackendMethods['saveItem']['input']['item'] = { table, version: 2, id: 'saved-1', name: '样本', kind: 'search', search };
    await invoke('saveItem', { item });
    await invoke('saveItem', { item: { table, version: 2, id: 'saved-2', name: 'Review', kind: 'selection', rowIds: [rowId] } });
    expect((await invoke('listSaved', { table }, 'versions'))[0]).toEqual(item);
    expect(await invoke('listSaved', { table: 'categories' })).toEqual([]);
    await invoke('deleteItem', { id: item.id });
    expect(await invoke('listSaved', { table })).toHaveLength(1);
}, 30_000);

test('QuickJS runs native models and stores only a versioned experiment recipe', async (context) => {
    const { invoke, storage } = await fixture(context);
    const rowId = '1';
    const search: BackendMethods['searchRows']['input'] = {
        table,
        version: 2,
        columns: ['id'],
        mode: 'vector',
        limit: 1,
        vectorColumn: 'vector',
        vector: [0, 0, 1],
    };
    const { revision, id: modelId } = (await invoke('listModels', {}))[0];
    const request = { table, version: 2, modelId, revision, text: 'hidden query text' };
    expect(await invoke('embedQuery', { ...request, column: 'vector' })).toEqual([0, 0, 1]);
    expect(await invoke('rerankRows', { ...request, fields: ['name'], rowIds: [rowId] })).toEqual([{ index: 0, score: 0.55 }]);
    const experiment: BackendMethods['saveItem']['input']['item'] = {
        id: 'compared',
        table,
        name: 'comparison',
        version: 2,
        kind: 'experiment',
        experiment: {
            schema: 1,
            baseline: 0,
            source: 'text',
            labels: { [rowId]: 2 },
            groups: [{ mode: 'vector', limit: 10, embedding: modelId, summary: { searchMs: 20 } }],
        },
    };
    await invoke('saveItem', { item: experiment });
    expect(await invoke('listSaved', { table })).toContainEqual(experiment);
    expect(JSON.stringify([...storage])).not.toContain(request.text);
    await expect(invoke('saveItem', { item: { ...experiment, search } })).rejects.toThrow();
    await expect(
        invoke('saveItem', { item: { ...experiment, kind: 'search', experiment: undefined, search: { ...search, generated: true } } }),
    ).rejects.toThrow();
}, 30_000);
