import { existsSync } from 'node:fs';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { UMAP } from 'umap-js';

export function randomStream(seed = 431) {
    return () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
}
const dot = (a: number[], b: number[]) => {
    let sum = 0;
    for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
    return sum;
};
const add = (a: number[], b: number[], scale: number) => {
    for (let j = 0; j < a.length; j++) a[j] += b[j] * scale;
};

// Power iteration on X'X with residual deflation, never allocating a d by d matrix.
export async function pca(rows: number[][], check: () => void, progress: (x: number) => void) {
    const random = randomStream(),
        d = rows[0].length;
    const zeros = () => Array<number>(d).fill(0);
    const mean = zeros();
    for (const row of rows) add(mean, row, 1 / rows.length);
    for (const row of rows) add(row, mean, -1);
    const scores = rows.map(() => [0, 0, 0]);
    for (let k = 0; k < 3; k++) {
        let axis = Array.from({ length: d }, () => random() - 0.5);
        for (let it = 0; it < 18; it++) {
            const next = zeros();
            for (const row of rows) add(next, row, dot(row, axis));
            const length = Math.sqrt(dot(next, next));
            if (length < 1e-20) return scores;
            for (let j = 0; j < d; j++) next[j] /= length;
            const alignment = dot(axis, next);
            axis = next;
            progress((k + it / 18) / 3);
            await new Promise<void>((resolve) => setImmediate(resolve));
            check();
            if (it > 0 && alignment > 0.999999) break;
        }
        rows.forEach((row, i) => {
            const amount = dot(row, axis);
            scores[i][k] = amount;
            add(row, axis, -amount);
        });
    }
    return scores;
}

async function project(rows: number[][], umap: boolean, signal: AbortSignal, progress: (x: number) => void) {
    if (!umap || rows.length < 5) return pca(rows, () => signal.throwIfAborted(), progress);
    // Seed both the neighbour graph and the layout.
    const model = new UMAP({ nComponents: 3, nEpochs: 100, nNeighbors: Math.min(12, rows.length - 1), random: randomStream() });
    return model.fitAsync(rows, (n) => {
        progress(n / 100);
        return !signal.aborted;
    });
}

if (!isMainThread && workerData?.studioProjection === true) {
    void project(workerData.rows, workerData.umap, new AbortController().signal, (x) => parentPort?.postMessage(x)).then(
        (rows) => parentPort?.postMessage(rows),
        () => parentPort?.postMessage(null),
    );
}

export async function projectVectors(rows: number[][], umap: boolean, signal: AbortSignal, progress: (x: number) => void) {
    signal.throwIfAborted();
    // App Kit builds the native driver as a single CommonJS entry. Source tests
    // run as ESM and exercise the same algorithm without a compiled entry.
    if (typeof __filename === 'undefined' || !__filename.endsWith('.cjs') || !existsSync(__filename))
        return project(rows, umap, signal, progress);
    const worker = new Worker(__filename, { workerData: { studioProjection: true, rows, umap } });
    try {
        return await new Promise<number[][]>((resolve, reject) => {
            signal.addEventListener('abort', () => reject(new Error('Cancelled')), { once: true });
            worker.on('message', (data) =>
                typeof data === 'number' ? progress(data) : data ? resolve(data) : reject(new Error('Projection failed')),
            );
            worker.once('error', reject);
            worker.once('exit', () => reject(new Error('Projection stopped')));
        });
    } finally {
        await worker.terminate();
    }
}
