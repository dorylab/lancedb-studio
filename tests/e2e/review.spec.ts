import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { test, expect } from '@playwright/test';

test('review a mislabeled image against the training split and export a brushed selection', async ({ page }) => {
    test.setTimeout(150_000);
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
            await button('Gallery').click();
            await frame.getByText('Amber Round #1', { exact: true }).click();
            const details = frame.getByRole('complementary', { name: 'Record details' });
            await expect(details).toContainText('Square');
            await details.getByRole('button', { name: 'Find similar' }).first().click();
            await expect(frame.getByRole('listitem')).toHaveCount(10);
            await frame.getByLabel('Top K').fill('20');
            await button('Add filter').click();
            await frame.getByRole('combobox', { name: 'Field', exact: true }).click();
            await frame.getByRole('option', { name: 'split', exact: true }).click();
            await frame.getByLabel('Filter value').fill('train');
            await frame.getByLabel('Compare with exact scan').check();
            await button('Run search').click();
            await expect(frame.getByRole('listitem')).toHaveCount(40);
            await expect(frame.getByRole('listitem').first()).toContainText('Amber Round #2');
            await expect(frame.getByText(/Recall@20/)).toBeVisible();

            if (process.env.DORY_APP_CLI) {
                await button('SQL').click();
                await frame.getByRole('combobox', { name: 'Join another table' }).click();
                await frame.getByRole('option', { name: 'categories', exact: true }).click();
                await frame
                    .locator('textarea[aria-label="SQL"]')
                    .fill(
                        "SELECT c.name, count(*) AS n FROM images i JOIN categories c ON i.category_id=c.id WHERE i.split='train' GROUP BY c.name",
                    );
                await button('Format').click();
                await button('Run query').click();
                await expect(frame.locator('tbody tr')).toHaveCount(5);
                const counts = await frame.locator('tbody td:last-child').allTextContents();
                expect(counts.reduce((sum, n) => sum + Number(n), 0)).toBe(4615);
            }

            await button('Embeddings').click();
            const canvas = frame.locator('canvas');
            await expect(canvas).toBeVisible({ timeout: 15_000 });
            await button('Box').click();
            const bounds = (await canvas.boundingBox())!;
            const move = (x: number, y: number) => page.mouse.move(bounds.x + x * bounds.width, bounds.y + y * bounds.height, { steps: 8 });
            await move(0.12, 0.17);
            await page.mouse.down();
            await move(0.4, 0.46);
            await page.mouse.up();
            await frame
                .getByRole('button', { name: /Add to selection/ })
                .last()
                .click();
            await button('Export').click();
            const dialog = frame.getByRole('dialog');
            await expect(dialog).toContainText('JSON');
            if (process.env.DORY_APP_CLI) {
                const rows = Number((await dialog.innerText()).match(/([\d,]+) rows/)![1].replaceAll(',', ''));
                expect(rows).toBeGreaterThan(0);
                page.on('dialog', (confirmation) => confirmation.accept());
                await dialog.getByRole('combobox').click();
                await frame.getByRole('option', { name: /JSONL/ }).click();
                const file = page.waitForEvent('download');
                await button('Download').click();
                const exported = await readFile(await (await file).path(), 'utf8');
                expect(exported.trim().split('\n')).toHaveLength(rows);
                expect(JSON.parse(exported.split('\n')[0])).toHaveProperty('id');
            }
            return;
        }
        throw Error('Demo stopped before ready');
    } finally {
        preview.kill('SIGTERM');
    }
});
