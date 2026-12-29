import { createHash } from 'node:crypto';
import { tableContinuationSchema, tableMetadata, tableResult, type TableResult } from '@getdory/app-protocol/driver';
import { z } from 'zod';
import type { Snapshot } from './preview';
import { checkedFields, queryRows, supportedScalar } from './rows';
import { filterSql } from './filters';
import { searchHits } from './search';

const name = z.string().min(1).max(512);
const version = z.int().positive();
const filter = z
    .array(
        z.strictObject({
            column: name,
            op: z.enum(['eq', 'ne', 'lt', 'lte', 'gt', 'gte', 'contains', 'isNull', 'notNull']),
            value: z.string().max(4096).optional(),
            join: z.enum(['and', 'or']).optional(),
        }),
    )
    .max(16);
const source = z.strictObject({ table: name, version: version.optional(), filter: filter.optional() });
const selected = source.extend({ columns: z.array(name).min(1).max(508) });
const query = selected.extend({
    doryPage: tableContinuationSchema.optional(),
    pageSize: z.int().min(1).max(50).default(50),
});
const ranked = selected.extend({ topK: z.int().positive() });
const text = { textColumn: name, text: z.string().trim().min(1).max(8192) };
const vector = {
    vectorColumn: name,
    metric: z.enum(['cosine', 'l2', 'dot']),
    vector: z.array(z.number()).min(1).max(65536).optional(),
    rowId: z
        .string()
        .regex(/^(0|[1-9]\d{0,19})$/)
        .optional(),
    exact: z.boolean().optional(),
};
const search = z
    .discriminatedUnion('mode', [
        ranked.extend({ mode: z.literal('vector'), ...vector }),
        ranked.extend({ mode: z.literal('fts'), ...text }),
        ranked.extend({ mode: z.literal('hybrid'), ...vector, ...text }),
    ])
    .refine(
        (input) =>
            input.mode === 'fts' ||
            ((input.rowId === undefined) !== (input.vector === undefined) && (input.rowId === undefined || input.version !== undefined)),
    );
const scalars = z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]));

export function workFields(fields: Snapshot['fields']) {
    return fields.map(({ name, type, nullable }) => ({ name, type: String(type), nullable }));
}

function projection(snapshot: Snapshot, names: string[]) {
    const fields = checkedFields(snapshot, names);
    if (!fields.every(supportedScalar) || snapshot.fields.some((field) => field.name.toLowerCase() === '_rowid')) {
        throw Error('UNSUPPORTED_WORK_COLUMN');
    }
    const columns = workFields(fields);
    const add = (base: string, type: string) => {
        let key = base;
        while (columns.some((column) => column.name === key)) key = '_' + key;
        columns.push({ name: key, type, nullable: false });
        return key;
    };
    return { columns, add, rowKey: add('rowId', 'TEXT') };
}

async function count(snapshot: Snapshot, input: z.output<typeof source>) {
    const where = filterSql(snapshot.fields, input.filter);
    return where ? snapshot.table.countRows(where) : snapshot.total;
}

// Both the host transport and the Studio preview have limits. Use the lossless
// scalar export projection and shorten the page before serializing to the host.
function bounded(rows: TableResult['rows'], build: (rows: TableResult['rows']) => TableResult) {
    for (let size = rows.length; ; size = Math.floor(size / 2)) {
        const result = build(rows.slice(0, size));
        if (JSON.stringify(result).length <= 48000) return result;
        if (size <= 1) throw Error('RESULT_ROW_TOO_LARGE');
    }
}

