import { probeBackend } from '@getdory/app-kit/testing.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, generateKeyPairSync, verify } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, join, relative } from 'node:path';
import { catalogSchema, manifestSchema } from '@getdory/app-protocol';
import { extract } from 'tar';
import { createFixture } from '../fixtures/create.cjs';
import { currentTarget, filename } from '../scripts/platform.mjs';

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

const work = await mkdtemp(join(tmpdir(), 'studio-package-'));
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const key = join(work, 'release.pem');
try {
    await writeFile(key, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
    const version = process.env.STUDIO_VERSION || JSON.parse(await readFile('dory.manifest.json', 'utf8')).version;
    for (const mode of ['composed', 'full']) {
        // Exercise the production default and the full workspace in isolated output directories.
        const options = mode === 'full' ? ['--mode', mode] : [];
        execFileSync(
            process.execPath,
            ['scripts/pack.mjs', '--output', work, '--version', version, '--revision', '99', '--key', key, ...options],
            {
                stdio: 'inherit',
            },
        );
        const output = join(work, version, mode);
        await verifyPackage(output, mode);
        // Release the previous archive and extracted native runtime before assembling the next layout.
        await rm(output, { recursive: true, force: true });
    }
} finally {
    await rm(work, { recursive: true, force: true });
}

async function verifyPackage(dir, mode) {
    const root = join(dir, 'extracted');
    await mkdir(root);
    const json = await readFile(join(dir, 'catalog.json'));
    const sig = Buffer.from(await readFile(join(dir, 'catalog.json.sig'), 'utf8'), 'base64');
    assert.ok(verify(null, json, publicKey, sig));
    assert.ok(!verify(null, json.subarray(1), publicKey, sig));
    const {
        apps: [entry],
        revision,
    } = catalogSchema.parse(JSON.parse(json));
    assert.equal(basename(entry.screenshot), 'studio.png');
    assert.equal(entry.platform + '-' + entry.arch, currentTarget());
    assert.equal(basename(entry.url), filename(entry.version, currentTarget()));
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
                item.size > 384 * 1024 * 1024 ||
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
    const icon = await readFile(join(root, 'assets/icon.png'));
    assert.deepEqual(icon, await readFile('assets/icon.png'));
    assert.equal(icon.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.ok(icon.length <= 32 * 1024);
    const width = icon.readUInt32BE(16);
    assert.ok(width > 0 && width <= 256);
    assert.equal(icon.readUInt32BE(20), width);
    await verifyMedia(dir, entry, revision, icon);
    const manifest = manifestSchema.parse(JSON.parse(await readFile(join(root, 'dory.manifest.json'), 'utf8')));
    assert.equal(manifest.workspace.mode, mode);
    assert.deepEqual(manifest.workspace.views, JSON.parse(await readFile('dory.manifest.json', 'utf8')).workspace.views);
    assert.equal(manifest.apiVersion, 1);
    assert.equal(manifest.type, 'datasource');
    assert.equal(entry.apiVersion, manifest.apiVersion);
    assert.equal(entry.type, manifest.type);
    assert.equal(entry.driverId, manifest.driver.id);
    assert.deepEqual(entry.backend, manifest.backend);
    await probeBackend(manifest, {
        code: await readFile(join(root,manifest.backend.entry),'utf8'),
        contract: JSON.parse(await readFile(join(root,manifest.backend.contract),'utf8')),
    });
    assert.equal(entry.driverName, manifest.driver.name);
    assert.deepEqual(entry.capabilities, manifest.driver.capabilities);
    assert.deepEqual(entry.methods, manifest.driver.methods);
    assert.equal(manifest.workspace.defaultView, 'datasets');
    assert.deepEqual(
        manifest.workspace.views.map((v) => v.id),
        ['datasets', 'versions', 'explorer'],
    );
    const driver = createRequire(import.meta.url)(join(root, manifest.driver.entry));
    assert.deepEqual(driver.hello(), { protocolVersion: 1, capabilities: entry.capabilities, methods: entry.methods });
    await writeFile(join(root, 'assets/icon.png'), 'tampered');
    assert.notEqual(await contentDigest(root), entry.contentSha256);
    const config = { directory: await createFixture(root, 'Fixture', 0) };
    const before = await contentDigest(config.directory);
    await driver.test(config);
    const connection = await driver.open(config);
    try {
        const table = 'products';
        const ids = [];
        for (const expected of [50, 50, 23]) {
            const page = await connection.scan({ table, offset: ids.length });
            assert.equal(page.rows.length, expected);
            assert.equal(page.total, 123);
            if (ids.length === 0) assert.match(page.rows[0].thumbnail, /^data:image\/png;base64,/);
            ids.push(...page.rows.map((row) => row.id));
        }
        assert.deepEqual(
            ids,
            Array.from({ length: 123 }, (_, i) => i + 1),
        );
        const hits = await connection.invoke({ method: 'searchSimilar', args: { table, recordId: 1 } });
        assert.deepEqual(
            hits.map((hit) => hit.row.id),
            ids.slice(1, 11),
        );
        assert.deepEqual(
            hits.map((hit) => hit.distance),
            [1, 4, 9, 16, 25, 36, 49, 64, 81, 100],
        );
        const history = await connection.invoke({ method: 'listVersions', args: { table } });
        assert.deepEqual(
            history.map((version) => version.version),
            [1, 2],
        );
    } finally {
        await connection.close();
    }
    assert.equal(await contentDigest(config.directory), before);
    console.log('Verified catalog signature, archive, tamper detection, packaged driver and workspace for mode', mode);
}

async function verifyMedia(dir, entry, revision, icon) {
    const index = await readFile(join(dir, 'catalog-media.json'));
    const signature = Buffer.from(await readFile(join(dir, 'catalog-media.json.sig'), 'utf8'), 'base64');
    assert.ok(verify(null, index, publicKey, signature));
    assert.ok(!verify(null, index.subarray(1), publicKey, signature));
    const files = ['studio-gallery.png', 'studio-table.png', 'studio-similar.png', 'studio-versions.png'];
    const media = {
        id: entry.id,
        sha256: entry.sha256,
        icon: icon.toString('base64'),
        screenshots: files.map((name) => new URL(name, entry.screenshot).href),
    };
    assert.deepEqual(JSON.parse(index), { schemaVersion: 1, revision, apps: [media] });
    assert.deepEqual(JSON.parse(await readFile(join(dir, 'media-entry.json'))), media);
    const digests = new Set();
    for (const file of files) {
        const bytes = await readFile(join(dir, file));
        assert.deepEqual(bytes, await readFile(join('assets', file)));
        assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
        digests.add(createHash('sha256').update(bytes).digest('hex'));
    }
    assert.equal(digests.size, files.length);

    // Generate media for an existing signed release without access to its package.
    const output = join(dir, 'media-only');
    const source = join(dir, 'original-catalog.json');
    const original = await readFile(join(dir, 'catalog.json'));
    await writeFile(source, original);
    await writeFile(source + '.sig', await readFile(join(dir, 'catalog.json.sig')));
    const args = ['scripts/pack-media.mjs', '--catalog', source, '--key', key, '--output', output];
    execFileSync(process.execPath, args);
    assert.deepEqual(await readFile(source), original);
    assert.deepEqual((await readdir(output)).sort(), [...files, 'media-entry.json', 'catalog-media.json', 'catalog-media.json.sig'].sort());
    assert.deepEqual(await readFile(join(output, 'catalog-media.json')), index);
    assert.equal(await readFile(join(output, 'catalog-media.json.sig'), 'utf8'), signature.toString('base64'));
    await writeFile(source, Buffer.concat([original, Buffer.from(' ')]));
    assert.throws(() => execFileSync(process.execPath, args, { stdio: 'pipe' }), /Invalid catalog signature/);
    console.log('Verified four App Center screenshots, media signature and media-only signing for revision', revision);
}
