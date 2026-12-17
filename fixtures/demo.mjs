// Generated offline. Image features pool pixel colours; caption features are
// hashed word counts. No model, network, downloaded media or random input.
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, readdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
const fromDriver = createRequire(new URL('../driver/package.json', import.meta.url));
const { connect, Index } = fromDriver('@lancedb/lancedb');
const { Schema, Field, FixedSizeList, Float32, Int32, Utf8, Binary } = fromDriver('apache-arrow');
const labels = ['Round', 'Square', 'Triangle', 'Diamond', 'Star'];
const palette = [
    ['Amber', 230, 127, 32],
    ['Jade', 0, 147, 116],
    ['Blue', 38, 105, 208],
    ['Rose', 206, 52, 91],
    ['Lilac', 114, 72, 201],
];
const dimensions = (n) => new FixedSizeList(n, new Field('item', new Float32(), false));
const text = () => new Utf8();
const integer = () => new Int32();
const schema = new Schema(
    Object.entries({
        id: integer(),
        title: text(),
        category_id: integer(),
        label: text(),
        split: text(),
        caption: text(),
        quality_score: new Float32(),
        image: new Binary(),
        thumbnail: new Binary(),
        image_embedding: dimensions(192),
        text_embedding: dimensions(64),
    }).map(([key, type]) => new Field(key, type, true)),
);
function chunk(type, data) {
    const p = Buffer.alloc(data.length + 12);
    p.writeUInt32BE(data.length);
    p.write(type, 4);
    data.copy(p, 8);
    p.writeUInt32BE(crc32(p.subarray(4, -4)), p.length - 4);
    return p;
}
function normalize(v) {
    const d = Math.hypot(...v) || 1;
    return v.map((x) => x / d);
}
function words(description) {
    const a = Array(64).fill(0);
    for (const token of description.toLowerCase().split(/\s+/)) a[crc32(Buffer.from(token)) % 64]++;
    return normalize(a);
}
function icon(shape, rgb, seed, width) {
    const raw = Buffer.alloc((width * 3 + 1) * width),
        features = Array(192).fill(0);
    const h = Buffer.alloc(13);
    h.writeUInt32BE(width);
    h.writeUInt32BE(width, 4);
    h[8] = 8;
    h[9] = 2;
    const angle = ((seed % 19) - 9) * 0.028,
        cos = Math.cos(angle),
        sin = Math.sin(angle),
        size = width * (0.27 + 0.006 * (seed % 11));
    for (let y = 0; y < width; y++)
        for (let x = 0; x < width; x++) {
            const dx = (x - width * (0.49 + 0.01 * ((seed % 5) - 2))) / size,
                dy = (y - width * (0.49 + 0.012 * ((seed % 7) - 3))) / size;
            const u = dx * cos + dy * sin,
                v = dy * cos - dx * sin,
                r = Math.hypot(u, v);
            const dist = [
                r,
                Math.max(Math.abs(u), Math.abs(v)),
                Math.max(v + 0.27, Math.abs(u) * 1.65 - v * 0.86),
                Math.abs(u) + Math.abs(v),
                r * (1 - 0.25 * Math.sin(5 * Math.atan2(v, u))),
            ][shape];
            const ink =
                dist < 1
                    ? Math.min(1, 0.91 + 0.1 * v + 0.05 * u + (dist > 0.94 ? 0.14 : 0))
                    : Math.max(0, 0.19 - (dist - 1)) * Math.max(0, v + 0.2);
            for (let c = 0; c < 3; c++) {
                const val = Math.round(248 - ink * (248 - rgb[c]));
                raw[y * (width * 3 + 1) + 1 + 3 * x + c] = val;
                features[3 * (Math.floor((y * 8) / width) * 8 + Math.floor((x * 8) / width)) + c] += 248 - val;
            }
        }
    return {
        png: Buffer.concat([
            Buffer.from('89504e470d0a1a0a', 'hex'),
            chunk('IHDR', h),
            chunk('IDAT', deflateSync(raw)),
            chunk('IEND', Buffer.alloc(0)),
        ]),
        features: normalize(features),
    };
}
function sample(i) {
    const id = i + 1,
        seed = i === 1 ? 0 : i,
        shape = seed % 5,
        [tone, ...rgb] = palette[Math.floor(seed / 5) % 5];
    const caption = tone + ' ' + labels[shape].toLowerCase() + ' token on ivory';
    const { png, features } = icon(shape, rgb, seed, 128);
    const annotated = i % 89 === 0 ? (shape + 1) % 5 : shape;
    return {
        id,
        title: tone + ' ' + labels[shape] + ' #' + id,
        category_id: annotated + 1,
        label: i === 82 ? null : labels[annotated],
        caption,
        split: i % 13 === 0 ? 'eval' : 'train',
        quality_score: ((i * 31) % 100) / 100,
        image: i === 23 ? null : i === 32 ? Buffer.from('broken') : png,
        thumbnail: icon(shape, rgb, seed, 48).png,
        image_embedding: i === 19 ? Array(192).fill(0) : features,
        text_embedding: words(caption),
    };
}
export async function createDemo(directory) {
    const db = await connect(directory);
    try {
        const images = await db.createTable(
            'images',
            Array.from({ length: 4900 }, (_, i) => sample(i)),
            { schema },
        );
        try {
            await (await images.tags()).create('baseline', await images.version());
            await images.createIndex('caption', { config: Index.fts() });
            await images.createIndex('image_embedding', { config: Index.ivfFlat({ numPartitions: 24, distanceType: 'cosine' }) });
            await (await images.tags()).create('indexed', await images.version());
            await images.add(Array.from({ length: 100 }, (_, i) => sample(4900 + i)));
        } finally {
            images.close();
        }
        const categories = await db.createTable(
            'categories',
            labels.map((name, i) => ({ id: i + 1, name })),
        );
        categories.close();
        const annotations = await db.createTable(
            'annotations',
            Array.from({ length: 5000 }, (_, i) => ({
                image_id: i + 1,
                review: i % 89 === 0 ? 'misclassified' : 'accepted',
                expected: labels[(i === 1 ? 0 : i) % 5],
            })),
        );
        annotations.close();
        const docs = await db.createTable(
            'documents',
            Array.from({ length: 500 }, (_, i) => {
                const title = sample(i).caption;
                return { id: i + 1, title, source: 'catalog', body: title + ' review guide item ' + (i + 1), vector: words(title) };
            }),
        );
        try {
            await docs.createIndex('body', { config: Index.fts() });
        } finally {
            docs.close();
        }
    } finally {
        db.close();
    }
}
if (import.meta.main) {
    const root = import.meta.dirname;
    await mkdir(path.join(root, 'demo'), { recursive: true });
    const target = path.join(root, 'demo', 'data');
    const existing = await readdir(target).catch((err) => {
        if (err.code !== 'ENOENT') throw err;
        return [];
    });
    if (existing.length) {
        if (!['images', 'annotations', 'categories', 'documents'].every((t) => existing.includes(t + '.lance')))
            throw Error('Unexpected files in demo directory. Keeping existing files untouched.');
        console.log('Demo already present in fixtures/demo/data. Keeping the existing sample.');
    } else {
        const stage = await mkdtemp(path.join(root, 'demo', 'build-'));
        try {
            await createDemo(stage);
            await rename(stage, target);
            console.log('Demo ready: fixtures/demo/data. Start with images → #1 → image_embedding → split = train.');
        } finally {
            await rm(stage, { force: true, recursive: true });
        }
    }
}
