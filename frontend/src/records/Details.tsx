import { Button, Select, Loading } from '@getdory/app-ui';
import css from '../Studio.module.css';
import { useQuery } from '@tanstack/react-query';
import { ScanSearch, X, Maximize2, Check, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { image, isDeferred, label, Thumbnail, Value } from '../gallery/Thumbnail';
import { CopyText, Dialog } from '../Controls';
import { isImageField, type Dataset, type Entry, type Field } from '../types';
import { Status } from '../Status';

type DetailProps = Dataset & { entry: Entry; close: () => void; similar?: (rowId: string, vector: string) => void };
function playable(value: unknown): value is string {
    return (
        typeof value === 'string' &&
        value.length <= 4_000_100 &&
        /^data:(?:audio\/(?:wav|mpeg|flac|ogg|mp4)|video\/(?:webm|mp4|ogg));base64,[A-Za-z0-9+/]+={0,2}$/.test(value)
    );
}
function Media({ value, label, error }: { value: string; label: string; error: string }) {
    const [failed, set] = useState(false);
    if (failed) return <small role="status">{error}</small>;
    const Player = value.startsWith('data:video/') ? 'video' : 'audio';
    return <Player controls preload="metadata" aria-label={label} className={css.player} src={value} onError={() => set(true)} />;
}
function DetailValue({ field, entry, table, snapshot, app, t }: { field: Field } & DetailProps) {
    const [fetch, setFetch] = useState(false);
    const value = entry.row[field.name];
    const read = useQuery({
        queryKey: ['cell', table, snapshot.version, entry.rowId, field.name],
        queryFn: ({ signal }) =>
            app.backend.invoke('readRow', { table, version: snapshot.version, rowId: entry.rowId, columns: [field.name] }, { signal }),
        enabled: fetch,
        gcTime: 0,
    });
    const current = read.data ? read.data[field.name] : value;
    const deferred = value === undefined || isDeferred(value);
    if (isImageField(field) && playable(current))
        return (
            <div>
                <dt>{field.name}</dt>
                <dd>
                    <Media value={current} label={field.name} error={t.mediaError} />
                </dd>
            </div>
        );
    return (
        <div>
            <dt>
                {field.name}
                {current !== undefined && !image(current) && (
                    <CopyText t={t} text={typeof current === 'string' ? current : JSON.stringify(current)} />
                )}
            </dt>
            <dd>
                {current !== undefined && <Value t={t} value={current} vector={field.kind === 'vector'} detail />}
                {deferred &&
                    (!fetch ? (
                        <Button variant="ghost" size="plain" className={css.link} onClick={() => setFetch(true)}>
                            {t.reveal}
                        </Button>
                    ) : read.isPending ? (
                        <Loading inline>{t.loading}</Loading>
                    ) : read.isError || isDeferred(current) ? (
                        <small>{t.unavailableValue}</small>
                    ) : null)}
            </dd>
        </div>
    );
}

export function Details(props: DetailProps) {
    const { app, t, table, snapshot, entry, mapping, selected, toggle, close, similar } = props;
    const [zoom, setZoom] = useState(false);
    const [vector, setVector] = useState(mapping.vector);
    const { rowId, row } = entry;
    const missing = snapshot.fields
        .filter((f) => !Object.hasOwn(row, f.name) && !isImageField(f))
        .slice(0, 32)
        .map((f) => f.name);
    const meta = useQuery({
        queryKey: ['metadata', table, snapshot.version, rowId, missing],
        queryFn: ({ signal }) =>
            app.backend.invoke(
                'queryRows',
                { table, version: snapshot.version, rowIds: [rowId], columns: missing, limit: 1, offset: 0 },
                { signal },
            ),
        enabled: missing.length > 0,
        gcTime: 0,
    });
    const expanded = { rowId, row: { ...row, ...meta.data?.rows[0]?.row } };
    const binary = mapping.image;
    const checked = selected.includes(rowId);
    const detail = useQuery({
        queryKey: ['image', table, snapshot.version, rowId, binary],
        queryFn: ({ signal }) => app.backend.invoke('readRow', { table, version: snapshot.version, rowId, columns: [binary!] }, { signal }),
        enabled: !!binary && (row[binary] === undefined || isDeferred(row[binary])),
        gcTime: 0,
    });
    const full = binary ? detail.data?.[binary] : undefined;
    const preview = binary ? row[binary] : undefined;
    const thumb = preview && typeof preview === 'object' && 'thumbnail' in preview ? preview.thumbnail : undefined;
    const cover = useQuery({
        queryKey: ['cover', table, snapshot.version, rowId, binary],
        queryFn: ({ signal }) =>
            app.backend.invoke('readRow', { table, version: snapshot.version, rowId, columns: [binary!], thumbnail: true }, { signal }),
        enabled:
            !!binary &&
            !thumb &&
            isDeferred(full) &&
            Number((full as { bytes: number }).bytes) > 3000000 &&
            Number((full as { bytes: number }).bytes) <= 8000000,
        gcTime: 0,
        staleTime: Infinity,
    });
    const value = image(full) || playable(full) ? full : (thumb ?? (binary && cover.data?.[binary]) ?? preview);
    useEffect(() => {
        function escape(e: KeyboardEvent) {
            if (e.key === 'Escape' && !document.querySelector('dialog[open]')) close();
        }
        window.addEventListener('keydown', escape);
        return () => window.removeEventListener('keydown', escape);
    }, [close]);
    return (
        <aside aria-label={t.details} className={css.details}>
            <div className={css.detailsHead}>
                {t.details}
                <Button variant="ghost" size="icon" className={css.icon} aria-label={t.close} onClick={close}>
                    <X />
                </Button>
            </div>
            <div className={css.detailScroll}>
                {binary && playable(value) && <Media label={binary} value={value} error={t.mediaError} />}
                {binary &&
                    !playable(value) &&
                    (detail.isFetching || cover.isFetching ? (
                        <Status t={t} loading />
                    ) : (
                        <Button
                            variant="ghost"
                            size="plain"
                            disabled={!image(value)}
                            className={css.detailImage}
                            aria-label={t.fullImage}
                            onClick={() => setZoom(true)}
                        >
                            <Thumbnail value={value} t={t} />
                            {image(value) && <Maximize2 />}
                        </Button>
                    ))}
                {binary && detail.isError && <small>{t.unavailableValue}</small>}
                {zoom && (
                    <Dialog t={t} title={t.fullImage} close={() => setZoom(false)}>
                        <div className={css.largeImage}>
                            <Thumbnail value={value} t={t} />
                        </div>
                    </Dialog>
                )}
                <strong>{label(expanded.row, t.record + ' ' + rowId, mapping.title)}</strong>
                <div className={css.line}>
                    <small>
                        v{snapshot.version} · _rowid {rowId}
                    </small>
                    <CopyText t={t} text={rowId} />
                </div>
                {similar && vector && (
                    <label className={css.label}>
                        {t.vectorColumn}
                        <Select value={vector} onValueChange={(choice) => setVector(choice)}>
                            {snapshot.fields
                                .filter((f) => f.kind === 'vector')
                                .map((f) => (
                                    <option key={f.name} value={f.name}>
                                        {f.name} · {f.dimensions}d
                                    </option>
                                ))}
                        </Select>
                    </label>
                )}
                <div className={css.line}>
                    {similar && vector && (
                        <Button variant="primary" size="sm" className={css.button} onClick={() => similar(rowId, vector)}>
                            <ScanSearch />
                            {t.similar}
                        </Button>
                    )}
                    <Button
                        variant="outline"
                        size="sm"
                        className={css.button}
                        aria-pressed={checked}
                        aria-label={checked ? t.deselectRow : t.selectRow}
                        onClick={() => toggle([rowId], !checked)}
                    >
                        {checked ? <Check /> : <Plus />}
                        {checked ? t.selected : t.selectRow}
                    </Button>
                </div>
                {similar && !vector && <small>{t.noVector}</small>}
                <dl>
                    {snapshot.fields
                        .filter((f) => f.name !== binary || (!image(value) && !playable(value)))
                        .map((field) => (
                            <DetailValue key={field.name} {...props} entry={expanded} field={field} />
                        ))}
                </dl>
            </div>
        </aside>
    );
}
