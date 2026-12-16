import { execFileSync } from 'node:child_process';
import { createHash, createPrivateKey } from 'node:crypto';
import { access, cp, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { create } from 'tar';
import { manifestSchema, catalogSchema } from '@getdory/app-protocol';
import { compileBackend } from '@getdory/app-kit/testing.mjs';
import { currentTarget, filename, installDriver } from './platform.mjs';
import { sha256, writeCatalog } from './catalog.mjs';

const { values } = parseArgs({
    options: {
        version: { type: 'string' },
        mode: { type: 'string' },
        output: { type: 'string', default: 'dist' },
        revision: { type: 'string' },
        url: { type: 'string' },
        key: { type: 'string' },
        identity: { type: 'string' },
        changelog: { type: 'string' },
        screenshot: { type: 'string' },
    },
});
const manifest = JSON.parse(await readFile('dory.manifest.json', 'utf8'));
const version = values.version || manifest.version;
const mode = values.mode ?? manifest.workspace.mode;
if (!/^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.test(version)) throw new Error('Expected a numbered release');
if (!['full', 'composed'].includes(mode)) throw new Error('Expected full or composed layout');
const target = currentTarget();
if (values.identity && process.platform !== 'darwin') throw new Error('Developer ID signing only applies to macOS');
manifest.version = version;
manifest.workspace.mode = mode;
manifestSchema.parse(manifest);
if (manifest.type !== 'datasource') throw Error('Expected a data source app');
const revision = Number(values.revision);
const key = values.key && createPrivateKey(await readFile(resolve(values.key)));
if (key) {
    if (key.asymmetricKeyType !== 'ed25519') throw new Error('Catalog signing requires an Ed25519 private key');
    if (!Number.isSafeInteger(revision) || revision < 1) throw new Error('Provide a positive catalog revision');
}
const archiveName = filename(version, target);
const url = values.url || 'https://github.com/dorylab/lancedb-studio/releases/download/v' + version + '/' + archiveName;
const screenshot = values.screenshot || new URL('studio.png', url).href;
for (const address of [url, screenshot]) {
    const parsed = new URL(address);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || address.length > 2048)
        throw new Error('Expected a public HTTPS URL');
}
const changelog = values.changelog || 'Browse read-only LanceDB databases in Dory Desktop and self-hosted Dory on Linux.';
if (changelog.length > 3000) throw new Error('Shorten the changelog to 3000 characters');
const output = resolve(values.output, version, mode);
await mkdir(output, { recursive: true });
const stage = await mkdtemp(join(output, 'stage-'));

async function copyFiles(path) {
    await cp(path, join(stage, path), {
        recursive: true,
        filter: async (source) => {
            if (basename(source).startsWith('.')) return false;
            const info = await lstat(source);
            if (!info.isDirectory() && !info.isFile()) throw new Error('Only regular files and directories are supported: ' + source);
            return true;
        },
    });
}

try {
    for (const file of ['index.cjs', 'methods.cjs', 'preview.cjs']) await copyFiles(join('driver', file));
    await copyFiles('assets/icon.png');
    await copyFiles('assets/studio.png');
    await copyFiles(manifest.ui.root);
    const compiled = await compileBackend(process.cwd(), manifest);
    const code = await readFile('dist/build/backend/index.js', 'utf8');
    const contract = await readFile('dist/build/backend/contract.json', 'utf8');
    if (compiled.code !== code || JSON.stringify(compiled.contract) !== JSON.stringify(JSON.parse(contract))) {
        throw Error('Backend changed. Rebuild before packaging.');
    }
    await mkdir(join(stage, 'backend'));
    await writeFile(join(stage, manifest.backend.entry), code);
    await writeFile(join(stage, manifest.backend.contract), contract);
    for (const page of ['index.html', 'datasets/index.html', 'versions/index.html']) {
        const html = await readFile(join(stage, manifest.ui.root, page), 'utf8');
        const prefix = process.platform === 'linux' ? '/dory-app/' + manifest.id + '/' + version : '';
        if (!html.includes('src="' + prefix + '/assets/')) {
            throw new Error('Rebuild the frontend for ' + target + ' with STUDIO_VERSION=' + version);
        }
    }
    const native = await installDriver(join(stage, 'driver'));
    await access(native);
    if ((await stat(native)).size > 384 * 1024 * 1024) throw new Error('Native module exceeds the App Center file limit');
    if (values.identity) {
        execFileSync('/usr/bin/codesign', ['--force', '--sign', values.identity, '--options', 'runtime', '--timestamp', native]);
        execFileSync('/usr/bin/codesign', ['--verify', '--strict', native]);
    }
    await writeFile(join(stage, 'dory.manifest.json'), JSON.stringify(manifest, null, 4) + '\n');
    // Use the same sorted list for the archive and the signed digest of its extracted files.
    const entries = [];
    const content = createHash('sha256');
    for (const name of (await readdir(stage, { recursive: true })).map((path) => path.split(sep).join('/')).sort()) {
        const file = join(stage, name);
        const info = await lstat(file);
        if (!info.isDirectory() && (!info.isFile() || info.nlink !== 1)) throw new Error('Unexpected link or non-regular file in archive');
        if (name.split('/').some((part) => part.startsWith('.'))) continue;
        entries.push(name);
        if (info.isFile()) content.update(JSON.stringify([name, await sha256(file)]) + '\n');
    }
    const archive = join(stage, archiveName);
    await create(
        {
            cwd: stage,
            file: archive,
            gzip: true,
            portable: true,
            noMtime: true,
            strict: true,
            noDirRecurse: true,
        },
        entries,
    );
    const size = (await stat(archive)).size;
    if (size > 256 * 1024 * 1024) throw new Error('Archive exceeds the App Center limit');
    const entry = {
        id: manifest.id,
        name: manifest.name,
        publisher: manifest.publisher,
        version,
        platform: process.platform,
        arch: process.arch,
        apiVersion: manifest.apiVersion,
        type: manifest.type,
        backend: manifest.backend,
        driverId: manifest.driver.id,
        capabilities: manifest.driver.capabilities,
        methods: manifest.driver.methods,
        driverName: manifest.driver.name,
        size,
        sha256: await sha256(archive),
        contentSha256: content.digest('hex'),
        url,
        description: 'Read-only dataset gallery, similarity search and version history for local LanceDB databases.',
        changelog,
        screenshot,
    };
    const release = catalogSchema.parse({ schemaVersion: 1, revision: key ? revision : 1, apps: [entry] });
    await rename(archive, join(output, archiveName));
    await cp(join(stage, 'assets/studio.png'), join(output, 'studio.png'));
    await writeFile(join(output, 'entry.json'), JSON.stringify(entry, null, 4) + '\n');
    await writeCatalog(output, release, key);
    console.log(relative(process.cwd(), join(output, archiveName)), size, entry.sha256);
} finally {
    await rm(stage, { recursive: true, force: true });
}
