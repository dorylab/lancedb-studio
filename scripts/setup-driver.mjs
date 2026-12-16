import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

// Development needs only the native binding for this runner. Keep the same
// single lock for every platform and leave optional embedding SDKs uninstalled.
const root = resolve(import.meta.dirname, '../driver');
const read = async (name) => JSON.parse(await readFile(join(root, name), 'utf8'));
const pkg = await read('package.json');
const lock = await read('package-lock.json');
const name = pkg.dory.nativeBindings[process.platform + '-' + process.arch];
const binding = lock.packages['node_modules/' + name];
if (!binding?.integrity || binding.version !== pkg.dependencies['@lancedb/lancedb'])
    throw Error('No locked LanceDB binding for this platform.');
pkg.dependencies[name] = lock.packages[''].dependencies[name] = binding.version;
delete binding.optional;
const stage = await mkdtemp(join(root, '.install-'));
try {
    await writeFile(join(stage, 'package.json'), JSON.stringify(pkg));
    await writeFile(join(stage, 'package-lock.json'), JSON.stringify(lock));
    execFileSync('npm', ['ci', '--ignore-scripts', '--omit=optional', '--no-bin-links', '--no-audit', '--no-fund', '--prefer-offline'], {
        cwd: stage,
        stdio: 'inherit',
    });
    execFileSync(process.execPath, ['-e', "require('@lancedb/lancedb')"], { cwd: stage });
    await rm(join(root, 'node_modules'), { recursive: true, force: true });
    await rename(join(stage, 'node_modules'), join(root, 'node_modules'));
} finally {
    await rm(stage, { recursive: true, force: true });
}
