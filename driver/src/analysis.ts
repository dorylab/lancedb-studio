import { randomUUID, createHash } from 'node:crypto';
import { DataType } from 'apache-arrow';
import type { AnalysisResponse, AnalysisResult, ColumnStats, Point } from '../../shared/analysis';
import { applyFilters } from './filters';
import { projectVectors, randomStream } from './projection';
import { byteLength, integer, PAGE_BYTES, preview, type Snapshot } from './preview';

type Job = { controller: AbortController; progress: number; result?: AnalysisResult; failed?: boolean; timer: NodeJS.Timeout };
const tasks = new WeakMap<Snapshot, Map<string, Job>>();
export function closeAnalysis(snapshot: Snapshot) {
    for (const job of tasks.get(snapshot)?.values() ?? []) {
        clearTimeout(job.timer);
        job.controller.abort();
    }
    tasks.delete(snapshot);
}
const vector = (item: unknown) => (item && typeof item === 'object' && Symbol.iterator in item ? Array.from(item as Iterable<number>) : []);
const bin = (v: number, lo: number, hi: number) => Math.min(11, Math.max(0, Math.floor((12 * (v - lo)) / (hi - lo || 1))));
function counter(field: Snapshot['fields'][number]) {
    const isVector = DataType.isFixedSizeList(field.type) && DataType.isFloat(field.type.valueType);
    const stat: ColumnStats = {
        name: field.name,
        seen: 0,
        missing: 0,
        invalid: 0,
        zeros: 0,
        repeated: 0,
        unit: isVector ? 'norm' : /Binary/.test(String(field.type)) ? 'bytes' : 'value',
        bins: [],
        top: [],
        issues: { missing: [], invalid: [], zeros: [], repeated: [] },
    };
    const values: number[] = [],
        counts = new Map<string, number>(),
        hashes = new Set<string>();
    const random = randomStream();
    return {
        add(id: string, value: unknown) {
            function issue(key: keyof ColumnStats['issues']) {
                stat[key]++;
                if (stat.issues[key].length < 100) stat.issues[key].push(id);
            }
            if (value == null) {
                issue('missing');
                return;
            }
            let num: number;
            if (isVector) {
                const x = vector(value);
                if (!x.length || !x.every(Number.isFinite)) {
                    issue('invalid');
                    return;
                }
                num = Math.sqrt(x.reduce((acc, n) => acc + n * n, 0));
                if (!num) issue('zeros');
                // Bound the duplicate detector even for a full scan.
                const hash = createHash('sha256').update(new Float64Array(x)).digest('base64');
                if (hashes.has(hash)) issue('repeated');
                else if (hashes.size < 20000) hashes.add(hash);
            } else if (value instanceof Uint8Array) {
                num = value.length;
                const p = preview(value);
                if (typeof p !== 'string' && !(p as { mime: string })?.mime) issue('invalid');
            } else if (typeof value === 'number' || typeof value === 'bigint') {
                num = Number(value);
                if (!Number.isFinite(num)) {
                    issue('invalid');
                    return;
                }
            } else {
                if (typeof value === 'boolean' || typeof value === 'string') {
                    const key = String(value).slice(0, 64);
                    if (counts.size < 10000 || counts.has(key)) counts.set(key, (counts.get(key) ?? 0) + 1);
                }
                return;
            }
            stat.seen++;
            stat.min = Math.min(stat.min ?? num, num);
            stat.max = Math.max(stat.max ?? num, num);
            stat.mean = (stat.mean ?? 0) + (num - (stat.mean ?? 0)) / stat.seen;
            if (values.length < 20000) values.push(num);
            else {
                const slot = Math.floor(random() * stat.seen);
                if (slot < values.length) values[slot] = num;
            }
        },
        finish() {
            if (values.length) {
                stat.bins = Array(12).fill(0);
                for (const n of values) stat.bins[bin(n, stat.min!, stat.max!)]++;
            }
            stat.top = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 6);
            return stat;
        },
    };
}

