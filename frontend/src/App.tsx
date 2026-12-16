import css from './Studio.module.css';
import type { AppContext, DoryApp, ViewState } from '@getdory/app-sdk';
import { useQuery } from '@tanstack/react-query';
import { Database, History, Layers, LockKeyhole, PanelLeft, Search, Table2, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { BackendMethods } from '@dory/generated';
import { useDory, useDoryContext } from '@getdory/app-ui';
import { Browser } from './datasets/Browser';
import { Versions } from './versions/Versions';
import { Status } from './Status';
import { strings } from './i18n/strings';

export type View = 'datasets' | 'versions';
export type Session = { app: DoryApp<BackendMethods>; context: AppContext; restored: ViewState };

export default function App() {
    const app = useDory<BackendMethods>();
    const context = useDoryContext();
    const view = document.getElementById('root')?.dataset.view === 'versions' ? 'versions' : 'datasets';
    const saved = useQuery({
        queryKey: ['state', view],
        queryFn: ({ signal }) => app.storage.get({ signal }),
        staleTime: Infinity,
        networkMode: 'always',
    });
    useEffect(() => {
        document.documentElement.lang = context.locale;
        document.documentElement.dataset.theme = context.theme;
    }, [context.locale, context.theme]);
    const t = strings(context.locale);
    if (saved.isError) return <Status t={t} onRetry={saved.refetch} />;
    if (saved.isPending) return <Status t={t} message={t.loading} />;
    return <Workspace app={app} context={context} restored={saved.data} view={view} />;
}

function Workspace({ app, context, restored, view }: Session & { view: View }) {
    const t = useMemo(() => strings(context.locale), [context.locale]);
    const currentView = context.viewId === 'versions' || context.viewId === 'datasets' ? context.viewId : view;
    const tables = useQuery({ queryKey: ['tables'], queryFn: ({ signal }) => app.backend.invoke('listDatasets', {}, { signal }) });
    const [selected, setSelected] = useState(typeof restored.table === 'string' ? restored.table : '');
    const [filter, setFilter] = useState(typeof restored.filter === 'string' ? restored.filter : '');
    const canListVersions =
        context.methods.includes('listVersions') && (currentView !== 'versions' || context.backend?.methods.includes('getVersions'));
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
        <div className={css.studio} data-studio-ready="true" data-sidebar={sidebar}>
            {sidebar && <button className={css.veil} aria-label={t.close} onClick={() => setSidebar(false)} />}
            <aside className={css.rail}>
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
                <div className={css.railHead}>
                    <Table2 size={16} /> {t.tables}
                    <button className={[css.mobile, css.icon].join(' ')} aria-label={t.close} onClick={() => setSidebar(false)}>
                        <X size={15} />
                    </button>
                </div>
                <label className={css.search}>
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
                <div className={css.tables}>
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
                            <span className={css.cut}>{name}</span>
                        </button>
                    ))}
                    {matching?.length === 0 && <small>{t.empty}</small>}
                </div>
                <small className={css.railFoot}>
                    <LockKeyhole />
                    {t.readOnly}
                </small>
            </aside>
            <main>
                <header>
                    <button className={[css.mobile, css.icon].join(' ')} aria-label={t.tableList} onClick={() => setSidebar(true)}>
                        <PanelLeft />
                    </button>
                    <h1>{t[currentView]}</h1>
                    <span className={css.slash}>/</span>
                    <span title={table} className={[css.cut, css.path].join(' ')}>
                        {table}
                    </span>
                </header>
                {navigationError && (
                    <div className={css.warning} role="alert">
                        {t.navigationError}
                    </div>
                )}
                {saveError && (
                    <div className={css.warning} role="alert">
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
                        canSearch={context.backend?.methods.includes('findSimilar') === true}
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
