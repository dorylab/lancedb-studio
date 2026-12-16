import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { createFixture } from '../fixtures/create.cjs';
import driver from '../driver/index.cjs';
import { fromBuild, testHost } from './host.mjs';

async function server(handler) {
    const listener = createServer(handler).listen(0, '127.0.0.1');
    await once(listener, 'listening');
    return { origin: 'http://127.0.0.1:' + listener.address().port, close: () => listener.close() };
}

const tmp = await mkdtemp(join(tmpdir(), 'studio-ui-'));
const connection = await driver.open({ directory: await createFixture(tmp, 'data', 0) });
const root = resolve(process.env.STUDIO_TEST_OUT || 'frontend/out');
const manifest = JSON.parse(await readFile('dory.manifest.json', 'utf8'));
const web = process.platform === 'linux' || process.env.STUDIO_WEB === '1' || Boolean(process.env.STUDIO_TEST_OUT);
const prefix = web ? '/dory-app/' + manifest.id + '/' + (process.env.STUDIO_VERSION || manifest.version) : '';
const contentTypes = { '.html': 'text/html;charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.txt': 'text/plain' };
async function serveAssets(req, res) {
    const url = new URL(req.url, 'http://localhost');
    if (!url.pathname.startsWith(prefix + '/')) return res.writeHead(404).end();
    const pathname = url.pathname.slice(prefix.length);
    const file = join(root, pathname, extname(pathname) ? '' : 'index.html');
    try {
        if (!file.startsWith(root + sep)) throw new Error();
        const data = await readFile(file);
        res.setHeader('Content-Type', contentTypes[extname(file)]);
        if (web) {
            const source = 'http://' + req.headers.host + prefix + '/';
            res.setHeader('X-Content-Type-Options', 'nosniff');
            res.setHeader('Referrer-Policy', 'no-referrer');
            res.setHeader(
                'Content-Security-Policy',
                [
                    'sandbox allow-scripts',
                    "default-src 'none'",
                    "frame-ancestors 'self'",
                    "base-uri 'none'",
                    "form-action 'none'",
                    "script-src 'unsafe-inline' " + source,
                    "style-src 'unsafe-inline' " + source,
                    'img-src data: blob: ' + source,
                    'font-src data: ' + source,
                ].join('; '),
            );
            if (extname(file) !== '.html') res.setHeader('Access-Control-Allow-Origin', '*');
        }
        res.end(data);
    } catch {
        res.writeHead(404).end();
    }
}
const assets = web ? null : await server(serveAssets);
const host = await server((req, res) => {
    if (web && req.url !== '/') return serveAssets(req, res);
    const sandbox = web ? 'allow-scripts' : 'allow-scripts allow-same-origin';
    res.setHeader('Content-Type', 'text/html');
    res.end(
        `<!doctype html><style>body{margin:0}iframe{border:none;width:100vw;height:100vh;display:block}</style><iframe sandbox="${sandbox}"></iframe>`,
    );
});

