import { sign } from 'node:crypto';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const previews = ['studio-gallery.png', 'studio-table.png', 'studio-similar.png', 'studio-versions.png'];

export async function writeMedia(output, entries, revision, key) {
    const icon = await readFile('assets/icon.png');
    if (
        icon.length < 33 ||
        icon.length > 32 * 1024 ||
        icon.subarray(0, 16).toString('hex') !== '89504e470d0a1a0a0000000d49484452' ||
        ![icon.readUInt32BE(16), icon.readUInt32BE(20)].every((size) => size > 0 && size <= 256)
    ) {
        throw new Error('The App Center logo must be a PNG up to 32 KiB and 256 × 256 pixels');
    }
    const apps = entries.map((entry) => {
        const screenshots = previews.map((name) => {
            const address = new URL(name, entry.screenshot ?? entry.url);
            if (address.protocol !== 'https:' || address.username || address.password || address.href.length > 2048) {
                throw new Error('Expected a public HTTPS screenshot URL');
            }
            return address.href;
        });
        return { id: entry.id, sha256: entry.sha256, icon: icon.toString('base64'), screenshots };
    });
    await mkdir(output, { recursive: true });
    for (const name of previews) await cp(join('assets', name), join(output, name));
    if (apps.length === 1) await writeFile(join(output, 'media-entry.json'), JSON.stringify(apps[0], null, 4) + '\n');
    else await rm(join(output, 'media-entry.json'), { force: true });
    const path = join(output, 'catalog-media.json');
    if (key) {
        const index = Buffer.from(JSON.stringify({ schemaVersion: 1, revision, apps }, null, 4) + '\n');
        await writeFile(path + '.sig', sign(null, index, key).toString('base64'));
        await writeFile(path, index);
    } else {
        await rm(path + '.sig', { force: true });
        await rm(path, { force: true });
    }
}
