'use client';

import { createDoryApp, type AppContext, type DoryApp, type ViewState } from '@dory/app-sdk';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { LockKeyhole, PanelLeft, Search, Table2, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Browser, Status, Versions } from './views';
import { strings } from './strings';

type View = 'datasets' | 'versions';
type Session = { app: DoryApp; context: AppContext };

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
        let app: DoryApp | undefined;
        const setTheme = (theme: string) => {
            document.documentElement.dataset.theme = theme;
        };
        setLocale(navigator.language);
        setFailed(false);
        async function connect() {
            app = await createDoryApp({ signal });
            if (signal.aborted) return app.dispose();
            await app.ready({ signal });
            const context = await app.getContext({ signal });
            if (signal.aborted) return;
            document.documentElement.lang = context.locale;
            setTheme(context.theme);
            app.onThemeChange(setTheme);
            setSession({ app, context });
        }
        connect().catch(() => {
            if (!signal.aborted) setFailed(true);
            app?.dispose();
        });
        return () => {
            controller.abort();
            app?.dispose();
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

function Workspace({ app, context, view }: Session & { view: View }) {
    const t = strings(context.locale);
    const currentView = context.viewId === 'versions' || context.viewId === 'datasets' ? context.viewId : view;
    const tables = useQuery({ queryKey: ['tables'], queryFn: ({ signal }) => app.catalog.listTables({ signal }) });
    const [selected, setSelected] = useState(typeof context.state?.table === 'string' ? context.state.table : '');
    const [filter, setFilter] = useState(typeof context.state?.filter === 'string' ? context.state.filter : '');
    const [sidebar, setSidebar] = useState(false);
    const [saveError, setSaveError] = useState(false);
    const table = tables.data?.includes(selected) ? selected : (tables.data?.[0] ?? '');
    const state = useRef<ViewState>(context.state ?? {});
    const initial = state.current.table === table ? state.current : {};

    const save = useCallback(
        (patch: ViewState, target = table) => {
            if (!target) return;
            state.current = { ...(state.current.table === target ? state.current : {}), table: target, ...patch };
            void app.workspace.saveViewState(state.current).then(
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

    const matching = tables.data?.filter((name) => name.toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase()));
    return (
        <div className="studio" data-studio-ready="true" data-sidebar={sidebar}>
            {sidebar && <button className="veil" aria-label={t.close} onClick={() => setSidebar(false)} />}
            <aside className="rail">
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
                    <Versions app={app} key={table} table={table} t={t} locale={context.locale} />
                ) : (
                    <Browser key={table} app={app} table={table} t={t} initial={initial} save={save} />
                )}
            </main>
        </div>
    );
}
