import { defineBackend } from '@getdory/app-backend';
import { contract, type SearchInput, type SqlRecord } from '../../shared/contract';
import { getDatasetPage, listDatasets } from './handlers/datasets';
import { getRecordDetails } from './handlers/records';
import { findSimilar } from './handlers/similar';
import { getVersions } from './handlers/versions';
import { listSaved, saveItem, deleteItem } from './handlers/saved';

const sqlKey = 'studio.sql.v1';
export default defineBackend(contract, {
    async readSqlLibrary(ctx, { table, version }) {
        return ((await ctx.kv.get<SqlRecord[]>(sqlKey)) ?? []).filter((x) => x.table === table && x.version === version);
    },
    async writeSqlLibrary(ctx, { entry, remove }) {
        if (!entry.name.trim() || !entry.sql.trim()) throw Error('INVALID_SQL_RECORD');
        const current = (await ctx.kv.get<SqlRecord[]>(sqlKey)) ?? [];
        const next = current.filter((x) => x.table !== entry.table || x.version !== entry.version || x.name !== entry.name);
        if (!remove) next.unshift(entry);
        if (next.length > 64 || encodeURIComponent(JSON.stringify(next)).replace(/%[a-f0-9]{2}/gi, 'x').length > 224 * 1024)
            throw Error('LIBRARY_LIMIT');
        await ctx.kv.set(sqlKey, next);
        return next.filter((x) => x.table === entry.table && x.version === entry.version);
    },
    async getReplay(ctx, { id }) {
        if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id)) throw Error('INVALID_REFERENCE');
        return (await ctx.kv.get<SearchInput>('studio.replay.v1.' + id)) ?? null;
    },
    listDatasets,
    getDatasetPage,
    getRecordDetails,
    findSimilar,
    getVersions,
    describeSnapshot: (ctx, input) => ctx.driver.invoke('describeSnapshot', input),
    queryRows: (ctx, input) => ctx.driver.invoke('queryRows', input),
    exportRows: (ctx, input) => ctx.driver.invoke('exportRows', input),
    readRow: (ctx, input) => ctx.driver.invoke('readRow', input),
    listModels: (ctx) => ctx.ai.listModels({}),
    embedQuery: (ctx, input) => ctx.ai.embed(input),
    rerankRows: (ctx, input) => ctx.ai.rerank(input),
    searchRows: (ctx, input) => ctx.driver.invoke('searchRows', input),
    analyzeRows: (ctx, input) => ctx.driver.invoke('analyzeRows', input),
    listSaved,
    saveItem,
    deleteItem,
});
