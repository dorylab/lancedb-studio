import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runBackend } from '@getdory/app-kit/testing.mjs';
import { backendContext } from '@getdory/app-protocol';

export async function fromBuild(dir = 'dist/build/backend') {
    return {
        code: await readFile(join(dir, 'index.js'), 'utf8'),
        contract: JSON.parse(await readFile(join(dir, 'contract.json'), 'utf8')),
    };
}

export function testHost(manifest, bundle, driver) {
    return (params, viewId = 'datasets', features = manifest.driver, locale = 'en') => {
        const allowed = backendContext(manifest, viewId, features);
        if (!allowed.methods.includes(params.method)) throw Error('FORBIDDEN');
        return runBackend({
            manifest,
            bundle,
            features,
            call: { ...params, viewId, locale },
            connection: { id: 'app_example', name: 'Product Library', driverId: manifest.driver.id },
            operation(method, args, signal) {
                switch (method) {
                    case 'catalog.listTables':
                        return driver.listTables({}, signal);
                    case 'catalog.describeTable':
                        return driver.describeTable({ table: args[0] }, signal);
                    case 'data.scan':
                        return driver.scan(args[0], signal);
                    case 'driver.invoke':
                        return driver.invoke({ method: args[0], args: args[1] }, signal);
                    default:
                        throw Error('FORBIDDEN');
                }
            },
        });
    };
}
