import { Button, Select } from '@getdory/app-ui';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useDoryContext } from '@getdory/app-ui';
import { useQuery } from '@tanstack/react-query';
import type { ViewState } from '@getdory/app-sdk';
import {
    ArrowLeft,
    Bookmark,
    BookmarkPlus,
    ChartColumn,
    Database,
    Download,
    FileCode2,
    History,
    ListChecks,
    RefreshCcw,
    ScanSearch,
    ScatterChart,
    SquareCode,
    Table2,
    TableProperties,
    X,
} from 'lucide-react';
import {
    defaultColumns,
    defaultMetric,
    isImageField,
    scalar,
    type Dataset,
    type Entry,
    type Filters,
    type Item,
    type Mapping,
    type Props,
    type Query,
    type Save,
    type Snapshot,
} from '../types';
import css from '../Studio.module.css';
import { ColumnDialog } from '../Controls';
import { Details } from '../records/Details';
import { Versions } from '../versions/Versions';
import { Status } from '../Status';
import { Analysis } from '../analysis/Analysis';
import { SqlConsole } from '../sql/SqlConsole';
import { Search, searchProjection, type SearchRun } from '../search/Search';
import { Structure } from './Structure';
import { Data } from './Data';
import { ExportDialog, Library, SaveDialog } from './Library';

type BrowserProps = Props & {
    tables: string[];
    initial: ViewState;
    save: Save;
    versions: boolean;
    header: HTMLElement | null;
    onOpenSql?: (version: number) => void;
    showSqlTab: boolean;
};
type Ref = { version?: number; tag?: string; item?: Item; sequence: number };
type Tab = 'data' | 'structure' | 'indexes' | 'retrieve' | 'sql' | 'embeddings' | 'statistics';
const tabs = {
    data: Table2,
    retrieve: ScanSearch,
    structure: TableProperties,
    indexes: Database,
    sql: FileCode2,
    embeddings: ScatterChart,
    statistics: ChartColumn,
};

