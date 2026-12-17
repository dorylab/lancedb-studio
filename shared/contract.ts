import { defineContract, procedure } from '@getdory/app-backend/contract';
import { z } from 'zod';

const table = z.string().min(1).max(512);
const offset = z
    .int()
    .min(0)
    .max(2 ** 31 - 1);
const row = z.record(z.string(), z.unknown());
const field = z.object({ name: z.string(), type: z.string(), nullable: z.boolean().optional() });
const version = z.object({ version: z.number(), timestamp: z.string(), total: z.string().nullable() });
const match = z.object({ rowId: z.string(), distance: z.number(), row });
const snapshot = z.object({ table, version: z.int().positive() });
const columns = z.array(table).min(1).max(512);
const rowId = z.string().min(1).max(20);
const rowIds = z.array(rowId).min(1).max(5000);
const predicate = z.object({
    column: table,
    join: z.enum(['and', 'or']).optional(),
    op: z.enum(['eq', 'ne', 'lt', 'lte', 'gt', 'gte', 'contains', 'isNull', 'notNull']),
    value: z.string().max(4096).optional(),
});
const filter = z.array(predicate).max(16);
const description = z.object({
    version: z.number(),
    latest: z.number(),
    total: z.number(),
    fields: z.array(
        field.extend({
            kind: z.enum(['vector', 'binary', 'blob', 'scalar', 'nested']),
            dimensions: z.number().optional(),
            embeddingModel: z.string().optional(),
        }),
    ),
    indexes: z.array(
        z.object({
            name: z.string(),
            type: z.string(),
            columns: z.array(z.string()),
            metric: z.string().optional(),
            indexed: z.number().optional(),
            unindexed: z.number().optional(),
        }),
    ),
    versions: z.array(version),
    tags: z.array(z.object({ name: z.string(), version: z.number() })),
});
const listInput = snapshot.extend({
    columns,
    offset,
    limit: z.int().min(1).max(200),
    filter: filter.optional(),
    sort: z.object({ column: table, ascending: z.boolean() }).optional(),
    rowIds: rowIds.optional(),
});
const record = z.object({ rowId, row });
const page = z.object({
    rows: z.array(record).max(200),
    nextOffset: offset,
    hasMore: z.boolean(),
    total: z.number().optional(),
});
const searchInput = snapshot.extend({
    columns,
    mode: z.enum(['vector', 'fts', 'hybrid']),
    limit: z.int().min(1).max(200),
    vectorColumn: table.optional(),
    rowId: rowId.optional(),
    vector: z.array(z.number()).min(1).max(65536).optional(),
    text: z.string().min(1).max(8192).optional(),
    textColumn: table.optional(),
    metric: z.enum(['cosine', 'l2', 'dot']).optional(),
    filter: filter.optional(),
    exact: z.boolean().optional(),
    generated: z.boolean().optional(),
    analyze: z.boolean().optional(),
    postfilter: z.boolean().optional(),
    nprobes: z.int().min(1).max(65536).optional(),
    refineFactor: z.int().min(1).max(100).optional(),
});
const searchResult = z.object({
    rows: z.array(record.extend({ distance: z.number().optional(), score: z.number().optional() })).max(200),
    plan: z.string(),
    path: z.enum(['index', 'scan', 'mixed', 'unknown']),
    elapsedMs: z.number(),
    sdkCode: z.string(),
});
const id = z.string().min(1).max(64);
const retrievalModel = z.object({
    id: table,
    name: table,
    provider: table,
    model: table,
    purpose: z.enum(['embedding', 'rerank']),
    dimensions: z.int().positive().optional(),
    isDefault: z.boolean(),
    revision: table,
});
const modelRequest = snapshot.extend({ modelId: table, revision: table, text: z.string().min(1).max(8192) });
const documentFields = z.array(table).min(1).max(8);
// A save is a recipe, not a serialized inference request or result.
const experimentGroup = searchInput
    .pick({
        mode: true,
        limit: true,
        vectorColumn: true,
        textColumn: true,
        metric: true,
        filter: true,
        exact: true,
        postfilter: true,
        nprobes: true,
        refineFactor: true,
    })
    .extend({
        embedding: table.optional(),
        embeddingRevision: table.optional(),
        confirmed: z.boolean().optional(),
        reranker: table.optional(),
        rerankerRevision: table.optional(),
        candidateK: z.int().min(1).max(200).optional(),
        fields: z.array(table).max(8).optional(),
        compare: z.boolean().optional(),
        summary: z.record(z.string().max(64), z.number()).optional(),
    })
    .strict();
