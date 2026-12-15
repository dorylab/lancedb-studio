const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, rm, stat } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { createFixture } = require('../fixtures/create.cjs');
const { probe } = require('./index.cjs');

test('reads an existing local database without creating missing directories', async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'studio-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const missing = join(root, 'missing');
    await assert.rejects(probe(missing), { code: 'ENOENT' });
    await assert.rejects(stat(missing), { code: 'ENOENT' });
    const directory = await createFixture(root, 'A', 0);
    const result = await probe(directory);
    assert.deepEqual(result.tables, ['categories', 'products']);
    assert.equal(result.rows.length, 50);
    assert.deepEqual(result.rows[0], { id: 1, name: 'Product 001' });
    assert.deepEqual(result.versions, [1, 2]);
    assert.deepEqual(await probe(directory), result);
});