function BasicTable({ app, table, t }: Props) {
    // Minimal read-only view when a host only grants the original page API.
    const [offset, set] = useState(0);
    const page = useQuery({
        queryKey: ['page', table, offset],
        queryFn: ({ signal }) => app.backend.invoke('getDatasetPage', { table, offset }, { signal }),
    });
    if (!page.data) return page.isError ? <Status t={t} onRetry={page.refetch} /> : <Status t={t} loading />;
    const { fields, rows, hasMore, nextOffset } = page.data;
    return (
        <>
            <div className={css.scroller}>
                <table>
                    <thead>
                        <tr>
                            {fields.map((f) => (
                                <th key={f.name}>{f.name}</th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map((row, i) => (
                            <tr key={i}>
                                {fields.map((f) => (
                                    <td key={f.name}>{String(row[f.name] ?? '')}</td>
                                ))}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            <footer>
                <Button variant="ghost" size="sm" className={css.button} disabled={!offset} onClick={() => set(0)}>
                    {t.reset}
                </Button>
                <Button variant="ghost" size="sm" className={css.button} disabled={!hasMore} onClick={() => set(nextOffset)}>
                    {t.next}
                </Button>
            </footer>
        </>
    );
}

export function Browser(props: BrowserProps) {
    const { app, table, t, versions, initial, save, header, onOpenSql } = props;
    const context = useDoryContext();
    const methods = context.backend?.methods ?? [];
    const canInspect = methods.includes('describeSnapshot');
    const version =
        typeof initial.version === 'number' && Number.isSafeInteger(initial.version) && initial.version > 0 ? initial.version : undefined;
    const resumeSnapshot = versions && initial.browsingSnapshot === true && version !== undefined;
    const [ref, change] = useState<Ref>(() => {
        const replay = initial.replay as Query | undefined;
        if (!versions && replay?.table === table && Number.isSafeInteger(replay.version) && methods.includes('searchRows')) {
            return {
                version: replay.version,
                item: { kind: 'search', table, version: replay.version, name: '', id: '', search: replay },
                sequence: 0,
            };
        }
        return { version: !versions || resumeSnapshot ? version : undefined, sequence: 0 };
    });
    const [viewHistory, showHistory] = useState(versions && !resumeSnapshot);
    const [library, setLibrary] = useState(false);
    const query = useQuery({
        queryKey: ['snapshot', table, ref.version, ref.tag, ref.sequence],
        queryFn: ({ signal }) => app.backend.invoke('describeSnapshot', { table, version: ref.version, tag: ref.tag }, { signal }),
        enabled: canInspect,
        staleTime: Infinity,
        retry: false,
        gcTime: 0,
    });
    // Tags and "latest" resolve to a concrete version only after the snapshot is loaded.
    useEffect(() => {
        if (!viewHistory && query.data && !ref.version) {
            save({ version: query.data.version, browsingSnapshot: versions });
        }
    }, [query.data, ref.version, save, versions, viewHistory]);
    function open(target: Omit<Ref, 'sequence'>, history = false) {
        setLibrary(false);
        showHistory(history);
        change({ ...target, sequence: ref.sequence + 1 });
        save({
            version: target.version,
            browsingSnapshot: versions && !history,
            tab: target.item?.search || target.item?.experiment ? 'retrieve' : 'data',
            history: [],
            scroll: 0,
            activeId: null,
            columns: undefined,
            mapping: undefined,
            filters: [],
        });
    }
    if (!canInspect)
        return versions ? (
            <Versions {...props} />
        ) : methods.includes('getDatasetPage') ? (
            <BasicTable {...props} />
        ) : (
            <Status t={t} message={t.unavailableAction} />
        );
    if (!query.data)
        return query.isError ? (
            <div className={css.status} role="alert">
                {t.snapshotFailed}
                <Button variant="ghost" size="sm" className={css.button} onClick={() => open({}, versions)}>
                    <RefreshCcw />
                    {t.refresh}
                </Button>
            </div>
        ) : (
            <Status t={t} loading />
        );
    const snapshot = query.data;
    return (
        <>
            {header &&
                createPortal(
                    <>
                        {versions && !viewHistory && (
                            <Button
                                variant="ghost"
                                size="sm"
                                className={css.button}
                                aria-label={t.returnHistory}
                                title={t.returnHistory}
                                onClick={() => open({}, true)}
                            >
                                <ArrowLeft />
                                <span>{t.returnHistory}</span>
                            </Button>
                        )}
                        {!viewHistory && (
                            <label className={css.versionSelect}>
                                <History />
                                <Select
                                    aria-label={t.version}
                                    value={'v' + snapshot.version}
                                    onValueChange={(choice) => {
                                        const key = choice;
                                        if (key.startsWith('tag:')) open({ tag: key.slice(4) });
                                        else open({ version: Number(key.slice(1)) });
                                    }}
                                >
                                    {snapshot.versions.map((v) => (
                                        <option key={v.version} value={'v' + v.version}>
                                            v{v.version}
                                            {v.version === snapshot.latest ? ' · ' + t.latest : ''}
                                        </option>
                                    ))}
                                    {snapshot.tags.length > 0 && (
                                        <optgroup label={t.tags}>
                                            {snapshot.tags.map((tag) => (
                                                <option key={tag.name} value={'tag:' + tag.name}>
                                                    {tag.name} · v{tag.version}
                                                </option>
                                            ))}
                                        </optgroup>
                                    )}
                                </Select>
                            </label>
                        )}
                        <Button
                            variant="ghost"
                            size="icon"
                            className={css.icon}
                            aria-label={t.refresh}
                            title={t.refresh}
                            onClick={() => open({}, viewHistory)}
                        >
                            <RefreshCcw />
                        </Button>
                        {!viewHistory && onOpenSql && (
                            <Button
                                variant="outline"
                                size="sm"
                                className={css.button}
                                aria-label={t.openSql}
                                title={t.openSql}
                                onClick={() => onOpenSql(snapshot.version)}
                            >
                                <SquareCode />
                                <span>{t.openSql}</span>
                            </Button>
                        )}
                        {!viewHistory && methods.includes('listSaved') && (
                            <Button
                                variant="ghost"
                                size="sm"
                                className={css.button}
                                aria-label={t.saved}
                                title={t.saved}
                                onClick={() => setLibrary(true)}
                            >
                                <Bookmark />
                                <span>{t.saved}</span>
                            </Button>
                        )}
                    </>,
                    header,
                )}
            {library && (
                <Library
                    app={app}
                    t={t}
                    table={table}
                    canDelete={methods.includes('deleteItem')}
                    close={() => setLibrary(false)}
                    open={(item) => open({ version: item.version, item })}
                />
            )}
            {viewHistory ? (
                <Versions {...props} snapshot={snapshot} open={(version) => open({ version })} />
            ) : (
                <Workbench
                    key={ref.sequence + '-' + snapshot.version}
                    {...props}
                    initial={ref.sequence || ref.item ? { gallery: initial.gallery, limit: initial.limit } : initial}
                    snapshot={snapshot}
                    item={ref.item}
                    openItem={(item) => open({ version: item.version, item })}
                    replay={(search) =>
                        open({
                            version: search.version,
                            item: { kind: 'search', table, version: search.version, name: '', id: '', search },
                        })
                    }
                />
            )}
        </>
    );
}
function currentMapping(snapshot: Snapshot, initial: ViewState) {
    const old = initial.mapping as Mapping | undefined;
    const fields = snapshot.fields;
    const media = fields.filter(isImageField);
    const labels = fields.filter(scalar);
    const vectors = fields.filter((f) => f.kind === 'vector');
    return {
        image: media.find((f) => f.name === old?.image)?.name ?? media[0]?.name,
        vector: vectors.find((f) => f.name === old?.vector)?.name ?? vectors[0]?.name,
        title:
            labels.find((f) => f.name === old?.title)?.name ??
            ['name', 'title', 'label', 'id'].find((name) => labels.some((f) => f.name === name)) ??
            labels[0]?.name,
    };
}
function Workbench({
    app,
    table,
    t,
    tables,
    snapshot,
    initial,
    save,
    item,
    replay,
    openItem,
    showSqlTab,
}: BrowserProps & { snapshot: Snapshot; item?: Item; openItem: (item: Item) => void; replay: (query: Query) => void }) {
    const context = useDoryContext();
    const methods = context.backend?.methods ?? [];
    const available = (method: string) => methods.includes(method);
    const canSearch = available('searchRows');
    const hidden = {
        data: false,
        retrieve: !canSearch,
        structure: false,
        indexes: false,
        sql: !showSqlTab,
        embeddings: !available('analyzeRows'),
        statistics: !available('analyzeRows'),
    };
    const [tab, setTab] = useState<Tab>(() => {
        if ((item?.search || item?.experiment) && canSearch) return 'retrieve';
        return (Object.keys(tabs) as Tab[]).find((id) => id === initial.tab && !hidden[id]) ?? 'data';
    });
    const [mapping, setMapping] = useState<Mapping>(() => currentMapping(snapshot, initial));
    const [columns, setColumns] = useState(() => {
        const previous = initial.columns;
        const kept = Array.isArray(previous) ? snapshot.fields.map((f) => f.name).filter((name) => previous.includes(name)) : [];
        const defaults = defaultColumns(snapshot.fields);
        return kept.length ? kept : defaults.length ? defaults : snapshot.fields.slice(0, 1).map((f) => f.name);
    });
    const [filters, setFilters] = useState<Filters>(
        () =>
            item?.filter ??
            item?.search?.filter ??
            (Array.isArray(initial.filters)
                ? initial.filters.filter((f) => typeof f?.column === 'string' && typeof f?.op === 'string')
                : []),
    );
    const [active, setActive] = useState<Entry>();
    const [activeFilter, setActiveFilter] = useState<Filters>();
    const [selected, setSelected] = useState<string[]>(item?.rowIds ?? []);
    const [selectionFilter, setSelectionFilter] = useState<Filters>(item?.filter ?? []);
    const [review, setReview] = useState(!!item?.rowIds?.length);
    const [limit, setLimit] = useState(false);
    const [dialog, setDialog] = useState<'selection' | 'export' | 'columns' | Query>();
    const [searches, setSearches] = useState<SearchRun[]>(item?.search ? [{ query: item.search, compare: false }] : []);
    const [revision, setRevision] = useState(0);
    const [openedSearch, setOpenedSearch] = useState(tab === 'retrieve');
    const [view, setView] = useState(initial);
    function persist(patch: ViewState) {
        setView((previous) => ({ ...previous, ...patch }));
        save({ ...patch, version: snapshot.version });
    }
    function clear() {
        setActive(undefined);
        if (tab === 'data' && !review) persist({ activeId: null });
    }
    function switchTab(next: Tab) {
        if (next === 'retrieve') setOpenedSearch(true);
        setTab(next);
        setActive(undefined);
        persist({ tab: next });
    }
    function inspect(entry: Entry, filter?: Filters) {
        setActiveFilter(filter);
        setActive(entry);
        if (tab === 'data' && !review) persist({ activeId: entry.rowId });
    }
    function toggle(ids: string[], add: boolean, filter?: Filters) {
        const subset = new Set(ids);
        const next = add ? [...new Set([...selected, ...ids])] : selected.filter((id) => !subset.has(id));
        setLimit(next.length > 5000);
        if (next.length > 5000) return;
        if (add) {
            const source = tab === 'retrieve' ? (filter ?? activeFilter ?? searches.at(-1)?.query.filter ?? []) : filters;
            if (!selected.length) setSelectionFilter(source);
            else if (JSON.stringify(selectionFilter) !== JSON.stringify(source)) setSelectionFilter([]);
        }
        setSelected(next);
        if (!next.length) setReview(false);
    }
    function execute(run: SearchRun) {
        setSearches([...searches.slice(-9), run]);
        setRevision(revision + 1);
        switchTab('retrieve');
    }
    function apply(next: Filters) {
        setFilters(next);
        persist({ filters: next, activeId: null, history: [], scroll: 0 });
        setActive(undefined);
    }
    const dataset: Dataset = { app, table, t, snapshot, columns, mapping, filters, active: active?.rowId, inspect, selected, toggle };
    const selectionDataset = { ...dataset, filters: selectionFilter };
    const close = () => setDialog(undefined);
    const canSave = available('saveItem');
    const { version, fields } = snapshot;
    return (
        <>
            <div className={css.tabs}>
                {(Object.keys(tabs) as Tab[])
                    .filter((id) => !hidden[id])
                    .map((id) => {
                        const Icon = tabs[id];
                        return (
                            <Button variant="ghost" size="plain" key={id} aria-pressed={tab === id} onClick={() => switchTab(id)}>
                                <Icon />
                                {t[id]}
                            </Button>
                        );
                    })}
                <small>{t.quantity(snapshot.total, 'rows')}</small>
            </div>
            {limit && (
                <div className={css.warning} role="alert">
                    {t.selectionLimit}
                </div>
            )}
            {selected.length > 0 && (
                <div className={css.selection}>
                    <Button
                        variant="ghost"
                        size="sm"
                        className={css.button}
                        aria-pressed={tab === 'data' && review}
                        onClick={() => {
                            switchTab('data');
                            setReview(true);
                        }}
                        title={t.review}
                    >
                        <ListChecks />
                        {t.selected} · {t.number(selected.length)}
                    </Button>
                    {canSave && (
                        <Button variant="ghost" size="sm" className={css.button} onClick={() => setDialog('selection')}>
                            <BookmarkPlus />
                            {t.saveSelection}
                        </Button>
                    )}
                    <Button variant="ghost" size="sm" className={css.button} onClick={() => setDialog('export')}>
                        <Download />
                        {t.export}
                    </Button>
                    <Button variant="ghost" size="icon" className={css.icon} aria-label={t.clear} onClick={() => toggle(selected, false)}>
                        <X />
                    </Button>
                </div>
            )}
            <div className={css.content}>
                <div className={css.panel}>
                    {tab === 'data' &&
                        (available('queryRows') ? (
                            <Data
                                key={review ? 'review' + selected.length : 'browse'}
                                dataset={dataset}
                                initial={view}
                                save={(patch) => {
                                    persist(patch);
                                    if (patch.activeId === null) setActive(undefined);
                                }}
                                review={review}
                                exit={() => {
                                    setReview(false);
                                    setActive(undefined);
                                }}
                                editColumns={() => setDialog('columns')}
                                setFilters={apply}
                                restore={setActive}
                            />
                        ) : (
                            <Status t={t} message={t.unavailableAction} />
                        ))}
                    {(tab === 'structure' || tab === 'indexes') && <Structure t={t} snapshot={snapshot} indexes={tab === 'indexes'} />}
                    {openedSearch && canSearch && (
                        <div className={tab === 'retrieve' ? css.panel : undefined} hidden={tab !== 'retrieve'}>
                            <Search
                                key={revision}
                                dataset={dataset}
                                run={searches.at(-1)}
                                saved={!searches.length ? item?.experiment : undefined}
                                open={openItem}
                                replay={replay}
                                back={
                                    searches.length > 1
                                        ? () => {
                                              setSearches(searches.slice(0, -1));
                                              setRevision(revision + 1);
                                              setActive(undefined);
                                          }
                                        : undefined
                                }
                                save={canSave ? setDialog : undefined}
                            />
                        </div>
                    )}
                    {tab === 'sql' && showSqlTab && (
                        <SqlConsole app={app} table={table} version={version} locale={t.locale} tables={tables} />
                    )}
                    {(tab === 'embeddings' || tab === 'statistics') && (
                        <Analysis
                            key={tab}
                            app={app}
                            table={table}
                            version={version}
                            fields={fields}
                            filter={filters}
                            locale={t.locale}
                            mode={tab}
                            onSelect={(ids) => {
                                toggle(ids, true);
                                if (ids.length && new Set([...selected, ...ids]).size <= 5000) {
                                    switchTab('data');
                                    setReview(true);
                                }
                            }}
                            onInspect={(rowId) => inspect({ rowId, row: {} })}
                        />
                    )}
                </div>
                {active && (
                    <Details
                        key={active.rowId}
                        {...dataset}
                        entry={active}
                        close={clear}
                        similar={
                            canSearch
                                ? (rowId, vectorColumn) =>
                                      execute({
                                          compare: false,
                                          query: {
                                              table,
                                              version,
                                              rowId,
                                              vectorColumn,
                                              metric: defaultMetric(snapshot, vectorColumn),
                                              mode: 'vector',
                                              columns: searchProjection(dataset),
                                              limit: 10,
                                              filter: tab === 'retrieve' ? (activeFilter ?? searches.at(-1)?.query.filter) : filters,
                                          },
                                      })
                                : undefined
                        }
                    />
                )}
            </div>
            {dialog === 'columns' ? (
                <ColumnDialog
                    fields={fields}
                    t={t}
                    columns={columns}
                    mapping={mapping}
                    close={close}
                    apply={(cols, map) => {
                        setColumns(cols);
                        setMapping(map);
                        persist({ columns: cols, mapping: map, activeId: null, scroll: 0 });
                        setActive(undefined);
                        close();
                    }}
                />
            ) : dialog === 'export' ? (
                <ExportDialog
                    dataset={selectionDataset}
                    canExport={available('exportRows')}
                    download={context.methods.includes('downloadFile')}
                    close={close}
                />
            ) : (
                dialog && <SaveDialog close={close} dataset={selectionDataset} query={dialog === 'selection' ? undefined : dialog} />
            )}
        </>
    );
}
