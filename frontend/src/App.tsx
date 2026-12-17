import { Button, Input } from '@getdory/app-ui';
import css from './Studio.module.css';
import type { AppContext, DoryApp, ViewState } from '@getdory/app-sdk';
import { useQuery } from '@tanstack/react-query';
import { Database, History, Layers, LockKeyhole, PanelLeft, Search, Table2, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { BackendMethods } from '@dory/generated';
import { useDory, useDoryContext } from '@getdory/app-ui';
import { Browser } from './datasets/Browser';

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
        queryFn: async ({ signal }): Promise<ViewState> => {
            const current = await app.storage.get({ signal });
            if (typeof current.replayId !== 'string' || view !== 'datasets') return current;
            const replay = await app.backend.invoke('getReplay', { id: current.replayId }, { signal });
            if (!replay) return { ...current, replayId: undefined, expiredReplay: true };
            return { table: replay.table, replay };
        },
        staleTime: Infinity,
        networkMode: 'always',
    });
    useEffect(() => {
        document.documentElement.lang = context.locale;
    }, [context.locale]);
    const t = strings(context.locale);
    if (saved.isError) return <Status t={t} onRetry={saved.refetch} />;
    if (saved.isPending) return <Status t={t} loading />;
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
    const builtins = context.availableBuiltinViews;
    const canOpenSql = builtins?.includes('dory.sql-console') ?? context.methods.includes('openSnapshotConsole');
    // The standalone App Kit preview uses the sample connection and cannot mount Dory's workspace.
    const showSqlTab = !canOpenSql && context.methods.includes('querySnapshotSql') && (!builtins || context.connectionId === 'sample');
    const [navigationError, setNavigationError] = useState(false);
    const [header, setHeader] = useState<HTMLDivElement | null>(null);
    const [sidebar, setSidebar] = useState(false);
    const [saveError, setSaveError] = useState(false);
    const table = tables.data?.includes(selected) ? selected : tables.data?.includes('images') ? 'images' : (tables.data?.[0] ?? '');
    const state = useRef<ViewState>(restored);
    const previousTables = useRef(new Map<string, ViewState>());
    const initial = state.current.table === table ? state.current : {};

    const save = useCallback(
        (patch: ViewState, target = table) => {
            if (!target) return;
            if (state.current.table !== target) {
                // Only the active table is persisted by Dory. Keep recent positions local to this view.
                const recent = previousTables.current;
                const previous = state.current.table;
                if (typeof previous === 'string' && !state.current.replay) recent.set(previous, state.current);
                state.current = recent.get(target) ?? {};
                recent.delete(target);
                if (recent.size > 8) recent.delete(recent.keys().next().value!);
            }
            state.current = { ...state.current, table: target, ...patch };
            // Replay parameters are a one-shot navigation request, never a preference.
            delete state.current.replay;
            if (new TextEncoder().encode(JSON.stringify(state.current)).byteLength > 65536) {
                setSaveError(true);
                return;
            }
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

    async function openView(target: View | 'dory.explorer' | 'dory.sql-console', version?: number) {
        setNavigationError(false);
        try {
            const params = table ? { table, ...(version !== undefined && { version }) } : undefined;
            await app.workspace.openView({ view: target, params });
        } catch {
            setNavigationError(true);
        }
    }
    const matching = tables.data?.filter((name) => name.toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase()));
    return (
        <div className={css.studio} data-studio-ready="true" data-sidebar={sidebar}>
            {sidebar && <Button variant="ghost" size="plain" className={css.veil} aria-label={t.close} onClick={() => setSidebar(false)} />}
            <aside className={css.rail}>
                {context.workspaceMode === 'full' && (
                    <nav aria-label="LanceDB Studio">
                        <Button
                            variant="ghost"
                            size="plain"
                            aria-current={currentView === 'datasets' ? 'page' : undefined}
                            onClick={() => openView('datasets')}
                        >
                            <Layers /> {t.datasets}
                        </Button>
                        {canListVersions && (
                            <Button
                                variant="ghost"
                                size="plain"
                                aria-current={currentView === 'versions' ? 'page' : undefined}
                                onClick={() => openView('versions')}
                            >
                                <History /> {t.versions}
                            </Button>
                        )}
                        {(!builtins || builtins.includes('dory.explorer')) && (
                            <Button variant="ghost" size="plain" onClick={() => openView('dory.explorer')}>
                                <Database /> {t.explorer}
                            </Button>
                        )}
                    </nav>
                )}
                <div className={css.railHead}>
                    <Table2 size={16} /> {t.tables}
                    <Button
                        variant="ghost"
                        size="icon"
                        className={[css.mobile, css.icon].join(' ')}
                        aria-label={t.close}
                        onClick={() => setSidebar(false)}
                    >
                        <X size={15} />
                    </Button>
                </div>
                <label className={css.search}>
                    <Search />
                    <Input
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
                        <Button
                            variant="ghost"
                            size="plain"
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
                        </Button>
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
                    <Button
                        variant="ghost"
                        size="icon"
                        className={[css.mobile, css.icon].join(' ')}
                        aria-label={t.tableList}
                        onClick={() => setSidebar(true)}
                    >
                        <PanelLeft />
                    </Button>
                    <h1>{t[currentView]}</h1>
                    <span className={css.slash}>/</span>
                    <span title={table} className={[css.cut, css.path].join(' ')}>
                        {table}
                    </span>
                    <div className={css.actions} ref={setHeader} />
                </header>
                {restored.expiredReplay === true && (
                    <div className={css.warning} role="status">
                        {
                            {
                                zh: '重放链接已过期或不可用。',
                                ja: '再生リンクは使用できません。',
                                es: 'El enlace de consulta ha caducado.',
                                en: 'The replay link has expired or is unavailable.',
                            }[t.locale as 'en' | 'zh' | 'ja' | 'es']
                        }
                    </div>
                )}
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
                    <Status t={t} loading={tables.isPending} message={t.empty} />
                ) : currentView === 'versions' && !canListVersions ? (
                    <Status t={t} message={t.versionsUnavailable} />
                ) : (
                    <Browser
                        header={header}
                        onOpenSql={canOpenSql ? (version) => openView('dory.sql-console', version) : undefined}
                        showSqlTab={showSqlTab}
                        tables={tables.data ?? []}
                        versions={currentView === 'versions'}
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
