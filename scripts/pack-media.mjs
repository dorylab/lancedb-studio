import { createPrivateKey, createPublicKey, verify } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { catalogSchema, manifestSchema } from '@getdory/app-protocol';
import { writeMedia } from './media.mjs';

const { values } = parseArgs({
    options: { catalog: { type: 'string' }, key: { type: 'string' }, output: { type: 'string' } },
});
if (!values.catalog || !values.key || !values.output) {
    throw new Error('Provide --catalog <signed v1 catalog> --key <Ed25519 PEM> --output <media directory>');
}
const key = createPrivateKey(await readFile(values.key));
const raw = await readFile(values.catalog);
const signature = Buffer.from(await readFile(values.catalog + '.sig', 'utf8'), 'base64');
if (key.asymmetricKeyType !== 'ed25519' || !verify(null, raw, createPublicKey(key), signature)) {
    throw new Error('Invalid catalog signature for the supplied Ed25519 key');
}
const { revision, apps } = catalogSchema.parse(JSON.parse(raw));
const manifest = manifestSchema.parse(JSON.parse(await readFile('dory.manifest.json', 'utf8')));
const [entry] = apps;
if (
    !entry ||
    apps.some(
        (app) =>
            app.type !== manifest.type ||
            app.apiVersion !== manifest.apiVersion ||
            app.id !== manifest.id ||
            app.publisher !== manifest.publisher ||
            app.version !== entry.version,
    )
) {
    throw new Error('Expected a single LanceDB Studio release. Merge media-entry.json separately for a shared catalog.');
}
await writeMedia(resolve(values.output), apps, revision, key);
console.log('Wrote App Center media for', entry.id, entry.version, 'at catalog revision', revision);
