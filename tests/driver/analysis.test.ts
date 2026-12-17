import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test, expect } from 'vitest';
import { createFixture } from '../../fixtures/create.mjs';
import { open } from '../../driver/src';
import type { AnalysisResponse } from '../../shared/analysis';

test('analysis jobs use filtered snapshot IDs, repeatable sampling, full scans and cancellation', async ({ onTestFinished }) => {
    const root = await mkdtemp(join(tmpdir(), 'analysis-'));
    const session = await open({ directory: await createFixture(root, 'sample', 0) });
    onTestFinished(async () => {
        await session.close();
        await rm(root, { recursive: true, force: true });
    });
    const run = (args: Record<string, unknown>) =>
        session.invoke({
            method: 'analyzeRows',
            args: { table: 'products', version: 2, columns: ['id', 'vector', 'thumbnail'], limit: 12, vectorColumn: 'vector', ...args },
        }) as Promise<AnalysisResponse>;
    async function finish(args: Record<string, unknown>) {
        let state = await run(args);
        for (let i = 0; i < 300 && !state.result; i++) {
            await delay(10);
            state = await run({ ...args, jobId: state.jobId });
        }
        if (!state.result) throw Error('timeout');
        return state.result;
    }
    const params = { mode: 'pca', filter: [{ column: 'id', op: 'gt', value: '102' }] };
    const sample = await finish(params);
    expect(sample.total).toBe(21);
    expect(sample.points).toHaveLength(12);
    expect(sample.points.every(([id, x, y, z, v]) => Number(v) > 102 && Number(id) > 100 && [x, y, z].every(Number.isFinite))).toBe(true);
    expect((await finish(params)).points).toEqual(sample.points);
    const umap = await finish({ ...params, mode: 'umap' });
    expect(umap.points.map((p) => p[0])).toEqual(sample.points.map((p) => p[0]));
    const all = await finish({ mode: 'stats', exact: true });
    expect(all.count).toBe(123);
    expect(all.stats.find((c) => c.name === 'id')).toMatchObject({ min: 1, max: 123, mean: 62 });
    expect(all.stats.find((c) => c.name === 'thumbnail')).toMatchObject({ missing: 1, invalid: 1 });
    const { jobId } = await run(params);
    expect((await run({ ...params, jobId, cancel: true })).cancelled).toBe(true);
    await expect(run({ ...params, jobId })).rejects.toThrow('Expired');
});
