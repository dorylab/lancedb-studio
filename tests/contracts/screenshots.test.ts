import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

test('App Center screenshots share the same canvas size', () => {
    const screenshots = readdirSync('assets').filter((file) => /^studio(?:-.*)?\.png$/.test(file));
    expect(screenshots).toContain('studio.png');
    for (const file of screenshots) {
        const png = readFileSync('assets/' + file);
        expect(png.toString('ascii', 12, 16), file).toBe('IHDR');
        expect([png.readUInt32BE(16), png.readUInt32BE(20)], file).toEqual([1500, 960]);
    }
});
