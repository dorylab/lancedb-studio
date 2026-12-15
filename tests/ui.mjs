import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { createFixture } from '../fixtures/create.cjs';
import driver from '../driver/index.cjs';

async function server(handler) {
    const listener = createServer(handler).listen(0, '127.0.0.1');
    await once(listener, 'listening');
    return { origin: 'http://127.0.0.1:' + listener.address().port, close: () => listener.close() };
}

const tmp = await mkdtemp(join(tmpdir(), 'studio-ui-'));
const connection = await driver.open({ directory: await createFixture(tmp, 'data', 0) });
const root = resolve('frontend/out');
const contentTypes = { '.html': 'text/html;charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.txt': 'text/plain' };
const assets = await server(async (req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost');
    const file = join(root, pathname, pathname.endsWith('/') ? 'index.html' : '');
    try {
        if (!file.startsWith(root + sep)) throw new Error();
        const data = await readFile(file);
        res.setHeader('Content-Type', contentTypes[extname(file)]);
        res.end(data);
    } catch {
        res.writeHead(404).end();
    }
});
const host = await server((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end(
        '<!doctype html><style>body{margin:0}iframe{border:none;width:100vw;height:100vh;display:block}</style><iframe sandbox="allow-scripts allow-same-origin"></iframe>',
    );
});

let browser;
try {
    browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome', headless: true });
    const page = await browser.newPage({ viewport: { width: 1240, height: 780 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.exposeFunction('callDriver', async (method, params) => {
        assert.ok(['listTables', 'describeTable', 'scan', 'invoke'].includes(method));
        return connection[method](params);
    });
    await page.goto(host.origin);
    await page.evaluate((origin) => {
        const frame = document.querySelector('iframe');
        const states = new Map();
        let ctx = { connectionId: 'app_example', name: 'Product Library', theme: 'light', locale: 'en', mode: 'full', state: {} };
        window.openStudio = (view, options = {}) => {
            ctx = { ...ctx, ...options, viewId: view, state: { ...states.get(view), ...options.state } };
            frame.src = origin + '/' + view + '/';
        };
        window.addEventListener('message', (event) => {
            if (event.source !== frame.contentWindow || event.origin !== origin || event.data.type !== 'dory:hello') return;
            const { port1, port2 } = new MessageChannel();
            window.theme = (theme) => port1.postMessage({ type: 'theme', theme });
            port1.onmessage = async ({ data: { id, method, params } }) => {
                try {
                    let result;
                    if (method === 'getContext') result = ctx;
                    else if (method === 'saveViewState') states.set(ctx.viewId, params.state);
                    else if (method === 'openView') {
                        if (params.view === 'dory.explorer') window.explorer = params.params.table;
                        else openStudio(params.view, { state: params.params });
                    } else if (method !== 'ready') result = await window.callDriver(method, params);
                    port1.postMessage({ id, result });
                } catch (error) {
                    port1.postMessage({ id, error: error.message });
                }
            };
            frame.contentWindow.postMessage({ type: 'dory:connect', hostApi: 1 }, origin, [port2]);
        });
        openStudio('datasets');
    }, assets.origin);
    const frame = page.frameLocator('iframe');
    const click = async (name) => frame.getByRole('button', { name, exact: true }).click();
    const rows = frame.locator('[data-studio-row]');
    await click('products');
    await expect(rows).toHaveCount(50);
    await expect(rows.first()).toContainText('Product 001');
    await expect(rows.first().locator('img')).toHaveJSProperty('naturalWidth', 96);
    await page.context().setOffline(true);
    await click('Next page');
    await expect(rows.first()).toContainText('Product 051');
    await page.context().setOffline(false);
    await click('Gallery');
    await frame.getByText('Product 055', { exact: true }).click();
    await click('Find similar');
    await expect(frame.locator('ol li')).toHaveCount(10);
    await expect(frame.locator('ol li').first().locator('img')).toHaveJSProperty('naturalWidth', 96);
    await page.screenshot({ path: '.tmp/studio-catalog.png' });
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
    await page.screenshot({ path: '.tmp/studio-gallery.png' });
    await click('Open in Explorer');
    await expect.poll(() => page.evaluate(() => window.explorer)).toBe('products');
    await click('Versions');
    await expect(frame.getByRole('heading', { name: 'Versions' })).toBeVisible();
    await expect(frame.locator('tbody tr')).toHaveCount(2);
    await expect(frame.locator('tbody tr').first()).toContainText('123');
    await click('Datasets');
    await expect(frame.locator('.gallery')).toBeVisible();
    await expect(frame.locator('.details')).toContainText('Product 001');
    await page.evaluate(() => theme('dark'));
    await expect(frame.locator('html')).toHaveAttribute('data-theme', 'dark');
    await click('Close');
    await click('Table');
    await page.screenshot({ path: '.tmp/studio-table-dark.png' });
    await click('categories');
    await click('Record 1');
    await expect(frame.getByText('This table has no vector field.')).toBeVisible();
    await page.evaluate(() => openStudio('versions', { mode: 'composed', theme: 'dark', locale: 'zh-CN', state: { table: 'products' } }));
    await expect(frame.getByRole('heading', { name: '历史版本' })).toBeVisible();
    await expect(frame.locator('nav')).toHaveCount(0);
    await expect(frame.locator('tbody tr')).toHaveCount(2);
    await page.setViewportSize({ width: 470, height: 650 });
    await click('显示数据表');
    await click('categories');
    await expect(frame.locator('tbody tr')).toHaveCount(1);
    assert.deepEqual(errors, []);
    console.log('Passed UI smoke test with two origins, the Dory SDK and a real LanceDB database.');
} finally {
    await browser?.close();
    host.close();
    assets.close();
    await connection.close();
    await rm(tmp, { recursive: true, force: true });
}
