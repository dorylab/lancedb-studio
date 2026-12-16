import { col } from '@lancedb/lancedb';
import { DataType } from 'apache-arrow';
import { byteLength, integer, PAGE_BYTES, preview, type Snapshot } from './preview';

function isVector({ type }: Snapshot['fields'][number]) {
    return DataType.isFixedSizeList(type) && DataType.isFloat(type.valueType);
}

export async function searchSimilar({ table, fields }: Snapshot, args: Record<string, unknown>, signal?: AbortSignal) {
    const limit = integer(args.limit ?? 10, 1, 10);
    const vector = fields.find((field) => isVector(field) && (args.vectorColumn === undefined || args.vectorColumn === field.name));
    if (!vector) throw new Error('No compatible vector column');
    const source = table.query().select([vector.name]).withRowId();
    if (args.offset !== undefined) {
        source.offset(integer(args.offset, 0, 2 ** 31 - 1));
    } else {
        const id = args.recordId;
        if (
            !fields.some((field) => field.name === 'id') ||
            (!(typeof id === 'number' && Number.isSafeInteger(id)) && !(typeof id === 'string' && id.length <= 512))
        ) {
            throw new Error('Expected an existing row offset or a record ID');
        }
        source.where(col('id').eq(id));
    }
    const [selected] = await source.limit(1).toArray();
    const values = selected?.[vector.name]?.toArray();
    if (!values?.length || !values.every(Number.isFinite)) throw new Error('Selected record has no usable vector');
    signal?.throwIfAborted();

    // Row IDs are stable within the connection's snapshot, including tables without an id column.
    const display = fields.filter((field) => !isVector(field)).map((field) => field.name);
    const rows = await table
        .vectorSearch(values)
        .column(vector.name)
        .distanceType('l2')
        .bypassVectorIndex()
        .withRowId()
        .select([...display, '_distance'])
        .limit(limit + 1)
        .toArray();
    const matches = rows
        .filter((row) => row._rowid !== selected._rowid)
        .slice(0, limit)
        .map((row) => ({
            rowId: String(row._rowid),
            distance: row._distance,
            row: Object.fromEntries(display.map((name) => [name, preview(row[name])])),
        }));
    if (byteLength(matches) > PAGE_BYTES) throw new Error('Similar records exceed the preview limit');
    return matches;
}

export async function listVersions({ table }: Snapshot) {
    const versions = (await table.listVersions()).map((item) => ({
        version: Number(item.version),
        timestamp: item.timestamp.toISOString(),
        total: item.metadata.total_rows ?? null,
    }));
    if (byteLength(versions) > PAGE_BYTES) throw new Error('Version list exceeds the preview limit');
    return versions;
}
