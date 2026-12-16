import { lstat, readdir, realpath } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { connect, type Connection } from '@lancedb/lancedb';
import type { AppDriver, DriverConnection, Features } from '@getdory/app-protocol';
import { listVersions, searchSimilar } from './methods';
import { scan, byteLength, PAGE_BYTES, type Snapshot, type ScanRequest } from './preview';

function capabilities(): Features {
    return { capabilities: ['catalog.list', 'schema.read', 'data.scan'], methods: ['searchSimilar', 'listVersions'] };
}

export function hello() {
    return { protocolVersion: 1 as const, ...capabilities() };
}

async function existingTables(directory: string, signal?: AbortSignal) {
    // LanceDB can initialize paths on connect. Never hand it a missing or unrelated directory.
    const entries = await readdir(directory, { withFileTypes: true });
    const names = new Set<string>();
    for (const entry of entries) {
        signal?.throwIfAborted();
        if (!entry.isDirectory() || !entry.name.endsWith('.lance')) continue;
        const versions = join(directory, entry.name, '_versions');
        const metadata = await lstat(versions).catch((error) => {
            if (error.code !== 'ENOENT') throw error;
        });
        if (!metadata?.isDirectory()) continue;
        const files = await readdir(versions, { withFileTypes: true });
        if (files.some((file) => file.isFile() && /^\d+\.manifest$/.test(file.name))) names.add(entry.name.slice(0, -6));
    }
    if (!names.size) throw new Error('INVALID_DIRECTORY');
    return names;
}

async function openSnapshot(db: Connection, name: string): Promise<Snapshot> {
    const table = await db.openTable(name);
    try {
        // Pin each table on its first read. Offsets, projections and vector lookups share one snapshot.
        await table.checkout(await table.version());
        const fields = (await table.schema()).fields;
        return { table, fields, total: await table.countRows() };
    } catch (error) {
        table.close();
        throw error;
    }
}

function connection(db: Connection, names: string[]) {
    const snapshots = new Map<string, Promise<Snapshot>>();
    let closed = false;

    function check(signal?: AbortSignal) {
        signal?.throwIfAborted();
        if (closed) throw new Error('Connection closed');
    }

    async function read<T>(name: string, signal: AbortSignal | undefined, operation: (snapshot: Snapshot) => Promise<T> | T) {
        check(signal);
        if (!names.includes(name)) throw new Error('Unknown table');
        let opening = snapshots.get(name);
        if (!opening) {
            opening = openSnapshot(db, name);
            snapshots.set(name, opening);
            opening.catch(() => snapshots.delete(name));
        }
        const snapshot = await opening;
        check(signal);
        const result = await operation(snapshot);
        check(signal);
        return result;
    }

    return {
        capabilities,
        listTables(_: Record<string, never>, signal?: AbortSignal) {
            check(signal);
            return [...names];
        },
        describeTable({ table }: { table: string }, signal?: AbortSignal) {
            return read(table, signal, ({ fields }) =>
                fields.map((field) => ({
                    name: field.name,
                    type: String(field.type),
                    nullable: field.nullable,
                })),
            );
        },
        scan(request: ScanRequest, signal?: AbortSignal) {
            return read(request.table, signal, (snapshot) => scan(snapshot, request, signal));
        },
        async invoke({ method, args }: { method: string; args: Record<string, unknown> }, signal?: AbortSignal) {
            if (typeof args.table !== 'string') throw new Error('Expected table');
            if (method === 'listVersions') return read(args.table, signal, listVersions);
            if (method === 'searchSimilar') return read(args.table, signal, (snapshot) => searchSimilar(snapshot, args, signal));
            throw new Error('Unsupported method');
        },
        async close() {
            if (closed) return;
            closed = true;
            for (const opened of await Promise.allSettled(snapshots.values())) {
                if (opened.status === 'fulfilled') opened.value.table.close();
            }
            snapshots.clear();
            db.close();
        },
    } satisfies DriverConnection;
}

export async function open({ directory }: { directory: string }, signal?: AbortSignal) {
    signal?.throwIfAborted();
    if (typeof directory !== 'string' || !isAbsolute(directory)) throw new Error('Expected an absolute local directory');
    const path = await realpath(directory);
    const allowed = await existingTables(path, signal);
    signal?.throwIfAborted();
    const db = await connect(path);
    try {
        const names = (await db.tableNames()).filter((name) => allowed.has(name));
        signal?.throwIfAborted();
        if (!names.length || byteLength(names) > PAGE_BYTES) throw new Error('INVALID_DIRECTORY');
        return connection(db, names);
    } catch (error) {
        db.close();
        throw error;
    }
}

export async function test(config: { directory: string }, signal?: AbortSignal) {
    const session = await open(config, signal);
    try {
        const [table] = session.listTables({}, signal);
        await session.describeTable({ table }, signal);
    } finally {
        await session.close();
    }
}

export default { hello, test, open } satisfies AppDriver;
