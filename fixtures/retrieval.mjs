// Build a fresh local fixture under fixtures/retrieval. No existing table is modified.
import { createRequire } from 'node:module';
import { lstat, mkdir, mkdtemp, readdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { corpus, embedWords, wordModel } from './retrieval-models.mjs';

const fromDriver = createRequire(new URL('../driver/package.json', import.meta.url));
const { connect, Index } = fromDriver('@lancedb/lancedb');
const { Schema, Field, FixedSizeList, Float32, Int32, Utf8 } = fromDriver('apache-arrow');

function examples() {
    const colors = ['red', 'amber', 'blue', 'violet', 'green', 'black', 'white', 'gold'];
    const shapes = ['square', 'circle', 'star', 'triangle', 'moon', 'cube', 'sphere', 'diamond'];
    const materials = ['paper', 'clay', 'glass', 'wood'];
    const rooms = ['studio', 'gallery'];
    const rows = [];
    for (const color of colors)
        for (const shape of shapes)
            for (const material of materials)
                for (const topic of rooms) {
                    const id = rows.length + 1;
                    const title = color + ' ' + shape + ' #' + id;
                    const body = [color, shape, 'made of', material, 'in the', topic].join(' ');
                    rows.push({ id, title, topic, body, vector: embedWords(body) });
                }
    return rows;
}

async function writeTable(db, name, model, dimensions, rows) {
    const vector = new FixedSizeList(dimensions, new Field('item', new Float32(), false));
    const schema = new Schema([
        new Field('id', new Int32(), false),
        new Field('title', new Utf8(), false),
        new Field('topic', new Utf8(), false),
        new Field('body', new Utf8(), false),
        new Field('vector', vector, false, new Map([['embedding_model', model]])),
    ]);
    const table = await db.createTable(name, rows, { schema });
    try {
        await table.createIndex('body', { config: Index.fts() });
        if (model === wordModel) await table.createIndex('vector', { config: Index.ivfFlat({ numPartitions: 8, distanceType: 'cosine' }) });
        const field = (await table.schema()).fields.find((f) => f.name === 'vector');
        if (
            field?.metadata.get('embedding_model') !== model ||
            field.type.listSize !== dimensions ||
            (await table.countRows()) !== rows.length
        )
            throw Error('Retrieval fixture validation failed.');
    } finally {
        table.close();
    }
}

async function build(directory) {
    const db = await connect(directory);
    try {
        await writeTable(db, 'words', wordModel, 64, examples());
        await writeTable(
            db,
            'sentences',
            corpus.model,
            512,
            corpus.documents.map((row, i) => ({ id: i + 1, ...row })),
        );
    } finally {
        db.close();
    }
}

if (import.meta.main) {
    const parent = join(import.meta.dirname, 'retrieval');
    const target = join(parent, 'data');
    await mkdir(parent, { recursive: true });
    if (!(await lstat(parent)).isDirectory()) throw Error('Expected a local fixture directory.');
    const existing = await lstat(target).catch((error) => {
        if (error.code !== 'ENOENT') throw error;
    });
    if (existing) {
        if (!existing.isDirectory()) throw Error('Expected a local data directory.');
        const files = await readdir(target);
        if (!['words.lance', 'sentences.lance'].every((file) => files.includes(file)))
            throw Error('Unexpected data in fixtures/retrieval/data. Keeping existing files.');
        console.log('Keeping existing fixtures/retrieval/data.');
    } else {
        const staging = await mkdtemp(join(parent, 'build-'));
        try {
            await build(staging);
            await rename(staging, target);
        } finally {
            await rm(staging, { force: true, recursive: true });
        }
        console.log('Created fixtures/retrieval/data with 512 word-hash rows and 16 precomputed sentence vectors.');
    }
}
