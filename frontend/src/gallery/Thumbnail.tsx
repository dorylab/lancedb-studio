import css from '../Studio.module.css';
import { ImageOff } from 'lucide-react';
import { useState } from 'react';
import type { Strings } from '../i18n/strings';
import type { Row } from '../types';

export function image(value: unknown): value is string {
    return typeof value === 'string' && /^data:image\/(png|gif|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(value);
}
export function Thumbnail({ value, t }: { value: unknown; t: Strings }) {
    if (value && typeof value === 'object' && 'thumbnail' in value) value = value.thumbnail;
    const [failed, setFailed] = useState<unknown>();
    if (!image(value) || failed === value) {
        const label = value == null ? t.noImage : t.unavailableImage;
        return (
            <span role="img" aria-label={label} className={css.noImage} title={label}>
                <ImageOff />
            </span>
        );
    }
    return <img src={value} loading="lazy" alt={t.image} onError={() => setFailed(value)} />;
}
export function isDeferred(value: unknown) {
    return typeof value === 'object' && value !== null && !Array.isArray(value) && ('bytes' in value || 'length' in value);
}

function Sparkline({ values }: { values: number[] }) {
    const numbers = values.map((x) => (Number.isFinite(x) ? x : 0));
    const min = Math.min(...numbers, 0),
        max = Math.max(...numbers, 0);
    const points = numbers
        .map((v, i) => [(i * 68) / Math.max(numbers.length - 1, 1), 20 - ((v - min) * 18) / (max - min || 1)].join(','))
        .join(' ');
    return (
        <svg className={css.spark} viewBox="0 0 68 22" aria-hidden="true">
            <polyline fill="none" stroke="currentColor" strokeWidth="1.25" points={points} />
        </svg>
    );
}
export function Value({ value, t, vector = false, detail = false }: { value: unknown; t: Strings; vector?: boolean; detail?: boolean }) {
    if (value == null)
        return (
            <span className={css.muted} title={t.noValue}>
                NULL
            </span>
        );
    if (!detail && typeof value === 'number' && !Number.isInteger(value))
        return <span title={String(value)}>{t.formatDistance(value)}</span>;
    if (image(value)) return <Thumbnail value={value} t={t} />;
    if (vector && typeof value === 'object') {
        const raw = Array.isArray(value) ? value : undefined;
        const summary = value as { length?: number; norm?: number; invalid?: number; samples?: number[] };
        if (raw || typeof summary.length === 'number') {
            const samples = raw ? raw.filter((_, i) => i % Math.ceil(raw.length / 64) === 0) : summary.samples;
            const norm = raw ? Math.sqrt(raw.reduce((sum, n) => sum + n * n, 0)) : summary.norm;
            const invalid = raw ? raw.filter((v) => !Number.isFinite(v)).length : summary.invalid;
            return (
                <>
                    <span className={css.vectorSummary}>
                        {Array.isArray(samples) && samples.length > 0 && <Sparkline values={samples} />}
                        <code>{t.number(summary.length ?? 0)}d</code>
                        {typeof norm === 'number' && <small title={t.norm}>‖v‖ {t.formatDistance(norm)}</small>}
                        {Boolean(invalid || norm === 0) && <span className={css.badge}>{t.invalid}</span>}
                    </span>
                    {detail && raw && (
                        <details>
                            <summary>{t.vector}</summary>
                            <code>{JSON.stringify(raw)}</code>
                        </details>
                    )}
                </>
            );
        }
    }
    if (value && typeof value === 'object' && 'thumbnail' in value && image(value.thumbnail))
        return <Thumbnail value={value.thumbnail} t={t} />;
    if (isDeferred(value)) {
        const item = value as { bytes?: number; length?: number };
        if (typeof item.bytes === 'number') return <span className={css.muted}>{t.quantity(item.bytes, 'bytes')}</span>;
        if (typeof item.length === 'number' && Object.keys(value).length === 1)
            return <span className={css.muted}>{t.quantity(item.length, 'dimensions')}</span>;
    }
    const text = typeof value === 'string' ? value : JSON.stringify(value, null, detail ? 2 : 0);
    return <span title={text.slice(0, 256)}>{detail ? text : text.slice(0, 4096)}</span>;
}

export function label(row: Row, fallback: string, column?: string) {
    const value = (column && row[column]) ?? row.name ?? row.title ?? row.label ?? row.id;
    return (typeof value === 'string' && !image(value)) || typeof value === 'number' ? String(value) : fallback;
}
