import { Button, Input, Select } from '@getdory/app-ui';
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ArrowUpDown, Columns3, Grid2X2, ListFilter, Table2, X } from 'lucide-react';
import type { ViewState } from '@getdory/app-sdk';
import { scalar, type Dataset, type Entry, type Filters, type RowQuery, type Save } from '../types';
import type { Strings } from '../i18n/strings';
import { label, Thumbnail, Value, isDeferred } from '../gallery/Thumbnail';
import { conditionLabel, FilterDialog } from '../Controls';
import { Status } from '../Status';
import css from '../Studio.module.css';

export function LayoutSwitch({ gallery, change, t }: { gallery: boolean; change: (next: boolean) => void; t: Strings }) {
    return (
        <div className={css.switch}>
            <Button variant="ghost" size="plain" aria-pressed={!gallery} onClick={() => change(false)}>
                <Table2 />
                {t.table}
            </Button>
            <Button variant="ghost" size="plain" aria-pressed={gallery} onClick={() => change(true)}>
                <Grid2X2 />
                {t.gallery}
            </Button>
        </div>
    );
}
function Cover({ entry, dataset }: { entry: Entry; dataset: Dataset }) {
    const {
        mapping: { image },
        app,
        table,
        snapshot,
        t,
    } = dataset;
    const preview = image ? entry.row[image] : undefined;
    const root = useRef<HTMLDivElement>(null);
    const [visible, set] = useState(false);
    const bytes = isDeferred(preview) ? Number((preview as { bytes?: number }).bytes) : 0;
    const hasThumb = preview && typeof preview === 'object' && 'thumbnail' in preview;
    const defer = !!image && !hasThumb && (preview === undefined || (bytes > 120000 && bytes <= 8000000));
    useEffect(() => {
        if (!defer || !root.current) return;
        const watcher = new IntersectionObserver(([match]) => set(match.isIntersecting));
        watcher.observe(root.current);
        return () => watcher.disconnect();
    }, [defer]);
    const read = useQuery({
        queryKey: ['cover', table, snapshot.version, entry.rowId, image],
        queryFn: ({ signal }) =>
            app.backend.invoke(
                'readRow',
                { table, version: snapshot.version, rowId: entry.rowId, columns: [image!], thumbnail: true },
                { signal },
            ),
        enabled: visible && defer,
        gcTime: 0,
        staleTime: Infinity,
    });
    return (
        <div ref={root} className={css.cover}>
            <Thumbnail value={image && visible ? (read.data?.[image] ?? preview) : preview} t={t} />
        </div>
    );
}
export function Gallery({ dataset, rows }: { dataset: Dataset; rows: Entry[] }) {
    const { t, mapping, inspect, selected, toggle, active } = dataset;
    if (!mapping.image) return <Status t={t} message={t.noImages} />;
    return (
        <div className={css.gallery}>
            {rows.map((entry) => {
                const text = label(entry.row, t.record + ' ' + entry.rowId, mapping.title);
                return (
                    <div className={css.card} key={entry.rowId}>
                        <Button variant="ghost" size="plain" aria-pressed={active === entry.rowId} onClick={() => inspect(entry)}>
                            <Cover entry={entry} dataset={dataset} />
                            <span title={text} className={css.cut}>
                                {text}
                            </span>
                        </Button>
                        <Input
                            type="checkbox"
                            aria-label={t.selectRow + ' ' + text}
                            checked={selected.includes(entry.rowId)}
                            onChange={(e) => toggle([entry.rowId], e.target.checked)}
                        />
                    </div>
                );
            })}
        </div>
    );
}

