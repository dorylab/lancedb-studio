import { execFileSync } from 'node:child_process';
import { createHash, createPrivateKey, sign } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, cp, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { create } from 'tar';
import { manifestSchema, catalogSchema } from '@dory/app-protocol';
import { writeMedia } from './media.mjs';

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
if (process.platform !== 'darwin' || process.arch !== 'arm64') throw new Error('Build the native package on an Apple Silicon Mac');
manifest.version = version;
manifest.workspace.mode = mode;
manifestSchema.parse(manifest);
const revision = Number(values.revision);
const key = values.key && createPrivateKey(await readFile(resolve(values.key)));
if (key) {
    if (key.asymmetricKeyType !== 'ed25519') throw new Error('Catalog signing requires an Ed25519 private key');
    if (!Number.isSafeInteger(revision) || revision < 1) throw new Error('Provide a positive catalog revision');
}
const filename = 'lancedb-studio-' + version + '-darwin-arm64.doryapp';
const url = values.url || 'https://github.com/dorylab/lancedb-studio/releases/download/v' + version + '/' + filename;
const screenshot = values.screenshot || new URL('studio.png', url).href;
for (const address of [url, screenshot]) {
    const parsed = new URL(address);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || address.length > 2048)
        throw new Error('Expected a public HTTPS URL');
}
const changelog = values.changelog || 'LanceDB now shows its logo in the data source form, connection cards and connection switcher.';
if (changelog.length > 3000) throw new Error('Shorten the changelog to 3000 characters');
const output = resolve(values.output, version, mode);
await mkdir(output, { recursive: true });
const stage = await mkdtemp(join(output, 'stage-'));

async function sha256(file) {
    const digest = createHash('sha256');
    for await (const bytes of createReadStream(file, { highWaterMark: 1024 * 1024 })) digest.update(bytes);
    return digest.digest('hex');
}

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
    for (const file of ['index.cjs', 'methods.cjs', 'preview.cjs', 'package.json', 'package-lock.json']) await copyFiles(join('driver', file));
    // Build the production tree from its own lockfile. Never ship the checkout's development modules or run install hooks.
    const runtime = join(stage, 'driver');
    execFileSync(
        'npm',
        ['ci', '--omit=dev', '--omit=optional', '--ignore-scripts', '--no-bin-links', '--no-fund', '--no-audit', '--prefer-offline'],
        { cwd: runtime, stdio: 'inherit' },
    );
    for (const name of ['package.json', 'package-lock.json', 'node_modules/.package-lock.json']) await rm(join(runtime, name), { force: true });
    await copyFiles('assets/icon.png');
    await copyFiles('assets/studio.png');
    await copyFiles(manifest.ui.root);
    for (const page of ['index.html', 'datasets/index.html', 'versions/index.html']) {
        await access(join(stage, manifest.ui.root, page));
    }
    const native = join(stage, 'driver/node_modules/@lancedb/lancedb-darwin-arm64/lancedb.darwin-arm64.node');
    await access(native);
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
    const archive = join(stage, filename);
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
        hostApi: manifest.hostApi,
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
    await rename(archive, join(output, filename));
    await cp(join(stage, 'assets/studio.png'), join(output, 'studio.png'));
    await writeFile(join(output, 'entry.json'), JSON.stringify(entry, null, 4) + '\n');
    await writeMedia(output, entry, release.revision, key);
    if (key) {
        const catalog = Buffer.from(JSON.stringify(release, null, 4) + '\n');
        await writeFile(join(output, 'catalog.json.sig'), sign(null, catalog, key).toString('base64'));
        await writeFile(join(output, 'catalog.json'), catalog);
    } else {
        for (const name of ['catalog.json', 'catalog.json.sig']) await rm(join(output, name), { force: true });
    }
    console.log(relative(process.cwd(), join(output, filename)), size, entry.sha256);
} finally {
    await rm(stage, { recursive: true, force: true });
}
