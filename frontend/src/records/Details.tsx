import css from '../Studio.module.css';
import { useQuery } from '@tanstack/react-query';
import { Status } from '../Status';
import { ScanSearch, X } from 'lucide-react';
import { useState } from 'react';
import { isDeferred, label, Thumbnail, Value } from '../gallery/Thumbnail';
import type { Props, Row } from '../types';

export function Details({
    app,
    table,
    t,
    row,
    offset,
    binary,
    vector,
    canSearch,
    close,
}: Props & { row: Row; offset: number; binary?: string; vector?: string; canSearch: boolean; close: () => void }) {
    const [search, setSearch] = useState(false);
    const matches = useQuery({
        queryKey: ['matches', table, offset, vector],
        queryFn: ({ signal }) => app.backend.invoke('findSimilar', { table, offset }, { signal }),
        enabled: search && Boolean(vector),
        gcTime: 0,
    });
    const deferred = Object.keys(row).filter((name) => isDeferred(row[name]));
    const detail = useQuery({
        queryKey: ['details', table, offset],
        queryFn: ({ signal }) => app.backend.invoke('getRecordDetails', { table, offset, columns: deferred }, { signal }),
        enabled: deferred.length > 0,
        gcTime: 0,
    });
    const values = { ...row, ...detail.data };
    return (
        <aside className={css.details} aria-label={t.details}>
            <div className={css.detailsHead}>
                {t.details}
                <button className={css.icon} aria-label={t.close} onClick={close}>
                    <X />
                </button>
            </div>
            <div className={css.detailScroll}>
                {binary && (
                    <div className={css.detailImage}>
                        <Thumbnail value={values[binary]} t={t} />
                    </div>
                )}
                <strong>{label(row, t.record + ' ' + t.number(offset + 1))}</strong>
                {canSearch && (
                    <button
                        className={[css.button, css.primary].join(' ')}
                        disabled={!vector || matches.isFetching}
                        onClick={() => {
                            setSearch(true);
                            if (search) void matches.refetch();
                        }}
                    >
                        <ScanSearch />
                        {t.similar}
                    </button>
                )}
                {canSearch && !vector && <small>{t.noVector}</small>}
                {search && (
                    <section className={css.results}>
                        <h2>{t.results}</h2>
                        <small>{t.distance}</small>
                        {matches.isPending ? (
                            <Status t={t} message={t.loading} />
                        ) : matches.isError ? (
                            <Status t={t} message={t.vectorError} onRetry={matches.refetch} />
                        ) : matches.data.length ? (
                            <ol>
                                {matches.data.map((item) => (
                                    <li key={item.rowId}>
                                        {binary && <Thumbnail value={item.row[binary]} t={t} />}
                                        <span className={css.cut}>{label(item.row, item.rowId)}</span>
                                        <code>{t.formatDistance(item.distance)}</code>
                                    </li>
                                ))}
                            </ol>
                        ) : (
                            <small>{t.noResults}</small>
                        )}
                    </section>
                )}
                {detail.isPending && deferred.length > 0 && <small>{t.loading}</small>}
                {detail.isError && <Status t={t} onRetry={detail.refetch} />}
                <dl>
                    {Object.entries(values)
                        .filter(([key]) => key !== binary)
                        .map(([key, value]) => (
                            <div key={key}>
                                <dt>{key}</dt>
                                <dd>
                                    <Value value={value} t={t} />
                                </dd>
                            </div>
                        ))}
                </dl>
            </div>
        </aside>
    );
}
