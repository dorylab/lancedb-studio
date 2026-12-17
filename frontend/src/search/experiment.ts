import type { BackendMethods } from '@dory/generated';
import { defaultMetric, type Dataset, type Field, type Item, type Query, type Result, type Snapshot } from '../types';

export type Model = BackendMethods['listModels']['output'][number];
export type Experiment = NonNullable<Item['experiment']>;
export type Group = Experiment['groups'][number];
export type Source = { source: Experiment['source']; text: string; raw: string; rowId: string };
export type Scores = Record<string, { rank: number; original: number; score: number }>;
export type Outcome = {
    input: Query;
    original: Result;
    final: Result;
    exact?: Result;
    scores?: Scores;
    times: { totalMs: number; searchMs: number; embeddingMs?: number; rerankMs?: number };
};

export function searchProjection({ snapshot, mapping, columns }: Dataset) {
    const allowed = snapshot.fields.filter((f) => columns.includes(f.name) && f.kind === 'scalar').map((f) => f.name);
    const names = [...new Set([mapping.title, mapping.image, ...allowed].filter((v): v is string => !!v))];
    return names.length ? names.slice(0, 512) : columns.slice(0, 1);
}

export function parseVector(value: string, dimensions?: number) {
    const s = value.trim();
    if (!s || /(^,|,$|,\s*,)/.test(s)) return;
    try {
        const numbers = s.startsWith('[') ? JSON.parse(s) : s.split(/[,\s]+/).map(Number);
        if (
            Array.isArray(numbers) &&
            numbers.length &&
            numbers.length <= 65536 &&
            (!dimensions || dimensions === numbers.length) &&
            numbers.every((v) => Number.isFinite(v) && Number.isFinite(Math.fround(v)))
        )
            return numbers as number[];
    } catch {
        return;
    }
}

export function compareResults(a: Result, b: Result) {
    const ids = new Set(a.rows.map((r) => r.rowId));
    const common = b.rows.filter((r) => ids.has(r.rowId)).length;
    return { common, missed: b.rows.length - common, extra: a.rows.length - common, recall: b.rows.length ? common / b.rows.length : null };
}

export function indexedText(snapshot: Snapshot) {
    const indexed = new Set(snapshot.indexes.filter((i) => /fts|inverted|full.?text/i.test(i.type)).flatMap((i) => i.columns));
    return snapshot.fields.filter((f) => indexed.has(f.name));
}
export const documentField = (f: Field) => f.kind === 'scalar' && /^(large)?(utf8|string|text)$/i.test(f.type);

export function initialGroup(dataset: Dataset, input?: Query, compare = false): Group {
    const { snapshot, mapping } = dataset;
    const vectorColumn = input?.vectorColumn ?? mapping.vector;
    return {
        mode: input?.mode ?? (vectorColumn ? 'vector' : 'fts'),
        vectorColumn,
        textColumn: input?.textColumn ?? indexedText(snapshot)[0]?.name,
        metric: input?.metric ?? defaultMetric(snapshot, vectorColumn),
        limit: input?.limit ?? 10,
        filter: input?.filter ?? dataset.filters,
        postfilter: input?.postfilter,
        exact: input?.exact,
        nprobes: input?.nprobes,
        refineFactor: input?.refineFactor,
        compare,
    };
}

export function modelFor(group: Group, models: Model[], column?: Field) {
    const choices = models.filter((m) => m.purpose === 'embedding');
    return group.embedding
        ? choices.find((m) => m.id === group.embedding && (!group.embeddingRevision || m.revision === group.embeddingRevision))
        : (choices.find((m) => column?.embeddingModel && m.model === column.embeddingModel) ??
              choices.find((m) => m.isDefault) ??
              choices[0]);
}

export function withModel(group: Group, models: Model[], snapshot: Snapshot, source: Source): Group {
    if (source.source !== 'text' || group.mode === 'fts' || group.embedding) return group;
    const model = modelFor(
        group,
        models,
        snapshot.fields.find((f) => f.name === group.vectorColumn),
    );
    return { ...group, embedding: model?.id, embeddingRevision: model?.revision };
}

export function candidateCount(group: Group) {
    return group.reranker ? (group.candidateK ?? Math.max(50, group.limit)) : group.limit;
}

