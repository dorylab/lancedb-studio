import { expect, test, vi } from 'vitest';
import { csvField, exportSelection } from '../../frontend/src/datasets/Library';
import { compareResults, parseVector } from '../../frontend/src/search/Search';
import { defaultMetric, type Dataset, type Result, type Snapshot } from '../../frontend/src/types';

test('accepts only complete finite vectors and chooses the indexed metric for the selected column', () => {
    expect(parseVector('1, 0.4, 3e-2', 3)).toEqual([1, 0.4, 0.03]);
    expect(parseVector('[1, 0.4, 0.03]', 3)).toEqual([1, 0.4, 0.03]);
    for (const bad of ['1,2', '1,2,', '1,,2', '1,null,3', '1,Infinity,3', '[1,"2",3]', '[1,null,3]'])
        expect(parseVector(bad, 3)).toBeUndefined();
    const snapshot = {
        indexes: [
            { name: 'a', type: 'IVF', columns: ['a'], metric: 'dot' },
            { name: 'b', type: 'IVF', columns: ['b'], metric: 'cosine' },
        ],
    } as Snapshot;
    expect(defaultMetric(snapshot, 'b')).toBe('cosine');
    expect(defaultMetric(snapshot, 'other')).toBe('l2');
});

test('compare snapshot row IDs and use the exact result length as the denominator', () => {
    function result(...ids: string[]): Result {
        return { rows: ids.map((rowId) => ({ rowId, row: { id: 1 } })), plan: '', path: 'index', elapsedMs: 1, sdkCode: '' };
    }
    expect(compareResults(result('1', '5', '9'), result('5', '2'))).toEqual({ common: 1, recall: 0.5, extra: 2, missed: 1 });
    expect(compareResults(result('7'), result()).recall).toBeNull();
});

test('review files keep exact identifiers and export selected scalar columns in multiple pages', async () => {
    const ids = ['18446744073709551613', '4'];
    const invoke = vi.fn(async (_method: string, { offset }: { offset: number }) => ({
        rows: [{ rowId: ids[offset], row: { name: offset === 0 ? '=1+1' : 'two, "quoted"' } }],
    }));
    const dataset = {
        table: 'demo',
        snapshot: { version: 12 },
        app: { backend: { invoke } },
        selected: ids,
        filters: [{ column: 'split', op: 'eq', value: 'train' }],
    } as unknown as Dataset;
    const signal = new AbortController().signal;
    const manifest = JSON.parse(await exportSelection(dataset, 'json', [], signal));
    expect(manifest).toEqual({ table: 'demo', version: 12, rowIds: ids, filter: dataset.filters });
    expect(invoke).not.toHaveBeenCalled();
    const csv = await exportSelection(dataset, 'csv', ['name'], signal);
    expect(csv).toBe('"name"\r\n"\'=1+1"\r\n"two, ""quoted"""\n');
    expect(csvField(-2)).toBe('"-2"');
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(invoke).toHaveBeenLastCalledWith(
        'exportRows',
        { table: 'demo', rowIds: ids, version: 12, offset: 1, limit: 200, columns: ['name'] },
        { signal },
    );
    expect(
        (await exportSelection(dataset, 'jsonl', ['name'], signal))
            .trim()
            .split('\n')
            .map((line) => JSON.parse(line)),
    ).toEqual([{ name: '=1+1' }, { name: 'two, "quoted"' }]);
    await expect(exportSelection(dataset, 'csv', ['name'], AbortSignal.abort())).rejects.toThrow();
});
