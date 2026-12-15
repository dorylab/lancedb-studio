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
    const captureMedia = process.argv.includes('--capture-media');
    const page = await browser.newPage({ viewport: { width: 1240, height: 780 }, deviceScaleFactor: captureMedia ? 2 : 1 });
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
        let ctx = {
            connectionId: 'app_example',
            name: 'Product Library',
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
            mode: 'composed',
            state: {},
        };
        // The host owns navigation, sharing only the active table across views.
        window.openStudio = (view, options = {}) => {
            const table = options.state?.table ?? ctx.state.table;
            const previous = states.get(view);
            const state = previous?.table === table ? previous : { table };
            ctx = { ...ctx, ...options, viewId: view, state: { ...state, ...options.state } };
            frame.src = view === 'explorer' ? 'about:blank' : origin + '/' + view + '/';
        };
        window.currentState = () => ctx.state;
        window.addEventListener('message', (event) => {
            if (event.source !== frame.contentWindow || event.origin !== origin || event.data.type !== 'dory:hello') return;
            const session = ctx;
            const { port1, port2 } = new MessageChannel();
            window.theme = (theme, themeTokens) => {
                Object.assign(session, { theme, themeTokens });
                port1.postMessage({ type: 'theme', theme, themeTokens });
            };
            port1.onmessage = async ({ data: { id, method, params } }) => {
                try {
                    let result;
                    if (method === 'getContext') result = session;
                    else if (method === 'saveViewState') {
                        session.state = params.state;
                        states.set(session.viewId, session.state);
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
    const preview = async (name) => {
        await page.mouse.move(0, 0);
        await frame
            .locator('img:visible')
            .evaluateAll((images) =>
                Promise.all(images.filter((img) => img.getBoundingClientRect().top < innerHeight).map((img) => img.decode())),
            );
        const path = join(captureMedia ? 'assets' : '.tmp', 'studio-' + name + '.png');
        await page.screenshot({ path, animations: 'disabled' });
    };
    const click = async (name) => frame.getByRole('button', { name, exact: true }).click();
    const rows = frame.locator('[data-studio-row]');
    const filter = frame.getByRole('textbox', { name: 'Filter tables' });
    const currentTable = () => page.evaluate(() => currentState().table);
    const openView = (view) => page.evaluate((target) => openStudio(target), view);
    const checkResourcePanel = async () => {
        await expect(frame.locator('.railHead')).toHaveText('Tables');
        await expect(frame.locator('.railFoot')).toHaveText('Read only');
        await expect(frame.locator('nav')).toHaveCount(0);
        await expect(frame.getByText('LanceDB Studio')).toHaveCount(0);
        await expect(frame.getByRole('button', { name: 'Open in Explorer' })).toHaveCount(0);
        await expect(frame.locator('.rail button:visible')).toHaveCount(2);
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
    // Old hosts still send only the light/dark mode.
    await page.evaluate(() => openStudio('versions', { mode: 'full', themeTokens: undefined }));
    await expect(frame.getByRole('heading', { name: 'Versions' })).toBeVisible();
    await checkResourcePanel();
    await click('categories');
    await expect.poll(currentTable).toBe('categories');
    await expect(frame.locator('tbody tr')).toHaveCount(1);
    await click('products');
    await expect.poll(currentTable).toBe('products');
    await openView('datasets');
    await expect(frame.locator('.gallery')).toBeVisible();
    await checkResourcePanel();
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
