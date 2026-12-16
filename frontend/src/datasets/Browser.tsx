import css from '../Studio.module.css';
import { useQuery } from '@tanstack/react-query';
import { Status } from '../Status';
import { ArrowLeft, ArrowRight, Grid2X2, Table2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ViewState } from '@getdory/app-sdk';
import type { Props, Save } from '../types';
import { label, Thumbnail, Value } from '../gallery/Thumbnail';
import { Details } from '../records/Details';

export function Browser({ app, table, t, initial, save, canSearch }: Props & { initial: ViewState; save: Save; canSearch: boolean }) {
    const [history, setHistory] = useState<number[]>(() =>
        Array.isArray(initial.history) && initial.history.every((n) => Number.isSafeInteger(n) && n >= 0) ? initial.history : [],
    );
    const offset = history.at(-1) ?? 0;
    const [selected, setSelected] = useState<number | null>(typeof initial.selected === 'number' ? initial.selected : null);
    const [gallery, setGallery] = useState(initial.gallery === true);
    const scroller = useRef<HTMLDivElement>(null);
    const page = useQuery({
        queryKey: ['page', table, offset],
        queryFn: ({ signal }) => app.backend.invoke('getDatasetPage', { table, offset }, { signal }),
        gcTime: 0,
    });
    const scroll = useRef(typeof initial.scroll === 'number' ? initial.scroll : 0);
    useEffect(() => {
        if (page.data && scroller.current) scroller.current.scrollTop = scroll.current;
    }, [page.data]);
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
    if (page.isError) return <Status t={t} onRetry={page.refetch} />;
    if (page.isPending) return <Status t={t} message={t.loading} />;
    const { fields, binary, vector, rows, total, nextOffset, hasMore } = page.data;
    const active = selected !== null && rows[selected] ? rows[selected] : null;
    return (
        <div className={css.content}>
            <div className={css.panel}>
                <div className={css.toolbar}>
                    <div className={css.switch}>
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
                    <div className={css.scroller} ref={scroller} onScroll={rememberPosition}>
                        {gallery && !binary ? (
                            <Status t={t} message={t.noImages} />
                        ) : gallery ? (
                            <div className={css.gallery}>
                                {rows.map((row, index) => (
                                    <button key={index} aria-pressed={index === selected} onClick={() => select(index)}>
                                        <div className={css.cover}>
                                            <Thumbnail value={binary ? row[binary] : undefined} t={t} />
                                        </div>
                                        <span className={css.cut}>{label(row, t.record + ' ' + t.number(offset + index + 1))}</span>
                                    </button>
                                ))}
                            </div>
                        ) : (
                            <table className={css.records}>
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
                                        <tr
                                            key={index}
                                            data-studio-row={index}
                                            aria-selected={index === selected}
                                            onClick={() => select(index)}
                                        >
                                            <td>
                                                <button className={css.rowIndex} aria-label={t.record + ' ' + t.number(offset + index + 1)}>
                                                    {t.number(offset + index + 1)}
                                                </button>
                                            </td>
                                            {fields.map((field) => (
                                                <td key={field.name}>
                                                    <div className={css.cell}>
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
                        {t.number(rows.length ? offset + 1 : 0)}–{t.number(nextOffset)}{' '}
                        {total !== undefined ? t.of + ' ' + t.number(total) : ''}
                    </span>
                    <button
                        className={[css.button, css.ghost, css.icon].join(' ')}
                        aria-label={t.previous}
                        disabled={history.length === 0}
                        onClick={() => changePage(history.slice(0, -1))}
                    >
                        <ArrowLeft />
                    </button>
                    <button
                        className={[css.button, css.ghost, css.icon].join(' ')}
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
