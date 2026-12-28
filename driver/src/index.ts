import { lstat, readdir, realpath } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { connect, type Connection } from '@lancedb/lancedb';
import type { AppDriver, DriverConnection, DriverInvocationContext, Features } from '@getdory/app-protocol';
import { changeRow, verifyChange, workWrites, workVerifiers } from './writes';
import { analyzeRows, closeAnalysis } from './analysis';
import { snapshotSqlPage } from './sql';
import { connectObjectStore, type StorageConfig } from './storage';
import { describeSnapshot, inspectHistory } from './snapshots';
import { queryRows, readRow, readRerankFields } from './rows';
import { searchRows } from './search';
import { listVersions, searchSimilar } from './methods';
import { scan, integer, byteLength, PAGE_BYTES, type Snapshot, type ScanRequest } from './preview';

function capabilities(local: boolean): Features {
    return {
        capabilities: ['catalog.list', 'schema.read', 'data.scan', 'sql.query'],
        methods: [
            'searchSimilar',
            'listVersions',
            'describeSnapshot',
            'queryRows',
            'readRow',
            'searchRows',
            'analyzeRows',
            'snapshotSqlPage',
            'exportRows',
            'objectStorage',
            'readRerankFields',
            ...(local ? [...workWrites, ...workVerifiers] : []),
        ],
    };
}

export function hello() {
    return { protocolVersion: 1 as const, ...capabilities(true) };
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

async function openSnapshot(db: Connection, name: string, requested?: number): Promise<Snapshot> {
    const table = await db.openTable(name, [], { version: requested });
    try {
        // Pin each table on its first read. Offsets, projections and vector lookups share one snapshot.
        const version = await table.version();
        if (requested === undefined) await table.checkout(version);
        else if (version !== requested) throw Error('SNAPSHOT_UNAVAILABLE');
        const fields = (await table.schema()).fields;
        return { table, version, fields, total: await table.countRows() };
    } catch (error) {
        table.close();
        throw error;
    }
}

function release(snapshot: Snapshot) {
    closeAnalysis(snapshot);
    snapshot.table.close();
}

function connection(db: Connection, names: string[], directory?: string) {
    // The Explorer stays on its initial snapshot. Studio clients always pass a
    // numeric version so another tab changing versions cannot move their rows.
    const snapshots = new Map<string, { open: Promise<Snapshot>; readers: number }>();
    const explorerVersions = new Map<string, number>();
    let closed = false;

    function check(signal?: AbortSignal) {
        signal?.throwIfAborted();
        if (closed) throw new Error('Connection closed');
    }

    async function read<T>(
        name: string,
        signal: AbortSignal | undefined,
        operation: (snapshot: Snapshot) => Promise<T> | T,
        version?: number,
    ) {
        check(signal);
        if (!names.includes(name)) throw new Error('Unknown table');
        const key = JSON.stringify([name, version]);
        let entry = snapshots.get(key);
        if (!entry) {
            const open = openSnapshot(db, name, version ?? explorerVersions.get(name));
            entry = { open, readers: 0 };
            open.catch(() => snapshots.delete(key));
        }
        snapshots.delete(key);
        snapshots.set(key, entry);
        entry.readers++;
        try {
            const snapshot = await entry.open;
            check(signal);
            if (version === undefined) explorerVersions.set(name, snapshot.version);
            const result = await operation(snapshot);
            check(signal);
            return result;
        } finally {
            entry.readers--;
            if (!closed && snapshots.size > 32) {
                for (const [id, other] of snapshots) {
                    if (other.readers || key === id) continue;
                    snapshots.delete(id);
                    void other.open.then(release, () => {});
                    if (snapshots.size <= 32) break;
                }
            }
        }
    }

    return {
        capabilities: () => capabilities(!!directory),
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
        async invoke(
            { method, args }: { method: string; args: Record<string, unknown> },
            signal?: AbortSignal,
            context?: DriverInvocationContext,
        ) {
            if (typeof args.table !== 'string') throw new Error('Expected table');
            if (method === 'listVersions') return read(args.table, signal, listVersions);
            if (method === 'searchSimilar') return read(args.table, signal, (snapshot) => searchSimilar(snapshot, args, signal));
            const name = args.table;
            check(signal);
            if (!names.includes(name)) throw Error('Unknown table');
            if (workVerifiers.includes(method)) {
                if (!directory || context?.workWrite) throw Error('FORBIDDEN');
                const version = integer(args.version, 1, Number.MAX_SAFE_INTEGER);
                const history = await inspectHistory(db, name, {}, signal);
                if (history.latest !== version + 1) return { verdict: 'inconclusive' };
                return read(
                    name,
                    signal,
                    (before) => read(name, signal, (after) => verifyChange(method, args, before, after, signal), history.latest),
                    version,
                );
            }
            if (workWrites.includes(method)) {
                if (!directory || context?.workWrite !== true) throw Error('FORBIDDEN');
                return changeRow(db, directory, name, method, args, () => check(signal));
            }
            if (method === 'describeSnapshot') {
                const history = await inspectHistory(db, name, args, signal);
                return read(name, signal, (s) => describeSnapshot(s, history, signal), history.version);
            }
            if (method === 'snapshotSqlPage' && args.version === undefined)
                return read(name, signal, (s) => snapshotSqlPage(s, args, signal));
            const methods = {
                queryRows,
                exportRows: (snapshot: Snapshot, input: Record<string, unknown>, abort?: AbortSignal) =>
                    queryRows(snapshot, input, abort, true),
                readRow,
                searchRows,
                readRerankFields,
                analyzeRows,
                snapshotSqlPage,
            };
            if (!Object.hasOwn(methods, method)) throw Error('Unsupported method');
            const run = methods[method as keyof typeof methods];
            const version = integer(args.version, 1, Number.MAX_SAFE_INTEGER);
            return read<unknown>(name, signal, (s) => run(s, args, signal), version);
        },
        async close() {
            if (closed) return;
            closed = true;
            for (const opened of await Promise.allSettled(Array.from(snapshots.values(), (entry) => entry.open))) {
                if (opened.status === 'fulfilled') release(opened.value);
            }
            snapshots.clear();
            explorerVersions.clear();
            db.close();
        },
    } satisfies DriverConnection;
}

type Config = { directory: string; storage?: StorageConfig };
export async function open({ directory, storage }: Config, signal?: AbortSignal) {
    signal?.throwIfAborted();
    if (storage !== undefined) {
        const { db, names } = await connectObjectStore(storage, signal);
        return connection(db, names);
    }
    if (typeof directory !== 'string' || !isAbsolute(directory)) throw new Error('Expected an absolute local directory');
    const path = await realpath(directory);
    const allowed = await existingTables(path, signal);
    signal?.throwIfAborted();
    const db = await connect(path);
    try {
        const names = (await db.tableNames()).filter((name) => allowed.has(name));
        signal?.throwIfAborted();
        if (!names.length || byteLength(names) > PAGE_BYTES) throw new Error('INVALID_DIRECTORY');
        return connection(db, names, path);
    } catch (error) {
        db.close();
        throw error;
    }
}

export async function test(config: Config, signal?: AbortSignal) {
    const session = await open(config, signal);
    try {
        const [table] = session.listTables({}, signal);
        await session.describeTable({ table }, signal);
    } finally {
        await session.close();
    }
}

export default { hello, test, open } satisfies AppDriver;
