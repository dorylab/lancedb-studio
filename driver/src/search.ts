import type { Query, VectorQuery } from '@lancedb/lancedb';
import type { SearchInput, SearchResult } from '../../shared/contract';
import { filterSql } from './filters';
import { byteLength, integer, PAGE_BYTES, type Snapshot } from './preview';
import { checkedFields, checkedRowId, queryRows } from './rows';
import { describeField } from './snapshots';

type Hit = { rowId: string; distance?: number; score?: number };
type Branch = { query: Query | VectorQuery; code: string; key: '_distance' | '_score' };

const encode = JSON.stringify;
function incomingVector(metric: string, dimensions: number, values: unknown) {
    if (
        !Array.isArray(values) ||
        !dimensions ||
        dimensions > 65536 ||
        values.length !== dimensions ||
        !values.every((value) => typeof value === 'number' && Number.isFinite(Math.fround(value)))
    )
        throw Error('Invalid vector');
    if (metric === 'cosine' && !values.some((value) => Math.fround(value) !== 0)) throw Error('Cosine requires nonzero vector');
    return values as number[];
}

async function indexedMetric(snapshot: Snapshot, column: string) {
    const metrics = new Set<string>();
    for (const index of await snapshot.table.listIndices()) {
        if (!index.columns.includes(column)) continue;
        const metric = (await snapshot.table.indexStats(index.name))?.distanceType;
        if (metric) metrics.add(metric.toLowerCase());
    }
    if (metrics.size > 1) throw Error('Choose a distance metric');
    return [...metrics][0] ?? 'l2';
}

async function vectorBranch(snapshot: Snapshot, input: SearchInput, signal?: AbortSignal): Promise<Branch> {
    const column = input.vectorColumn;
    const field = snapshot.fields.find((f) => f.name === column);
    if (!column || !field) throw Error('Invalid vector column');
    const { dimensions } = describeField(field);
    if (!dimensions) throw Error('Invalid vector column');
    if ((input.rowId === undefined) === (input.vector === undefined)) throw Error('Expected one vector source');
    let values = input.vector;
    let source = input.generated ? '// Supply a fresh query embedding as vector.' : 'const vector = ' + encode(values) + ';';
    if (input.rowId !== undefined) {
        const id = checkedRowId(input.rowId);
        const [raw] = await snapshot.table.takeRowIds([id]).select([column]).withRowId().toArray({ timeoutMs: 5000 });
        if (raw?._rowid !== id || raw[column] == null) throw Error('RECORD_UNAVAILABLE');
        values = Array.from(raw[column]);
        source =
            'const [seed] = await table.takeRowIds([' +
            id +
            'n]).select([' +
            encode(column) +
            ']).toArray();\nconst vector = Array.from(seed[' +
            encode(column) +
            ']);';
    }
    signal?.throwIfAborted();
    const metric = input.metric ?? (await indexedMetric(snapshot, column));
    if (metric !== 'l2' && metric !== 'cosine' && metric !== 'dot') throw Error('Unknown distance metric');
    const query = snapshot.table
        .vectorSearch(incomingVector(metric, dimensions, values))
        .column(column)
        .distanceType(metric);
    let code =
        source +
        '\nconst vectorResults = await table.vectorSearch(vector).column(' +
        encode(column) +
        ').distanceType(' +
        encode(metric) +
        ')';
    if (input.exact) {
        query.bypassVectorIndex();
        code += '.bypassVectorIndex()';
    } else {
        if (input.nprobes !== undefined) {
            query.nprobes(integer(input.nprobes, 1, 65536));
            code += '.nprobes(' + input.nprobes + ')';
        }
        if (input.refineFactor !== undefined) {
            query.refineFactor(integer(input.refineFactor, 1, 100));
            code += '.refineFactor(' + input.refineFactor + ')';
        }
    }
    if (input.postfilter) {
        query.postfilter();
        code += '.postfilter()';
    }
    return { query, code, key: '_distance' };
}

