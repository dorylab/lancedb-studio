import css from '../Studio.module.css';
import { useState } from 'react';
import { ImageOff } from 'lucide-react';
import type { Strings } from '../i18n/strings';
import type { Row } from '../types';

function image(value: unknown): value is string {
    return typeof value === 'string' && /^data:image\/(png|gif|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(value);
}

export function Thumbnail({ value, t }: { value: unknown; t: Strings }) {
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

export function Value({ value, t }: { value: unknown; t: Strings }) {
    if (value == null)
        return (
            <span className={css.muted} title={t.noValue}>
                NULL
            </span>
        );
    if (image(value)) return <Thumbnail value={value} t={t} />;
    if (isDeferred(value)) {
        const item = value as { bytes?: number; length?: number };
        return (
            <span className={css.muted}>
                {item.bytes !== undefined ? t.quantity(item.bytes, 'bytes') : t.quantity(item.length ?? 0, 'dimensions')}
            </span>
        );
    }
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    return <span title={text.slice(0, 256)}>{text}</span>;
}

export function label(row: Row, fallback: string) {
    const value = row.name ?? row.title ?? row.label ?? row.id;
    return (typeof value === 'string' && !image(value)) || typeof value === 'number' ? String(value) : fallback;
}
