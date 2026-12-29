import { DataType, type Field } from 'apache-arrow';
import type { RowPage } from '../../shared/contract';
import { displayBinary, THUMBNAIL_INPUT_LIMIT, type DisplayMode } from './thumbnail';
import { applyFilters } from './filters';
import { orderedPage } from './order';
import { byteLength, integer, PAGE_BYTES, preview, projection, type Snapshot } from './preview';
import { describeField } from './snapshots';

export function checkedRowId(value: unknown) {
    if (typeof value !== 'string' || !/^(0|[1-9]\d{0,19})$/.test(value) || BigInt(value) > 0xffffffffffffffffn)
        throw Error('Invalid row ID');
    return BigInt(value);
}

export function checkedFields(snapshot: Snapshot, columns: unknown) {
    if (!Array.isArray(columns) || columns.length > 512) throw Error('Invalid columns');
    const names = projection(snapshot.fields, columns);
    const fields = new Map(snapshot.fields.map((field) => [field.name, field]));
    return names.map((name) => fields.get(name)!);
}

function summary(values: Iterable<number | null> & { length: number }) {
    let squares = 0,
        invalid = 0,
        i = 0;
    const samples: number[] = [];
    const stride = Math.max(1, Math.ceil(values.length / 32));
    for (const n of values) {
        const real = n !== null && Number.isFinite(n);
        if (real) squares += n * n;
        else invalid++;
        if (i++ % stride === 0) samples.push(real ? n : 0);
    }
    return { length: values.length, norm: Math.sqrt(squares), samples, invalid };
}

// Only internal blobs may be read. An external URI stored by a dataset is
// never authorization to access another location on disk or on the network.
async function displayBlob(
    snapshot: Snapshot,
    column: string,
    id: bigint,
    descriptor: { size: bigint; blob_uri?: string; kind: number },
    mode: DisplayMode,
    signal?: AbortSignal,
) {
    const bytes = Number(descriptor.size);
    if (
        descriptor.blob_uri !== '' ||
        descriptor.kind < 0 ||
        descriptor.kind > 2 ||
        bytes > (mode === 'cover' ? THUMBNAIL_INPUT_LIMIT : mode === 'detail' ? 3_000_000 : 120_000)
    )
        return { bytes: Number.isSafeInteger(bytes) ? bytes : String(descriptor.size), mime: null };
    const [handle] = await snapshot.table.fetchBlobFiles(column, [id], { signal });
    if (!handle) return null;
    try {
        if (handle.size() !== descriptor.size) throw Error('Blob size mismatch');
        return displayBinary(await handle.readRange(0n, descriptor.size, { signal }), mode);
    } finally {
        await handle.close();
    }
}

export function supportedScalar({ type }: Field) {
    return (
        DataType.isInt(type) ||
        DataType.isFloat(type) ||
        DataType.isBool(type) ||
        DataType.isUtf8(type) ||
        DataType.isLargeUtf8(type) ||
        DataType.isDate(type) ||
        (DataType.isTimestamp(type) && type.unit <= 1)
    );
}
function rawScalar(value: unknown) {
    if (value == null) return null;
    if (typeof value === 'bigint') return String(value);
    if (typeof value === 'string' || typeof value === 'boolean') return value;
    if (value instanceof Date) return value.toISOString();
    if (typeof value === 'number' && Number.isFinite(value) && (!Number.isInteger(value) || Number.isSafeInteger(value))) return value;
    throw Error('UNSUPPORTED_EXPORT_VALUE');
}

type RawRow = Record<string, unknown> & { _rowid: bigint };
async function displayRow(snapshot: Snapshot, fields: Field[], raw: RawRow, mode: DisplayMode, signal?: AbortSignal) {
    if (typeof raw._rowid !== 'bigint') throw Error('Invalid row');
    const entries: [string, unknown][] = [];
    const detail = mode === 'detail';
    for (const field of fields) {
        const value = raw[field.name];
        const { kind } = describeField(field);
        let shown: unknown;
        if (mode === 'export') shown = rawScalar(value);
        else if (value == null) shown = null;
        else if (!detail && kind === 'vector') shown = summary(value as Parameters<typeof summary>[0]);
        else if (kind === 'blob')
            shown = await displayBlob(snapshot, field.name, raw._rowid, value as Parameters<typeof displayBlob>[3], mode, signal);
        else if (kind === 'binary' && value instanceof Uint8Array) shown = displayBinary(value, mode);
        else shown = preview(value, detail);
        entries.push([field.name, shown]);
    }
    return { rowId: String(raw._rowid), row: Object.fromEntries(entries) };
}

export async function readRow(snapshot: Snapshot, args: Record<string, unknown>, signal?: AbortSignal) {
    const id = checkedRowId(args.rowId);
    const fields = checkedFields(snapshot, args.columns);
    if (args.thumbnail && (fields.length !== 1 || !['binary', 'blob'].includes(describeField(fields[0]).kind)))
        throw Error('Invalid thumbnail field');
    const [raw] = await snapshot.table
        .takeRowIds([id])
        .withRowId()
        .select(fields.map((f) => f.name))
        .toArray({ timeoutMs: 20000 });
    signal?.throwIfAborted();
    if (raw?._rowid !== id) throw Error('RECORD_UNAVAILABLE');
    const { row } = await displayRow(snapshot, fields, raw, args.thumbnail ? 'cover' : 'detail', signal);
    if (byteLength(row) > PAGE_BYTES) throw Error('MESSAGE_TOO_LARGE');
    return row;
}