async function textBranch(snapshot: Snapshot, input: SearchInput): Promise<Branch> {
    const { text, textColumn } = input;
    if (typeof text !== 'string' || !text.trim() || text.length > 8192 || !textColumn) throw Error('Invalid text query');
    const indexes = await snapshot.table.listIndices();
    if (!indexes.some((index) => /^(fts|inverted)$/i.test(index.indexType) && index.columns.includes(textColumn)))
        throw Error('Missing text index');
    // Explicit FTS avoids invoking embedding providers from table metadata.
    const options = { columns: [textColumn] };
    const query = snapshot.table.query().fullTextSearch(text, options);
    return {
        query,
        key: '_score',
        code:
            'const textResults = await table.query().fullTextSearch(' +
            (input.generated ? 'queryText' : encode(text)) +
            ', ' +
            encode(options) +
            ')',
    };
}

// Explain text can include absolute file names, URIs and predicate values.
// Expose operator names plus safe numeric controls, never raw scanner details.
function planSummary(raw: string, key: Branch['key']) {
    const nodes = raw
        .split('\n')
        .map((line) => {
            const node = line.match(/^(\s*[A-Za-z][A-Za-z0-9_]*)\b/)?.[1];
            if (!node) return '';
            const attrs = line.match(
                /\b(?:(?:minimum_nprobes|maximum_nprobes|k|fetch|num_fragments|skip|deltas|output_rows|output_batches|rows_scanned|fragments_scanned|iops|requests)=\d+|(?:elapsed|elapsed_compute|decode_time)=\d+(?:\.\d+)?(?:ns|µs|us|ms|s))\b/g,
            );
            return node + (attrs ? ' ' + attrs.join(', ') : '');
        })
        .filter(Boolean)
        .join('\n');
    const indexed =
        key === '_score' ? /\b(?:MatchQuery|PhraseQuery|InvertedIndex)\b/.test(nodes) : /\b(?:ANNSubIndex|ANNIvfPartition)\b/.test(nodes);
    const scanned =
        key === '_score'
            ? nodes.includes('FlatMatchQuery')
            : nodes.includes('KNNVectorDistance') && (!indexed || nodes.includes('UnionExec'));
    const path: SearchResult['path'] = indexed ? (scanned ? 'mixed' : 'index') : scanned ? 'scan' : 'unknown';
    return { path, plan: nodes.slice(0, 16384) };
}

function rank(results: Hit[][], limit: number): Hit[] {
    if (results.length === 1) return results[0].slice(0, limit);
    const scores = new Map<string, number>();
    for (const branch of results) branch.forEach(({ rowId }, i) => scores.set(rowId, (scores.get(rowId) ?? 0) + 1 / (61 + i)));
    return [...scores]
        .sort((a, b) => b[1] - a[1])
        .slice(0, limit)
        .map(([rowId, score]) => ({ rowId, score }));
}

function reproduction(input: SearchInput, branches: Branch[]) {
    const lines = [
        '// db is an existing @lancedb/lancedb connection.',
        'const table = await db.openTable(' + encode(input.table) + ', [], { version: ' + input.version + ' });',
        ...branches.map((b) => b.code + ';'),
        'const rankings = [' +
            branches.map((b) => (b.key === '_score' ? 'textResults' : 'vectorResults')).join(', ') +
            ']' +
            '.map(rows => rows.filter(row => Number.isFinite(row._distance ?? row._score)' +
            (input.rowId === undefined ? '' : ' && row._rowid !== ' + input.rowId + 'n') +
            ').slice(0, ' +
            input.limit +
            '));',
    ];
    if (input.mode === 'hybrid') {
        lines.push(
            'const scores = new Map();',
            'for (const rows of rankings) rows.forEach(({_rowid:id},i) => scores.set(id, (scores.get(id) ?? 0) + 1 / (61 + i)));',
            'const ids = [...scores].sort((a,b) => b[1] - a[1]).slice(0, ' + input.limit + ').map(([id]) => id);',
        );
    } else lines.push('const ids = rankings[0].map(row => row._rowid);');
    lines.push(
        'const rows = ids.length ? await table.takeRowIds(ids).withRowId().select(' + encode(input.columns) + ').toArray() : [];',
        'console.log(rows);',
        'table.close();',
    );
    return lines.join('\n');
}

