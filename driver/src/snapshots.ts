import { isBlobField, type Connection } from '@lancedb/lancedb';
import { DataType, type Field } from 'apache-arrow';
import type { SnapshotInfo } from '../../shared/contract';
import { byteLength, integer, PAGE_BYTES, type Snapshot } from './preview';

export function describeField(field: Field): SnapshotInfo['fields'][number] {
    const { name, type, nullable } = field;
    const base = { name, type: String(type), nullable };
    if (isBlobField(field)) return { ...base, kind: 'blob' };
    if (DataType.isFixedSizeList(type) && DataType.isFloat(type.valueType)) return { ...base, kind: 'vector', dimensions: type.listSize };
    if (DataType.isBinary(type) || DataType.isLargeBinary(type) || DataType.isFixedSizeBinary(type)) return { ...base, kind: 'binary' };
    return { ...base, kind: type.children?.length ? 'nested' : 'scalar' };
}

// Resolve a moving reference just once, outside the pinned handle cache.
export async function inspectHistory(db: Connection, name: string, args: Record<string, unknown>, signal?: AbortSignal) {
    const current = await db.openTable(name);
    try {
        signal?.throwIfAborted();
        const latest = await current.version();
        const versions = (await current.listVersions())
            .map((entry) => ({
                version: Number(entry.version),
                timestamp: entry.timestamp.toISOString(),
                total: entry.metadata.total_rows ?? null,
            }))
            .sort((a, b) => b.version - a.version);
        signal?.throwIfAborted();
        const tags = Object.entries(await (await current.tags()).list()).map(([name, tag]) => ({ name, version: tag.version }));
        if (args.tag !== undefined && args.version !== undefined) throw Error('Ambiguous reference');
        const version =
            args.tag !== undefined
                ? tags.find((tag) => tag.name === args.tag)?.version
                : args.version === undefined
                  ? latest
                  : integer(args.version, 1, Number.MAX_SAFE_INTEGER);
        if (version === undefined || !versions.some((entry) => entry.version === version)) throw Error('SNAPSHOT_UNAVAILABLE');
        return { latest, version, tags, versions };
    } finally {
        current.close();
    }
}

// Never send arbitrary provider configuration from schema metadata to the UI.
export function embeddingModels(raw?: string) {
    const result = new Map<string, string>();
    if (!raw || raw.length > 65536) return result;
    try {
        const entries: unknown = JSON.parse(raw);
        if (Array.isArray(entries))
            for (const item of entries) {
                const column = item?.vectorColumn ?? item?.vector_column;
                const config = item?.model;
                const model = typeof config === 'string' ? config : (config?.model ?? config?.name ?? config?.model_name);
                if (typeof column === 'string' && typeof model === 'string' && /^[\w./:@-]{1,256}$/.test(model)) result.set(column, model);
            }
    } catch {
        // Third-party metadata may be absent or use another serialization.
    }
    return result;
}

export async function describeSnapshot(
    { fields, total, table }: Snapshot,
    history: Awaited<ReturnType<typeof inspectHistory>>,
    signal?: AbortSignal,
): Promise<SnapshotInfo> {
    const indexes: SnapshotInfo['indexes'] = [];
    for (const info of await table.listIndices()) {
        signal?.throwIfAborted();
        const stats = await table.indexStats(info.name);
        indexes.push({
            name: info.name,
            type: stats?.indexType ?? info.indexType,
            columns: info.columns,
            indexed: stats?.numIndexedRows ?? info.numIndexedRows,
            unindexed: stats?.numUnindexedRows ?? info.numUnindexedRows,
            metric: stats?.distanceType?.toLowerCase(),
        });
    }
    const models = embeddingModels((await table.schema()).metadata.get('embedding_functions'));
    const result = {
        ...history,
        total,
        fields: fields.map((field) => {
            const entry = describeField(field);
            if (entry.kind === 'vector') {
                const name = models.get(field.name) ?? field.metadata.get('embedding_model');
                if (name && /^[\w./:@-]{1,256}$/.test(name)) entry.embeddingModel = name;
            }
            return entry;
        }),
        indexes,
    };
    if (byteLength(result) > PAGE_BYTES) throw Error('MESSAGE_TOO_LARGE');
    return result;
}
