import type { DoryApp, ScanResult, ViewState } from '@getdory/app-sdk';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, Clock3, Grid2X2, ImageOff, ScanSearch, Table2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Strings } from './strings';

type Props = { app: DoryApp; table: string; t: Strings };
type Row = ScanResult['rows'][number];
type Version = { version: number; timestamp: string; total: string | null };
type Match = { rowId: string; distance: number; row: Row };
type Save = (patch: ViewState) => void;

export function Status({ t, message, onRetry }: { t: Strings; message?: string; onRetry?: () => void }) {
    return (
        <div role="status" className="status">
            {message ?? t.failed}
            {onRetry && (
                <button className="button ghost" onClick={() => onRetry()}>
                    {t.retry}
                </button>
            )}
        </div>
    );
}

export function Versions({ app, table, t }: Props) {
    const versions = useQuery({
        queryKey: ['versions', table],
        queryFn: ({ signal }) => app.driver.invoke<Version[]>('listVersions', { table }, { signal }),
    });
    if (versions.isPending) return <Status t={t} message={t.loading} />;
    if (versions.isError) return <Status t={t} onRetry={versions.refetch} />;
    if (versions.data.length === 0) return <Status t={t} message={t.versionsEmpty} />;
    const time = new Intl.DateTimeFormat(t.locale, { dateStyle: 'medium', timeStyle: 'medium' });
    return (
        <div className="scroller">
            <table className="versions">
                <thead>
                    <tr>
                        <th>{t.version}</th>
                        <th>{t.date}</th>
                        <th>{t.count}</th>
                    </tr>
                </thead>
                <tbody>
                    {[...versions.data].reverse().map((v, i) => (
                        <tr key={v.version}>
                            <td>
                                <span className="version">
                                    <Clock3 />v{v.version} {i === 0 && <span className="badge">{t.latest}</span>}
                                </span>
                            </td>
                            <td>{time.format(new Date(v.timestamp))}</td>
                            <td>{v.total !== null && /^\d+$/.test(v.total) ? t.number(BigInt(v.total)) : '—'}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

function image(value: unknown): value is string {
    return typeof value === 'string' && /^data:image\/(png|gif|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(value);
}

function Thumbnail({ value, t }: { value: unknown; t: Strings }) {
    const [failed, setFailed] = useState<unknown>();
    if (!image(value) || failed === value) {
        const label = value == null ? t.noImage : t.unavailableImage;
        return (
            <span role="img" aria-label={label} className="noImage" title={label}>
                <ImageOff />
            </span>
        );
    }
    return <img src={value} loading="lazy" alt={t.image} onError={() => setFailed(value)} />;
}

function isDeferred(value: unknown) {
    return typeof value === 'object' && value !== null && !Array.isArray(value) && ('bytes' in value || 'length' in value);
}

function Value({ value, t }: { value: unknown; t: Strings }) {
    if (value == null)
        return (
            <span className="muted" title={t.noValue}>
                NULL
            </span>
        );
    if (image(value)) return <Thumbnail value={value} t={t} />;
    if (isDeferred(value)) {
        const item = value as { bytes?: number; length?: number };
        return (
            <span className="muted">
                {item.bytes !== undefined ? t.quantity(item.bytes, 'bytes') : t.quantity(item.length ?? 0, 'dimensions')}
            </span>
        );
    }
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    return <span title={text.slice(0, 256)}>{text}</span>;
}

function label(row: Row, fallback: string) {
    const value = row.name ?? row.title ?? row.label ?? row.id;
    return (typeof value === 'string' && !image(value)) || typeof value === 'number' ? String(value) : fallback;
}

export function Browser({ app, table, t, initial, save, canSearch }: Props & { initial: ViewState; save: Save; canSearch: boolean }) {
    const [history, setHistory] = useState<number[]>(() =>
        Array.isArray(initial.history) && initial.history.every((n) => Number.isSafeInteger(n) && n >= 0) ? initial.history : [],
    );
    const offset = history.at(-1) ?? 0;
    const [selected, setSelected] = useState<number | null>(typeof initial.selected === 'number' ? initial.selected : null);
    const [gallery, setGallery] = useState(initial.gallery === true);
    const scroller = useRef<HTMLDivElement>(null);
    const columns = useQuery({ queryKey: ['schema', table], queryFn: ({ signal }) => app.catalog.describeTable(table, { signal }) });
    const page = useQuery({
        queryKey: ['page', table, offset],
        queryFn: ({ signal }) => app.data.scan({ table, offset, limit: 50 }, { signal }),
        gcTime: 0,
    });
    const scroll = useRef(typeof initial.scroll === 'number' ? initial.scroll : 0);
    useEffect(() => {
        if (page.data && columns.data && scroller.current) scroller.current.scrollTop = scroll.current;
    }, [page.data, columns.data]);
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    useEffect(() => () => clearTimeout(timer.current), []);
    function rememberPosition() {
        scroll.current = scroller.current?.scrollTop ?? 0;
        // The host can replace this iframe as soon as a sidebar item is clicked.
        if (!timer.current) save({ scroll: scroll.current });
        const changed = !!timer.current;
        clearTimeout(timer.current);
        timer.current = setTimeout(() => {
            timer.current = undefined;
            if (changed) save({ scroll: scroll.current });
        }, 100);
    }
    function changePage(next: number[]) {
        scroll.current = 0;
        setSelected(null);
        setHistory(next);
        save({ history: next, selected: null, scroll: 0 });
    }
    function select(index: number | null) {
        setSelected(index);
        save({ selected: index, scroll: scroll.current });
    }
    function changeLayout(showGallery: boolean) {
        scroll.current = 0;
        setGallery(showGallery);
        if (scroller.current) scroller.current.scrollTop = 0;
        save({ gallery: showGallery, scroll: 0 });
    }
    if (columns.isError || page.isError)
        return (
            <Status
                t={t}
                onRetry={() => {
                    void columns.refetch();
                    void page.refetch();
                }}
            />
        );
    if (columns.isPending || page.isPending) return <Status t={t} message={t.loading} />;
    const fields = columns.data;
    const binary = fields.find((f) => /Binary/.test(f.type))?.name;
    const vector = fields.find((f) => /^FixedSizeList\[\d+\]<Float(16|32|64)>$/.test(f.type))?.name;
    const { rows, total, nextOffset, hasMore } = page.data;
    const active = selected !== null && rows[selected] ? rows[selected] : null;
    return (
        <div className="content">
            <div className="panel">
                <div className="toolbar">
                    <div className="switch">
                        <button aria-pressed={!gallery} onClick={() => changeLayout(false)}>
                            <Table2 />
                            {t.table}
                        </button>
                        <button aria-pressed={gallery} onClick={() => changeLayout(true)}>
                            <Grid2X2 />
                            {t.gallery}
                        </button>
                    </div>
                    <small>
                        {t.quantity(total ?? rows.length, 'rows')} · {t.quantity(fields.length, 'fields')}
                    </small>
                </div>
                {rows.length === 0 ? (
                    <Status t={t} message={t.emptyTable} />
                ) : (
                    <div className="scroller" ref={scroller} onScroll={rememberPosition}>
                        {gallery && !binary ? (
                            <Status t={t} message={t.noImages} />
                        ) : gallery ? (
                            <div className="gallery">
                                {rows.map((row, index) => (
                                    <button key={index} aria-pressed={index === selected} onClick={() => select(index)}>
                                        <div className="cover">
                                            <Thumbnail value={binary ? row[binary] : undefined} t={t} />
                                        </div>
                                        <span className="cut">{label(row, t.record + ' ' + t.number(offset + index + 1))}</span>
                                    </button>
                                ))}
                            </div>
                        ) : (
                            <table className="records">
                                <thead>
                                    <tr>
                                        <th>#</th>
                                        {fields.map((field) => (
                                            <th key={field.name}>
                                                {field.name}
                                                <small>{field.type}</small>
                                            </th>
                                        ))}
                                    </tr>
                                </thead>
                                <tbody>
                                    {rows.map((row, index) => (
                                        <tr key={index} data-studio-row={index} aria-selected={index === selected} onClick={() => select(index)}>
                                            <td>
                                                <button className="rowIndex" aria-label={t.record + ' ' + t.number(offset + index + 1)}>
                                                    {t.number(offset + index + 1)}
                                                </button>
                                            </td>
                                            {fields.map((field) => (
                                                <td key={field.name}>
                                                    <div className="cell">
                                                        <Value value={row[field.name]} t={t} />
                                                    </div>
                                                </td>
                                            ))}
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        )}
                    </div>
                )}
                <footer>
                    <span>
                        {t.number(rows.length ? offset + 1 : 0)}–{t.number(nextOffset)} {total !== undefined ? t.of + ' ' + t.number(total) : ''}
                    </span>
                    <button
                        className="button ghost icon"
                        aria-label={t.previous}
                        disabled={history.length === 0}
                        onClick={() => changePage(history.slice(0, -1))}
                    >
                        <ArrowLeft />
                    </button>
                    <button
                        className="button ghost icon"
                        aria-label={t.next}
                        disabled={!hasMore}
                        onClick={() => changePage([...history, nextOffset])}
                    >
                        <ArrowRight />
                    </button>
                </footer>
            </div>
            {active && selected !== null && (
                <Details
                    key={offset + selected}
                    app={app}
                    table={table}
                    t={t}
                    row={active}
                    offset={offset + selected}
                    binary={binary}
                    vector={vector}
                    canSearch={canSearch}
                    close={() => select(null)}
                />
            )}
        </div>
    );
}

function Details({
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
        queryFn: ({ signal }) => app.driver.invoke<Match[]>('searchSimilar', { table, offset, vectorColumn: vector, limit: 10 }, { signal }),
        enabled: search && Boolean(vector),
        gcTime: 0,
    });
    const deferred = Object.keys(row).filter((name) => isDeferred(row[name]));
    const detail = useQuery({
        queryKey: ['details', table, offset],
        queryFn: ({ signal }) => app.data.scan({ table, offset, columns: deferred, limit: 1 }, { signal }),
        enabled: deferred.length > 0,
        gcTime: 0,
    });
    const values = { ...row, ...detail.data?.rows[0] };
    return (
        <aside className="details" aria-label={t.details}>
            <div className="detailsHead">
                {t.details}
                <button className="icon" aria-label={t.close} onClick={close}>
                    <X />
                </button>
            </div>
            <div className="detailScroll">
                {binary && (
                    <div className="detailImage">
                        <Thumbnail value={values[binary]} t={t} />
                    </div>
                )}
                <strong>{label(row, t.record + ' ' + t.number(offset + 1))}</strong>
                {canSearch && (
                    <button
                        className="button primary"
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
                    <section className="results">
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
                                        <span className="cut">{label(item.row, item.rowId)}</span>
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