export async function searchHits(snapshot: Snapshot, args: Record<string, unknown>, signal?: AbortSignal) {
    const input = args as SearchInput;
    const limit = integer(input.limit, 1, 200);
    checkedFields(snapshot, input.columns);
    if (!['fts', 'vector', 'hybrid'].includes(input.mode)) throw Error('Invalid search mode');
    if (input.mode === 'fts' && input.rowId !== undefined) checkedRowId(input.rowId);
    const requestLimit = limit + (input.rowId === undefined ? 0 : 1);
    const predicate = filterSql(snapshot.fields, input.filter);
    const branches: Branch[] = [];
    if (input.mode !== 'fts') branches.push(await vectorBranch(snapshot, input, signal));
    if (input.mode !== 'vector') branches.push(await textBranch(snapshot, input));
    // Explain branches separately: the SDK cannot explain a combined hybrid query.
    for (const branch of branches) {
        const { query, key } = branch;
        if (predicate) {
            query.where(predicate);
            branch.code += '.where(' + encode(predicate) + ')';
        }
        query.withRowId().select([key]).limit(requestLimit);
        branch.code += '.withRowId().select([' + encode(key) + ']).limit(' + requestLimit + ').toArray()';
    }
    signal?.throwIfAborted();
    const start = performance.now();
    const results = await Promise.all(
        branches.map(async ({ query, key }) => {
            const rows = await query.toArray({ timeoutMs: 18000 });
            signal?.throwIfAborted();
            const hits: Hit[] = [];
            for (const row of rows) {
                const rowId = String(row._rowid);
                if (rowId === input.rowId || !Number.isFinite(row[key])) continue;
                hits.push(key === '_score' ? { rowId, score: row[key] } : { rowId, distance: row[key] });
            }
            return hits.slice(0, limit);
        }),
    );
    const hits = rank(results, limit);
    const elapsedMs = performance.now() - start;
    // Only an explicit Analyze request may repeat the query for profiling.
    const plans = await Promise.all(
        branches.map(async ({ query, key }) => {
            signal?.throwIfAborted();
            const raw = input.analyze === true ? await query.analyzePlan() : await query.explainPlan().catch(() => '');
            return planSummary(raw, key);
        }),
    );
    const path: SearchResult['path'] = plans.every((p) => p.path === plans[0].path) ? plans[0].path : 'mixed';
    return { input, limit, hits, path, plans, branches, elapsedMs };
}

export async function searchRows(snapshot: Snapshot, args: Record<string, unknown>, signal?: AbortSignal): Promise<SearchResult> {
    const { input, limit, hits, path, plans, branches, elapsedMs } = await searchHits(snapshot, args, signal);
    const rowIds = hits.map((hit) => hit.rowId);
    // A Top K result is indivisible. Keep identities and scores for every hit,
    // leaving oversized fields to be loaded by readRow on demand.
    const records: SearchResult['rows'] = [];
    const budget = Math.floor((3 * 1024 * 1024) / Math.max(1, hits.length));
    while (records.length < rowIds.length) {
        const { rows } = await queryRows(snapshot, { columns: input.columns, rowIds, offset: records.length, limit }, signal);
        if (!rows.length) throw Error('RECORD_UNAVAILABLE');
        for (const entry of rows) {
            let size = byteLength(entry);
            if (size > budget) {
                const sizes = Object.entries(entry.row).map(([key, value]) => ({ key, bytes: byteLength(value) }));
                for (const { key, bytes } of sizes.sort((a, b) => b.bytes - a.bytes)) {
                    delete entry.row[key];
                    size -= bytes;
                    if (size <= budget) break;
                }
            }
            records.push({ ...hits[records.length], row: entry.row });
        }
    }
    const result: SearchResult = {
        rows: records,
        elapsedMs,
        plan: plans.map(({ plan }) => plan).join('\n\n'),
        path,
        sdkCode: reproduction(input, branches),
    };
    if (byteLength(result) > PAGE_BYTES) throw Error('MESSAGE_TOO_LARGE');
    return result;
}
