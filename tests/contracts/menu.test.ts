import { expect, test } from 'vitest';
import manifest from '../../dory.manifest.json';
import { strings } from '../../frontend/src/i18n/strings';

for (const locale of ['en', 'zh', 'ja', 'es'] as const) {
    test('Studio labels match the Dory sidebar in ' + locale, () => {
        const t = strings(locale);
        for (const item of manifest.workspace.views) {
            if (item.builtin) continue;
            if (item.id !== 'versions' && item.id !== 'datasets') throw Error('Unknown local view');
            expect(locale === 'en' ? item.title : item.titleI18n?.[locale]).toBe(t[item.id]);
        }
        for (const value of Object.values(t)) if (typeof value === 'string') expect(value.trim().length).toBeGreaterThan(0);
    });
}
test('locale variants preserve number formatting', () => {
    expect(strings('ja-JP').versions).toBe('バージョン履歴');
    expect(strings('zh_CN').search).toBe('筛选数据表');
    expect(strings('es-ES').formatDistance(1.23456789)).toBe('1,23457');
    expect(strings('en-US').number(12345678901234567890n)).toBe('12,345,678,901,234,567,890');
    expect(strings('fr').quantity(1, 'fields')).toBe('1 field');
});
