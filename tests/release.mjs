import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, generateKeyPairSync, verify } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
import { catalogSchema, manifestSchema } from '@dory/app-protocol';
import { extract } from 'tar';
import { createFixture } from '../fixtures/create.cjs';

async function contentDigest(root) {
    const files = (await readdir(root, { recursive: true, withFileTypes: true }))
        .filter((item) => item.isFile())
        .map((item) => relative(root, join(item.parentPath, item.name)))
        .sort();
    const content = createHash('sha256');
    for (const name of files) {
        const file = createHash('sha256');
        for await (const chunk of createReadStream(join(root, name))) file.update(chunk);
        content.update(JSON.stringify([name, file.digest('hex')]) + '\n');
    }
    return content.digest('hex');
}

const root = await mkdtemp(join(tmpdir(), 'studio-package-'));
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const key = join(root, 'release.pem');
try {
    await writeFile(key, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
    const version = '0.0.99';
    execFileSync(process.execPath, ['scripts/pack.mjs', '--mode', 'composed', '--version', version, '--revision', '99', '--key', key], {
        stdio: 'inherit',
    });
    await rm(key);
    const dir = resolve('dist', version, 'composed');
    const json = await readFile(join(dir, 'catalog.json'));
    const sig = Buffer.from(await readFile(join(dir, 'catalog.json.sig'), 'utf8'), 'base64');
    assert.ok(verify(null, json, publicKey, sig));
    assert.ok(!verify(null, json.subarray(1), publicKey, sig));
    const [entry] = catalogSchema.parse(JSON.parse(json)).apps;
    assert.equal(basename(entry.screenshot), 'studio.png');
    const file = join(dir, basename(entry.url));
    assert.equal((await stat(file)).size, entry.size);
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(file)) hash.update(chunk);
    assert.equal(hash.digest('hex'), entry.sha256);
    let invalid = false;
    await extract({
        file,
        cwd: root,
        strict: true,
        filter: (name, item) => {
            if (
                !['Directory', 'File'].includes(item.type) ||
                name.startsWith('/') ||
                name.split('/').some((part) => part.startsWith('.')) ||
                /node_modules\/(playwright|openai|@huggingface|typescript|next)\//.test(name)
            )
                invalid = true;
            return !invalid;
        },
    });
    assert.equal(invalid, false);
    assert.equal(await contentDigest(root), entry.contentSha256);
    assert.deepEqual(await readFile(join(root, 'assets/studio.png')), await readFile(join(dir, 'studio.png')));
    const manifest = manifestSchema.parse(JSON.parse(await readFile(join(root, 'dory.manifest.json'), 'utf8')));
    assert.equal(manifest.workspace.mode, 'composed');
    assert.deepEqual(
        manifest.workspace.views.map((v) => v.id),
        ['datasets', 'explorer', 'versions'],
    );
    const driver = createRequire(import.meta.url)(join(root, manifest.driver.entry));
    await writeFile(join(root, 'assets/studio.png'), 'tampered');
    assert.notEqual(await contentDigest(root), entry.contentSha256);
    const config = { directory: await createFixture(root, 'Fixture', 0) };
    await driver.test(config);
    const connection = await driver.open(config);
    try {
        const page = await connection.scan({ table: 'products' });
        assert.equal(page.rows.length, 50);
        assert.equal(page.total, 123);
    } finally {
        await connection.close();
    }
    console.log(
        'Verified detached signature, archive and extracted file digests, tamper detection, packaged driver, native libraries and composed layout.',
    );
} finally {
    await rm(root, { recursive: true, force: true });
}
