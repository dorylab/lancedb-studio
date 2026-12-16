import { mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { thumbnail } from './thumbnail.mjs';
const fromDriver = createRequire(new URL('../driver/package.json', import.meta.url));
const db = fromDriver('@lancedb/lancedb');
const { Schema, Field, Int32, Utf8, Binary, FixedSizeList, Float32 } = fromDriver('apache-arrow');

const schema = new Schema([
    new Field('id', new Int32(), false),
    new Field('name', new Utf8(), false),
    new Field('thumbnail', new Binary(), true),
    new Field('vector', new FixedSizeList(3, new Field('item', new Float32(), true)), true),
]);

export async function createFixture(root, tag, offset) {
    await mkdir(root, { recursive: true });
    const directory = path.join(root, tag);
    await mkdir(directory);
    const conn = await db.connect(directory);
    try {
        const rows = Array.from({ length: 123 }, (_, i) => ({
            id: offset + i + 1,
            name: 'Product ' + String(offset + i + 1).padStart(3, '0'),
            thumbnail: i === 1 ? null : i === 2 ? Buffer.from('invalid-image') : thumbnail(i),
            vector: [i, 0, 1],
        }));
        const products = await conn.createTable('products', rows.slice(0, 100), { schema });
        await products.add(rows.slice(100));
        products.close();
        const categories = await conn.createTable('categories', [{ name: 'Home' }, { name: 'Office' }]);
        categories.close();
        return directory;
    } finally {
        conn.close();
    }
}

if (import.meta.main) {
    const root = import.meta.dirname;
    const directory = path.join(root, 'data');
    if (!existsSync(directory)) await createFixture(root, 'data', 0);
}
