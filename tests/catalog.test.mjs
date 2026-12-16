import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, verify } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { catalogSchema } from '@getdory/app-protocol';
import { sha256 } from '../scripts/catalog.mjs';
import { filename, targets } from '../scripts/platform.mjs';

test('one verified catalog and media index cover all three targets and reject damaged packages', async (t) => {
    const work = await mkdtemp(join(tmpdir(), 'studio-catalog-'));
    t.after(() => rm(work, { recursive: true, force: true }));
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const key = join(work, 'test.pem');
    await writeFile(key, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
    const { id, name, version, publisher, apiVersion, type, driver, backend } = JSON.parse(await readFile('dory.manifest.json', 'utf8'));
    const output = join(work, 'release');
    const pack = () =>
        execFileSync(process.execPath, ['scripts/pack-catalog.mjs', '--input', work, '--output', output, '--key', key, '--revision', '7'], {
            stdio: 'pipe',
        });
    const expected = [];
    for (const target of targets) {
        const dir = join(work, 'studio-' + target);
        await mkdir(dir);
        const file = filename(version, target);
        const [platform, arch] = target.split('-');
        const base = 'https://github.com/dorylab/lancedb-studio/releases/download/v' + version + '/';
        const path = join(dir, file);
        await writeFile(path, target);
        const digest = await sha256(path);
        const entry = {
            id,
            name,
            version,
            publisher,
            apiVersion,
            type,
            backend,
            driverId: driver.id,
            capabilities: driver.capabilities,
            methods: driver.methods,
            driverName: driver.name,
            platform,
            arch,
            url: base + file,
            screenshot: base + 'studio.png',
            size: target.length,
            sha256: digest,
            contentSha256: digest,
            changelog: 'Example release',
            description: 'Example',
        };
        await writeFile(join(dir, 'entry.json'), JSON.stringify(entry));
        expected.push(entry);
    }
    pack();
    async function verifyIndex(name) {
        const bytes = await readFile(join(output, name));
        const sig = Buffer.from(await readFile(join(output, name + '.sig'), 'utf8'), 'base64');
        assert.ok(verify(null, bytes, publicKey, sig));
        const index = JSON.parse(bytes);
        assert.equal(index.revision, 7);
        assert.equal(index.schemaVersion, 1);
        return index;
    }
    const catalog = catalogSchema.parse(await verifyIndex('catalog.json'));
    assert.deepEqual(catalog.apps, expected);
    const media = await verifyIndex('catalog-media.json');
    assert.equal(media.apps.length, targets.length);
    const icon = (await readFile('assets/icon.png')).toString('base64');
    for (const [i, item] of media.apps.entries()) {
        assert.equal(item.id, id);
        assert.equal(item.sha256, expected[i].sha256);
        assert.equal(item.icon, icon);
        assert.equal(item.screenshots.length, 4);
        assert.equal(await sha256(join(output, filename(version, targets[i]))), item.sha256);
    }
    const metadata = join(work, 'studio-linux-x64', 'entry.json');
    const original = await readFile(metadata, 'utf8');
    await writeFile(metadata, JSON.stringify({ ...JSON.parse(original), methods: ['unreviewed'] }));
    assert.throws(pack, /Invalid backend scope/);
    const altered = JSON.parse(original);
    altered.backend.methods.listDatasets.permissions.push('kv.read');
    await writeFile(metadata, JSON.stringify(altered));
    assert.throws(pack, /Inconsistent release metadata/);
    await writeFile(metadata, original);
    const file = join(work, 'studio-linux-x64', filename(version, 'linux-x64'));
    await writeFile(file, 'linux-bad');
    assert.throws(pack, /Archive integrity check failed/);
    assert.equal(await sha256(join(output, filename(version, 'linux-x64'))), expected.find((entry) => entry.arch === 'x64').sha256);
    await rm(join(work, 'studio-linux-arm64/entry.json'));
    assert.throws(pack, /ENOENT/);
});
