import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { expect, test } from '@playwright/test';

test('browse sample products, inspect image fallbacks, search by vector and open history', async ({ page }) => {
    const preview = spawn('dory-app', ['preview', '--locale', 'en', '--json'], { stdio: ['ignore', 'pipe', 'inherit'] });
    try {
        for await (const line of createInterface({ input: preview.stdout })) {
            const event = JSON.parse(line);
            if (event.event === 'error') throw Error(event.error.code);
            if (event.event !== 'ready') continue;
            preview.stdout.resume();
            await page.goto(event.data.url);
            const frame = page.frameLocator('iframe[sandbox]');
            await frame.getByRole('button', { name: 'products' }).click();
            await expect(frame.getByRole('row')).toHaveCount(51, { timeout: 15000 });
            await frame.getByRole('button', { name: 'Gallery' }).click();
            await expect(frame.getByRole('img', { name: 'No image' })).toHaveCount(1);
            await expect(frame.getByRole('img', { name: 'Preview unavailable' })).toHaveCount(1);
            const product = frame.getByRole('button', { name: /Product 001/ });
            await expect(product.locator('img')).toHaveJSProperty('complete', true);
            await product.click();
            const details = frame.getByRole('complementary', { name: 'Record details' });
            await details.getByRole('button', { name: 'Find similar' }).click();
            await expect(frame.getByRole('listitem')).toHaveCount(10);
            await expect(frame.getByRole('listitem').first()).toContainText('Product 002');
            if (process.env.DORY_STUDIO_SCREENSHOT) await page.screenshot({ path: process.env.DORY_STUDIO_SCREENSHOT });
            await frame.getByRole('checkbox', { name: 'Compare with exact scan' }).check();
            await frame.getByRole('button', { name: 'Run search' }).click();
            await expect(frame.getByRole('listitem')).toHaveCount(20, { timeout: 15_000 });
            await expect(frame.getByText('Overlap 10')).toBeVisible();
            await frame.getByRole('button', { name: 'SDK code' }).click();
            await expect(frame.locator('pre').first()).toContainText('openTable');
            await frame.getByRole('button', { name: 'Save query' }).click();
            await frame.getByRole('textbox', { name: 'Name' }).fill('Near first product');
            await frame.getByRole('button', { name: 'Save', exact: true }).click();
            await expect(frame.getByRole('dialog')).toHaveCount(0);
            await frame.getByRole('button', { name: 'Data', exact: true }).click();
            await details.getByRole('button', { name: 'Close' }).click();
            await frame.getByRole('button', { name: 'Next page' }).click();
            await expect(frame.getByRole('button', { name: /Product 051/ })).toBeVisible();
            await frame.getByRole('button', { name: 'Next page' }).click();
            await expect(frame.getByRole('button', { name: /Product 123/ })).toHaveCount(1);
            await expect(frame.getByRole('button', { name: 'Next page' })).toBeDisabled();
            await frame.getByRole('button', { name: 'Filters', exact: true }).click();
            const field = frame.getByRole('combobox', { name: 'Field', exact: true });
            await field.click();
            await expect(frame.getByRole('listbox')).toBeVisible();
            await page.keyboard.press('Escape');
            await expect(frame.getByRole('dialog')).toBeVisible();
            await frame.getByRole('textbox', { name: 'Filter value' }).fill('9');
            await frame.getByRole('button', { name: 'Apply' }).click();
            await expect(frame.getByRole('button', { name: /Product 009/ })).toBeVisible();
            await frame.getByRole('checkbox', { name: /Select record Product 009/ }).check();
            await frame.getByRole('button', { name: 'Export', exact: true }).click();
            await expect(frame.getByRole('dialog')).toContainText('JSON');
            await frame.getByRole('button', { name: 'Cancel', exact: true }).click();
            await frame.getByRole('button', { name: 'Save selection' }).click();
            await frame.getByRole('textbox', { name: 'Name' }).fill('Only product nine');
            await frame.getByRole('button', { name: 'Save', exact: true }).click();
            await expect(frame.getByRole('dialog')).toHaveCount(0);
            await frame.getByRole('button', { name: 'Saved', exact: true }).click();
            await frame.getByRole('button', { name: /^Near first product/ }).click();
            await expect(frame.getByRole('listitem')).toHaveCount(10);
            await frame.getByRole('button', { name: 'Replay on another version' }).click();
            await frame.getByRole('button', { name: 'Run again' }).click();
            await expect(frame.getByRole('listitem').first()).toContainText('Product 001');
            await expect(frame.getByRole('combobox', { name: 'Version', exact: true })).toHaveAttribute('data-value', 'v1');
            await frame.getByRole('button', { name: 'Saved', exact: true }).click();
            await frame.getByRole('button', { name: /^Only product nine/ }).click();
            await expect(frame.getByRole('combobox', { name: 'Version', exact: true })).toHaveAttribute('data-value', 'v2');
            await expect(frame.getByText('Product 009', { exact: true })).toBeVisible();
            await page.locator('#page').selectOption('versions');
            await frame.getByRole('button', { name: 'products' }).click();
            await expect(frame.getByRole('row')).toHaveCount(3);
            await expect(frame.getByText('Latest')).toBeVisible();
            await expect(frame.getByRole('columnheader', { name: 'Actions', exact: true })).toBeVisible();
            const latest = frame.getByRole('row').filter({ hasText: 'Latest' });
            const compare = frame.getByRole('button', { name: 'Compare', exact: true });
            const older = frame.getByRole('row').filter({ hasText: 'v1' });
            await expect(latest.getByRole('button')).toHaveCount(1);
            const open = { name: 'Open', exact: true };
            const [latestOpen, olderOpen, olderCompare] = await Promise.all([
                latest.getByRole('button', open).boundingBox(),
                older.getByRole('button', open).boundingBox(),
                compare.boundingBox(),
            ]);
            expect(olderOpen!.x).toBeCloseTo(latestOpen!.x, 0);
            expect(olderOpen!.y).toBeCloseTo(olderCompare!.y, 0);
            expect(olderOpen!.height).toEqual(olderCompare!.height);
            await compare.click();
            await frame.getByRole('textbox', { name: 'Filter value' }).fill('1');
            await frame.getByRole('button', { name: 'Compare records by key' }).click();
            await expect(frame.getByText('"Product 001"', { exact: true })).toHaveCount(2);
            await frame.getByRole('textbox', { name: 'Filter value' }).fill('123');
            await frame.getByRole('button', { name: 'Compare records by key' }).click();
            await expect(frame.getByRole('alert')).toContainText('exactly one row');
            await page.locator('#theme').selectOption('dark');
            await expect(frame.locator('html')).toHaveAttribute('data-theme', 'dark');
            for (const [locale, title, actions] of [
                ['zh', '历史版本', '操作'],
                ['ja', 'バージョン履歴', '操作'],
                ['es', 'Versiones', 'Acciones'],
                ['en', 'Versions', 'Actions'],
            ]) {
                await page.locator('#locale').selectOption(locale);
                await expect(frame.getByRole('heading', { level: 1 })).toHaveText(title);
                await expect(frame.getByRole('columnheader', { name: actions, exact: true })).toBeVisible();
            }
            return;
        }
        throw Error('Preview stopped before ready');
    } finally {
        preview.kill('SIGTERM');
    }
});
