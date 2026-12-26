import type { Connection } from '@lancedb/lancedb';
import { DataType, Precision, type Field } from 'apache-arrow';
import { byteLength, integer } from './preview';
import { checkedRowId } from './rows';

export const workWrites = ['workWrite_insert', 'workWrite_update', 'workWrite_delete'];
type Value = number | string | boolean | null | number[];

function validFloat(value: unknown, precision: Precision) {
    return (
        typeof value === 'number' &&
        Number.isFinite(value) &&
        (precision === Precision.DOUBLE || (precision === Precision.SINGLE && Number.isFinite(Math.fround(value))))
    );
}

function matchesField({ type, nullable }: Field, value: unknown): value is Value {
    if (value === null) return nullable;
    if (DataType.isBool(type)) return typeof value === 'boolean';
    if (DataType.isUtf8(type) || DataType.isLargeUtf8(type)) return typeof value === 'string';
    if (DataType.isInt(type)) {
        const size = 2 ** (type.bitWidth - Number(type.isSigned));
        return typeof value === 'number' && Number.isSafeInteger(value) && value >= (type.isSigned ? -size : 0) && value < size;
    }
    if (DataType.isFloat(type)) return validFloat(value, type.precision);
    if (DataType.isFixedSizeList(type) && DataType.isFloat(type.valueType)) {
        const { precision } = type.valueType;
        return Array.isArray(value) && value.length === type.listSize && value.every((item) => validFloat(item, precision));
    }
    return false;
}

function values(input: unknown, fields: readonly Field[], partial: boolean) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('INVALID_REQUEST');
    const keys = Object.keys(input);
    if (!keys.length || (!partial && keys.length !== fields.length)) throw Error('INVALID_REQUEST');
    const result: Record<string, Value> = {};
    for (const name of keys) {
        const field = fields.find((f) => f.name === name);
        if (!field || name in result || name === 'prototype' || (partial && /[.`]/.test(name))) throw Error('INVALID_FIELD');
        const value: unknown = Reflect.get(input, name);
        if (!matchesField(field, value)) throw Error('INVALID_FIELD');
        result[name] = value;
    }
    return result;
}

// Reject concurrent writes to the same local table across sessions in this driver process.
const busy = new Set<string>();

export async function changeRow(
    db: Connection,
    directory: string,
    name: string,
    method: string,
    args: Record<string, unknown>,
    check: () => void,
) {
    const insert = method === 'workWrite_insert';
    const update = method === 'workWrite_update';
    const keys = insert ? ['table', 'version', 'row'] : update ? ['table', 'version', 'rowId', 'patch'] : ['table', 'version', 'rowId'];
    if (Object.keys(args).length !== keys.length || !keys.every((key) => Object.hasOwn(args, key)) || byteLength(args) > 16384)
        throw Error('INVALID_REQUEST');
    const version = integer(args.version, 1, Number.MAX_SAFE_INTEGER);
    const key = JSON.stringify([directory, name]);
    if (busy.has(key)) throw Error('SNAPSHOT_UNAVAILABLE');
    busy.add(key);
    try {
        // Use a separate handle to preserve the snapshot held by Studio and Explorer.
        const table = await db.openTable(name);
        try {
            check();
            if ((await table.version()) !== version) throw Error('SNAPSHOT_UNAVAILABLE');
            const { fields, metadata } = await table.schema();
            // The SDK may otherwise invoke a provider configured in the schema.
            if (metadata.has('embedding_functions') || !fields.length || fields.some((f) => f.name.toLowerCase() === '_rowid'))
                throw Error('INVALID_REQUEST');
            if (insert) {
                const row = values(args.row, fields, false);
                check();
                await table.add([row], { mode: 'append' });
                return { affected: 1 };
            }
            if (!update && method !== 'workWrite_delete') throw Error('FORBIDDEN');
            // Only a canonical unsigned integer can reach the predicate. Row IDs
            // belong to one table version and need not match an application id.
            const where = '_rowid = ' + checkedRowId(args.rowId).toString();
            if ((await table.countRows(where)) !== 1) throw Error('RECORD_UNAVAILABLE');
            await table.checkoutLatest();
            if ((await table.version()) !== version) throw Error('SNAPSHOT_UNAVAILABLE');
            check();
            const affected = update
                ? (await table.update({ where, values: values(args.patch, fields, true) })).rowsUpdated
                : (await table.delete(where)).numDeletedRows;
            if (affected !== 1) throw Error('RECORD_UNAVAILABLE');
            return { affected };
        } finally {
            table.close();
        }
    } finally {
        busy.delete(key);
    }
}
