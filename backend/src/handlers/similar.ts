import type { BackendContext } from '@getdory/app-backend';
import type { Match } from '../../../shared/contract';
import { layout } from './datasets';

export async function findSimilar(ctx: BackendContext, { table, offset }: { table: string; offset: number }) {
    const { vector } = await layout(ctx, table);
    if (!vector) throw Error('VECTOR_UNAVAILABLE');
    const matches = await ctx.driver.invoke<Match[]>('searchSimilar', { table, offset, vectorColumn: vector, limit: 10 });
    const ordered = matches.filter((match) => Number.isFinite(match.distance)).sort((a, b) => a.distance - b.distance);
    const seen = new Set<string>();
    return ordered
        .filter((match) => {
            if (seen.has(match.rowId)) return false;
            seen.add(match.rowId);
            return true;
        })
        .slice(0, 10);
}
