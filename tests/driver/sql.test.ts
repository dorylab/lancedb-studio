import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { createFixture } from '../../fixtures/create.mjs';
import { open } from '../../driver/src';

test('SQL projection exports only scalar columns on the requested snapshot', async ({ onTestFinished }) => {
    const root = await mkdtemp(join(tmpdir(), 'lance-sql-'));
    onTestFinished(() => rm(root, { recursive: true, force: true }));
    const session = await open({ directory: await createFixture(root, 'data', 0) });
    try {
        const read = (args: Record<string, unknown>) => session.invoke({ method: 'snapshotSqlPage', args: { table: 'products', ...args } });
        await expect(read({ offset: 99, version: 1 })).resolves.toEqual({
            columns: [
                { name: 'id', type: 'BIGINT' },
                { name: 'name', type: 'VARCHAR' },
            ],
            version: 1,
            total: 100,
            rows: [[100, 'Product 100']],
        });
        await expect(read({ offset: 122 })).resolves.toMatchObject({ total: 123, version: 2, rows: [[123, 'Product 123']] });
        await expect(read({ offset: 122, version: 1 })).rejects.toThrow();
        await expect(
            session.invoke({ method: 'querySnapshotSql', args: { table: 'products', version: 1, sql: 'SELECT 1' } }),
        ).rejects.toThrow();
    } finally {
        await session.close();
    }
});
