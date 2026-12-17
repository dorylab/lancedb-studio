import { DataType, type Field } from 'apache-arrow';
import { byteLength, integer, PAGE_BYTES, type Snapshot } from './preview';

// Return only lossless scalar batches for the host's in-memory SQL engine.
// Neither SQL text nor a path is accepted by the native driver.
function scalarType({ type }: Field) {
    if (DataType.isInt(type)) return type.isSigned ? 'BIGINT' : 'UBIGINT';
    if (DataType.isFloat(type)) return 'DOUBLE';
    if (DataType.isBool(type)) return 'BOOLEAN';
    if (DataType.isUtf8(type) || DataType.isLargeUtf8(type)) return 'VARCHAR';
    if (DataType.isDate(type)) return 'DATE';
    if (DataType.isTimestamp(type) && type.unit <= 1) return 'TIMESTAMP_MS';
    return undefined;
}

function scalar(value: unknown) {
    if (value == null) return null;
    if (typeof value === 'bigint') return String(value);
    if (value instanceof Date) return value.getTime();
    if (typeof value === 'number') return Number.isFinite(value) ? value : String(value);
    if (typeof value === 'string' || typeof value === 'boolean') return value;
    throw Error('INVALID_REQUEST');
}

export async function snapshotSqlPage(snapshot: Snapshot, args: Record<string, unknown>, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const { fields, table, total, version } = snapshot;
    const offset = integer(args.offset, 0, total);
    if (args.version !== undefined && args.version !== version) throw Error('INVALID_REQUEST');
    const columns = fields.flatMap((field) => {
        const type = scalarType(field);
        return type ? [{ name: field.name, type }] : [];
    });
    if (!columns.length || columns.length > 512) throw Error('INVALID_REQUEST');
    const rows: ReturnType<typeof scalar>[][] = [];
    const page = { version, columns, rows, total };
    let remaining = PAGE_BYTES - byteLength(page);
    if (remaining < 0) throw Error('MESSAGE_TOO_LARGE');
    if (offset === total) return page;
    const query = table
        .query()
        .select(columns.map((col) => col.name))
        .offset(offset)
        .limit(2048);
    for await (const batch of query) {
        signal?.throwIfAborted();
        for (const row of batch) {
            const values = columns.map(({ name }) => scalar(row[name]));
            remaining -= byteLength(values) + 1;
            if (remaining < 0) {
                if (!rows.length) throw Error('MESSAGE_TOO_LARGE');
                return page;
            }
            rows.push(values);
        }
    }
    return page;
}
