import type { BackendContext } from '@getdory/app-backend';

export async function getRecordDetails(
    ctx: BackendContext,
    { table, offset, columns }: { table: string; offset: number; columns: string[] },
) {
    const fields = await ctx.catalog.describeTable(table);
    const wanted = new Set(columns);
    const projection = fields.filter((field) => wanted.has(field.name)).map((field) => field.name);
    if (!projection.length || projection.length !== wanted.size) throw Error('INVALID_COLUMN');
    const page = await ctx.data.scan({ table, offset, columns: projection, limit: 1 });
    if (!page.rows.length) throw Error('RECORD_UNAVAILABLE');
    return page.rows[0];
}
