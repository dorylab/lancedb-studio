import { expect, test, vi } from 'vitest';
import type { Dataset, Result } from '../../frontend/src/types';
import { batch } from '../../frontend/src/search/execute';
import {
    annRecall,
    candidateCount,
    quality,
    rank,
    validate,
    type Group,
    type Model,
    type Source,
} from '../../frontend/src/search/experiment';

const text: Source = { source: 'text', text: 'amber', raw: '', rowId: '' };
const model: Model = {
    id: 'm',
    purpose: 'embedding',
    model: 'words',
    provider: 'local',
    name: 'Text',
    revision: 'v1',
    dimensions: 2,
    isDefault: true,
};
const vector: Group = { mode: 'vector', limit: 2, vectorColumn: 'embedding', embedding: model.id, embeddingRevision: model.revision };
const ranked: Group = { ...vector, reranker: 'r', rerankerRevision: 'v2', fields: ['title'], compare: true };
function result(ids: string[], path: Result['path'] = 'index'): Result {
    return { rows: ids.map((rowId) => ({ rowId, row: { title: 'Record ' + rowId } })), elapsedMs: 1, path, plan: '', sdkCode: '' };
}
function setup() {
    const invoke = vi.fn(async (method: string, input: Record<string, unknown>, options: { signal: AbortSignal }) => {
        options.signal.throwIfAborted();
        if (method === 'embedQuery') return [1, 0];
        if (method === 'searchRows') return input.exact ? result(['3', '1'], 'scan') : result(['1', '2', '3']);
        if (method === 'rerankRows')
            return [
                { index: 1, score: 0 },
                { index: 2, score: 1 },
                { index: 0, score: 0.8 },
            ];
        throw Error('Unexpected procedure');
    });
    const authorize = vi.fn(async () => true);
    const dataset = {
        app: { backend: { invoke }, ai: { authorize } },
        table: 'images',
        columns: ['title'],
        mapping: { title: 'title' },
        snapshot: {
            version: 4,
            indexes: [],
            fields: [
                { name: 'embedding', kind: 'vector', dimensions: 2, embeddingModel: 'words' },
                { name: 'title', kind: 'scalar', type: 'Utf8' },
            ],
        },
    } as unknown as Dataset;
    return { dataset, invoke, authorize };
}

test('model binding validates known and unknown spaces and dimensions before running', () => {
    const {
        dataset: { snapshot },
    } = setup();
    expect(validate(vector, text, snapshot, [model])).toBeUndefined();
    expect(validate(vector, text, snapshot, [{ ...model, model: 'other' }])).toBe('modelConflict');
    expect(validate(vector, text, snapshot, [{ ...model, dimensions: 3 }])).toBe('modelDimension');
    expect(validate(vector, text, snapshot, [{ ...model, revision: 'updated' }])).toBe('modelMissing');
    delete snapshot.fields[0].embeddingModel;
    expect(validate(vector, text, snapshot, [model])).toBe('unknownSpace');
    expect(validate({ ...vector, confirmed: true }, text, snapshot, [model])).toBeUndefined();
    expect(validate({ ...vector, mode: 'hybrid' }, text, snapshot, [model])).toBe('needsFts');
    expect(validate({ ...vector, metric: 'cosine' }, { ...text, source: 'raw', raw: '0,0' }, snapshot, [])).toBe('zeroVector');
    expect(candidateCount(ranked)).toBe(50);
    expect(candidateCount({ ...ranked, limit: 120 })).toBe(120);
});

test('one embedding across four groups, rerank only via row references and ANN recall before rerank', async () => {
    const { dataset, invoke } = setup();
    const requests = [vector, ranked, vector, vector].map((group) => ({ group, signal: new AbortController().signal }));
    const execute = batch(dataset, text, requests);
    const results = await Promise.all(requests.map(execute));
    expect(invoke.mock.calls.filter(([method]) => method === 'embedQuery')).toHaveLength(1);
    const rerank = invoke.mock.calls.find(([method]) => method === 'rerankRows');
    expect(rerank?.[1]).toEqual({
        table: 'images',
        version: 4,
        rowIds: ['1', '2', '3'],
        fields: ['title'],
        text: 'amber',
        modelId: 'r',
        revision: 'v2',
    });
    const outcome = results[1].outcome!;
    expect(outcome.final.rows.map((r) => r.rowId)).toEqual(['3', '1']);
    expect(outcome.scores?.['3']).toEqual({ score: 1, original: 3, rank: 1 });
    expect(annRecall(outcome)).toBe(0.5);
    expect(annRecall({ ...outcome, input: { ...outcome.input, postfilter: true } })).toBeUndefined();
    expect(annRecall({ ...outcome, input: { ...outcome.input, mode: 'hybrid' } })).toBeUndefined();
    expect(outcome.input.generated).toBe(true);
    expect(outcome.input.text).toBeUndefined();
});

test('one cancelled group leaves another group and the shared embedding intact', async () => {
    const { dataset, invoke } = setup();
    const controllers = [new AbortController(), new AbortController()];
    const requests = controllers.map(({ signal }) => ({ group: vector, signal }));
    const execute = batch(dataset, text, requests);
    invoke.mockImplementationOnce(async (_method, _input, { signal }) => {
        controllers[0].abort();
        signal.throwIfAborted();
        return [1, 0];
    });
    const [a, b] = await Promise.all(requests.map(execute));
    expect(a.outcome).toBeUndefined();
    expect(b.outcome?.final.rows.length).toBe(2);
    expect(invoke).toHaveBeenCalledTimes(2);
});

test('denied authorization and malformed rerank results preserve isolation and completed retrieval', async () => {
    const { dataset, invoke, authorize } = setup();
    const requests = [{ group: vector, signal: new AbortController().signal }];
    authorize.mockResolvedValueOnce(false);
    expect((await batch(dataset, text, requests)(requests[0])).failure).toBe('authorizationFailed');
    expect(invoke).not.toHaveBeenCalled();
    const bad = { group: ranked, signal: new AbortController().signal };
    const fallback = invoke.getMockImplementation()!;
    invoke.mockImplementation((method, input, options) =>
        method === 'rerankRows' ? Promise.resolve([]) : fallback(method, input, options),
    );
    const output = await batch(dataset, text, [bad])(bad);
    expect(output.failure).toBe('invalidResponse');
    expect(output.outcome?.final).toBe(output.outcome?.original);
    expect(() =>
        rank(
            result(['1', '2']),
            [
                { index: 0, score: 1 },
                { index: 0, score: 0 },
            ],
            2,
        ),
    ).toThrow();
});

test('manual quality uses a pooled ideal ranking and requires full coverage', () => {
    const results = [result(['a', 'b']), result(['b', 'c'])];
    expect(quality(results, { a: 2, b: 1 }).forResult(results[0])).toBeUndefined();
    const pool = quality(results, { a: 0, b: 1, c: 2 });
    expect(pool.count).toBe(3);
    expect(pool.forResult(results[0])!.precision).toBe(0.5);
    expect(pool.forResult(results[1])!.precision).toBe(1);
    expect(pool.forResult(results[0])!.ndcg).toBeLessThan(pool.forResult(results[1])!.ndcg);
    expect(pool.forResult(result(['c', 'b']))!.ndcg).toBe(1);
});
