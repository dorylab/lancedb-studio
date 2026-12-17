import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { test, expect } from '@playwright/test';

test('configure and replay an offline comparison without implicit model requests', async ({ page }) => {
    test.setTimeout(300_000);
    await page.setViewportSize({ width: 1440, height: 960 });
    const preview = spawn(process.execPath, ['scripts/demo-preview.mjs', '--locale', 'en', '--json'], {
        stdio: ['ignore', 'pipe', 'inherit'],
    });
    try {
        for await (const line of createInterface({ input: preview.stdout })) {
            const event = JSON.parse(line);
            if (event.event === 'error') throw Error(event.error.code);
            if (event.event !== 'ready') continue;
            preview.stdout.resume();
            await page.goto(event.data.url);
            const frame = page.frameLocator('iframe[sandbox]');
            const button = (name: string) => frame.getByRole('button', { name, exact: true });
            await button('images').click();
            await button('Search').click();
            await frame.getByRole('searchbox', { name: 'Query text' }).fill('amber triangle');
            await expect(button('Run search')).toBeDisabled();
            await frame.getByRole('combobox', { name: 'Vector column' }).click();
            await frame.getByRole('option', { name: /text_embedding/ }).click();
            await frame.getByRole('checkbox', { name: /I confirm/ }).check();
            await frame.getByLabel('Top K').fill('3');
            await button('Add comparison').click();
            const b = frame.getByRole('region', { name: 'B', exact: true });
            await b.getByRole('combobox', { name: 'Search mode' }).click();
            await frame.getByRole('option', { name: /Hybrid/ }).click();
            await b.getByRole('checkbox', { name: /Reranker/ }).check();
            await expect(b.getByLabel('Candidate K')).toHaveValue('50');
            await expect(b.getByRole('checkbox', { name: 'caption' })).toBeChecked();
            await button('Run all').click();
            await expect(frame.getByRole('listitem')).toHaveCount(6, { timeout: 30000 });
            await expect(button('Reranked')).toBeVisible();
            await expect(frame.getByText(/Overlap@3/)).toBeVisible();
            await button('Relevant').first().click();
            await expect(frame.getByText(/Rated 1\//)).toBeVisible();
            if (process.env.DORY_PLAYGROUND_SCREENSHOT) await page.screenshot({ path: process.env.DORY_PLAYGROUND_SCREENSHOT });
            await button('Save experiment').click();
            await frame.getByRole('textbox', { name: 'Name' }).fill('Compare offline');
            await frame.getByRole('checkbox', { name: 'Include query text' }).check();
            await button('Save').click();
            await expect(frame.getByRole('dialog')).toHaveCount(0);
            await button('Saved').click();
            await frame.getByRole('button', { name: /^Compare offline/ }).click();
            await expect(frame.getByText(/Run to refresh/)).toBeVisible();
            await expect(frame.getByRole('listitem')).toHaveCount(0);
            await expect(frame.getByRole('searchbox')).toHaveValue('amber triangle');
            await button('Run all').click();
            await expect(frame.getByRole('listitem')).toHaveCount(6, { timeout: 30000 });
            await expect(frame.getByText(/Rated 1\//)).toBeVisible();
            const first = frame.getByRole('region', { name: 'A', exact: true }).getByRole('listitem').first();
            const other = b.getByRole('listitem').first();
            expect((await first.boundingBox())!.y).toBeCloseTo((await other.boundingBox())!.y, 0);
            await button('Original').click();
            await button('Reranked').click();
            await button('Duplicate group A').click();
            await button('Duplicate group B').click();
            await button('Set as baseline D').click();
            await button('Run all').click();
            await expect(frame.getByRole('listitem')).toHaveCount(12, { timeout: 30000 });
            await page.locator('#theme').selectOption('dark');
            await expect(frame.locator('html')).toHaveAttribute('data-theme', 'dark');
            return;
        }
        throw Error('Demo stopped before ready');
    } finally {
        preview.kill('SIGTERM');
    }
});
