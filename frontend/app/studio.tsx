'use client';

import { createDoryApp, type AppContext, type DoryApp, type ViewState } from '@getdory/app-sdk';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { Database, History, Layers, LockKeyhole, PanelLeft, Search, Table2, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Browser, Status, Versions } from './views';
import { strings } from './strings';

type View = 'datasets' | 'versions';
type Session = { app: DoryApp; context: AppContext; restored: ViewState };

export default function Studio({ view }: { view: View }) {
    const [session, setSession] = useState<Session>();
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const [client] = useState(
        () =>
            new QueryClient({
                defaultOptions: { queries: { networkMode: 'always', retry: false, staleTime: Infinity, refetchOnWindowFocus: false } },
            }),
    );
    const [locale, setLocale] = useState('en');

    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        let dory: DoryApp | undefined;
        const setTheme = (theme: string) => {
            document.documentElement.dataset.theme = theme;
        };
        document.documentElement.lang = navigator.language;
        setLocale(navigator.language);
        setFailed(false);
        async function connect() {
            dory = await createDoryApp({ signal });
            if (signal.aborted) return dory.app.dispose();
            await dory.app.ready({ signal });
            const [context, restored] = await Promise.all([dory.app.getContext({ signal }), dory.storage.get({ signal })]);
            if (signal.aborted) return;
            document.documentElement.lang = context.locale;
            setTheme(context.theme);
            dory.app.onThemeChange(setTheme);
            setSession({ app: dory, context, restored });
        }
        connect().catch(() => {
            if (!signal.aborted) setFailed(true);
            dory?.app.dispose();
        });
        return () => {
            controller.abort();
            dory?.app.dispose();
            client.clear();
        };
    }, [attempt, client]);

    if (!session) {
        const t = strings(locale);
        return <Status t={t} message={failed ? t.unavailable : t.timer} onRetry={failed ? () => setAttempt((n) => n + 1) : undefined} />;
    }
    return (
        <QueryClientProvider client={client}>
            <Workspace {...session} view={view} />
        </QueryClientProvider>
    );
}

function Workspace({ app, context, restored, view }: Session & { view: View }) {
    const t = useMemo(() => strings(context.locale), [context.locale]);
    const currentView = context.viewId === 'versions' || context.viewId === 'datasets' ? context.viewId : view;
    const tables = useQuery({ queryKey: ['tables'], queryFn: ({ signal }) => app.catalog.listTables({ signal }) });
    const [selected, setSelected] = useState(typeof restored.table === 'string' ? restored.table : '');
    const [filter, setFilter] = useState(typeof restored.filter === 'string' ? restored.filter : '');
    const canListVersions = context.methods.includes('listVersions');
    const [navigationError, setNavigationError] = useState(false);
    const [sidebar, setSidebar] = useState(false);
    const [saveError, setSaveError] = useState(false);
    const table = tables.data?.includes(selected) ? selected : (tables.data?.[0] ?? '');
    const state = useRef<ViewState>(restored);
    const initial = state.current.table === table ? state.current : {};

    const save = useCallback(
        (patch: ViewState, target = table) => {
            if (!target) return;
            state.current = { ...(state.current.table === target ? state.current : {}), table: target, ...patch };
            void app.storage.set(state.current).then(
                () => setSaveError(false),
                () => setSaveError(true),
            );
        },
        [app, table],
    );

    // Let Dory carry the first available table to other views even before the user clicks a row.
    useEffect(() => {
        if (table && state.current.table !== table) save({ filter });
    }, [table, filter, save]);

    async function openView(target: View | 'dory.explorer') {
        setNavigationError(false);
        try {
            await app.workspace.openView({ view: target, params: table ? { table } : undefined });
        } catch {
            setNavigationError(true);
        }
    }
    const matching = tables.data?.filter((name) => name.toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase()));
    return (
        <div className="studio" data-studio-ready="true" data-sidebar={sidebar}>
            {sidebar && <button className="veil" aria-label={t.close} onClick={() => setSidebar(false)} />}
            <aside className="rail">
                {context.workspaceMode === 'full' && (
                    <nav aria-label="LanceDB Studio">
                        <button aria-current={currentView === 'datasets' ? 'page' : undefined} onClick={() => openView('datasets')}>
                            <Layers /> {t.datasets}
                        </button>
                        {canListVersions && (
                            <button aria-current={currentView === 'versions' ? 'page' : undefined} onClick={() => openView('versions')}>
                                <History /> {t.versions}
                            </button>
                        )}
                        <button onClick={() => openView('dory.explorer')}>
                            <Database /> {t.explorer}
                        </button>
                    </nav>
                )}
                <div className="railHead">
                    <Table2 size={16} /> {t.tables}
                    <button className="mobile icon" aria-label={t.close} onClick={() => setSidebar(false)}>
                        <X size={15} />
                    </button>
                </div>
                <label className="search">
                    <Search />
                    <input
                        aria-label={t.search}
                        placeholder={t.search}
                        value={filter}
                        onChange={(event) => {
                            setFilter(event.target.value);
                            save({ filter: event.target.value });
                        }}
                    />
                </label>
                <div className="tables">
                    {matching?.map((name) => (
                        <button
                            key={name}
                            title={name}
                            aria-pressed={table === name}
                            onClick={() => {
                                if (table !== name) {
                                    save({ filter }, name);
                                    setSelected(name);
                                }
                                setSidebar(false);
                            }}
                        >
                            <Table2 />
                            <span className="cut">{name}</span>
                        </button>
                    ))}
                    {matching?.length === 0 && <small>{t.empty}</small>}
                </div>
                <small className="railFoot">
                    <LockKeyhole />
                    {t.readOnly}
                </small>
            </aside>
            <main>
                <header>
                    <button className="mobile icon" aria-label={t.tableList} onClick={() => setSidebar(true)}>
                        <PanelLeft />
                    </button>
                    <h1>{t[currentView]}</h1>
                    <span className="slash">/</span>
                    <span title={table} className="cut path">
                        {table}
                    </span>
                </header>
                {navigationError && (
                    <div className="warning" role="alert">
                        {t.navigationError}
                    </div>
                )}
                {saveError && (
                    <div className="warning" role="alert">
                        {t.saveError}
                    </div>
                )}
                {tables.isError ? (
                    <Status t={t} onRetry={tables.refetch} />
                ) : !table ? (
                    <Status t={t} message={tables.isPending ? t.loading : t.empty} />
                ) : currentView === 'versions' ? (
                    canListVersions ? (
                        <Versions app={app} key={table} table={table} t={t} />
                    ) : (
                        <Status t={t} message={t.versionsUnavailable} />
                    )
                ) : (
                    <Browser
                        canSearch={context.methods.includes('searchSimilar')}
                        key={table}
                        app={app}
                        table={table}
                        t={t}
                        initial={initial}
                        save={save}
                    />
                )}
            </main>
        </div>
    );
}
