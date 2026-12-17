import type { Dataset, Query, Result } from '../types';
import { candidateCount, parseVector, rank, searchProjection, type Group, type Outcome, type Source } from './experiment';

export type Failure =
    | 'authorizationFailed'
    | 'embeddingFailed'
    | 'searchFailed'
    | 'rerankFailed'
    | 'exactFailed'
    | 'modelDimension'
    | 'zeroVector'
    | 'modelMissing'
    | 'modelTimeout'
    | 'candidateText'
    | 'candidateSize'
    | 'invalidResponse';
export type Execution = { outcome?: Outcome; failure?: Failure };

type Request = { group: Group; signal: AbortSignal };
const head = (result: Result, k: number) => ({ ...result, rows: result.rows.slice(0, k) });

// User-triggered batch only. The cache and abort ownership end with the batch.
// Authorization dialogs are serialized to avoid multiple modal prompts at once.
export function batch(dataset: Dataset, source: Source, requests: Request[]) {
    const { app, table, snapshot } = dataset;
    const { version } = snapshot;
    const text = source.text.trim();
    const vectors = new Map<string, Promise<number[]>>();
    const permissions = new Map<string, Promise<void>>();
    let pending = Promise.resolve();
    const authorize = (input: Parameters<typeof app.ai.authorize>[0], signal: AbortSignal): Promise<void> => {
        const id = JSON.stringify(input);
        const granted = permissions.get(id);
        if (granted)
            return granted.catch((error: unknown) => {
                // A cancelled owner does not veto another group. Refusals are shared.
                if (!signal.aborted && permissions.get(id) !== granted) return authorize(input, signal);
                throw error;
            });
        const check = pending.then(async () => {
            signal.throwIfAborted();
            if (!(await app.ai.authorize(input, { signal }))) throw Error('DENIED');
        });
        permissions.set(id, check);
        pending = check.catch(() => {
            if (signal.aborted) permissions.delete(id);
        });
        return check;
    };
    const key = (g: Group) => JSON.stringify([g.embedding, g.embeddingRevision]);
    function embedding(group: Group, signal: AbortSignal) {
        const id = key(group);
        const existing = vectors.get(id);
        if (existing) return existing;
        const controller = new AbortController();
        const owners = requests.filter((r) => r.group.mode !== 'fts' && key(r.group) === id).map((r) => r.signal);
        const check = () => {
            if (owners.every((owner) => owner.aborted)) controller.abort();
        };
        for (const owner of owners) owner.addEventListener('abort', check, { once: true });
        check();
        signal.throwIfAborted();
        const promise = app.backend
            .invoke(
                'embedQuery',
                { table, version, text, column: group.vectorColumn!, modelId: group.embedding!, revision: group.embeddingRevision! },
                { signal: controller.signal, timeoutMs: 30000 },
            )
            .finally(() => owners.forEach((owner) => owner.removeEventListener('abort', check)));
        vectors.set(id, promise);
        return promise;
    }
    async function run({ group, signal }: Request): Promise<Execution> {
        let failure: Failure = 'searchFailed';
        let outcome: Outcome | undefined;
        const start = performance.now();
        const times: Outcome['times'] = { totalMs: 0, searchMs: 0 };
        try {
            const { mode, limit, vectorColumn, metric, textColumn, postfilter, exact, filter, nprobes, refineFactor } = group;
            const input: Query = {
                table,
                version,
                mode,
                limit: candidateCount(group),
                columns: searchProjection(dataset),
                filter,
                ...(mode !== 'vector' ? { text, textColumn } : {}),
            };
            if (mode !== 'fts') {
                Object.assign(input, { vectorColumn, metric, postfilter, exact, ...(!exact ? { nprobes, refineFactor } : {}) });
                if (source.source === 'row') input.rowId = source.rowId;
                if (source.source === 'raw') input.vector = parseVector(source.raw);
                if (source.source === 'text') {
                    failure = 'authorizationFailed';
                    await authorize(
                        {
                            purpose: 'embedding',
                            table,
                            version,
                            text,
                            column: vectorColumn!,
                            modelId: group.embedding!,
                            revision: group.embeddingRevision!,
                        },
                        signal,
                    );
                    signal.throwIfAborted();
                    failure = 'embeddingFailed';
                    const before = performance.now();
                    const vector = await embedding(group, signal);
                    times.embeddingMs = performance.now() - before;
                    if (
                        vector.length !== snapshot.fields.find((f) => f.name === vectorColumn)?.dimensions ||
                        !vector.every((n) => Number.isFinite(n) && Number.isFinite(Math.fround(n)))
                    )
                        return { failure: 'modelDimension' };
                    if (metric === 'cosine' && !vector.some((n) => Math.fround(n))) return { failure: 'zeroVector' };
                    input.vector = vector;
                    input.generated = true;
                }
            }
            failure = 'searchFailed';
            signal.throwIfAborted();
            const before = performance.now();
            const candidates = await app.backend.invoke('searchRows', input, { signal, timeoutMs: 30000 });
            times.searchMs = performance.now() - before;
            const original = head(candidates, limit);
            outcome = { input, original, final: original, times };
            if (group.compare && !exact && mode === 'vector') {
                failure = 'exactFailed';
                const scan = { ...input, exact: true };
                delete scan.nprobes;
                delete scan.refineFactor;
                signal.throwIfAborted();
                outcome.exact = head(await app.backend.invoke('searchRows', scan, { signal, timeoutMs: 30000 }), limit);
            }
            if (group.reranker && candidates.rows.length) {
                const params = { table, version, text, fields: group.fields!, modelId: group.reranker, revision: group.rerankerRevision! };
                failure = 'authorizationFailed';
                await authorize({ ...params, purpose: 'rerank', candidateK: input.limit }, signal);
                signal.throwIfAborted();
                failure = 'rerankFailed';
                const then = performance.now();
                const response = await app.backend.invoke(
                    'rerankRows',
                    { ...params, rowIds: candidates.rows.map((r) => r.rowId) },
                    { signal, timeoutMs: 30000 },
                );
                Object.assign(outcome, rank(candidates, response, limit));
                times.rerankMs = performance.now() - then;
            }
            return { outcome };
        } catch (error) {
            if (error instanceof Error) {
                const code = error.message;
                if (error.name === 'TimeoutError' || code === 'AI_TIMEOUT') failure = 'modelTimeout';
                if (code === 'RERANK_TEXT_MISSING') failure = 'candidateText';
                if (code === 'MESSAGE_TOO_LARGE' && failure === 'rerankFailed') failure = 'candidateSize';
                if (code === 'AI_CONSENT_REQUIRED') failure = 'authorizationFailed';
                if (code === 'AI_MODEL_UNAVAILABLE') failure = 'modelMissing';
                if (code === 'AI_DIMENSION_MISMATCH') failure = 'modelDimension';
                if (code === 'INVALID_AI_RESPONSE' || code === 'RERANK_INVALID') failure = 'invalidResponse';
            }
            return { outcome, failure };
        } finally {
            times.totalMs = performance.now() - start;
        }
    }
    return run;
}
