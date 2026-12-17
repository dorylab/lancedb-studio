// The Kit intentionally restricts preview to fixtures/data. Stage a disposable
// project with its own sample directory, leaving the regression sample untouched.
import { spawn, execFileSync } from 'node:child_process';
import { constants } from 'node:fs';
import { cp, mkdir, mkdtemp, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createDemo } from '../fixtures/demo.mjs';
const root = resolve(import.meta.dirname, '..');
const kit = resolve(process.env.DORY_APP_CLI || join(root, 'node_modules/@getdory/app-kit/src/cli.mjs'));
const parent = join(root, '.tmp');
await mkdir(parent, { recursive: true });
const project = await mkdtemp(join(parent, 'multimodal-'));
try {
    for (const name of [
        'backend',
        'tests',
        'driver',
        'frontend',
        'shared',
        'tsconfig.tooling.json',
        'package.json',
        'package-lock.json',
        'dory.config.json',
        'dory.manifest.json',
        'tsconfig.base.json',
        'vite.config.ts',
        'assets',
    ]) {
        await cp(join(root, name), join(project, name), {
            recursive: true,
            mode: constants.COPYFILE_FICLONE,
            verbatimSymlinks: true,
            filter: (p) => p !== join(root, 'frontend', 'out') && p !== join(root, 'driver', 'node_modules'),
        });
    }
    // A symlink to the top-level dependency tree would violate the QuickJS build boundary.
    for (const name of ['@getdory/app-backend', '@getdory/app-protocol', 'zod']) {
        const target = join(project, 'node_modules', name);
        await mkdir(resolve(target, '..'), { recursive: true });
        execFileSync('cp', ['-R', join(root, 'node_modules', name), target]);
    }
    await symlink(join(root, 'driver', 'node_modules'), join(project, 'driver', 'node_modules'), 'dir');
    await writeFile(
        join(project, 'tsconfig.json'),
        JSON.stringify({
            files: [],
            references: ['frontend', 'driver', 'backend', 'shared', 'tsconfig.tooling.json'].map((path) => ({ path })),
        }),
    );
    const fixtures = join(project, 'fixtures');
    await mkdir(join(fixtures, 'services'), { recursive: true });
    for (const name of ['create.d.mts', 'create.mjs', 'thumbnail.mjs']) await cp(join(root, 'fixtures', name), join(fixtures, name));
    const generated = join(root, 'fixtures', 'demo', 'data');
    if ((await stat(generated).catch(() => null))?.isDirectory()) await cp(generated, join(fixtures, 'data'), { recursive: true });
    else await createDemo(join(fixtures, 'data'));
    const child = spawn(process.execPath, [kit, 'preview', ...process.argv.slice(2)], { cwd: project, stdio: 'inherit' });
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => child.kill(signal));
    process.exitCode = await new Promise((resolve, reject) => child.on('error', reject).on('exit', (code) => resolve(code ?? 0)));
} finally {
    await rm(project, { recursive: true, force: true });
}
