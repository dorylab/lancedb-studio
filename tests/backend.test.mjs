import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { compileBackend } from '@getdory/app-kit/testing.mjs';
import manifest from '../dory.manifest.json' with { type: 'json' };
import { createFixture } from '../fixtures/create.cjs';
import driver from '../driver/index.cjs';
import { testHost } from './host.mjs';

test('isolated backend pages all products, retrieves selected fields and enforces per-view driver grants', async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'studio-backend-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const connection = await driver.open({ directory: await createFixture(root, 'sample', 0) });
    t.after(() => connection.close());
    const bundle = await compileBackend(process.cwd(), manifest);
    const call = testHost(manifest, bundle, connection);
    const table = 'products';
    const invoke = (method, input = {}, view = 'datasets') => call({ method, input, stream: false }, view);
    assert.deepEqual(await invoke('listDatasets'), ['categories', 'products']);
    const ids = [];
    for (const size of [50, 50, 23]) {
        const page = await invoke('getDatasetPage', { table, offset: ids.length });
        assert.equal(page.rows.length, size);
        assert.equal(page.binary, 'thumbnail');
        assert.ok(page.vector);
        ids.push(...page.rows.map((row) => row.id));
        assert.equal(page.nextOffset, ids.length);
    }
    assert.deepEqual(
        ids,
        Array.from({ length: 123 }, (_, i) => i + 1),
    );
    const detail = await invoke('getRecordDetails', { table, offset: 0, columns: ['thumbnail'] });
    assert.deepEqual(Object.keys(detail), ['thumbnail']);
    assert.match(detail.thumbnail, /^data:image\/png;base64,/);
    const similar = await invoke('findSimilar', { table, offset: 0 });
    assert.deepEqual(
        similar.map((match) => match.row.id),
        [2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    );
    assert.deepEqual(
        similar.map((match) => match.distance),
        Array.from({ length: 10 }, (_, i) => (i + 1) ** 2),
    );
    assert.throws(() => invoke('getVersions', { table }), /FORBIDDEN/);
    assert.throws(
        () =>
            call({ method: 'findSimilar', input: { table, offset: 1 }, stream: false }, 'datasets', {
                capabilities: manifest.driver.capabilities,
                methods: [],
            }),
        /FORBIDDEN/,
    );
    assert.deepEqual(
        (await invoke('getVersions', { table }, 'versions')).map((v) => v.version),
        [2, 1],
    );
    await assert.rejects(invoke('getDatasetPage', { table, offset: -1 }), /INVALID_INPUT/);
});