export async function queryRows(
    snapshot: Snapshot,
    args: Record<string, unknown>,
    signal?: AbortSignal,
    exporting = false,
): Promise<RowPage> {
    const offset = integer(args.offset, 0, 2 ** 31 - 1);
    const limit = integer(args.limit, 1, 200);
    const fields = checkedFields(snapshot, args.columns);
    if (exporting && !fields.every(supportedScalar)) throw Error('UNSUPPORTED_EXPORT_COLUMN');
    const names = fields.map((field) => field.name);
    const rows: RowPage['rows'] = [];
    let total: number | undefined = snapshot.total;
    let query;
    let selected: bigint[] | undefined;
    let more = false;
    if (args.rowIds !== undefined) {
        if (
            !Array.isArray(args.rowIds) ||
            !args.rowIds.length ||
            args.rowIds.length > 5000 ||
            args.sort !== undefined ||
            (args.filter !== undefined && (!Array.isArray(args.filter) || args.filter.length))
        )
            throw Error('Invalid row selection');
        total = args.rowIds.length;
        selected = args.rowIds.slice(offset, offset + limit).map(checkedRowId);
    } else if (args.sort !== undefined) {
        const page = await orderedPage(snapshot, args.sort, args.filter, offset, limit, signal);
        selected = page.selected;
        total = page.total;
        more = !!page.more;
    }
    if (selected) {
        if (!selected.length) return { rows, total, nextOffset: offset, hasMore: false };
        query = snapshot.table.takeRowIds(selected);
    } else {
        const scan = applyFilters(snapshot.table.query(), snapshot.fields, args.filter);
        if (Array.isArray(args.filter) && args.filter.length) total = undefined;
        query = scan.offset(offset).limit(limit + (total === undefined ? 1 : 0));
    }
    let remaining = PAGE_BYTES;
    let truncated = false;
    batches: for await (const batch of query.withRowId().select(names)) {
        signal?.throwIfAborted();
        for (const raw of batch) {
            if (rows.length === limit) {
                truncated = true;
                break batches;
            }
            if (selected && selected[rows.length] !== raw._rowid) throw Error('RECORD_UNAVAILABLE');
            const record = await displayRow(snapshot, fields, raw as unknown as RawRow, exporting ? 'export' : 'preview', signal);
            remaining -= byteLength(record) + 1;
            if (remaining < 0) {
                if (!rows.length) throw Error('MESSAGE_TOO_LARGE');
                truncated = true;
                break batches;
            }
            rows.push(record);
        }
    }
    if (selected && !truncated && rows.length !== selected.length) throw Error('RECORD_UNAVAILABLE');
    const nextOffset = offset + rows.length;
    if (!more && total === undefined && !truncated && (rows.length || offset === 0)) total = nextOffset;
    return { rows, nextOffset, hasMore: more || truncated || (total !== undefined && nextOffset < total), total };
}

// Project fresh values from a pinned snapshot. The display projection can omit
// large fields and must never be treated as model input.
export async function readRerankFields(snapshot: Snapshot, args: Record<string, unknown>, signal?: AbortSignal) {
    const { rowIds, fields } = args;
    if (
        !Array.isArray(rowIds) ||
        !rowIds.length ||
        rowIds.length > 200 ||
        new Set(rowIds).size !== rowIds.length ||
        !Array.isArray(fields) ||
        fields.length > 8
    )
        throw Error('INVALID_INPUT');
    const columns = checkedFields(snapshot, fields);
    if (!columns.every(({ type }) => DataType.isUtf8(type) || DataType.isLargeUtf8(type))) throw Error('INVALID_FIELD');
    const ids = rowIds.map(checkedRowId);
    const texts = new Map<bigint, string>();
    let bytes = 0;
    for (let i = 0; i < ids.length; i += 16) {
        signal?.throwIfAborted();
        const rows = await snapshot.table
            .takeRowIds(ids.slice(i, i + 16))
            .withRowId()
            .select(columns.map((f) => f.name))
            .toArray({ timeoutMs: 5000 });
        signal?.throwIfAborted();
        for (const row of rows) {
            const text = columns
                .map(({ name }) => row[name])
                .filter((v) => typeof v === 'string')
                .join('\n');
            if (!text.trim()) throw Error('RERANK_TEXT_MISSING');
            const size = Buffer.byteLength(text);
            bytes += size;
            if (size > 4096 || bytes > 512 * 1024) throw Error('MESSAGE_TOO_LARGE');
            texts.set(row._rowid, text);
        }
    }
    return ids.map((id) => {
        const text = texts.get(id);
        if (!text) throw Error('RECORD_UNAVAILABLE');
        return text;
    });
}