async function readPage(snapshot: Snapshot, input: z.output<typeof query>, signal?: AbortSignal) {
    const { doryPage, ...request } = input;
    const { columns, rowKey } = projection(snapshot, input.columns);
    const total = await count(snapshot, input);
    signal?.throwIfAborted();
    // A continuation can arrive in a new process. Bind it to the query,
    // projection, filtered count and physical table version, never a live handle.
    const { version } = snapshot;
    const cursor = (offset: number) =>
        offset +
        '.' +
        createHash('sha256')
            .update(JSON.stringify([request, version, columns, total, offset]))
            .digest('hex');
    const offset = doryPage ? Number(doryPage.cursor.split('.')[0]) : 0;
    if (doryPage && (!Number.isSafeInteger(offset) || offset < 1 || offset >= total || doryPage.cursor !== cursor(offset))) {
        throw Error('CURSOR_EXPIRED');
    }
    const data = await queryRows(snapshot, { ...request, offset, limit: input.pageSize }, signal, true);
    const records = data.rows.map(({ rowId, row }) => ({ ...scalars.parse(row), [rowKey]: rowId }));
    if (offset + records.length > total || (!records.length && offset < total)) throw Error('SNAPSHOT_CHANGED');
    return bounded(records, (rows) => {
        const next = offset + rows.length;
        const paged = offset !== 0 || next < total;
        return tableResult({
            columns,
            rows,
            version,
            replayable: input.version === undefined,
            scope: paged ? 'partial' : 'complete',
            ...(paged && { page: { offset, total, rowKey, ...(next < total && { nextCursor: cursor(next) }) } }),
        });
    });
}

async function readRanking(snapshot: Snapshot, input: z.output<typeof search>, signal?: AbortSignal) {
    const { columns, rowKey, add } = projection(snapshot, input.columns);
    const rank = add('rank', 'INTEGER');
    const value = add(input.mode === 'vector' ? 'distance' : 'score', 'DOUBLE');
    const mode = add('searchMode', 'TEXT');
    const metric = input.mode === 'fts' ? null : add('metric', 'TEXT');
    const limit = Math.min(input.topK, 200);
    const { hits, path } = await searchHits(snapshot, { ...input, version: snapshot.version, limit }, signal);
    signal?.throwIfAborted();
    const rowIds = hits.map((hit) => hit.rowId);
    if (new Set(rowIds).size !== rowIds.length) throw Error('DUPLICATE_HIT');
    const result = hits.length
        ? await queryRows(snapshot, { columns: input.columns, rowIds, offset: 0, limit }, signal, true)
        : { rows: [] };
    const records = result.rows.map(({ rowId, row }, i) => {
        const hit = hits[i];
        const score = input.mode === 'vector' ? hit.distance : hit.score;
        if (hit.rowId !== rowId || score === undefined) throw Error('INVALID_HIT');
        return {
            ...scalars.parse(row),
            [rowKey]: rowId,
            [rank]: i + 1,
            [value]: score,
            [mode]: input.mode,
            ...(metric && input.mode !== 'fts' && { [metric]: input.metric }),
        };
    });
    return bounded(records, (rows) =>
        tableResult({
            columns,
            rows,
            version: snapshot.version,
            scope: 'topK',
            topK: input.topK,
            replayable: false,
            approximate: input.mode !== 'fts' && !input.exact && path !== 'scan',
        }),
    );
}

export function workRead(method: string, args: Record<string, unknown>, signal?: AbortSignal) {
    if (method === 'describeMetadata') {
        z.strictObject({ table: name }).parse(args);
        return {
            version: undefined,
            run: (snapshot: Snapshot) =>
                tableMetadata({
                    columns: workFields(snapshot.fields),
                    coverage: 'complete',
                    origin: 'declared',
                }),
        };
    }
    if (method === 'workCount') {
        const input = source.parse(args);
        return {
            version: input.version,
            run: async (snapshot: Snapshot) =>
                tableResult({
                    columns: [{ name: 'count', type: 'BIGINT', nullable: false }],
                    rows: [{ count: await count(snapshot, input) }],
                    scope: 'complete',
                    version: snapshot.version,
                    replayable: input.version === undefined,
                }),
        };
    }
    if (method === 'workQuery') {
        const input = query.parse(args);
        const pinned = input.doryPage ? version.parse(input.doryPage.version) : input.version;
        if (input.version !== undefined && input.version !== pinned) throw Error('CURSOR_EXPIRED');
        return { version: pinned, run: (snapshot: Snapshot) => readPage(snapshot, input, signal) };
    }
    if (method === 'workSearch') {
        const input = search.parse(args);
        return { version: input.version, run: (snapshot: Snapshot) => readRanking(snapshot, input, signal) };
    }
}