export function FilterChips({ filters, t, apply }: { filters: Filters; t: Strings; apply: (next: Filters) => void }) {
    return (
        !!filters.length && (
            <div className={css.chips}>
                {filters.map((f, i) => (
                    <Button
                        variant="ghost"
                        size="plain"
                        title={conditionLabel(f, t)}
                        className={css.chip}
                        key={i}
                        onClick={() => apply(filters.filter((_, j) => i !== j))}
                    >
                        {i > 0 && <b>{(f.join ?? 'and').toUpperCase()}</b>}
                        <span className={css.cut}>{conditionLabel(f, t)}</span>
                        <X />
                    </Button>
                ))}
                <Button variant="ghost" size="sm" className={css.button} onClick={() => apply([])}>
                    {t.clear}
                </Button>
            </div>
        )
    );
}
type GridProps = {
    dataset: Dataset;
    initial: ViewState;
    save: Save;
    review: boolean;
    exit: () => void;
    editColumns: () => void;
    setFilters: (v: Filters) => void;
    restore?: (entry: Entry) => void;
};
export function Data({ dataset, initial, save, review, exit, editColumns, setFilters, restore }: GridProps) {
    const { app, t, table, snapshot, filters, columns, mapping, inspect, selected, toggle, active } = dataset;
    const [gallery, setGallery] = useState(initial.gallery === true);
    const [showFilter, setShowFilter] = useState(false);
    const [limit, setLimit] = useState(
        typeof initial.limit === 'number' && [25, 50, 100, 200].includes(initial.limit) ? initial.limit : 50,
    );
    const [sort, setSort] = useState<RowQuery['sort']>(() => {
        const sort = initial.sort as RowQuery['sort'];
        return !review &&
            sort &&
            typeof sort.ascending === 'boolean' &&
            snapshot.fields.some((field) => field.name === sort.column && scalar(field))
            ? sort
            : undefined;
    });
    const [history, setHistory] = useState<number[]>(() =>
        !review && Array.isArray(initial.history) && initial.history.every((n) => Number.isSafeInteger(n) && n >= 0) ? initial.history : [],
    );
    const offset = history.at(-1) ?? 0;
    const { fields, version } = snapshot;
    const shown = fields.filter((f) => columns.includes(f.name));
    const projection = gallery && mapping.image ? [...new Set([mapping.image, ...(mapping.title ? [mapping.title] : [])])] : columns;
    const input: RowQuery = {
        table,
        version,
        columns: projection,
        offset,
        limit,
        ...(review ? { rowIds: selected } : { filter: filters, sort }),
    };
    const page = useQuery({
        queryKey: ['rows', input],
        queryFn: ({ signal }) => app.backend.invoke('queryRows', input, { signal }),
        gcTime: 0,
        enabled: !review || selected.length > 0,
    });
    const scroll = useRef<HTMLDivElement>(null);
    const position = useRef(typeof initial.scroll === 'number' && !review ? initial.scroll : 0);
    const restored = useRef(false);
    useEffect(() => {
        if (!page.data) return;
        if (scroll.current) scroll.current.scrollTop = position.current;
        if (!review && !restored.current) {
            restored.current = true;
            const match = page.data.rows.find((entry) => entry.rowId === initial.activeId);
            if (match) restore?.(match);
        }
    }, [page.data, initial.activeId, restore, review]);
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    useEffect(() => () => clearTimeout(timer.current), []);
    function remember() {
        if (review || !scroll.current) return;
        position.current = scroll.current.scrollTop;
        if (!timer.current) save({ scroll: position.current });
        clearTimeout(timer.current);
        timer.current = setTimeout(() => {
            timer.current = undefined;
            save({ scroll: position.current });
        }, 140);
    }
    function jump(next: number[], patch: ViewState = {}) {
        setHistory(next);
        position.current = 0;
        if (!review) save({ history: next.slice(-128), activeId: null, scroll: 0, ...patch });
    }
    function apply(next: Filters) {
        jump([]);
        setFilters(next);
        setShowFilter(false);
    }
    function changeSort(column: string) {
        const next = sort?.column !== column ? { column, ascending: true } : sort.ascending ? { column, ascending: false } : undefined;
        setSort(next);
        jump([], { sort: next });
    }
    const rows = page.data?.rows ?? [];
    const ids = rows.map((r) => r.rowId);
    const all = ids.every((id) => selected.includes(id));
    return (
        <div className={css.panel}>
            <div className={css.toolbar}>
                <LayoutSwitch
                    gallery={gallery}
                    t={t}
                    change={(value) => {
                        setGallery(value);
                        save({ gallery: value, scroll: 0 });
                        position.current = 0;
                    }}
                />
                <div className={css.line}>
                    {review ? (
                        <Button variant="outline" size="sm" className={css.button} onClick={exit}>
                            {t.exitReview}
                            <X />
                        </Button>
                    ) : (
                        <Button
                            variant="outline"
                            size="sm"
                            className={css.button}
                            disabled={!fields.some(scalar)}
                            onClick={() => setShowFilter(true)}
                        >
                            <ListFilter />
                            {t.filters}
                            {filters.length ? ' · ' + filters.length : ''}
                        </Button>
                    )}
                    <Button variant="outline" size="sm" className={css.button} onClick={editColumns}>
                        <Columns3 />
                        {t.columns}{' '}
                        <small>
                            {columns.length}/{fields.length}
                        </small>
                    </Button>
                </div>
            </div>
            {showFilter && <FilterDialog t={t} fields={fields} filters={filters} apply={apply} close={() => setShowFilter(false)} />}
            {!review && <FilterChips filters={filters} t={t} apply={apply} />}
            {page.isError ? (
                <Status t={t} message={t.queryError} onRetry={page.refetch} />
            ) : page.isPending ? (
                <Status t={t} loading />
            ) : !rows.length ? (
                <Status t={t} message={filters.length ? t.empty : t.emptyTable} />
            ) : (
                <div className={css.scroller} ref={scroll} onScroll={remember}>
                    {gallery ? (
                        <Gallery dataset={dataset} rows={rows} />
                    ) : (
                        <table className={css.records}>
                            <thead>
                                <tr>
                                    <th>
                                        <Input
                                            aria-label={t.selectPage}
                                            type="checkbox"
                                            checked={all}
                                            onChange={(e) => toggle(ids, e.target.checked)}
                                        />
                                    </th>
                                    <th>#</th>
                                    {shown.map((f) => (
                                        <th
                                            key={f.name}
                                            aria-sort={sort?.column === f.name ? (sort.ascending ? 'ascending' : 'descending') : undefined}
                                        >
                                            {scalar(f) && !review ? (
                                                <Button
                                                    variant="ghost"
                                                    size="plain"
                                                    className={css.sort}
                                                    onClick={() => changeSort(f.name)}
                                                >
                                                    {f.name}
                                                    {sort?.column !== f.name ? (
                                                        <ArrowUpDown />
                                                    ) : sort.ascending ? (
                                                        <ArrowUp />
                                                    ) : (
                                                        <ArrowDown />
                                                    )}
                                                </Button>
                                            ) : (
                                                f.name
                                            )}
                                            <small>{f.type}</small>
                                        </th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                {rows.map((entry, i) => (
                                    <tr
                                        key={entry.rowId}
                                        data-studio-row={i}
                                        aria-selected={active === entry.rowId}
                                        onClick={() => inspect(entry)}
                                    >
                                        <td onClick={(e) => e.stopPropagation()}>
                                            <Input
                                                type="checkbox"
                                                checked={selected.includes(entry.rowId)}
                                                onChange={(e) => toggle([entry.rowId], e.target.checked)}
                                                aria-label={t.selectRow + ' ' + t.number(offset + i + 1)}
                                            />
                                        </td>
                                        <td>
                                            <Button
                                                variant="ghost"
                                                size="plain"
                                                className={css.rowIndex}
                                                aria-label={t.record + ' ' + t.number(offset + i + 1)}
                                            >
                                                {t.number(offset + i + 1)}
                                            </Button>
                                        </td>
                                        {shown.map((f) => (
                                            <td key={f.name}>
                                                <div className={css.cell}>
                                                    <Value value={entry.row[f.name]} t={t} vector={f.kind === 'vector'} />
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
                    {t.number(rows.length ? offset + 1 : 0)}–{t.number(page.data?.nextOffset ?? offset)}{' '}
                    {page.data?.total !== undefined ? t.of + ' ' + t.number(page.data.total) : ''}
                </span>
                <Select
                    aria-label={t.pageSize}
                    title={t.pageSize}
                    value={limit}
                    onValueChange={(choice) => {
                        const limit = Number(choice);
                        setLimit(limit);
                        jump([], { limit });
                    }}
                >
                    {[25, 50, 100, 200].map((size) => (
                        <option key={size}>{size}</option>
                    ))}
                </Select>
                <Button
                    variant="outline"
                    size="icon"
                    className={css.icon}
                    aria-label={t.previous}
                    disabled={!history.length}
                    onClick={() => jump(history.slice(0, -1))}
                >
                    <ArrowLeft />
                </Button>
                <Button
                    variant="outline"
                    size="icon"
                    className={css.icon}
                    aria-label={t.next}
                    disabled={!page.data?.hasMore}
                    onClick={() => jump([...history, page.data!.nextOffset])}
                >
                    <ArrowRight />
                </Button>
            </footer>
        </div>
    );
}
