import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const targets = ['darwin-arm64', 'linux-x64', 'linux-arm64'];

export function currentTarget() {
    const target = process.platform + '-' + process.arch;
    if (!targets.includes(target) || (process.platform === 'linux' && !process.report.getReport().header.glibcVersionRuntime)) {
        throw new Error('Build on macOS Apple Silicon or Linux glibc x64/arm64');
    }
    return target;
}

export function filename(version, target) {
    return `lancedb-studio-${version}-${target}.doryapp`;
}

// Only promote the current native binding in a disposable copy of the lock.
// The SDK's other optional dependencies include model runtimes and cloud clients.
export async function installDriver(runtime) {
    const target = currentTarget();
    const suffix = target + (process.platform === 'linux' ? '-gnu' : '');
    const name = '@lancedb/lancedb-' + suffix;
    const pkg = JSON.parse(await readFile('driver/package.json', 'utf8'));
    const lock = JSON.parse(await readFile('driver/package-lock.json', 'utf8'));
    const binding = lock.packages['node_modules/' + name];
    if (!binding?.integrity || binding.version !== pkg.dependencies['@lancedb/lancedb']) {
        throw new Error('Missing or mismatched native binding: ' + name);
    }
    pkg.dependencies[name] = binding.version;
    lock.packages[''].dependencies[name] = binding.version;
    delete binding.optional;
    const temp = await mkdtemp(join(runtime, '.install-'));
    try {
        await writeFile(join(temp, 'package.json'), JSON.stringify(pkg));
        await writeFile(join(temp, 'package-lock.json'), JSON.stringify(lock));
        execFileSync(
            'npm',
            ['ci', '--omit=dev', '--omit=optional', '--ignore-scripts', '--no-bin-links', '--no-fund', '--no-audit', '--prefer-offline'],
            { cwd: temp, stdio: 'inherit' },
        );
        const native = join('node_modules', name, 'lancedb.' + suffix + '.node');
        // The upstream Linux binary includes debug symbols and exceeds Dory's 384 MiB file limit.
        if (process.platform === 'linux') execFileSync('strip', ['--strip-unneeded', native], { cwd: temp, stdio: 'inherit' });
        execFileSync(process.execPath, ['-e', "require('@lancedb/lancedb')"], { cwd: temp, stdio: 'inherit' });
        const modules = join(runtime, 'node_modules');
        await rm(modules, { recursive: true, force: true });
        await rename(join(temp, 'node_modules'), modules);
        return join(runtime, native);
    } finally {
        await rm(temp, { recursive: true, force: true });
    }
}

if (import.meta.main) await installDriver('driver');
