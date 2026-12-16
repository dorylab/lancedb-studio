const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, mkdir, readdir, rm, symlink, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { createFixture } = require('../fixtures/create.cjs');
const manifest = require('../dory.manifest.json');
const driver = require('./index.cjs');
const { preview, PAGE_BYTES } = require('./preview.cjs');

async function temp(t) {
    const root = await mkdtemp(join(tmpdir(), 'studio-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    return root;
}

const table = 'products';

test('Driver v1 advertises only the signed manifest features', () => {
    const { capabilities, methods } = manifest.driver;
    assert.deepEqual(driver.hello(), { protocolVersion: 1, capabilities, methods });
    assert.equal(manifest.apiVersion, 1);
    assert.equal(manifest.type, 'datasource');
    assert.equal(manifest.driver.entry, 'driver/index.cjs');
});

test('Dory owns workspace navigation and offers Explorer after the two Studio pages', () => {
    assert.equal(manifest.version, require('../package.json').version);
    assert.equal(manifest.workspace.mode, 'composed');
    assert.equal(manifest.workspace.defaultView, 'datasets');
    assert.deepEqual(
        manifest.workspace.views.map(({ titleI18n, ...route }) => route),
        [
            { id: 'datasets', title: 'Datasets', path: '/datasets/' },
            { id: 'versions', title: 'Versions', path: '/versions/' },
            { id: 'explorer', builtin: 'dory.explorer' },
        ],
    );
});

test('test rejects absent, unrelated and symlink-only databases without creating anything', async (t) => {
    const root = await temp(t);
    await assert.rejects(driver.test({ directory: join(root, 'missing') }), { code: 'ENOENT' });
    await assert.rejects(driver.test({ directory: root }), /INVALID_DIRECTORY/);
    assert.deepEqual(await readdir(root), []);
    await mkdir(join(root, 'fake.lance'));
    await writeFile(join(root, 'unrelated'), 'not a table');
    const source = await createFixture(root, 'source', 100);
    await symlink(join(source, 'products.lance'), join(root, 'broken.lance'));
    const before = await readdir(root, { recursive: true });
    await assert.rejects(driver.test({ directory: root }), /INVALID_DIRECTORY/);
    assert.deepEqual(await readdir(root, { recursive: true }), before);
    await assert.rejects(driver.open({ directory: 's3://remote' }), /absolute local/);
});

test('independent sessions page, project and search pinned data without changing versions', async (t) => {
    const root = await temp(t);
    const a = { directory: await createFixture(root, 'a', 0) };
    const b = { directory: await createFixture(root, 'b', 1000) };
    const before = await readdir(root, { recursive: true });
    await driver.test(a);
    const one = await driver.open(a);
    const two = await driver.open(b);
    t.after(() => Promise.all([one.close(), two.close()]));
    assert.deepEqual(one.capabilities().capabilities, manifest.driver.capabilities);
    assert.deepEqual(one.listTables({}), ['categories', 'products']);
    assert.deepEqual(
        (await one.describeTable({ table })).map((column) => column.name),
        ['id', 'name', 'thumbnail', 'vector'],
    );
    const versions = () => one.invoke({ method: 'listVersions', args: { table } });
    const initial = await versions();
    assert.deepEqual(
        initial.map((version) => version.version),
        [1, 2],
    );

    const ids = [];
    let offset = 0;
    for (const expected of [50, 50, 23]) {
        const [aPage, bPage] = await Promise.all([one, two].map((c) => c.scan({ table, offset, columns: ['id'] })));
        assert.equal(aPage.rows.length, expected);
        assert.equal(aPage.total, 123);
        assert.equal(aPage.hasMore, expected === 50);
        assert.deepEqual(
            aPage.rows.map((row) => row.id + 1000),
            bPage.rows.map((row) => row.id),
        );
        assert.deepEqual(Object.keys(aPage.rows[0]), ['id']);
        ids.push(...aPage.rows.map((row) => row.id));
        offset = aPage.nextOffset;
    }
    assert.deepEqual(
        ids,
        Array.from({ length: 123 }, (_, i) => i + 1),
    );
    const page = await one.scan({ table, limit: 3 });
    assert.match(page.rows[0].thumbnail, /^data:image\/png;base64,/);
    assert.equal(page.rows[1].thumbnail, null);
    assert.deepEqual(page.rows[2].thumbnail, { bytes: 13, mime: null });
    assert.deepEqual(page.rows[0].vector, [0, 0, 1]);
    assert.ok(Buffer.byteLength(JSON.stringify(page)) < PAGE_BYTES);
    const search = (args) => one.invoke({ method: 'searchSimilar', args });
    const hits = await search({ table, recordId: 1 });
    assert.deepEqual(
        hits.map((hit) => hit.row.id),
        [2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    );
    assert.deepEqual(
        hits.map((hit) => hit.distance),
        [1, 4, 9, 16, 25, 36, 49, 64, 81, 100],
    );
    assert.deepEqual(hits, await search({ table, offset: 0 }));
    await assert.rejects(search({ table: 'categories', offset: 0 }), /vector column/);
    await assert.rejects(search({ table, recordId: 800 }), /usable vector/);
    await assert.rejects(search({ table, offset: -1 }), /range/);
    await assert.rejects(one.invoke({ method: 'restore', args: { table } }), /Unsupported/);
    await assert.rejects(one.scan({ table: '../outside' }), /Unknown table/);
    await assert.rejects(one.scan({ table, limit: 201 }), /range/);
    await assert.rejects(one.scan({ table, columns: ['id', 'id'] }), /projection/);
    await assert.rejects(one.scan({ table, columns: ['unavailable'] }), /projection/);
    await assert.rejects(one.scan({ table }, AbortSignal.abort()), { name: 'AbortError' });
    await assert.rejects(driver.open(a, AbortSignal.abort()), { name: 'AbortError' });
    assert.deepEqual(await versions(), initial);
    assert.deepEqual(await readdir(root, { recursive: true }), before);
    await one.close();
    await assert.rejects(one.scan({ table }), /closed/);
    assert.deepEqual((await two.scan({ table, columns: ['id'], limit: 1 })).rows, [{ id: 1001 }]);
});

test('large binaries and vectors require a projected detail read and never load external images', () => {
    const bytes = Buffer.alloc(160000);
    bytes.set(Buffer.from('89504e470d0a1a0a', 'hex'));
    assert.deepEqual(preview(bytes), { bytes: bytes.length, mime: 'image/png' });
    assert.match(preview(bytes, true), /^data:image\/png;base64,/);
    assert.deepEqual(preview(Buffer.from('<svg/>')), { bytes: 6, mime: null });
    assert.deepEqual(preview(Array(1024).fill(1)), { length: 1024 });
    assert.equal(preview(2n ** 60n), '1152921504606846976');
});
