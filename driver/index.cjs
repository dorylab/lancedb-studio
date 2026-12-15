const { lstat, readdir, realpath } = require('node:fs/promises');
const { isAbsolute, join, resolve } = require('node:path');
const lancedb = require('@lancedb/lancedb');
const { listVersions, searchSimilar } = require('./methods.cjs');
const { scan, byteLength, PAGE_BYTES } = require('./preview.cjs');

function capabilities() {
    return { capabilities: ['catalog.list', 'schema.read', 'data.scan'], methods: ['searchSimilar', 'listVersions'] };
}

function hello() {
    return { protocolVersion: 1, ...capabilities() };
}

async function existingTables(directory, signal) {
    // LanceDB can initialize paths on connect. Never hand it a missing or unrelated directory.
    const entries = await readdir(directory, { withFileTypes: true });
    const names = new Set();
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

async function openSnapshot(db, name) {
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

function connection(db, names) {
    const snapshots = new Map();
    let closed = false;

    function check(signal) {
        signal?.throwIfAborted();
        if (closed) throw new Error('Connection closed');
    }

    async function read(name, signal, operation) {
        check(signal);
        if (!names.includes(name)) throw new Error('Unknown table');
        if (!snapshots.has(name)) {
            const opening = openSnapshot(db, name);
            snapshots.set(name, opening);
            opening.catch(() => snapshots.delete(name));
        }
        const snapshot = await snapshots.get(name);
        check(signal);
        const result = await operation(snapshot);
        check(signal);
        return result;
    }

    return {
        capabilities,
        listTables(_, signal) {
            check(signal);
            return [...names];
        },
        describeTable({ table }, signal) {
            return read(table, signal, ({ fields }) =>
                fields.map((field) => ({
                    name: field.name,
                    type: String(field.type),
                    nullable: field.nullable,
                })),
            );
        },
        scan(request, signal) {
            return read(request.table, signal, (snapshot) => scan(snapshot, request, signal));
        },
        async invoke({ method, args }, signal) {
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
    };
}

async function open({ directory }, signal) {
    signal?.throwIfAborted();
    if (typeof directory !== 'string' || !isAbsolute(directory)) throw new Error('Expected an absolute local directory');
    const path = await realpath(directory);
    const allowed = await existingTables(path, signal);
    signal?.throwIfAborted();
    const db = await lancedb.connect(path);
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

async function test(config, signal) {
    const session = await open(config, signal);
    try {
        const [table] = session.listTables({}, signal);
        await session.describeTable({ table }, signal);
    } finally {
        await session.close();
    }
}

async function probe(directory) {
    const session = await open({ directory: resolve(directory) });
    try {
        const tables = session.listTables({});
        const table = 'products';
        const { rows } = await session.scan({ table, columns: ['id', 'name'] });
        const versions = await session.invoke({ method: 'listVersions', args: { table } });
        return { tables, rows, versions: versions.map((item) => item.version) };
    } finally {
        await session.close();
    }
}

module.exports = { hello, test, open, probe };
