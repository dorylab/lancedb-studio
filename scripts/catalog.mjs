import { createHash, sign } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { join } from 'node:path';
import { rm, writeFile } from 'node:fs/promises';
import { writeMedia } from './media.mjs';

export async function sha256(file) {
    const digest = createHash('sha256');
    for await (const bytes of createReadStream(file, { highWaterMark: 1024 * 1024 })) digest.update(bytes);
    return digest.digest('hex');
}

export async function writeCatalog(output, release, key) {
    await writeMedia(output, release.apps, release.revision, key);
    const path = join(output, 'catalog.json');
    if (key) {
        const catalog = Buffer.from(JSON.stringify(release, null, 4) + '\n');
        await writeFile(path + '.sig', sign(null, catalog, key).toString('base64'));
        await writeFile(path, catalog);
    } else {
        await rm(path, { force: true });
        await rm(path + '.sig', { force: true });
    }
}