let browser;
try {
    browser = await chromium.launch({
        channel: process.env.CHROME_CHANNEL,
        headless: true,
    });
    const captureMedia = process.argv.includes('--capture-media');
    const page = await browser.newPage({ viewport: { width: 1240, height: 780 }, deviceScaleFactor: captureMedia ? 2 : 1 });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const callBackend = testHost(manifest, await fromBuild(), connection);
    await page.exposeFunction('callBackend', callBackend);
    await page.goto(host.origin);
    await page.evaluate(
        ({ origin, prefix }) => {
            let nonce;
            let frame = document.querySelector('iframe');
            const states = new Map();
            let ctx = {
                connectionId: 'app_example',
                appId: 'dory.lancedb-studio',
                appType: 'datasource',
                connectionName: 'Product Library',
                driverId: 'lancedb',
                capabilities: ['catalog.list', 'schema.read', 'data.scan'],
                methods: ['searchSimilar', 'listVersions'],
                theme: 'light',
                themeTokens: {
                    '--primary': '#5ea500',
                    '--primary-foreground': '#f7fee7',
                    '--accent': '#eeeeee',
                    '--sidebar': '#f6f7f8',
                    '--radius': '10px',
                    '--app-font-size': '17px',
                },
                locale: 'en',
                workspaceMode: 'composed',
                state: {},
            };
            // The host owns navigation, sharing only the active table across views.
            window.openStudio = (view, options = {}) => {
                const table = options.state?.table ?? ctx.state.table;
                const previous = states.get(view);
                const state = previous?.table === table ? previous : { table };
                ctx = { ...ctx, ...options, viewId: view, state: { ...state, ...options.state } };
                // A new host session mounts a fresh frame. Updating only the nonce hash leaves the old SDK session alive.
                const next = document.createElement('iframe');
                next.setAttribute('sandbox', frame.getAttribute('sandbox'));
                frame.replaceWith(next);
                frame = next;
                nonce = prefix ? crypto.randomUUID() : '';
                const suffix = prefix ? '#dory-nonce=' + nonce : '/';
                frame.src = view === 'explorer' ? 'about:blank' : origin + prefix + '/' + view + suffix;
            };
            window.currentState = () => ctx.state;
            window.addEventListener('message', (event) => {
                if (event.source !== frame.contentWindow || event.data?.type !== 'dory:hello' || event.data.apiVersion !== 1) return;
                if (prefix) {
                    if (event.origin !== 'null' || !nonce || event.data.nonce !== nonce || event.ports.length !== 1) return;
                    nonce = '';
                } else if (event.origin !== origin) return;
                const session = ctx;
                const port1 = prefix ? event.ports[0] : connectDesktop();
                function connectDesktop() {
                    const channel = new MessageChannel();
                    frame.contentWindow.postMessage({ type: 'dory:connect', apiVersion: 1 }, origin, [channel.port2]);
                    return channel.port1;
                }
                window.theme = (theme, themeTokens) => {
                    Object.assign(session, { theme, themeTokens });
                    port1.postMessage({ type: 'theme', theme, themeTokens });
                };
                port1.onmessage = async ({ data: { id, method, params } }) => {
                    try {
                        let result;
                        if (method === 'getContext') {
                            const { state, ...context } = session;
                            const methods = ['listDatasets', 'getDatasetPage', 'getRecordDetails'];
                            if (context.methods.includes('searchSimilar')) methods.push('findSimilar');
                            if (context.methods.includes('listVersions')) methods.push('getVersions');
                            result = { ...context, backend: { methods, services: {} } };
                        } else if (method === 'getViewState') {
                            result = session.state;
                        } else if (method === 'openView') {
                            if (params.params?.table !== session.state.table) throw new Error('Unexpected active table');
                            window.openStudio(params.view === 'dory.explorer' ? 'explorer' : params.view);
                        } else if (method === 'saveViewState') {
                            session.state = params.state;
                            states.set(session.viewId, session.state);
                        } else if (method === 'backend') {
                            result = await window.callBackend(
                                params,
                                session.viewId,
                                { capabilities: session.capabilities, methods: session.methods },
                                session.locale,
                            );
                        } else if (method !== 'ready') throw new Error('Unexpected direct driver call');
                        port1.postMessage({ id, result });
                    } catch (error) {
                        port1.postMessage({ id, error: error.message });
                    }
                };
            });
            openStudio('datasets');
        },
        { origin: assets?.origin ?? host.origin, prefix },
    );
    const frame = page.frameLocator('iframe');
    const preview = async (name) => {
        await page.mouse.move(0, 0);
        await expect
            .poll(() =>
                frame.locator('img:visible').evaluateAll((images) => {
                    return images.every((img) => {
                        const box = img.getBoundingClientRect();
                        if (box.top >= innerHeight || box.bottom <= 0) return true;
                        img.loading = 'eager';
                        return img.complete && img.naturalWidth > 0;
                    });
                }),
            )
            .toBe(true);
        const path = join(captureMedia ? 'assets' : '.tmp', 'studio-' + name + '.png');
        await page.screenshot({ path, animations: 'disabled' });
    };
    const click = async (name) => frame.getByRole('button', { name, exact: true }).click();
    const rows = frame.locator('[data-studio-row]');
    const filter = frame.getByRole('textbox', { name: 'Filter tables' });
    const currentTable = () => page.evaluate(() => currentState().table);
    const openView = (view) => page.evaluate((target) => openStudio(target), view);
    const checkResourcePanel = async (active) => {
        await expect(frame.locator('.railHead')).toHaveText('Tables');
        await expect(frame.locator('.railFoot')).toHaveText('Read only');
        if (active) {
            await expect(frame.locator('nav button')).toHaveText(['Datasets', 'Versions', 'Explorer']);
            await expect(frame.locator('nav button[aria-current="page"]')).toHaveText(active);
        } else {
            await expect(frame.locator('nav')).toHaveCount(0);
        }
        await expect(frame.getByText('LanceDB Studio')).toHaveCount(0);
        await expect(frame.getByRole('button', { name: 'Open in Explorer' })).toHaveCount(0);
        await expect(frame.locator('.tables button:visible')).toHaveCount(2);
    };
    await expect.poll(currentTable).toBe('categories');
    await checkResourcePanel();
    const primaryButton = frame.locator('.details button.primary');
    const selectedTable = frame.locator('.tables button[aria-pressed="true"]');
    const selectionColor = () => selectedTable.evaluate((el) => getComputedStyle(el).backgroundColor);
    await expect(frame.locator('.rail')).toHaveCSS('background-color', 'rgb(246, 247, 248)');
    await expect(frame.locator('html')).toHaveCSS('font-size', '17px');
    await click('Record 1');
    await expect(primaryButton).toHaveCSS('background-color', 'rgb(94, 165, 0)');
    await expect(primaryButton).toHaveCSS('color', 'rgb(247, 254, 231)');
    const initialHighlight = await selectionColor();
    assert.notEqual(initialHighlight, 'rgb(238, 238, 238)');
    await expect(rows.first()).toHaveCSS('background-color', initialHighlight);
    await page.evaluate(() =>
        theme('light', { '--primary': '#5ea500', '--primary-foreground': '#f7fee7', '--accent': '#eeeeee', '--app-font-size': '16px' }),
    );
    await expect(frame.locator('html')).toHaveCSS('font-size', '16px');
    await click('products');
    await expect.poll(currentTable).toBe('products');
    await expect(rows).toHaveCount(50);
    await expect(rows.first()).toContainText('Product 001');
    await expect(rows.first().locator('img')).toHaveJSProperty('naturalWidth', 96);
    await page.context().setOffline(true);
    await click('Next page');
    await expect(rows.first()).toContainText('Product 051');
    await page.context().setOffline(false);
    await click('Gallery');
    await frame.getByText('Product 056', { exact: true }).click();
    await expect(frame.locator('.details')).toContainText('Product 056');
    await expect(frame.locator('.details img').first()).toHaveJSProperty('naturalWidth', 96);
    await preview('gallery');
    await frame.getByText('Product 055', { exact: true }).click();
    await click('Find similar');
    await expect(frame.locator('ol li')).toHaveCount(10);
    await expect(frame.locator('ol li').first().locator('img')).toHaveJSProperty('naturalWidth', 96);
    await preview('similar');
    await filter.fill('prod');
    await expect(frame.locator('.tables button')).toHaveCount(1);
    const gallery = frame.locator('.panel .scroller');
    await gallery.evaluate((el) => (el.scrollTop = 320));
    await expect.poll(() => page.evaluate(() => currentState().scroll)).toBe(320);

    // A palette change within light mode must reach mounted content without resetting the open record.
    const selectedTile = frame.locator('.gallery button[aria-pressed="true"]');
    await expect(selectedTile).toHaveCSS('border-color', 'rgb(94, 165, 0)');
    await page.evaluate(() => theme('light', { '--primary': '#b45309', '--accent': '#eeeeee', '--radius': '0px' }));
    await expect(selectedTile).toHaveCSS('border-color', 'rgb(180, 83, 9)');
    await expect(selectedTile).toHaveCSS('border-radius', '0px');
    await expect(primaryButton).toHaveCSS('background-color', 'rgb(180, 83, 9)');
    assert.notEqual(await selectionColor(), initialHighlight);
    await expect(selectedTile).toHaveCSS('background-color', await selectionColor());
    await page.evaluate(() =>
        theme('dark', {
            '--primary': '#facc15',
            '--primary-foreground': '#161616',
            '--background': '#101010',
            '--foreground': '#eeeeee',
            '--app-font-size': '16px',
            '--radius': '10px',
        }),
    );
    await expect(frame.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(frame.locator('body')).toHaveCSS('background-color', 'rgb(16, 16, 16)');
    await expect(primaryButton).toHaveCSS('background-color', 'rgb(250, 204, 21)');
    await expect(primaryButton).toHaveCSS('color', 'rgb(22, 22, 22)');
    await expect(selectedTile).toHaveCSS('border-radius', '9px');
    await expect(frame.locator('.details')).toContainText('Product 055');
    await expect(frame.locator('ol li')).toHaveCount(10);
    await expect(filter).toHaveValue('prod');
    await expect(gallery).toHaveJSProperty('scrollTop', 320);

    await openView('versions');
    await expect(frame.getByRole('heading', { name: 'Versions' })).toBeVisible();
    await checkResourcePanel();
    await expect(frame.locator('header .path')).toHaveText('products');
    await expect(frame.locator('tbody tr')).toHaveCount(2);
    await expect(frame.locator('tbody tr').first()).toContainText('123');
    await expect(frame.locator('.badge')).toHaveCSS('background-color', await selectionColor());
    await expect(frame.locator('body')).toHaveCSS('background-color', 'rgb(16, 16, 16)');
    await page.evaluate(() => theme('light', { '--primary': '#5ea500' }));
    await expect(frame.locator('.badge')).toHaveCSS('background-color', initialHighlight);
    await preview('versions');
    await openView('explorer');
    assert.equal(await currentTable(), 'products');
    await openView('datasets');
    await expect(frame.locator('.gallery')).toBeVisible();
    await expect(frame.locator('.details')).toContainText('Product 055');
    await expect(filter).toHaveValue('prod');
    await expect(gallery).toHaveJSProperty('scrollTop', 320);
    // The desktop sidebar may still be expanding after a cold start. Relayout
    // must not overwrite the offset restored by Studio.
    for (const width of [1200, 1240]) {
        await page.setViewportSize({ width, height: 780 });
        await gallery.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
        await expect(gallery).toHaveJSProperty('scrollTop', 320);
    }
    await filter.fill('');
    await click('Close');
    await click('Table');
    await click('Next page');
    await expect(rows).toHaveCount(23);
    await expect(rows.last()).toContainText('Product 123');
    await click('Previous page');
    await expect(rows.first()).toContainText('Product 051');
    await click('Previous page');
    await expect(rows.first()).toContainText('Product 001');
    await click('Gallery');
    await frame.getByText('Product 001', { exact: true }).click();
    await click('Find similar');
    await expect(frame.locator('ol li')).toHaveCount(10);
    await expect(frame.locator('ol li code')).toHaveText(['1', '4', '9', '16', '25', '36', '49', '64', '81', '100']);
    await page.screenshot({ path: '.tmp/studio-top10.png' });
    // Full mode owns its navigation and uses the same SDK channel to switch views.
    await page.evaluate(() => openStudio('versions', { workspaceMode: 'full', themeTokens: undefined }));
    await expect(frame.getByRole('heading', { name: 'Versions' })).toBeVisible();
    await checkResourcePanel('Versions');
    await click('categories');
    await expect.poll(currentTable).toBe('categories');
    await expect(frame.locator('tbody tr')).toHaveCount(1);
    await click('products');
    await expect.poll(currentTable).toBe('products');
    await click('Datasets');
    await expect(frame.locator('.gallery')).toBeVisible();
    await checkResourcePanel('Datasets');
    await expect(frame.locator('.details')).toContainText('Product 001');
    await page.evaluate(() => theme('dark'));
    await expect(frame.locator('html')).toHaveAttribute('data-theme', 'dark');
    await click('Close');
    await click('Table');
    await click('Next page');
    await expect(rows.first()).toContainText('Product 051');
    await expect(rows.first().locator('img')).toHaveJSProperty('naturalWidth', 96);
    await preview('table');
    await click('categories');
    await click('Record 1');
    await expect(frame.getByText('This table has no vector field.')).toBeVisible();
    await click('Explorer');
    await expect.poll(() => page.locator('iframe').getAttribute('src')).toBe('about:blank');
    await page.evaluate(() =>
        openStudio('versions', { workspaceMode: 'composed', theme: 'dark', locale: 'zh-CN', state: { table: 'products' } }),
    );
    await expect(frame.getByRole('heading', { name: '历史版本' })).toBeVisible();
    await expect(frame.locator('nav')).toHaveCount(0);
    await expect(frame.locator('tbody tr')).toHaveCount(2);
    await page.setViewportSize({ width: 470, height: 650 });
    await click('显示数据表');
    await click('categories');
    await expect(frame.locator('tbody tr')).toHaveCount(1);
    await page.setViewportSize({ width: 1240, height: 780 });
    await page.evaluate(() =>
        openStudio('datasets', {
            workspaceMode: 'full',
            locale: 'en',
            methods: [],
            state: { table: 'products', gallery: false, history: [], selected: null, filter: '' },
        }),
    );
    await expect(frame.locator('nav button')).toHaveText(['Datasets', 'Explorer']);
    await click('Record 1');
    await expect(frame.locator('.details')).toBeVisible();
    await expect(frame.getByRole('button', { name: 'Find similar' })).toHaveCount(0);
    for (const [locale, galleryLabel, detailsLabel, similar, latest, close] of [
        ['ja-JP', 'ギャラリー', 'レコードの詳細', '類似レコードを検索', '最新', '閉じる'],
        ['es-ES', 'Galería', 'Detalles del registro', 'Buscar registros similares', 'Última', 'Cerrar'],
    ]) {
        const [datasets, versions] = manifest.workspace.views.map((view) => view.titleI18n?.[locale.slice(0, 2)]);
        await page.evaluate(
            (locale) =>
                openStudio('datasets', {
                    workspaceMode: 'full',
                    locale,
                    methods: ['searchSimilar', 'listVersions'],
                    state: { table: 'products', gallery: false, history: [], selected: null, filter: '' },
                }),
            locale,
        );
        await expect(frame.locator('html')).toHaveAttribute('lang', locale);
        await expect(frame.locator('h1')).toHaveText(datasets);
        await expect(frame.locator('nav button').nth(1)).toHaveText(versions);
        await click(galleryLabel);
        await frame.getByText('Product 001', { exact: true }).click();
        await expect(frame.getByRole('complementary', { name: detailsLabel })).toBeVisible();
        await click(similar);
        await expect(frame.locator('ol li')).toHaveCount(10);
        await click(close);
        await click(versions);
        await expect(frame.locator('h1')).toHaveText(versions);
        await expect(frame.locator('.badge')).toHaveText(latest);
    }
    assert.deepEqual(errors, []);
    console.log('Passed UI smoke test with a real database and the Dory SDK in', web ? 'an opaque web frame' : 'a desktop frame');
} finally {
    await browser?.close();
    host.close();
    assets?.close();
    await connection.close();
    await rm(tmp, { recursive: true, force: true });
}