const positive = (n: number, max: number) => Number.isInteger(n) && n > 0 && n <= max;
export function validate(group: Group, source: Source, snapshot: Snapshot, models: Model[]) {
    const { mode, limit, filter, reranker, fields } = group;
    const { text, rowId, raw } = source;
    if (!positive(limit, 200)) return 'invalidK';
    if (
        filter?.some(
            (f) =>
                !snapshot.fields.some((s) => s.name === f.column && s.kind === 'scalar') ||
                (!['isNull', 'notNull'].includes(f.op) && !f.value),
        )
    )
        return 'queryError';
    if ((mode !== 'vector' || source.source === 'text' || reranker) && !text.trim()) return 'needQuery';
    if (mode !== 'vector' && !indexedText(snapshot).some((f) => f.name === group.textColumn)) return 'needsFts';
    if (mode !== 'fts') {
        const column = snapshot.fields.find((f) => f.name === group.vectorColumn && f.kind === 'vector');
        if (!column?.dimensions) return 'noVector';
        if (
            !group.exact &&
            ((group.nprobes !== undefined && !positive(group.nprobes, 65536)) ||
                (group.refineFactor !== undefined && !positive(group.refineFactor, 100)))
        )
            return 'invalidAdvanced';
        if (source.source === 'row' && !/^\d{1,20}$/.test(rowId)) return 'needRow';
        if (source.source === 'raw') {
            const vector = parseVector(raw, column.dimensions);
            if (!vector) return 'dimensionsError';
            if (group.metric === 'cosine' && !vector.some((n) => Math.fround(n))) return 'zeroVector';
        }
        if (source.source === 'text') {
            const model = modelFor(group, models, column);
            if (!model) return 'modelMissing';
            if (model.dimensions && model.dimensions !== column.dimensions) return 'modelDimension';
            if (column.embeddingModel && model.model !== column.embeddingModel) return 'modelConflict';
            if (!column.embeddingModel && (!group.confirmed || group.embeddingRevision !== model.revision)) return 'unknownSpace';
        }
    }
    if (reranker) {
        if (
            !models.some(
                (m) => m.purpose === 'rerank' && m.id === reranker && (!group.rerankerRevision || group.rerankerRevision === m.revision),
            )
        )
            return 'modelMissing';
        if (
            !fields?.length ||
            fields.length > 8 ||
            !fields.every((name) => snapshot.fields.some((f) => name === f.name && documentField(f)))
        )
            return 'needFields';
        if (!positive(candidateCount(group), 200) || candidateCount(group) < limit) return 'invalidCandidate';
    }
}

export function fingerprint(source: Source) {
    return JSON.stringify([
        source.source,
        source.text.trim(),
        source.source === 'row' ? source.rowId : source.source === 'raw' ? parseVector(source.raw) : null,
    ]);
}
export async function queryHash(source: Source) {
    if (!crypto.subtle) return;
    const bytes = new TextEncoder().encode(fingerprint(source));
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    return Array.from(digest, (n) => n.toString(16).padStart(2, '0')).join('');
}

// Exact scans are launched from the same bound query, using the same candidate pool.
// Do not use an independently configured comparison group as ground truth.
export function annRecall(result: Outcome) {
    const { original, exact, input } = result;
    if (
        !exact ||
        input.mode !== 'vector' ||
        input.postfilter ||
        input.exact ||
        (original.path !== 'index' && original.path !== 'mixed') ||
        exact.path !== 'scan'
    )
        return;
    return compareResults(original, exact).recall ?? undefined;
}

export function overlap(a: Result, b: Result, k: number) {
    const ids = new Set(a.rows.slice(0, k).map((row) => row.rowId));
    return b.rows.slice(0, k).filter((row) => ids.has(row.rowId)).length / k;
}

function dcg(grades: number[]) {
    return grades.reduce((sum, grade, i) => sum + (2 ** grade - 1) / Math.log2(i + 2), 0);
}
export function quality(results: Result[], labels: Experiment['labels']) {
    const ids = new Set(results.flatMap((r) => r.rows.map((row) => row.rowId)));
    const pool: number[] = [];
    for (const id of ids) if (labels[id] !== undefined) pool.push(labels[id]);
    pool.sort((a, b) => b - a);
    return {
        annotated: pool.length,
        count: ids.size,
        forResult(result: Result, k = result.rows.length) {
            if (!result.rows.length || pool.length !== ids.size) return;
            const grades = result.rows.map((r) => labels[r.rowId]);
            const ideal = dcg(pool.slice(0, k));
            return { precision: grades.filter((r) => r > 0).length / k, ndcg: ideal ? dcg(grades) / ideal : 0 };
        },
    };
}

export function rank(candidates: Result, response: { index: number; score: number }[], limit: number) {
    if (
        response.length !== candidates.rows.length ||
        new Set(response.map((r) => r.index)).size !== response.length ||
        response.some((r) => !Number.isInteger(r.index) || !candidates.rows[r.index] || !Number.isFinite(r.score))
    )
        throw Error('RERANK_INVALID');
    const scores: Scores = {};
    const rows = [...response]
        .sort((a, b) => b.score - a.score || a.index - b.index)
        .map(({ index, score }, i) => {
            const row = candidates.rows[index];
            scores[row.rowId] = { rank: i + 1, original: index + 1, score };
            return row;
        });
    return { scores, final: { ...candidates, rows: rows.slice(0, limit) } };
}
