import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import manifest from '../dory.manifest.json' with { type: 'json' };
import frontend from '../frontend/package.json' with { type: 'json' };

test('each local guide opens the matching offline App API documentation', async () => {
    for (const locale of ['en', 'zh', 'ja', 'es']) {
        const guide = await readFile('docs/develop' + (locale === 'en' ? '' : '.' + locale) + '.md', 'utf8');
        const args = ['run', '--silent', 'docs', '--', manifest.type, '--locale', locale];
        assert.ok(guide.includes('npm run docs -- ' + args.slice(4).join(' ')));
        const event = JSON.parse(
            execFileSync('npm', [...args, '--json'], { encoding: 'utf8', env: { ...process.env, npm_config_offline: 'true' } }),
        );
        assert.equal(event.event, 'result');
        assert.equal(event.data.locale, locale);
        assert.equal(event.data.id, manifest.type);
        assert.equal(event.data.apiVersion, manifest.apiVersion);
        assert.equal(event.data.sdkVersion, frontend.dependencies['@getdory/app-sdk']);
        assert.ok(event.data.markdown.trim());
    }
});
