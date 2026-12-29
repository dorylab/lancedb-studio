import { dirname } from 'node:path';
import { pack } from '../node_modules/@getdory/app-kit/release.mjs';
import { readProject } from '../node_modules/@getdory/app-kit/src/project.mjs';

const root = dirname(import.meta.dirname);
const { manifest } = await readProject(root);
const local = {
    ...manifest,
    id: manifest.id.replace(/^dory\./, 'local.'),
    publisher: 'local',
    driver: { ...manifest.driver, id: 'local-' + manifest.driver.id },
};
const { output } = await pack({ root, manifest: local, output: 'dist/local' });
console.log('Unsigned local package', output);
