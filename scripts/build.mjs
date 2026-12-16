import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import { build } from 'vite';
import { compileBackend } from '@getdory/app-kit/testing.mjs';
import { manifestSchema } from '@getdory/app-protocol';

// The native driver has its own platform-aware installer. Keep its binary
// out of Vite and the JS sandbox, including when cross-checking Web assets.
const raw = JSON.parse(await readFile('dory.manifest.json', 'utf8'));
const manifest = manifestSchema.parse({ ...raw, version: process.env.STUDIO_VERSION || raw.version });
const web = process.platform === 'linux' || process.env.STUDIO_WEB === '1';
if ((await lstat('frontend').catch(() => undefined))?.isSymbolicLink()) throw Error('Unsafe frontend directory');
if ((await lstat('frontend/out').catch(() => undefined))?.isSymbolicLink()) throw Error('Unsafe frontend directory');
const { code, contract } = await compileBackend(process.cwd(), manifest);
await build({
    base: web ? '/dory-app/' + manifest.id + '/' + manifest.version + '/' : '/',
    publicDir: false,
    build: {
        outDir: manifest.ui.root,
        emptyOutDir: true,
        rolldownOptions: { input: ['index.html', 'datasets/index.html', 'versions/index.html'] },
    },
});
await mkdir('dist/build/backend', { recursive: true });
await writeFile('dist/build/backend/index.js', code);
await writeFile('dist/build/backend/contract.json', JSON.stringify(contract, null, 4) + '\n');
