import assert from 'node:assert/strict';
import { test } from 'node:test';
import manifest from '../dory.manifest.json' with { type: 'json' };
import { strings } from '../frontend/app/strings.ts';

test('the Dory sidebar and Studio use matching localized view titles', () => {
    for (const locale of ['en', 'zh', 'ja', 'es']) {
        const t = strings(locale);
        for (const view of manifest.workspace.views) {
            if (view.builtin) {
                assert.equal(view.titleI18n, undefined);
                continue;
            }
            assert.equal(locale === 'en' ? view.title : view.titleI18n[locale], t[view.id]);
        }
        for (const [key, value] of Object.entries(t)) {
            if (typeof value === 'string') assert.ok(value.trim(), locale + '.' + key);
            if (Array.isArray(value)) assert.ok(value.length === 2 && value.every((label) => label.trim()), locale + '.' + key);
        }
    }
});

test('supported regions format row counts and distances while unknown languages fall back to English', () => {
    assert.equal(strings('ja-JP').versions, 'バージョン履歴');
    assert.equal(strings('zh_CN').search, '筛选数据表');
    assert.equal(strings('es-ES').formatDistance(1.23456789), '1,23457');
    assert.equal(strings('es_MX').quantity(12345, 'rows'), '12,345 filas');
    assert.equal(strings('es-ES').quantity(1, 'rows'), '1 fila');
    assert.equal(strings('fr').quantity(1, 'fields'), '1 field');
    assert.equal(strings('es-!').locale, 'es');
    assert.equal(strings('en').number(12345678901234567890n), '12,345,678,901,234,567,890');
});
