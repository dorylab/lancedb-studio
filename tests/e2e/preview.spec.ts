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
            await expect(frame.getByRole('row')).toHaveCount(51);
            await frame.getByRole('button', { name: 'Gallery' }).click();
            await expect(frame.getByRole('img', { name: 'No image' })).toHaveCount(1);
            await expect(frame.getByRole('img', { name: 'Preview unavailable' })).toHaveCount(1);
            const product = frame.getByRole('button', { name: /Product 001/ });
            await expect(product.locator('img')).toHaveJSProperty('complete', true);
            await product.click();
            const details = frame.getByRole('complementary', { name: 'Record details' });
            await details.getByRole('button', { name: 'Find similar' }).click();
            await expect(details.getByRole('listitem')).toHaveCount(10);
            await expect(details.getByRole('listitem').first()).toContainText('Product 002');
            if (process.env.DORY_STUDIO_SCREENSHOT) await page.screenshot({ path: process.env.DORY_STUDIO_SCREENSHOT });
            await details.getByRole('button', { name: 'Close' }).click();
            await frame.getByRole('button', { name: 'Next page' }).click();
            await expect(frame.getByRole('button', { name: /Product 051/ })).toBeVisible();
            await frame.getByRole('button', { name: 'Next page' }).click();
            await expect(frame.getByRole('button', { name: /Product 123/ })).toHaveCount(1);
            await expect(frame.getByRole('button', { name: 'Next page' })).toBeDisabled();
            await page.locator('#page').selectOption('versions');
            await frame.getByRole('button', { name: 'products' }).click();
            await expect(frame.getByRole('row')).toHaveCount(3);
            await expect(frame.getByText('Latest')).toBeVisible();
            await page.locator('#theme').selectOption('dark');
            await expect(frame.locator('html')).toHaveAttribute('data-theme', 'dark');
            for (const [locale, title] of [
                ['zh', '历史版本'],
                ['ja', 'バージョン履歴'],
                ['es', 'Versiones'],
                ['en', 'Versions'],
            ]) {
                await page.locator('#locale').selectOption(locale);
                await expect(frame.getByRole('heading', { level: 1 })).toHaveText(title);
            }
            return;
        }
        throw Error('Preview stopped before ready');
    } finally {
        preview.kill('SIGTERM');
    }
});
