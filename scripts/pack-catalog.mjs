import { createPrivateKey } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, rename, rm, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { catalogSchema, manifestSchema } from '@getdory/app-protocol';
import { filename, targets } from './platform.mjs';
import { sha256, writeCatalog } from './catalog.mjs';

const { values } = parseArgs({
    options: {
        input: { type: 'string', default: 'artifacts' },
        output: { type: 'string', default: 'dist/release' },
        key: { type: 'string' },
        revision: { type: 'string' },
        version: { type: 'string' },
    },
});
if (!values.key) throw new Error('Provide an Ed25519 signing key');
const key = createPrivateKey(await readFile(values.key));
if (key.asymmetricKeyType !== 'ed25519') throw new Error('Expected an Ed25519 signing key');
const manifest = manifestSchema.parse(JSON.parse(await readFile('dory.manifest.json', 'utf8')));
const version = values.version || manifest.version;
const apps = await Promise.all(
    targets.map(async (target) => JSON.parse(await readFile(join(values.input, 'studio-' + target, 'entry.json'), 'utf8'))),
);
const release = catalogSchema.parse({ schemaVersion: 1, revision: Number(values.revision), apps });
if (new Set(release.apps.map((app) => app.sha256)).size !== targets.length) throw new Error('Duplicate platform archives');
const output = resolve(values.output);
await mkdir(dirname(output), { recursive: true });
const stage = await mkdtemp(output + '.stage-');
try {
    for (const [index, app] of release.apps.entries()) {
        const target = targets[index];
        const name = filename(version, target);
        const base = 'https://github.com/dorylab/lancedb-studio/releases/download/v' + version + '/';
        if (
            app.platform + '-' + app.arch !== target ||
            app.id !== manifest.id ||
            app.publisher !== manifest.publisher ||
            app.name !== manifest.name ||
            app.type !== manifest.type ||
            app.apiVersion !== manifest.apiVersion ||
            app.driverId !== manifest.driver.id ||
            JSON.stringify(app.backend) !== JSON.stringify(manifest.backend) ||
            JSON.stringify(app.capabilities) !== JSON.stringify(manifest.driver.capabilities) ||
            JSON.stringify(app.methods) !== JSON.stringify(manifest.driver.methods) ||
            app.driverName !== manifest.driver.name ||
            app.version !== version ||
            app.url !== base + name ||
            app.screenshot !== base + 'studio.png' ||
            app.changelog !== release.apps[0].changelog
        ) {
            throw new Error('Inconsistent release metadata for ' + target);
        }
        const file = join(stage, name);
        await cp(join(values.input, 'studio-' + target, name), file);
        if ((await stat(file)).size !== app.size || (await sha256(file)) !== app.sha256) {
            throw new Error('Archive integrity check failed for ' + target);
        }
    }
    await cp('assets/studio.png', join(stage, 'studio.png'));
    await writeCatalog(stage, release, key);
    await rename(stage, output);
} finally {
    await rm(stage, { recursive: true, force: true });
}
console.log('Signed Studio', version, 'for', targets.join(', '), 'at revision', release.revision);
