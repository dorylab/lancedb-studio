import type { BackendContext } from '@getdory/app-backend';
import type { Version } from '../../../shared/contract';

export async function getVersions(ctx: BackendContext, { table }: { table: string }) {
    const versions = await ctx.driver.invoke<Version[]>('listVersions', { table });
    return versions.sort((a, b) => b.version - a.version);
}
