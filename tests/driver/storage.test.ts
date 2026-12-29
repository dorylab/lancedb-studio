import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { test, expect, vi } from 'vitest';
import { open } from '../../driver/src';
import * as storageDriver from '../../driver/src/storage';

const { connectObjectStore } = storageDriver;

test('remote bindings require a scoped bucket, endpoint and credentials', async () => {
    const config = {
        bucket: 'local-data',
        region: 'us-east-1',
        prefix: '../../other',
        accessKeyId: '',
        secretAccessKey: '',
        pathStyle: true,
    };
    await expect(connectObjectStore(config)).rejects.toThrow('Invalid storage');
    await expect(
        connectObjectStore({
            ...config,
            prefix: 'test',
            endpoint: 'http://untrusted.invalid/path',
            accessKeyId: randomUUID(),
            secretAccessKey: randomUUID(),
        }),
    ).rejects.toThrow('Invalid endpoint');
});

test('object storage downgrades capabilities before dispatching record mutations', async () => {
    const lance = createRequire(new URL('../../driver/package.json', import.meta.url))('@lancedb/lancedb');
    const db = await lance.connect('memory://');
    const images = await db.createTable('images', [{ caption: 'Product' }]);
    images.close();
    const mock = vi.spyOn(storageDriver, 'connectObjectStore').mockResolvedValueOnce({ db, names: ['images'] });
    try {
        const storage = {
            bucket: 'fixture',
            region: 'us-east-1',
            prefix: 'readonly',
            accessKeyId: '',
            secretAccessKey: '',
            pathStyle: true,
        };
        const connection = await open({ directory: '', storage });
        try {
            expect(connection.capabilities().capabilities).toEqual(['catalog.list', 'schema.read', 'data.scan', 'sql.query']);
            expect(await connection.listTables({})).toEqual(['images']);
            await expect(connection.invoke({ method: 'workCount', args: { table: 'images' } })).resolves.toMatchObject({
                scope: 'complete',
                rows: [{ count: 1 }],
            });
            await expect(
                connection.invoke({ method: 'workQuery', args: { table: 'images', columns: ['caption'] } }),
            ).resolves.toMatchObject({
                scope: 'complete',
                rows: [{ caption: 'Product' }],
            });
            await expect(connection.invoke({ method: 'workQuery', args: { table: 'images', action: 'delete' } })).rejects.toThrow();
            await expect(connection.insert({ table: 'images', id: '42', values: { id: 42 } })).rejects.toThrow('FORBIDDEN');
        } finally {
            await connection.close();
        }
    } finally {
        mock.mockRestore();
        if (db.isOpen()) db.close();
    }
});

test.skipIf(!process.env.STUDIO_MINIO_BINARY)(
    'read a scoped MinIO catalog and query a pinned snapshot',
    async ({ onTestFinished }) => {
        const temp = await mkdtemp(join(tmpdir(), 'studio-minio-'));
        const bucket = 'test-samples';
        await mkdir(join(temp, bucket));
        const server = createServer();
        server.listen(0, '127.0.0.1');
        await once(server, 'listening');
        const a = server.address();
        if (!a || typeof a === 'string') throw Error('port');
        const address = '127.0.0.1:' + a.port;
        await new Promise<void>((resolve) => server.close(() => resolve()));
        const endpoint = 'http://' + address;
        const accessKeyId = randomUUID().replaceAll('-', '').slice(0, 18),
            secretAccessKey = randomUUID(),
            region = 'us-east-1';
        const processHandle = spawn(process.env.STUDIO_MINIO_BINARY!, ['server', temp, '--address', address, '--quiet'], {
            stdio: 'ignore',
            env: {
                HOME: temp,
                MINIO_ROOT_USER: accessKeyId,
                MINIO_ROOT_PASSWORD: secretAccessKey,
                MINIO_BROWSER: 'off',
                MINIO_UPDATE: 'off',
            },
        });
        onTestFinished(async () => {
            if (processHandle.exitCode === null && processHandle.signalCode === null) {
                const end = once(processHandle, 'exit');
                processHandle.kill();
                await end;
            }
            await rm(temp, { recursive: true, force: true });
        });
        for (let i = 0; i < 120; i++) {
            if ((await fetch(endpoint + '/minio/health/ready').catch(() => null))?.ok) break;
            if (i === 119) throw Error('Local MinIO failed to start');
            await delay(120);
        }
        const storage = { bucket, prefix: 'demo', endpoint, accessKeyId, secretAccessKey, region, pathStyle: true };
        const db = createRequire(new URL('../../driver/package.json', import.meta.url))('@lancedb/lancedb');
        const writer = await db.connect('s3://' + bucket + '/demo', {
            storageOptions: {
                aws_endpoint: endpoint,
                aws_access_key_id: accessKeyId,
                aws_secret_access_key: secretAccessKey,
                aws_virtual_hosted_style_request: 'false',
                aws_region: region,
                allow_http: 'true',
            },
        });
        const t = await writer.createTable('images', [
            { id: 1, vector: [1, 0] },
            { id: 2, vector: [0.98, 0.02] },
        ]);
        t.close();
        writer.close();
        const connection = await open({ directory: '', storage });
        try {
            expect(await connection.listTables({})).toEqual(['images']);
            const info = (await connection.invoke({ method: 'describeSnapshot', args: { table: 'images' } })) as { version: number };
            const hits = (await connection.invoke({
                method: 'searchRows',
                args: {
                    table: 'images',
                    version: info.version,
                    rowId: '0',
                    mode: 'vector',
                    metric: 'l2',
                    columns: ['id'],
                    vectorColumn: 'vector',
                    limit: 1,
                },
            })) as { rows: { row: { id: number } }[] };
            expect(hits.rows[0].row.id).toBe(2);
            await expect(connection.invoke({ method: 'describeMetadata', args: { table: 'images' } })).resolves.toMatchObject({
                coverage: 'complete',
                origin: 'declared',
            });
            await expect(connection.invoke({ method: 'workQuery', args: { table: 'images', columns: ['id'] } })).resolves.toMatchObject({
                scope: 'complete',
                rows: [{ id: 1 }, { id: 2 }],
            });
            await expect(
                connection.invoke({
                    method: 'workSearch',
                    args: {
                        table: 'images',
                        version: info.version,
                        mode: 'vector',
                        metric: 'l2',
                        rowId: '0',
                        vectorColumn: 'vector',
                        columns: ['id'],
                        topK: 1,
                    },
                }),
            ).resolves.toMatchObject({ scope: 'topK', replayable: false, rows: [{ id: 2, rank: 1 }] });
            await expect(connection.delete({ table: 'images', id: '0', version: info.version })).rejects.toThrow('FORBIDDEN');
            await expect(connection.invoke({ method: 'workCount', args: { table: 'images' } })).resolves.toMatchObject({
                rows: [{ count: 2 }],
            });
            await expect(connection.scan({ table: '../other' })).rejects.toThrow('Unknown table');
        } finally {
            await connection.close();
        }
    },
    45000,
);