const experiment = z.strictObject({
    schema: z.literal(1),
    source: z.enum(['text', 'row', 'raw']),
    text: z.string().max(8192).optional(),
    rowId: rowId.optional(),
    queryHash: z.string().length(64).optional(),
    baseline: z.int().min(0).max(3),
    groups: z.array(experimentGroup).min(1).max(4),
    labels: z.record(rowId, z.int().min(0).max(2)),
});
export type RetrievalModel = z.output<typeof retrievalModel>;
export type Experiment = z.output<typeof experiment>;
const item = snapshot.extend({
    id,
    name: z.string().min(1).max(100),
    kind: z.enum(['search', 'selection', 'experiment']),
    experiment: experiment.optional(),
    search: searchInput.optional(),
    rowIds: rowIds.optional(),
    filter: filter.optional(),
});
const analysis = snapshot.extend({
    jobId: z.string().min(1).max(128).optional(),
    cancel: z.boolean().optional(),
    exact: z.boolean().optional(),
    columns,
    vectorColumn: table.optional(),
    filter: filter.optional(),
    limit: z.int().min(1).max(20000),
    mode: z.enum(['pca', 'umap', 'stats']),
});
export type Version = z.output<typeof version>;
export type Match = z.output<typeof match>;
export type Filter = z.output<typeof predicate>;
export type SnapshotInfo = z.output<typeof description>;
export type RowQuery = z.output<typeof listInput>;
export type RowPage = z.output<typeof page>;
export type SearchInput = z.output<typeof searchInput>;
export type SearchResult = z.output<typeof searchResult>;
export type SavedItem = z.output<typeof item>;
const sqlRecord = snapshot.extend({
    name: z.string().min(1).max(80),
    sql: z.string().min(1).max(32768),
    sources: z.array(snapshot).max(3),
});
export type SqlRecord = z.output<typeof sqlRecord>;
export const contract = defineContract({
    readSqlLibrary: procedure({ input: snapshot, output: z.array(sqlRecord) }),
    writeSqlLibrary: procedure({ input: z.object({ entry: sqlRecord, remove: z.boolean() }), output: z.array(sqlRecord) }),
    getReplay: procedure({ input: z.object({ id: z.string().length(36) }), output: searchInput.nullable() }),
    listDatasets: procedure({ input: z.object({}), output: z.array(z.string()) }),
    getDatasetPage: procedure({
        input: z.object({ table, offset }),
        output: z.object({
            rows: z.array(row).max(50),
            nextOffset: z.number(),
            hasMore: z.boolean(),
            total: z.number().optional(),
            fields: z.array(field),
            binary: z.string().optional(),
            vector: z.string().optional(),
        }),
    }),
    getRecordDetails: procedure({ input: z.object({ table, offset, columns }), output: row }),
    findSimilar: procedure({ input: z.object({ table, offset }), output: z.array(match).max(10) }),
    getVersions: procedure({ input: z.object({ table }), output: z.array(version) }),
    describeSnapshot: procedure({
        input: z.object({ table, version: z.int().positive().optional(), tag: table.optional() }),
        output: description,
    }),
    exportRows: procedure({ input: listInput, output: page }),
    queryRows: procedure({ input: listInput, output: page }),
    readRow: procedure({ input: snapshot.extend({ rowId, columns, thumbnail: z.boolean().optional() }), output: row }),
    listModels: procedure({ input: z.strictObject({}), output: z.array(retrievalModel) }),
    embedQuery: procedure({ input: modelRequest.extend({ column: table }).strict(), output: z.array(z.number()).min(1).max(65536) }),
    rerankRows: procedure({
        input: modelRequest.extend({ fields: documentFields, rowIds: z.array(rowId).min(1).max(200) }).strict(),
        output: z.array(z.object({ index: z.int().nonnegative(), score: z.number() })).max(200),
    }),
    searchRows: procedure({ input: searchInput, output: searchResult }),
    analyzeRows: procedure({ input: analysis, output: z.unknown() }),
    listSaved: procedure({ input: z.object({ table }), output: z.array(item) }),
    saveItem: procedure({ input: z.object({ item }), output: item }),
    deleteItem: procedure({ input: z.object({ id }), output: z.boolean() }),
});