async function run(snapshot: Snapshot, args: Record<string, unknown>, job: Job) {
    const start = performance.now(),
        { table, fields } = snapshot;
    const signal = job.controller.signal;
    const limit = integer(args.limit, 1, 20000),
        stats = args.mode === 'stats';
    if (!stats && args.mode !== 'pca' && args.mode !== 'umap') throw Error('Mode');
    if (!Array.isArray(args.columns) || !args.columns.length || args.columns.length > 64) throw Error('Columns');
    const columnNames = new Set<string>(args.columns);
    if (!stats) {
        const f = fields.find((f) => f.name === args.vectorColumn);
        if (!f || !DataType.isFixedSizeList(f.type) || !DataType.isFloat(f.type.valueType) || limit * f.type.listSize > 24000000)
            throw Error('Vector budget');
        columnNames.add(f.name);
    }
    const selected = fields.filter((f) => columnNames.has(f.name));
    if (!selected.length || selected.length !== columnNames.size) throw Error('Unknown column');
    const counters = stats ? selected.map(counter) : [];
    const result: AnalysisResult = { total: 0, count: 0, points: [], invalid: [], stats: [], elapsed: 0 };
    const points: Point[] = result.points,
        vectors: number[][] = [];
    const color = args.columns.find((k) => k !== args.vectorColumn);
    const rng = randomStream();
    const ids: bigint[] = [];
    const full = stats && args.exact === true;
    // Sample eligible row identities before retrieving any binary/vector fields.
    const query = applyFilters(table.query().select([]).withRowId(), fields, args.filter);
    async function read(batch: bigint[]) {
        signal.throwIfAborted();
        const rows = await table
            .takeRowIds(batch)
            .select([...columnNames])
            .withRowId()
            .toArray({ timeoutMs: 15000 });
        signal.throwIfAborted();
        for (const row of rows) {
            result.count++;
            const id = String(row._rowid);
            if (stats) {
                counters.forEach((c, i) => c.add(id, row[selected[i].name]));
                continue;
            }
            const x = vector(row[String(args.vectorColumn)]);
            if (!x.length || !x.every(Number.isFinite) || !x.some((v) => v !== 0)) {
                result.invalid.push(id);
                continue;
            }
            vectors.push(x);
            const value = color ? row[color] : null;
            points.push([
                id,
                0,
                0,
                0,
                value == null ? null : typeof value === 'number' && Number.isFinite(value) ? value : String(value).slice(0, 28),
            ]);
        }
        await new Promise<void>((resolve) => setImmediate(resolve));
    }
    const size = selected.some((f) => /Binary/.test(String(f.type))) ? 16 : 256;
    for await (const batch of query) {
        signal.throwIfAborted();
        for (const row of batch) {
            const n = result.total++;
            if (full || n < limit) ids.push(row._rowid);
            else {
                const slot = Math.floor(rng() * (n + 1));
                if (slot < limit) ids[slot] = row._rowid;
            }
            if (full && ids.length === size) await read(ids.splice(0));
        }
        job.progress = ((full ? 0.95 : 0.15) * result.total) / Math.max(1, snapshot.total);
    }
    if (!full) ids.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    for (let i = 0; i < ids.length; i += size) {
        await read(ids.slice(i, i + size));
        job.progress = 0.15 + ((stats ? 0.8 : 0.25) * (i + 1)) / ids.length;
    }
    if (vectors.length) {
        const coordinates = await projectVectors(vectors, args.mode === 'umap', signal, (x) => (job.progress = 0.4 + 0.58 * x));
        coordinates.forEach(([x, y, z], i) => {
            const p = points[i];
            p[1] = +x.toPrecision(7);
            p[2] = +y.toPrecision(7);
            p[3] = +z.toPrecision(7);
        });
    }
    result.stats = counters.map((c) => c.finish());
    result.elapsed = Math.round(performance.now() - start);
    if (byteLength(result) > PAGE_BYTES) throw Error('Analysis too large');
    return result;
}

export async function analyzeRows(snapshot: Snapshot, args: Record<string, unknown>, signal?: AbortSignal): Promise<AnalysisResponse> {
    signal?.throwIfAborted();
    const jobs = tasks.get(snapshot) ?? new Map<string, Job>();
    tasks.set(snapshot, jobs);
    if (typeof args.jobId === 'string') {
        const jobId = args.jobId,
            job = jobs.get(jobId);
        if (!job) throw Error('Expired analysis');
        if (job.failed || job.result || args.cancel) {
            jobs.delete(jobId);
            clearTimeout(job.timer);
            if (args.cancel) {
                job.controller.abort();
                return { jobId, progress: 0, cancelled: true };
            }
            if (job.failed) throw Error('Analysis failed');
            return { jobId, progress: 1, result: job.result };
        }
        job.timer.refresh();
        return { jobId, progress: job.progress };
    }
    if (jobs.size >= 3) throw Error('Too many jobs');
    const jobId = randomUUID(),
        controller = new AbortController();
    const timer = setTimeout(() => {
        controller.abort();
        jobs.delete(jobId);
    }, 60000);
    timer.unref();
    const job: Job = { controller, progress: 0, timer };
    jobs.set(jobId, job);
    void run(snapshot, args, job).then(
        (result) => (job.result = result),
        () => (job.failed = true),
    );
    return { jobId, progress: 0 };
}
