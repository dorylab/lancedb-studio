import type { Field } from 'apache-arrow';
import type { Table } from '@lancedb/lancedb';

export interface Snapshot {
    table: Table;
    fields: readonly Field[];
    total: number;
}
export interface ScanRequest {
    table: string;
    columns?: string[];
    offset?: number;
    limit?: number;
}

// Leave room for the host's response envelope, column names and cursor metadata.
export const PAGE_BYTES = 4 * 1024 * 1024 - 4096;

export function byteLength(value: unknown) {
    return Buffer.byteLength(JSON.stringify(value));
}

function imageMime(bytes: Buffer) {
    if (bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'image/png';
    if (bytes.subarray(0, 3).toString('hex') === 'ffd8ff') return 'image/jpeg';
    if (/^GIF8[79]a$/.test(bytes.subarray(0, 6).toString('latin1'))) return 'image/gif';
    if (bytes.subarray(0, 4).equals(Buffer.from('RIFF')) && bytes.subarray(8, 12).equals(Buffer.from('WEBP'))) return 'image/webp';
    return null;
}

export function preview(value: unknown, detail = false, depth = 0): unknown {
    if (value === null || value === undefined) return null;
    if (typeof value === 'bigint') return String(value);
    if (typeof value === 'number') return Number.isFinite(value) ? value : String(value);
    if (typeof value === 'string') return value.length > 65536 ? value.slice(0, 65536) + '…' : value;
    if (typeof value !== 'object') return value;
    if (value instanceof Date) return value.toISOString();
    if (value instanceof Uint8Array) {
        const bytes = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
        const mime = imageMime(bytes);
        if (!mime || bytes.length > (detail ? 3_000_000 : 120_000)) return { bytes: bytes.length, mime };
        return 'data:' + mime + ';base64,' + bytes.toString('base64');
    }
    if (depth >= 5) return '…';
    // ESM and CJS builds of Arrow can produce different Vector constructors.
    if ('length' in value && typeof value.length === 'number' && Symbol.iterator in value) {
        const items = value as Iterable<unknown> & { length: number };
        if (items.length > (detail ? 65536 : 128)) return { length: items.length };
        return Array.from(items, (item) => preview(item, detail, depth + 1));
    }
    return Object.fromEntries(
        Object.entries(value)
            .slice(0, 256)
            .map(([key, item]) => [key, preview(item, detail, depth + 1)]),
    );
}

function projection(fields: Snapshot['fields'], columns?: string[]) {
    const names = fields.map((field) => field.name);
    if (columns === undefined) return names;
    if (
        !Array.isArray(columns) ||
        !columns.length ||
        new Set(columns).size !== columns.length ||
        columns.some((column) => !names.includes(column))
    ) {
        throw new Error('Invalid projection');
    }
    return columns;
}

export function integer(value: unknown, min: number, max: number) {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) throw new Error('Invalid query range');
    return value;
}

export async function scan(snapshot: Snapshot, { columns, offset = 0, limit = 50 }: ScanRequest, signal?: AbortSignal) {
    integer(offset, 0, 2 ** 31 - 1);
    integer(limit, 1, 200);
    const { table, fields, total } = snapshot;
    const selected = projection(fields, columns);
    const rows = [];
    let remaining = PAGE_BYTES;
    if (offset < total) {
        const query = table.query().select(selected).offset(offset).limit(limit);
        batches: for await (const batch of query) {
            signal?.throwIfAborted();
            for (const row of batch) {
                const record = Object.fromEntries(selected.map((name) => [name, preview(row[name], limit === 1)]));
                const size = byteLength(record) + 1;
                if (size > remaining) {
                    if (rows.length === 0) throw new Error('Row exceeds the preview limit. Select fewer columns.');
                    break batches;
                }
                rows.push(record);
                remaining -= size;
            }
        }
    }
    const nextOffset = offset + rows.length;
    return { rows, nextOffset, hasMore: nextOffset < total, total };
}
