import { filterSql } from './filters';
import type { Snapshot } from './preview';
import { describeField } from './snapshots';

const cachedLimit = 1_000_000;
const orders = new WeakMap<Snapshot, { key: string; ids: BigUint64Array }>();

// Lance cannot use its virtual _rowid as a secondary orderBy key. Independent
// TopK pages reorder equal values and can lose or duplicate records. Sort each
// equal-value run by row ID first, then take the requested page by identity.
export async function orderedPage(snapshot: Snapshot, sort: unknown, filter: unknown, offset: number, limit: number, signal?: AbortSignal) {
    const order = sort as { column: string; ascending: boolean };
    if (
        !order ||
        typeof order.ascending !== 'boolean' ||
        !snapshot.fields.some((field) => field.name === order.column && describeField(field).kind === 'scalar')
    )
        throw Error('Invalid sort');
    const sql = filterSql(snapshot.fields, filter);
    const key = JSON.stringify([order.column, order.ascending, sql]);
    const cached = orders.get(snapshot);
    if (cached?.key === key) return { selected: Array.from(cached.ids.subarray(offset, offset + limit)), total: cached.ids.length };
    const query = snapshot.table
        .query()
        .select([order.column])
        .withRowId()
        .orderBy({ columnName: order.column, ascending: order.ascending });
    if (sql) query.where(sql);
    // Cache at most one ordering per snapshot. Beyond the cache size only
    // the current tie group and the requested window are kept.
    const cache = snapshot.total <= cachedLimit ? new BigUint64Array(snapshot.total) : undefined;
    const selected: bigint[] = [];
    let position = 0;
    let previous: unknown;
    let count = 0;
    let group = new BigUint64Array(512);
    function flush() {
        const end = position + count;
        if (cache || end > offset) {
            const ids = group.subarray(0, count);
            if (count > 1) ids.sort();
            if (cache) cache.set(ids, position);
            for (let i = Math.max(position, offset); i < Math.min(end, offset + limit); i++) selected.push(ids[i - position]);
        }
        position = end;
        count = 0;
    }
    for await (const batch of query) {
        signal?.throwIfAborted();
        const values = batch.getChild(order.column)!;
        const rowIds = batch.getChild('_rowid')!;
        for (let i = 0; i < batch.numRows; i++) {
            const value = values.get(i);
            if (count && !Object.is(value, previous)) {
                flush();
                if (!cache && position >= offset + limit) return { selected, total: sql ? undefined : snapshot.total, more: true };
            }
            if (count === group.length) {
                const larger = new BigUint64Array(count * 2);
                larger.set(group);
                group = larger;
            }
            previous = value;
            group[count++] = rowIds.get(i);
        }
    }
    flush();
    if (cache) orders.set(snapshot, { key, ids: cache.subarray(0, position) });
    return { selected, total: position };
}
