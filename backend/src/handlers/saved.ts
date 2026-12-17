import type { BackendContext } from '@getdory/app-backend';
import type { SavedItem } from '../../../shared/contract';

// The KV namespace is isolated by organization, user, connection and app.
// Keep each listing within the host's 32-operation/4 MiB invocation budget.
const prefix = 'studio.saved.v1.';
const maxItems = 24;
function key(id: string) {
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) throw Error('INVALID_ITEM_ID');
    return prefix + id;
}

export async function listSaved(ctx: BackendContext, { table }: { table: string }) {
    const keys = await ctx.kv.list(prefix);
    const saved: SavedItem[] = [];
    for (const name of keys.slice(0, maxItems)) {
        const item = await ctx.kv.get<SavedItem>(name);
        if (item?.table === table) saved.push(item);
    }
    return saved;
}

export async function saveItem(ctx: BackendContext, { item }: { item: SavedItem }) {
    const name = key(item.id);
    if (!item.name.trim()) throw Error('INVALID_SAVED_ITEM');
    if (item.kind === 'experiment') {
        const recipe = item.experiment;
        if (
            !recipe ||
            (recipe.queryHash !== undefined && !/^[a-f0-9]{64}$/.test(recipe.queryHash)) ||
            Object.keys(recipe.labels).some((id) => !/^\d{1,20}$/.test(id)) ||
            item.search ||
            item.rowIds ||
            item.filter ||
            recipe.baseline >= recipe.groups.length ||
            recipe.groups.some((g) => g.reranker && ((g.candidateK ?? Math.max(50, g.limit)) < g.limit || !g.fields?.length)) ||
            (recipe.rowId !== undefined && !/^\d{1,20}$/.test(recipe.rowId))
        )
            throw Error('INVALID_SAVED_ITEM');
    } else if (
        item.experiment ||
        (item.kind === 'selection'
            ? !item.rowIds || item.search
            : item.rowIds ||
              !item.search ||
              item.search.generated ||
              item.table !== item.search.table ||
              item.version !== item.search.version)
    ) {
        throw Error('INVALID_SAVED_ITEM');
    }
    if (item.rowIds?.some((id) => !/^\d{1,20}$/.test(id))) throw Error('INVALID_ROW_ID');
    // encodeURIComponent works in the ES-only guest and counts UTF-8 octets.
    if (encodeURIComponent(JSON.stringify(item)).replace(/%[0-9a-f]{2}/gi, 'x').length > 144 * 1024) throw Error('ITEM_TOO_LARGE');
    const keys = await ctx.kv.list(prefix);
    if (keys.length >= maxItems && !keys.includes(name)) throw Error('SAVED_LIMIT');
    await ctx.kv.set(name, item);
    return item;
}

export async function deleteItem(ctx: BackendContext, { id }: { id: string }) {
    await ctx.kv.delete(key(id));
    return true;
}
