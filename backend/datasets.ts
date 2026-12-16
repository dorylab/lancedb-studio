import type { BackendContext } from '@getdory/app-backend';

export async function listDatasets(ctx: BackendContext) {
    return ctx.catalog.listTables();
}

export async function layout(ctx: BackendContext, table: string) {
    const fields = await ctx.catalog.describeTable(table);
    const binary = fields.find((field) => /Binary/.test(field.type))?.name;
    const vector = fields.find((field) => /^FixedSizeList\[\d+\]<Float(16|32|64)>$/.test(field.type))?.name;
    return { fields, binary, vector };
}

export async function getDatasetPage(ctx: BackendContext, { table, offset }: { table: string; offset: number }) {
    const schema = await layout(ctx, table);
    // Keep the driver in preview mode. In particular, limit=1 requests
    // full-size values and is reserved for explicit record selection.
    const page = await ctx.data.scan({ table, offset, limit: 50 });
    return { ...schema, ...page };
}
